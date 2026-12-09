import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold,
  CheckSquare,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Redo2,
  Undo2,
} from 'lucide-react';
import { ActionTaskItem } from '../editor/ActionTaskItem';
import { createEmptyTypedDoc } from '../editor/extractDocData';

interface TypedNoteEditorProps {
  noteId: string;
  initialDoc: Record<string, unknown> | null;
  /** External timestamp from IndexedDB so external edits (e.g. Open Action Items check-off) stay in sync */
  externalUpdatedAt: number;
  onSaveDoc: (noteId: string, doc: Record<string, unknown>) => Promise<void>;
}

const AUTOSAVE_DELAY_MS = 250;

/**
 * TipTap rich-text editor for typed work/meeting notes.
 * Supports headings (H1–H3), bold/italic, bullet & numbered lists, inline
 * action-item checkboxes with due dates, Markdown shortcuts, Mac keyboard shortcuts,
 * and automatic offline persistence to IndexedDB.
 */
export function TypedNoteEditor({
  noteId,
  initialDoc,
  externalUpdatedAt,
  onSaveDoc,
}: TypedNoteEditorProps) {
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  // Track pending debounced save so we can flush cleanly on blur/note switch/hide
  const saveTimerRef = useRef<number | null>(null);
  const pendingDocRef = useRef<{ noteId: string; doc: Record<string, unknown> } | null>(
    null
  );
  const lastLocalSaveAtRef = useRef<number>(0);
  const editorRef = useRef<Editor | null>(null);
  const onSaveDocRef = useRef(onSaveDoc);
  onSaveDocRef.current = onSaveDoc;

  const flushPendingSave = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingDocRef.current;
    if (!pending) return;
    pendingDocRef.current = null;
    lastLocalSaveAtRef.current = Date.now();
    void onSaveDocRef.current(pending.noteId, pending.doc).finally(() => {
      setSaveState('saved');
    });
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      ActionTaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        placeholder:
          'Start typing… Use # for headings, - for bullets, 1. for numbers, or [] for an action item.',
      }),
    ],
    content: initialDoc ?? createEmptyTypedDoc(),
    editorProps: {
      attributes: {
        class: 'sn-editor-content focus:outline-none',
        spellcheck: 'true',
      },
      // Handle Ctrl+Option+1/2/3/0 by physical `event.code` because Safari reserves
      // Cmd+Option+1..9 for Favorites bookmarks and macOS Option changes `event.key` to symbols.
      handleKeyDown: (_view, event) => {
        if (event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey) {
          const current = editorRef.current;
          if (!current) return false;

          if (event.code === 'Digit1') {
            event.preventDefault();
            current.chain().focus().toggleHeading({ level: 1 }).run();
            return true;
          }
          if (event.code === 'Digit2') {
            event.preventDefault();
            current.chain().focus().toggleHeading({ level: 2 }).run();
            return true;
          }
          if (event.code === 'Digit3') {
            event.preventDefault();
            current.chain().focus().toggleHeading({ level: 3 }).run();
            return true;
          }
          if (event.code === 'Digit0') {
            event.preventDefault();
            current.chain().focus().setParagraph().run();
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      const json = currentEditor.getJSON() as Record<string, unknown>;
      pendingDocRef.current = { noteId, doc: json };
      setSaveState('saving');

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        flushPendingSave();
      }, AUTOSAVE_DELAY_MS);
    },
    onBlur: () => {
      flushPendingSave();
    },
  });

  editorRef.current = editor;

  // Flush any unsaved edits if the tab goes into the background or closes
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSave();
      }
    };
    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', flushPendingSave);
    return () => {
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', flushPendingSave);
      flushPendingSave();
    };
  }, []);

  // If the note was updated externally (e.g., checked off in Open Action Items or restored from backup),
  // refresh the editor content without disrupting active typing.
  useEffect(() => {
    if (!editor || !initialDoc) return;
    if (pendingDocRef.current) return;
    // Ignore updates triggered by our own save within the last 1.5s
    if (Date.now() - lastLocalSaveAtRef.current < 1500) return;

    const currentJson = JSON.stringify(editor.getJSON());
    const nextJson = JSON.stringify(initialDoc);
    if (currentJson !== nextJson) {
      editor.commands.setContent(initialDoc, { emitUpdate: false });
    }
  }, [editor, initialDoc, externalUpdatedAt]);

  // TipTap v3 defaults shouldRerenderOnTransaction to false; useEditorState keeps
  // toolbar active/disabled states live while avoiding unnecessary re-renders on every keystroke.
  const toolbarState = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e?.isActive('heading', { level: 1 }) ?? false,
      h2: e?.isActive('heading', { level: 2 }) ?? false,
      h3: e?.isActive('heading', { level: 3 }) ?? false,
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      bulletList: e?.isActive('bulletList') ?? false,
      orderedList: e?.isActive('orderedList') ?? false,
      taskList: e?.isActive('taskList') ?? false,
      canUndo: e?.can().undo() ?? false,
      canRedo: e?.can().redo() ?? false,
    }),
  });

  if (!editor || !toolbarState) {
    return null;
  }

  const toolbarBtn = (active: boolean) =>
    `min-h-9 min-w-9 px-2 rounded-lg flex items-center justify-center text-sm transition ${
      active
        ? 'bg-blue-500/15 text-blue-700 dark:bg-blue-500/25 dark:text-blue-300 font-semibold'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Compact formatting toolbar (works with mouse, keyboard shortcuts, and iPad touch) */}
      <div className="shrink-0 px-3 sm:px-6 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 flex items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          title="Heading 1 (⌃⌥1)"
          aria-label="Heading 1"
          aria-pressed={toolbarState.h1}
          className={toolbarBtn(toolbarState.h1)}
        >
          <Heading1 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          title="Heading 2 (⌃⌥2)"
          aria-label="Heading 2"
          aria-pressed={toolbarState.h2}
          className={toolbarBtn(toolbarState.h2)}
        >
          <Heading2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          title="Heading 3 (⌃⌥3)"
          aria-label="Heading 3"
          aria-pressed={toolbarState.h3}
          className={toolbarBtn(toolbarState.h3)}
        >
          <Heading3 className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}
          title="Bold (Cmd+B)"
          aria-label="Bold"
          aria-pressed={toolbarState.bold}
          className={toolbarBtn(toolbarState.bold)}
        >
          <Bold className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          title="Italic (Cmd+I)"
          aria-label="Italic"
          aria-pressed={toolbarState.italic}
          className={toolbarBtn(toolbarState.italic)}
        >
          <Italic className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          title="Bullet list (Cmd+Shift+8)"
          aria-label="Bullet list"
          aria-pressed={toolbarState.bulletList}
          className={toolbarBtn(toolbarState.bulletList)}
        >
          <List className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          title="Numbered list (Cmd+Shift+7)"
          aria-label="Numbered list"
          aria-pressed={toolbarState.orderedList}
          className={toolbarBtn(toolbarState.orderedList)}
        >
          <ListOrdered className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
          title="Action item checkbox (Cmd+Shift+9)"
          aria-label="Action item checkbox"
          aria-pressed={toolbarState.taskList}
          className={`${toolbarBtn(toolbarState.taskList)} gap-1.5 px-2.5`}
        >
          <CheckSquare className="w-4 h-4" />
          <span className="hidden md:inline text-xs font-medium">Action item</span>
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().undo().run()}
          disabled={!toolbarState.canUndo}
          title="Undo (Cmd+Z)"
          aria-label="Undo"
          className={`${toolbarBtn(false)} disabled:opacity-30`}
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().redo().run()}
          disabled={!toolbarState.canRedo}
          title="Redo (Cmd+Shift+Z)"
          aria-label="Redo"
          className={`${toolbarBtn(false)} disabled:opacity-30`}
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <span className="ml-auto pl-3 text-[11px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
          {saveState === 'saving' ? 'Saving…' : 'Saved'}
        </span>
      </div>

      {/* Scrollable clean document writing area */}
      <div
        className="flex-1 overflow-y-auto px-4 sm:px-8 py-5 sm:py-8 cursor-text bg-white dark:bg-slate-950"
        onClick={(e) => {
          // Clicking blank space below the document focuses the end of the editor cleanly
          if (e.target === e.currentTarget) {
            editor.commands.focus('end');
          }
        }}
      >
        <div className="max-w-3xl mx-auto pb-28">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}
