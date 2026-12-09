import { useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  FileCode,
  FileDown,
  FilePlus2,
  FileText,
  Folder as FolderIcon,
  FolderPlus,
  Mail,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Settings,
  Share,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Folder, Note } from '../types/models';
import { TypedNoteEditor } from './TypedNoteEditor';

interface NoteWorkspaceProps {
  note: Note | null;
  pageCount: number;
  flatFolders: Array<{ folder: Folder; depth: number }>;
  sidebarCollapsed: boolean;
  sharingPdf: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onCreateNote: () => void;
  onCreateMeetingNote: () => void;
  onCreateFolder: () => void;
  onRenameNote: (noteId: string, title: string) => void;
  onSaveTypedDoc: (noteId: string, doc: Record<string, unknown>) => Promise<void>;
  onMoveNote: (noteId: string, folderId: string | null) => void;
  onSharePdf: (note: Note) => void;
  onDownloadPdf: (note: Note) => void;
  onExportMarkdown: (note: Note) => void;
  onExportPlainText: (note: Note) => void;
  onEmailNote: (note: Note) => void;
  onOpenSendToAi: () => void;
  onRequestDeleteNote: (note: Note) => void;
}

const fullDateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/**
 * Main workspace pane showing the selected note's title, Share (PDF), Send to AI,
 * Export/Email menu, folder picker, and either the TipTap Typed Note editor or
 * (for future canvas notes) the US Letter page view.
 */
export function NoteWorkspace({
  note,
  pageCount,
  flatFolders,
  sidebarCollapsed,
  sharingPdf,
  onToggleSidebar,
  onOpenSettings,
  onCreateNote,
  onCreateMeetingNote,
  onCreateFolder,
  onRenameNote,
  onSaveTypedDoc,
  onMoveNote,
  onSharePdf,
  onDownloadPdf,
  onExportMarkdown,
  onExportPlainText,
  onEmailNote,
  onOpenSendToAi,
  onRequestDeleteNote,
}: NoteWorkspaceProps) {
  const titleInputRef = useRef<HTMLInputElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [draftTitle, setDraftTitle] = useState(note?.title ?? '');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  useEffect(() => {
    setDraftTitle(note?.title ?? '');
    setMoreMenuOpen(false);
  }, [note?.id, note?.title]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreMenuOpen]);

  const commitTitle = () => {
    if (!note) return;
    const trimmed = draftTitle.trim() || 'Untitled Note';
    setDraftTitle(trimmed);
    if (trimmed !== note.title) {
      onRenameNote(note.id, trimmed);
    }
  };

  // Synchronous focus inside the tap handler so iPadOS Safari immediately opens the keyboard
  const handleFocusTitleSync = () => {
    const input = titleInputRef.current;
    if (!input) return;
    input.focus();
    try {
      input.setSelectionRange(0, input.value.length);
    } catch {
      // Ignore if selection range is unsupported
    }
  };

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-slate-100 dark:bg-slate-950">
      {/* Top toolbar (solid background avoids WebKit standalone PWA backdrop-blur input hit-test quirks) */}
      <header className="safe-top shrink-0 flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 min-h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
          title={sidebarCollapsed ? 'Show sidebar (⌃⌥\\)' : 'Hide sidebar (⌃⌥\\)'}
          className="min-h-11 min-w-11 shrink-0 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <PanelLeft className="w-5 h-5" />
        </button>

        {note ? (
          <>
            {/* Always-mounted title input + synchronous focus pencil button for single-tap iPad rename */}
            <div className="flex-1 min-w-0 flex items-center gap-1">
              <input
                ref={titleInputRef}
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                enterKeyHint="done"
                autoComplete="off"
                aria-label="Note title"
                placeholder="Untitled Note"
                className="flex-1 min-w-0 min-h-11 px-3 rounded-xl bg-slate-100/70 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 text-base font-semibold text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleFocusTitleSync}
                aria-label="Rename note"
                title="Rename note"
                className="min-h-11 min-w-10 shrink-0 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-4 h-4" />
              </button>
            </div>

            {/* Folder selector (desktop & wide iPad) */}
            <label className="hidden lg:flex items-center gap-1.5 min-h-10 px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0">
              <FolderIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                aria-label="Note folder"
                value={note.folderId ?? ''}
                onChange={(e) =>
                  onMoveNote(note.id, e.target.value ? e.target.value : null)
                }
                className="bg-transparent focus:outline-none max-w-[140px] truncate"
              >
                <option value="">Unfiled</option>
                {flatFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'\u00A0'.repeat(depth * 3)}
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>

            {/* 1-tap Share (PDF) button */}
            <button
              type="button"
              disabled={sharingPdf}
              onClick={() => onSharePdf(note)}
              aria-label="Share note as PDF"
              title="Share as PDF (⌃⌥S)"
              className="min-h-10 px-2.5 sm:px-3 shrink-0 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Share className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">
                {sharingPdf ? 'Building…' : 'Share'}
              </span>
            </button>

            {/* Send to AI button */}
            <button
              type="button"
              onClick={onOpenSendToAi}
              aria-label="Send to AI"
              title="Send to AI (⌃⌥I)"
              className="min-h-10 px-2.5 sm:px-3 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="hidden md:inline">Send to AI</span>
            </button>

            {/* Export / Email / Delete overflow menu */}
            <div ref={moreMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                aria-label="More export and note actions"
                aria-expanded={moreMenuOpen}
                title="Export, Email & More"
                className={`min-h-10 min-w-10 flex items-center justify-center rounded-xl transition ${
                  moreMenuOpen
                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>

              {moreMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-30 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 text-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onEmailNote(note);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-start gap-2.5"
                  >
                    <Mail className="w-4 h-4 mt-0.5 text-slate-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-100">
                        Email to me
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Text only · use Share for PDF attachments
                      </div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-slate-200/80 dark:border-slate-800" />

                  <button
                    type="button"
                    disabled={sharingPdf}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onDownloadPdf(note);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-100 disabled:opacity-50"
                  >
                    <FileDown className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Download PDF (.pdf)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onExportMarkdown(note);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-100"
                  >
                    <FileCode className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Export Markdown (.md)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onExportPlainText(note);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-100"
                  >
                    <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Export Plain Text (.txt)</span>
                  </button>

                  <div className="my-1 border-t border-slate-200/80 dark:border-slate-800" />

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onRequestDeleteNote(note);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-red-50 dark:hover:bg-red-950/50 flex items-center gap-2.5 text-red-600 dark:text-red-400"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Delete note</span>
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 text-sm font-medium text-slate-500 dark:text-slate-400">
            StudyNotes
          </div>
        )}

        {sidebarCollapsed && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Settings & Backup (⌃⌥,)"
            className="min-h-11 min-w-11 shrink-0 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Settings className="w-5 h-5" />
          </button>
        )}
      </header>

      {/* Main note body */}
      {note ? (
        note.kind === 'canvas' ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-8 flex flex-col items-center">
            <div
              className="w-full max-w-[680px] bg-white text-slate-900 rounded-md shadow-md border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between p-6 sm:p-10"
              style={{ aspectRatio: '612 / 792' }}
            >
              <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-100 pb-3">
                <span>Page 1 of {Math.max(1, pageCount)} · US Letter</span>
                <span>Saved locally · {fullDateFormatter.format(note.updatedAt)}</span>
              </div>
              <div className="my-auto text-center max-w-sm mx-auto space-y-2">
                <p className="text-base font-medium text-slate-700">
                  Canvas &amp; PDF Note
                </p>
                <p className="text-sm text-slate-400 leading-relaxed">
                  PDF &amp; photo import arrives in Phase 4, and Apple Pencil
                  handwriting arrives in Phase 5.
                </p>
              </div>
              <div className="text-center text-[11px] text-slate-300">
                Autosaved offline on this device
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Compact folder picker bar on narrower screens */}
            <div className="lg:hidden shrink-0 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <label className="flex items-center gap-1.5 min-h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <FolderIcon className="w-3.5 h-3.5" />
                <select
                  aria-label="Note folder"
                  value={note.folderId ?? ''}
                  onChange={(e) =>
                    onMoveNote(note.id, e.target.value ? e.target.value : null)
                  }
                  className="bg-transparent focus:outline-none text-slate-700 dark:text-slate-200"
                >
                  <option value="">Unfiled</option>
                  {flatFolders.map(({ folder, depth }) => (
                    <option key={folder.id} value={folder.id}>
                      {'\u00A0'.repeat(depth * 3)}
                      {folder.name}
                    </option>
                  ))}
                </select>
              </label>
              <span>{fullDateFormatter.format(note.updatedAt)}</span>
            </div>

            <TypedNoteEditor
              key={note.id}
              noteId={note.id}
              initialDoc={note.doc}
              externalUpdatedAt={note.updatedAt}
              onSaveDoc={onSaveTypedDoc}
            />
          </div>
        )
      ) : (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full text-center space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                Welcome to StudyNotes
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                Capture meeting notes, track action items with due dates, and keep
                everything safely stored offline on your Mac and iPad.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onCreateNote}
                className="min-h-11 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 flex items-center justify-center gap-2"
              >
                <FilePlus2 className="w-4 h-4" />
                New Note
              </button>
              <button
                type="button"
                onClick={onCreateMeetingNote}
                className="min-h-11 px-4 rounded-xl text-sm font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 hover:bg-blue-100 dark:hover:bg-blue-950 flex items-center justify-center gap-2"
              >
                <CalendarPlus className="w-4 h-4" />
                Meeting Note
              </button>
              <button
                type="button"
                onClick={onCreateFolder}
                className="min-h-11 px-4 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2"
              >
                <FolderPlus className="w-4 h-4" />
                New Folder
              </button>
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              Tip: Press <kbd className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px]">⌃⌥N</kbd> for a new note or{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px]">⌃⌥M</kbd> for a meeting note.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
