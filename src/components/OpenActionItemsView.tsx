import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  FileText,
  Folder as FolderIcon,
  PanelLeft,
  Settings,
} from 'lucide-react';
import { getFolderPathLabel } from '../db/folders';
import { classifyDueDate } from '../editor/dateUtils';
import type { ActionItem, Folder, Note } from '../types/models';
import { DueDatePickerButton } from './DueDatePickerButton';

type ActionFilterMode = 'all' | 'dated' | 'urgent';

interface OpenActionItemsViewProps {
  actionItems: ActionItem[];
  notes: Note[];
  folderById: Map<string, Folder>;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onOpenNote: (noteId: string) => void;
  onToggleItem: (item: ActionItem, checked: boolean) => void;
  onChangeDueDate: (itemId: string, dueDate: string | null) => void;
}

interface NoteGroup {
  note: Note;
  items: ActionItem[];
}

interface FolderGroup {
  folderId: string | null;
  folderLabel: string;
  folderColor: string;
  noteGroups: NoteGroup[];
  totalItems: number;
}

/**
 * Cross-note "Open Action Items" view grouped by Folder → Note.
 * Allows checking items off in place, setting/changing due dates, and jumping
 * straight into the parent note.
 */
export function OpenActionItemsView({
  actionItems,
  notes,
  folderById,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenSettings,
  onOpenNote,
  onToggleItem,
  onChangeDueDate,
}: OpenActionItemsViewProps) {
  const [filterMode, setFilterMode] = useState<ActionFilterMode>('all');

  const noteById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);

  const { openItems, overdueCount, todayCount, datedCount } = useMemo(() => {
    const open = actionItems.filter(
      (item) => !item.checked && noteById.has(item.noteId)
    );
    let overdue = 0;
    let today = 0;
    let dated = 0;
    for (const item of open) {
      if (item.dueDate) dated++;
      const urgency = classifyDueDate(item.dueDate);
      if (urgency === 'overdue') overdue++;
      else if (urgency === 'today') today++;
    }
    return {
      openItems: open,
      overdueCount: overdue,
      todayCount: today,
      datedCount: dated,
    };
  }, [actionItems, noteById]);

  const filteredItems = useMemo(() => {
    if (filterMode === 'all') return openItems;
    if (filterMode === 'dated') return openItems.filter((i) => i.dueDate !== null);
    return openItems.filter((i) => {
      const u = classifyDueDate(i.dueDate);
      return u === 'overdue' || u === 'today';
    });
  }, [openItems, filterMode]);

  // Group open items by Folder -> Note (sorted nicely by folder name, then recent note)
  const folderGroups = useMemo<FolderGroup[]>(() => {
    const byFolder = new Map<string, { folderId: string | null; notesMap: Map<string, ActionItem[]> }>();

    for (const item of filteredItems) {
      const note = noteById.get(item.noteId);
      if (!note) continue;
      const validFolderId =
        note.folderId && folderById.has(note.folderId) ? note.folderId : null;
      const folderKey = validFolderId ?? '__unfiled__';

      let folderBucket = byFolder.get(folderKey);
      if (!folderBucket) {
        folderBucket = { folderId: validFolderId, notesMap: new Map() };
        byFolder.set(folderKey, folderBucket);
      }
      const list = folderBucket.notesMap.get(note.id) ?? [];
      list.push(item);
      folderBucket.notesMap.set(note.id, list);
    }

    const groups: FolderGroup[] = [];
    for (const bucket of byFolder.values()) {
      const folder = bucket.folderId ? folderById.get(bucket.folderId) : null;
      const folderLabel = getFolderPathLabel(bucket.folderId, folderById);
      const folderColor = folder?.color ?? '#94a3b8';

      const noteGroups: NoteGroup[] = [];
      let totalItems = 0;

      for (const [noteId, items] of bucket.notesMap.entries()) {
        const note = noteById.get(noteId);
        if (!note) continue;
        const sortedItems = [...items].sort((a, b) => a.order - b.order);
        totalItems += sortedItems.length;
        noteGroups.push({ note, items: sortedItems });
      }

      noteGroups.sort((a, b) => b.note.updatedAt - a.note.updatedAt);

      groups.push({
        folderId: bucket.folderId,
        folderLabel,
        folderColor,
        noteGroups,
        totalItems,
      });
    }

    // Alphabetical by folder path, with Unfiled placed last
    groups.sort((a, b) => {
      if (a.folderId === null && b.folderId !== null) return 1;
      if (a.folderId !== null && b.folderId === null) return -1;
      return a.folderLabel.localeCompare(b.folderLabel);
    });

    return groups;
  }, [filteredItems, noteById, folderById]);

  const filterChipClass = (active: boolean) =>
    `min-h-9 px-3 rounded-xl text-xs font-medium transition border ${
      active
        ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
    }`;

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-slate-50 dark:bg-slate-950">
      {/* Top header */}
      <header className="safe-top shrink-0 flex items-center gap-2 px-3 sm:px-4 min-h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
          title={sidebarCollapsed ? 'Show sidebar (⌃⌥\\)' : 'Hide sidebar (⌃⌥\\)'}
          className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <PanelLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <CheckSquare className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
          <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
            Open Action Items
          </h1>
          <span className="text-xs font-semibold tabular-nums px-2 py-0.5 rounded-full bg-blue-500/12 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">
            {openItems.length}
          </span>
        </div>

        {sidebarCollapsed && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Settings className="w-5 h-5" />
          </button>
        )}
      </header>

      {/* Filter bar */}
      <div className="shrink-0 px-4 sm:px-8 py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={filterChipClass(filterMode === 'all')}
        >
          All open ({openItems.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('urgent')}
          className={filterChipClass(filterMode === 'urgent')}
        >
          Overdue &amp; Today ({overdueCount + todayCount})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('dated')}
          className={filterChipClass(filterMode === 'dated')}
        >
          With due date ({datedCount})
        </button>

        {overdueCount > 0 && (
          <span className="ml-auto text-xs font-medium text-red-600 dark:text-red-400">
            {overdueCount} overdue
          </span>
        )}
      </div>

      {/* Grouped list by Folder -> Note */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6 pb-16">
          {folderGroups.length === 0 ? (
            <div className="py-16 text-center space-y-2.5">
              <CheckCircle2 className="w-10 h-10 text-emerald-500/80 mx-auto" />
              <p className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {openItems.length === 0
                  ? 'All caught up!'
                  : 'No open items match this filter'}
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                {openItems.length === 0
                  ? 'Add a checkbox inside any typed note (type [] or press Cmd+Shift+9) and it will show up here automatically.'
                  : 'Switch back to "All open" to see all remaining action items.'}
              </p>
            </div>
          ) : (
            folderGroups.map((folderGroup) => (
              <section key={folderGroup.folderId ?? 'unfiled'} className="space-y-3">
                {/* Folder heading */}
                <div className="flex items-center gap-2 px-1">
                  <FolderIcon
                    className="w-4 h-4 shrink-0"
                    style={{ color: folderGroup.folderColor }}
                    fill={folderGroup.folderColor}
                    fillOpacity={0.22}
                  />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    {folderGroup.folderLabel}
                  </h2>
                  <span className="text-xs tabular-nums text-slate-400">
                    ({folderGroup.totalItems})
                  </span>
                </div>

                {/* Note cards inside this folder */}
                <div className="space-y-3">
                  {folderGroup.noteGroups.map(({ note, items }) => (
                    <div
                      key={note.id}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenNote(note.id)}
                        className="w-full px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-t-2xl transition"
                      >
                        <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {note.title || 'Untitled Note'}
                        </span>
                        <span className="ml-auto text-xs text-blue-600 dark:text-blue-400 font-medium shrink-0">
                          Open note →
                        </span>
                      </button>

                      <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {items.map((item) => (
                          <li
                            key={item.id}
                            className="px-4 py-2.5 flex items-start gap-3"
                          >
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={false}
                              aria-label={`Complete "${item.text}"`}
                              onClick={() => onToggleItem(item, true)}
                              className="mt-0.5 w-5 h-5 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 hover:border-blue-500 flex items-center justify-center shrink-0 transition"
                            />
                            <button
                              type="button"
                              onClick={() => onOpenNote(note.id)}
                              className="flex-1 min-w-0 text-left text-sm leading-relaxed text-slate-800 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-300 break-words"
                            >
                              {item.text}
                            </button>
                            <div className="shrink-0">
                              <DueDatePickerButton
                                dueDate={item.dueDate}
                                alwaysVisible
                                onChange={(nextDate) =>
                                  onChangeDueDate(item.id, nextDate)
                                }
                              />
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </main>
  );
}
