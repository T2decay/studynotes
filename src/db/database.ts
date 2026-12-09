import Dexie, { type EntityTable } from 'dexie';
import type {
  ActionItem,
  AssetRecord,
  Folder,
  Note,
  Page,
  SettingEntry,
  Stroke,
} from '../types/models';
import { createEmptyTypedDoc } from '../editor/extractDocData';

export const DB_SCHEMA_VERSION = 2;
export const APP_VERSION = '0.3.0';

/**
 * Local IndexedDB database powered by Dexie.js.
 *
 * IMPORTANT: Never modify existing version(1) or version(2) stores in place.
 * Any future schema change MUST add a new `this.version(N)` block with an
 * `.upgrade(...)` migration that preserves all existing user data.
 */
class StudyNotesDB extends Dexie {
  folders!: EntityTable<Folder, 'id'>;
  notes!: EntityTable<Note, 'id'>;
  pages!: EntityTable<Page, 'id'>;
  strokes!: EntityTable<Stroke, 'id'>;
  assets!: EntityTable<AssetRecord, 'id'>;
  settings!: EntityTable<SettingEntry, 'key'>;
  actionItems!: EntityTable<ActionItem, 'id'>;

  constructor() {
    super('StudyNotesDB');

    // Phase 1 schema (kept untouched so upgrades from v1 run cleanly)
    this.version(1).stores({
      folders: 'id, parentId, order',
      notes: 'id, folderId, updatedAt, createdAt',
      pages: 'id, noteId, [noteId+index]',
      strokes: 'id, pageId, createdAt',
      assets: 'id, sha256',
      settings: 'key',
    });

    // Phase 2 schema: typed notes (`kind`, `doc`, `plainText`), indexed `actionItems`,
    // and sync-ready metadata (`deletedAt`). Preserves 100% of Phase 1 notes & folders.
    this.version(2)
      .stores({
        folders: 'id, parentId, order',
        notes: 'id, folderId, kind, updatedAt, createdAt',
        pages: 'id, noteId, [noteId+index]',
        strokes: 'id, pageId, createdAt',
        assets: 'id, sha256',
        settings: 'key',
        actionItems: 'id, noteId, dueDate',
      })
      .upgrade(async (tx) => {
        const notesTable = tx.table('notes');
        const pagesTable = tx.table('pages');
        const strokesTable = tx.table('strokes');

        const existingNotes = (await notesTable.toArray()) as Array<
          Partial<Note> & { id: string }
        >;

        for (const note of existingNotes) {
          if (note.kind) continue;

          // If a Phase 1 note already has non-blank pages or strokes, keep it as a canvas note;
          // otherwise upgrade Phase 1 placeholder notes into ready-to-type Typed Notes.
          const notePages = (await pagesTable
            .where('noteId')
            .equals(note.id)
            .toArray()) as Page[];
          const hasMediaPage = notePages.some((p) => p.background?.kind !== 'blank');
          const pageIds = notePages.map((p) => p.id);
          const strokeCount =
            pageIds.length > 0
              ? await strokesTable.where('pageId').anyOf(pageIds).count()
              : 0;

          if (hasMediaPage || strokeCount > 0) {
            await notesTable.update(note.id, {
              kind: 'canvas',
              doc: null,
              plainText: '',
              deletedAt: null,
            });
          } else {
            await notesTable.update(note.id, {
              kind: 'typed',
              doc: createEmptyTypedDoc(),
              plainText: '',
              deletedAt: null,
            });
          }
        }
      });
  }
}

export const db = new StudyNotesDB();
