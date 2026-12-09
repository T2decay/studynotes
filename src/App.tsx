import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, X } from 'lucide-react';
import { db } from './db/database';
import {
  buildFolderTree,
  createFolder,
  deleteFolderSafely,
  flattenFolderTree,
  getFolderDeleteImpact,
  recolorFolder,
  renameFolder,
  reorderFolder,
} from './db/folders';
import {
  createMeetingNote,
  createNote,
  deleteNote,
  moveNoteToFolder,
  renameNote,
  saveTypedNoteContent,
  updateActionItem,
} from './db/notes';
import {
  DEFAULT_SIDEBAR_WIDTH,
  SETTING_KEYS,
  formatLastBackupLabel,
  isBackupReminderDue,
  setSetting,
} from './db/settings';
import { undoLastRestore } from './storage/backup';
import type { ActionItem, Folder, Note } from './types/models';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FolderEditorDialog } from './components/FolderEditorDialog';
import { NoteWorkspace } from './components/NoteWorkspace';
import { OpenActionItemsView } from './components/OpenActionItemsView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, type SidebarFilter } from './components/Sidebar';

type ToastState =
  | { kind: 'info'; message: string }
  | { kind: 'undo-restore'; message: string }
  | { kind: 'undo-action-item'; message: string; itemId: string };

export function App() {
  // Live reactive queries from IndexedDB (updates automatically across the UI)
  const folders = useLiveQuery(() => db.folders.toArray(), [], [] as Folder[]);
  const notes = useLiveQuery(
    () => db.notes.orderBy('updatedAt').reverse().toArray(),
    [],
    [] as Note[]
  );
  const actionItems = useLiveQuery(
    () => db.actionItems.toArray(),
    [],
    [] as ActionItem[]
  );
  const settingsRows = useLiveQuery(() => db.settings.toArray(), [], []);

  const settingsMap = useMemo(() => {
    const map = new Map<string, unknown>();
    for (const row of settingsRows) {
      map.set(row.key, row.value);
    }
    return map;
  }, [settingsRows]);

  const lastBackupAt =
    typeof settingsMap.get(SETTING_KEYS.lastBackupAt) === 'number'
      ? (settingsMap.get(SETTING_KEYS.lastBackupAt) as number)
      : null;

  const preRestoreBackupAt =
    typeof settingsMap.get(SETTING_KEYS.preRestoreBackupAt) === 'number'
      ? (settingsMap.get(SETTING_KEYS.preRestoreBackupAt) as number)
      : null;

  const savedSidebarWidth =
    typeof settingsMap.get(SETTING_KEYS.sidebarWidth) === 'number'
      ? (settingsMap.get(SETTING_KEYS.sidebarWidth) as number)
      : DEFAULT_SIDEBAR_WIDTH;

  const savedSidebarCollapsed =
    typeof settingsMap.get(SETTING_KEYS.sidebarCollapsed) === 'boolean'
      ? (settingsMap.get(SETTING_KEYS.sidebarCollapsed) as boolean)
      : false;

  // Local UI state
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeView, setActiveView] = useState<'note' | 'action-items'>('note');
  const [filter, setFilter] = useState<SidebarFilter>({ kind: 'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(false);

  // Toast banner for post-restore Undo and action-item completion Undo
  const [toast, setToast] = useState<ToastState | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  // Folder create/edit dialog state
  const [folderDialog, setFolderDialog] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    parent: Folder | null;
    editing: Folder | null;
  }>({ open: false, mode: 'create', parent: null, editing: null });

  // Destructive confirmation dialogs
  const [pendingDeleteFolder, setPendingDeleteFolder] = useState<{
    folder: Folder;
    subfolderCount: number;
    noteCount: number;
  } | null>(null);
  const [pendingDeleteNote, setPendingDeleteNote] = useState<Note | null>(null);

  useEffect(() => {
    setSidebarWidth(savedSidebarWidth);
  }, [savedSidebarWidth]);

  useEffect(() => {
    setSidebarCollapsed(savedSidebarCollapsed);
  }, [savedSidebarCollapsed]);

  // Derived folder lookups & tree
  const folderById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders]
  );
  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);
  const flatFolders = useMemo(() => flattenFolderTree(folderTree), [folderTree]);

  // Note counts per folder & unfiled
  const { noteCountsByFolder, unfiledNoteCount, oldestNoteCreatedAt } = useMemo(() => {
    const counts = new Map<string, number>();
    let unfiled = 0;
    let oldest: number | null = null;

    for (const note of notes) {
      if (oldest === null || note.createdAt < oldest) {
        oldest = note.createdAt;
      }
      if (note.folderId === null || !folderById.has(note.folderId)) {
        unfiled++;
      } else {
        counts.set(note.folderId, (counts.get(note.folderId) ?? 0) + 1);
      }
    }
    return {
      noteCountsByFolder: counts,
      unfiledNoteCount: unfiled,
      oldestNoteCreatedAt: oldest,
    };
  }, [notes, folderById]);

  // Open action item counts (total + per note)
  const { openActionItemCount, openActionCountsByNote } = useMemo(() => {
    const validNoteIds = new Set(notes.map((n) => n.id));
    const perNote = new Map<string, number>();
    let total = 0;

    for (const item of actionItems) {
      if (item.checked || !validNoteIds.has(item.noteId)) continue;
      total++;
      perNote.set(item.noteId, (perNote.get(item.noteId) ?? 0) + 1);
    }

    return { openActionItemCount: total, openActionCountsByNote: perNote };
  }, [actionItems, notes]);

  // Filtered notes for the sidebar note list (searches title, folder name, AND typed body text)
  const visibleNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return notes.filter((note) => {
        const titleMatch = note.title.toLowerCase().includes(q);
        const bodyMatch = (note.plainText ?? '').toLowerCase().includes(q);
        const folderName = note.folderId
          ? folderById.get(note.folderId)?.name.toLowerCase() ?? ''
          : 'unfiled';
        return titleMatch || bodyMatch || folderName.includes(q);
      });
    }

    if (filter.kind === 'all') return notes;
    if (filter.kind === 'unfiled') {
      return notes.filter((n) => n.folderId === null || !folderById.has(n.folderId));
    }
    return notes.filter((n) => n.folderId === filter.folderId);
  }, [notes, filter, searchQuery, folderById]);

  // Selected note & its live page count
  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId]
  );

  const selectedNotePageCount = useLiveQuery(
    async () => {
      if (!selectedNoteId) return 0;
      return db.pages.where('noteId').equals(selectedNoteId).count();
    },
    [selectedNoteId],
    0
  );

  useEffect(() => {
    if (filter.kind === 'folder' && !folderById.has(filter.folderId)) {
      setFilter({ kind: 'all' });
    }
  }, [filter, folderById]);

  // Handlers
  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      void setSetting(SETTING_KEYS.sidebarCollapsed, next);
      return next;
    });
  }, []);

  const handleCreateNote = useCallback(async () => {
    const targetFolderId = filter.kind === 'folder' ? filter.folderId : null;
    const created = await createNote({ folderId: targetFolderId, kind: 'typed' });
    setSelectedNoteId(created.id);
    setActiveView('note');
    setSearchQuery('');
  }, [filter]);

  const handleCreateMeetingNote = useCallback(async () => {
    const targetFolderId = filter.kind === 'folder' ? filter.folderId : null;
    const created = await createMeetingNote(targetFolderId);
    setSelectedNoteId(created.id);
    setActiveView('note');
    setSearchQuery('');
  }, [filter]);

  const handleFocusSearch = useCallback(() => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      void setSetting(SETTING_KEYS.sidebarCollapsed, false);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    } else {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, [sidebarCollapsed]);

  // Global app shortcuts using Ctrl+Option (⌃⌥) matched on `e.code`.
  // Why Ctrl+Option + e.code?
  // 1. Safari & Chrome on Mac intercept Cmd+N, Cmd+,, Cmd+Shift+A, Cmd+Shift+M, and Cmd+K
  //    before web apps see them; Ctrl+Option reaches the app in Safari, Chrome, and Dock/Home Screen apps.
  // 2. Holding Option on Mac changes `e.key` to special symbols (e.g. '˜', 'µ'), whereas `e.code`
  //    always reports the physical key ('KeyN', 'KeyM', 'Comma', etc.).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey) return;

      // Allow Ctrl+Option+, to toggle Settings; ignore other global shortcuts while a modal is open
      if (folderDialog.open || pendingDeleteFolder || pendingDeleteNote) {
        return;
      }
      if (settingsOpen) {
        if (e.code === 'Comma') {
          e.preventDefault();
          e.stopPropagation();
          setSettingsOpen(false);
        }
        return;
      }

      switch (e.code) {
        case 'KeyN':
          e.preventDefault();
          e.stopPropagation();
          void handleCreateNote();
          break;
        case 'KeyM':
          e.preventDefault();
          e.stopPropagation();
          void handleCreateMeetingNote();
          break;
        case 'KeyK':
          e.preventDefault();
          e.stopPropagation();
          handleFocusSearch();
          break;
        case 'Backslash':
          e.preventDefault();
          e.stopPropagation();
          handleToggleSidebar();
          break;
        case 'KeyA':
          e.preventDefault();
          e.stopPropagation();
          setActiveView('action-items');
          break;
        case 'Comma':
          e.preventDefault();
          e.stopPropagation();
          setSettingsOpen(true);
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    settingsOpen,
    folderDialog.open,
    pendingDeleteFolder,
    pendingDeleteNote,
    handleCreateNote,
    handleCreateMeetingNote,
    handleFocusSearch,
    handleToggleSidebar,
  ]);

  const handleSaveTypedDoc = useCallback(
    async (noteId: string, doc: Record<string, unknown>) => {
      await saveTypedNoteContent(noteId, doc);
    },
    []
  );

  const handleToggleActionItemFromView = async (
    item: ActionItem,
    checked: boolean
  ) => {
    const ok = await updateActionItem(item.id, { checked });
    if (ok && checked) {
      setToast({
        kind: 'undo-action-item',
        message: `Completed "${item.text.slice(0, 48)}${item.text.length > 48 ? '…' : ''}"`,
        itemId: item.id,
      });
    }
  };

  const handleOpenCreateFolder = (parent: Folder | null) => {
    setFolderDialog({ open: true, mode: 'create', parent, editing: null });
  };

  const handleOpenEditFolder = (folder: Folder) => {
    setFolderDialog({ open: true, mode: 'edit', parent: null, editing: folder });
  };

  const handleSaveFolder = async (name: string, color: string) => {
    if (folderDialog.mode === 'edit' && folderDialog.editing) {
      await renameFolder(folderDialog.editing.id, name);
      await recolorFolder(folderDialog.editing.id, color);
    } else {
      const created = await createFolder({
        name,
        parentId: folderDialog.parent?.id ?? null,
        color,
      });
      setFilter({ kind: 'folder', folderId: created.id });
      setActiveView('note');
    }
    setFolderDialog((prev) => ({ ...prev, open: false }));
  };

  const handleRequestDeleteFolder = async (folder: Folder) => {
    const impact = await getFolderDeleteImpact(folder.id);
    setPendingDeleteFolder({ folder, ...impact });
  };

  const handleConfirmDeleteFolder = async () => {
    if (!pendingDeleteFolder) return;
    await deleteFolderSafely(pendingDeleteFolder.folder.id);
    setPendingDeleteFolder(null);
  };

  const handleConfirmDeleteNote = async () => {
    if (!pendingDeleteNote) return;
    const deletedId = pendingDeleteNote.id;
    await deleteNote(deletedId);
    if (selectedNoteId === deletedId) {
      setSelectedNoteId(null);
    }
    setPendingDeleteNote(null);
  };

  const handleToastUndo = async () => {
    if (!toast) return;
    if (toast.kind === 'undo-restore') {
      setUndoBusy(true);
      try {
        const manifest = await undoLastRestore();
        setToast({
          kind: 'info',
          message: `Undid restore (${manifest.counts.folders} folders, ${manifest.counts.notes} notes restored).`,
        });
      } catch (err) {
        setToast({
          kind: 'info',
          message: err instanceof Error ? err.message : 'Could not undo restore.',
        });
      } finally {
        setUndoBusy(false);
      }
    } else if (toast.kind === 'undo-action-item') {
      await updateActionItem(toast.itemId, { checked: false });
      setToast(null);
    }
  };

  const showBackupReminder =
    !reminderDismissed && isBackupReminderDue(lastBackupAt, oldestNoteCreatedAt);

  return (
    <div className="h-full w-full flex overflow-hidden bg-slate-100 dark:bg-slate-950">
      <Sidebar
        width={sidebarWidth}
        collapsed={sidebarCollapsed}
        activeView={activeView}
        filter={filter}
        searchQuery={searchQuery}
        searchInputRef={searchInputRef}
        folderTree={folderTree}
        folderById={folderById}
        visibleNotes={visibleNotes}
        selectedNoteId={selectedNote?.id ?? null}
        totalNoteCount={notes.length}
        unfiledNoteCount={unfiledNoteCount}
        openActionItemCount={openActionItemCount}
        noteCountsByFolder={noteCountsByFolder}
        openActionCountsByNote={openActionCountsByNote}
        showBackupReminder={showBackupReminder}
        lastBackupLabel={formatLastBackupLabel(lastBackupAt)}
        onWidthChange={setSidebarWidth}
        onWidthCommit={(w) => void setSetting(SETTING_KEYS.sidebarWidth, w)}
        onSelectFilter={(nextFilter) => {
          setFilter(nextFilter);
          setActiveView('note');
          setSearchQuery('');
        }}
        onSelectOpenActionItems={() => setActiveView('action-items')}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (q.trim()) setActiveView('note');
        }}
        onCreateFolder={handleOpenCreateFolder}
        onEditFolder={handleOpenEditFolder}
        onReorderFolder={(id, dir) => void reorderFolder(id, dir)}
        onRequestDeleteFolder={(f) => void handleRequestDeleteFolder(f)}
        onCreateNote={() => void handleCreateNote()}
        onCreateMeetingNote={() => void handleCreateMeetingNote()}
        onSelectNote={(noteId) => {
          setSelectedNoteId(noteId);
          setActiveView('note');
        }}
        onRequestDeleteNote={setPendingDeleteNote}
        onOpenSettings={() => setSettingsOpen(true)}
        onDismissBackupReminder={() => setReminderDismissed(true)}
      />

      {activeView === 'action-items' ? (
        <OpenActionItemsView
          actionItems={actionItems}
          notes={notes}
          folderById={folderById}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={handleToggleSidebar}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenNote={(noteId) => {
            setSelectedNoteId(noteId);
            setActiveView('note');
          }}
          onToggleItem={(item, checked) =>
            void handleToggleActionItemFromView(item, checked)
          }
          onChangeDueDate={(itemId, dueDate) =>
            void updateActionItem(itemId, { dueDate })
          }
        />
      ) : (
        <NoteWorkspace
          note={selectedNote}
          pageCount={selectedNotePageCount}
          flatFolders={flatFolders}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={handleToggleSidebar}
          onOpenSettings={() => setSettingsOpen(true)}
          onCreateNote={() => void handleCreateNote()}
          onCreateMeetingNote={() => void handleCreateMeetingNote()}
          onCreateFolder={() => handleOpenCreateFolder(null)}
          onRenameNote={(id, title) => void renameNote(id, title)}
          onSaveTypedDoc={handleSaveTypedDoc}
          onMoveNote={(id, folderId) => void moveNoteToFolder(id, folderId)}
          onRequestDeleteNote={setPendingDeleteNote}
        />
      )}

      {/* Notification toast with one-tap Undo (for restore rollback or action item check-off) */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-40 max-w-md rounded-2xl bg-slate-900 dark:bg-slate-800 text-white shadow-xl border border-slate-700 px-4 py-3 flex items-center gap-3">
          <span className="text-sm">{toast.message}</span>
          {(toast.kind === 'undo-restore' || toast.kind === 'undo-action-item') && (
            <button
              type="button"
              disabled={undoBusy}
              onClick={() => void handleToastUndo()}
              className="min-h-9 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {undoBusy ? 'Undoing…' : 'Undo'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss message"
            className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Create / Rename / Recolor Folder Dialog */}
      <FolderEditorDialog
        open={folderDialog.open}
        mode={folderDialog.mode}
        parentName={folderDialog.parent?.name}
        initialName={folderDialog.editing?.name ?? ''}
        initialColor={folderDialog.editing?.color}
        onSave={(name, color) => void handleSaveFolder(name, color)}
        onClose={() => setFolderDialog((prev) => ({ ...prev, open: false }))}
      />

      {/* Safe Folder Delete Confirmation */}
      <ConfirmDialog
        open={pendingDeleteFolder !== null}
        title={`Delete "${pendingDeleteFolder?.folder.name ?? ''}"?`}
        tone="danger"
        confirmLabel="Delete Folder"
        description={
          pendingDeleteFolder && (
            <div className="space-y-2">
              <p>
                {pendingDeleteFolder.subfolderCount > 0
                  ? `This folder and its ${pendingDeleteFolder.subfolderCount} nested ${pendingDeleteFolder.subfolderCount === 1 ? 'subfolder' : 'subfolders'} will be removed.`
                  : 'This folder will be removed.'}
              </p>
              <p>
                {pendingDeleteFolder.noteCount > 0 ? (
                  <>
                    Your{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {pendingDeleteFolder.noteCount}{' '}
                      {pendingDeleteFolder.noteCount === 1 ? 'note' : 'notes'}
                    </strong>{' '}
                    inside will NOT be deleted—they will be safely moved to{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      Unfiled
                    </strong>
                    .
                  </>
                ) : (
                  'There are no notes inside this folder.'
                )}
              </p>
            </div>
          )
        }
        onConfirm={() => void handleConfirmDeleteFolder()}
        onClose={() => setPendingDeleteFolder(null)}
      />

      {/* Note Delete Confirmation */}
      <ConfirmDialog
        open={pendingDeleteNote !== null}
        title={`Delete "${pendingDeleteNote?.title || 'Untitled Note'}"?`}
        tone="danger"
        confirmLabel="Delete Note"
        description={
          <p>
            This permanently deletes this note and its contents from this device.
            This cannot be undone unless you have a backup.
          </p>
        }
        onConfirm={() => void handleConfirmDeleteNote()}
        onClose={() => setPendingDeleteNote(null)}
      />

      {/* Settings & Backup Modal */}
      <SettingsModal
        open={settingsOpen}
        lastBackupAt={lastBackupAt}
        preRestoreBackupAt={preRestoreBackupAt}
        onClose={() => setSettingsOpen(false)}
        onRestored={(message, canUndo) => {
          setSelectedNoteId(null);
          setActiveView('note');
          setToast(
            canUndo
              ? { kind: 'undo-restore', message }
              : { kind: 'info', message }
          );
        }}
      />
    </div>
  );
}
