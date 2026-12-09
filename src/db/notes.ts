import { db } from './database';
import { getOrCreateDeviceId } from './settings';
import {
  createEmptyTypedDoc,
  createMeetingNoteStarter,
  normalizeAndExtractDoc,
  patchTaskItemInDoc,
} from '../editor/extractDocData';
import {
  US_LETTER_HEIGHT_PT,
  US_LETTER_WIDTH_PT,
  type ActionItem,
  type Note,
  type NoteKind,
  type Page,
} from '../types/models';

/**
 * Creates a new note. Defaults to a Typed Note (rich text + inline action items)
 * for Phase 2; also supports creating canvas notes for Phases 4–5.
 */
export async function createNote(params: {
  folderId: string | null;
  title?: string;
  kind?: NoteKind;
  initialDoc?: Record<string, unknown>;
}): Promise<Note> {
  const now = Date.now();
  const noteId = crypto.randomUUID();
  const kind: NoteKind = params.kind ?? 'typed';
  const trimmedTitle = params.title?.trim() || 'Untitled Note';
  const deviceId = await getOrCreateDeviceId();

  if (kind === 'typed') {
    const extracted = normalizeAndExtractDoc(
      params.initialDoc ?? createEmptyTypedDoc(),
      noteId,
      now
    );

    const note: Note = {
      id: noteId,
      folderId: params.folderId,
      kind: 'typed',
      title: trimmedTitle,
      doc: extracted.doc,
      plainText: extracted.plainText,
      createdAt: now,
      updatedAt: now,
      updatedByDeviceId: deviceId,
      deletedAt: null,
    };

    await db.transaction('rw', db.notes, db.actionItems, async () => {
      await db.notes.add(note);
      if (extracted.actionItems.length > 0) {
        await db.actionItems.bulkAdd(extracted.actionItems);
      }
    });

    return note;
  }

  // Canvas note (blank US Letter page; PDF & handwriting added in Phases 4–5)
  const note: Note = {
    id: noteId,
    folderId: params.folderId,
    kind: 'canvas',
    title: trimmedTitle,
    doc: null,
    plainText: '',
    createdAt: now,
    updatedAt: now,
    updatedByDeviceId: deviceId,
    deletedAt: null,
  };

  const firstPage: Page = {
    id: crypto.randomUUID(),
    noteId,
    index: 0,
    widthPt: US_LETTER_WIDTH_PT,
    heightPt: US_LETTER_HEIGHT_PT,
    rotation: 0,
    background: { kind: 'blank' },
  };

  await db.transaction('rw', db.notes, db.pages, async () => {
    await db.notes.add(note);
    await db.pages.add(firstPage);
  });

  return note;
}

/** Creates a pre-structured Meeting Note with today's date, Attendees, Notes, and Action Items. */
export async function createMeetingNote(folderId: string | null): Promise<Note> {
  const starter = createMeetingNoteStarter(new Date());
  return createNote({
    folderId,
    title: starter.title,
    kind: 'typed',
    initialDoc: starter.doc,
  });
}

/**
 * Autosaves a typed note's TipTap JSON document and refreshes its indexed
 * `plainText` and `actionItems` inside one atomic Dexie transaction.
 */
export async function saveTypedNoteContent(
  noteId: string,
  rawDoc: Record<string, unknown>
): Promise<{
  doc: Record<string, unknown>;
  plainText: string;
  actionItems: ActionItem[];
}> {
  const now = Date.now();
  const deviceId = await getOrCreateDeviceId();
  const extracted = normalizeAndExtractDoc(rawDoc, noteId, now);

  await db.transaction('rw', db.notes, db.actionItems, async () => {
    const existing = await db.notes.get(noteId);
    if (!existing) return;

    await db.notes.update(noteId, {
      doc: extracted.doc,
      plainText: extracted.plainText,
      updatedAt: now,
      updatedByDeviceId: deviceId,
    });

    await db.actionItems.where('noteId').equals(noteId).delete();
    if (extracted.actionItems.length > 0) {
      await db.actionItems.bulkAdd(extracted.actionItems);
    }
  });

  return extracted;
}

/**
 * Updates an action item's checked state or due date from outside the editor
 * (e.g. from the "Open Action Items" view) and syncs it straight back into
 * the parent note's TipTap JSON document in one atomic transaction.
 */
export async function updateActionItem(
  itemId: string,
  patch: { checked?: boolean; dueDate?: string | null }
): Promise<boolean> {
  const deviceId = await getOrCreateDeviceId();
  const now = Date.now();
  let updated = false;

  await db.transaction('rw', db.notes, db.actionItems, async () => {
    const item = await db.actionItems.get(itemId);
    if (!item) return;

    const note = await db.notes.get(item.noteId);
    if (!note || note.kind !== 'typed') return;

    const patched = patchTaskItemInDoc(note.doc, itemId, patch);
    if (!patched.found) return;

    const extracted = normalizeAndExtractDoc(patched.doc, note.id, now);
    await db.notes.update(note.id, {
      doc: extracted.doc,
      plainText: extracted.plainText,
      updatedAt: now,
      updatedByDeviceId: deviceId,
    });

    await db.actionItems.where('noteId').equals(note.id).delete();
    if (extracted.actionItems.length > 0) {
      await db.actionItems.bulkAdd(extracted.actionItems);
    }
    updated = true;
  });

  return updated;
}

/** Updates a note's title and bumps its updatedAt timestamp. */
export async function renameNote(id: string, title: string): Promise<void> {
  const trimmed = title.trim() || 'Untitled Note';
  const deviceId = await getOrCreateDeviceId();
  await db.notes.update(id, {
    title: trimmed,
    updatedAt: Date.now(),
    updatedByDeviceId: deviceId,
  });
}

/** Moves a note into another folder (or pass null for Unfiled). */
export async function moveNoteToFolder(
  id: string,
  folderId: string | null
): Promise<void> {
  const deviceId = await getOrCreateDeviceId();
  await db.notes.update(id, {
    folderId,
    updatedAt: Date.now(),
    updatedByDeviceId: deviceId,
  });
}

/** Deletes a note, all of its action items, pages, and strokes. */
export async function deleteNote(noteId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.notes, db.pages, db.strokes, db.actionItems],
    async () => {
      const pages = await db.pages.where('noteId').equals(noteId).toArray();
      const pageIds = pages.map((p) => p.id);

      if (pageIds.length > 0) {
        await db.strokes.where('pageId').anyOf(pageIds).delete();
        await db.pages.bulkDelete(pageIds);
      }

      await db.actionItems.where('noteId').equals(noteId).delete();
      await db.notes.delete(noteId);
    }
  );
}
