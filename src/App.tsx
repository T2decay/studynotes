import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, Share, X } from 'lucide-react';
import { db } from './db/database';
import {
  buildFolderTree,
  createFolder,
  deleteFolderSafely,
  flattenFolderTree,
  getFolderDeleteImpact,
  getFolderPathLabel,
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
  resolveAiDestinations,
  resolveAiPromptPresets,
  setSetting,
} from './db/settings';
import { undoLastRestore } from './storage/backup';
import {
  noteToMarkdown,
  noteToPlainText,
  sanitizeFilename,
} from './export/markdown';
import {
  buildMailtoDraft,
  copyTextToClipboard,
  deliverFile,
  triggerDownload,
} from './export/delivery';
import type { ActionItem, Folder, Note } from './types/models';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FolderEditorDialog } from './components/FolderEditorDialog';
import { NoteWorkspace } from './components/NoteWorkspace';
import { OpenActionItemsView } from './components/OpenActionItemsView';
import { SendToAiDialog } from './components/SendToAiDialog';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, type SidebarFilter } from './components/Sidebar';

type ToastState =
  | { kind: 'info'; message: string }
  | { kind: 'undo-restore'; message: string }
  | { kind: 'undo-action-item'; message: string; itemId: string }
  | { kind: 'ready-to-share'; message: string; file: File };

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

  const userEmail =
    typeof settingsMap.get(SETTING_KEYS.userEmail) === 'string'
      ? (settingsMap.get(SETTING_KEYS.userEmail) as string)
      : '';

  const aiPromptPresets = useMemo(
    () => resolveAiPromptPresets(settingsMap.get(SETTING_KEYS.aiPromptPresets)),
    [settingsMap]
  );

  const aiDestinations = useMemo(
    () => resolveAiDestinations(settingsMap.get(SETTING_KEYS.aiDestinations)),
    [settingsMap]
  );

  // Local UI state
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeView, setActiveView] = useState<'note' | 'action-items'>('note');
  const [filter, setFilter] = useState<SidebarFilter>({ kind: 'all' });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sendToAiOpen, setSendToAiOpen] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  const [folderDialog, setFolderDialog] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    parent: Folder | null;
    editing: Folder | null;
  }>({ open: false, mode: 'create', parent: null, editing: null });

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

  const folderById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders]
  );
  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);
  const flatFolders = useMemo(() => flattenFolderTree(folderTree), [folderTree]);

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

  // --- Core note & sidebar handlers ---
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

  // --- Phase 3 Share & Export handlers ---
  const buildPdfFileForNote = useCallback(
    async (note: Note): Promise<File> => {
      // Lazy-load pdf.ts (which dynamically imports pdf-lib) on demand
      const { buildNotePdfBytes } = await import('./export/pdf');
      const folderLabel = getFolderPathLabel(note.folderId, folderById);
      const pdfBytes = await buildNotePdfBytes(note, { folderLabel });
      const fileName = sanitizeFilename(note.title, 'pdf');
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      return new File([copy.buffer], fileName, { type: 'application/pdf' });
    },
    [folderById]
  );

  const handleSharePdf = useCallback(
    async (note: Note) => {
      setSharingPdf(true);
      try {
        const pdfFile = await buildPdfFileForNote(note);
        const result = await deliverFile(pdfFile, { preferShareSheet: true });
        if (result.status === 'downloaded') {
          setToast({ kind: 'info', message: `Downloaded ${result.fileName}` });
        } else if (result.status === 'ready_to_share') {
          setToast({
            kind: 'ready-to-share',
            message: `${result.fileName} is ready.`,
            file: result.file,
          });
        }
      } catch (err) {
        setToast({
          kind: 'info',
          message:
            err instanceof Error ? err.message : 'Could not build PDF for sharing.',
        });
      } finally {
        setSharingPdf(false);
      }
    },
    [buildPdfFileForNote]
  );

  const handleDownloadPdf = useCallback(
    async (note: Note) => {
      setSharingPdf(true);
      try {
        const pdfFile = await buildPdfFileForNote(note);
        triggerDownload(pdfFile);
        setToast({ kind: 'info', message: `Downloaded ${pdfFile.name}` });
      } catch (err) {
        setToast({
          kind: 'info',
          message:
            err instanceof Error ? err.message : 'Could not generate PDF file.',
        });
      } finally {
        setSharingPdf(false);
      }
    },
    [buildPdfFileForNote]
  );

  const handleExportMarkdown = useCallback(async (note: Note) => {
    const md = noteToMarkdown(note);
    const file = new File([md], sanitizeFilename(note.title, 'md'), {
      type: 'text/markdown;charset=utf-8',
    });
    const result = await deliverFile(file, { preferShareSheet: true });
    if (result.status === 'downloaded') {
      setToast({ kind: 'info', message: `Exported ${result.fileName}` });
    }
  }, []);

  const handleExportPlainText = useCallback(
    async (note: Note) => {
      const folderLabel = getFolderPathLabel(note.folderId, folderById);
      const txt = noteToPlainText(note, { folderLabel });
      const file = new File([txt], sanitizeFilename(note.title, 'txt'), {
        type: 'text/plain;charset=utf-8',
      });
      const result = await deliverFile(file, { preferShareSheet: true });
      if (result.status === 'downloaded') {
        setToast({ kind: 'info', message: `Exported ${result.fileName}` });
      }
    },
    [folderById]
  );

  const handleEmailNote = useCallback(
    async (note: Note) => {
      if (!userEmail.trim()) {
        setSettingsOpen(true);
        setToast({
          kind: 'info',
          message: 'Add your email address in Settings to use "Email to me".',
        });
        return;
      }

      const folderLabel = getFolderPathLabel(note.folderId, folderById);
      const body = noteToPlainText(note, { includeTitle: false, folderLabel });
      const draft = buildMailtoDraft({
        to: userEmail,
        subject: note.title || 'Untitled Note',
        body,
      });

      if (draft.truncated) {
        await copyTextToClipboard(body);
        setToast({
          kind: 'info',
          message:
            'Opened email draft (long note truncated; full text copied to clipboard).',
        });
      }

      const link = document.createElement('a');
      link.href = draft.href;
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    [userEmail, folderById]
  );

  // Global app shortcuts using Ctrl+Option (⌃⌥) matched on physical `e.code`.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey) return;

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
      if (sendToAiOpen) {
        if (e.code === 'KeyI') {
          e.preventDefault();
          e.stopPropagation();
          setSendToAiOpen(false);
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
        case 'KeyS':
          if (activeView === 'note' && selectedNote) {
            e.preventDefault();
            e.stopPropagation();
            void handleSharePdf(selectedNote);
          }
          break;
        case 'KeyI':
          if (activeView === 'note' && selectedNote) {
            e.preventDefault();
            e.stopPropagation();
            setSendToAiOpen(true);
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    settingsOpen,
    sendToAiOpen,
    folderDialog.open,
    pendingDeleteFolder,
    pendingDeleteNote,
    activeView,
    selectedNote,
    handleCreateNote,
    handleCreateMeetingNote,
    handleFocusSearch,
    handleToggleSidebar,
    handleSharePdf,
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

  const handleToastAction = async () => {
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
    } else if (toast.kind === 'ready-to-share') {
      const file = toast.file;
      setToast(null);
      await deliverFile(file, { preferShareSheet: true });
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
          sharingPdf={sharingPdf}
          onToggleSidebar={handleToggleSidebar}
          onOpenSettings={() => setSettingsOpen(true)}
          onCreateNote={() => void handleCreateNote()}
          onCreateMeetingNote={() => void handleCreateMeetingNote()}
          onCreateFolder={() => handleOpenCreateFolder(null)}
          onRenameNote={(id, title) => void renameNote(id, title)}
          onSaveTypedDoc={handleSaveTypedDoc}
          onMoveNote={(id, folderId) => void moveNoteToFolder(id, folderId)}
          onSharePdf={(n) => void handleSharePdf(n)}
          onDownloadPdf={(n) => void handleDownloadPdf(n)}
          onExportMarkdown={(n) => void handleExportMarkdown(n)}
          onExportPlainText={(n) => void handleExportPlainText(n)}
          onEmailNote={(n) => void handleEmailNote(n)}
          onOpenSendToAi={() => setSendToAiOpen(true)}
          onRequestDeleteNote={setPendingDeleteNote}
        />
      )}

      {/* Notification toast (Undo restore, Undo action item, or 1-tap Share PDF fallback) */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-40 max-w-md rounded-2xl bg-slate-900 dark:bg-slate-800 text-white shadow-xl border border-slate-700 px-4 py-3 flex items-center gap-3">
          <span className="text-sm">{toast.message}</span>
          {(toast.kind === 'undo-restore' || toast.kind === 'undo-action-item') && (
            <button
              type="button"
              disabled={undoBusy}
              onClick={() => void handleToastAction()}
              className="min-h-9 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {undoBusy ? 'Undoing…' : 'Undo'}
            </button>
          )}
          {toast.kind === 'ready-to-share' && (
            <button
              type="button"
              onClick={() => void handleToastAction()}
              className="min-h-9 px-3 rounded-xl bg-blue-500 hover:bg-blue-400 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
            >
              <Share className="w-3.5 h-3.5" />
              Share PDF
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

      {/* Send to AI Dialog */}
      <SendToAiDialog
        open={sendToAiOpen}
        note={selectedNote}
        presets={aiPromptPresets}
        destinations={aiDestinations}
        onClose={() => setSendToAiOpen(false)}
        onOpenSettings={() => setSettingsOpen(true)}
        onComplete={(message) => setToast({ kind: 'info', message })}
      />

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
        userEmail={userEmail}
        aiPromptPresets={aiPromptPresets}
        aiDestinations={aiDestinations}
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
