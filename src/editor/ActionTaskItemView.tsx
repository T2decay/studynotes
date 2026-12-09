import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check } from 'lucide-react';
import { DueDatePickerButton } from '../components/DueDatePickerButton';

/**
 * Custom TipTap NodeView for inline Action Item checkboxes.
 * Renders a crisp touch/mouse checkbox, editable text, and an optional due-date chip.
 */
export function ActionTaskItemView({ node, updateAttributes }: NodeViewProps) {
  const checked = Boolean(node.attrs.checked);
  const dueDate =
    typeof node.attrs.dueDate === 'string' && node.attrs.dueDate.length > 0
      ? node.attrs.dueDate
      : null;

  return (
    <NodeViewWrapper
      as="li"
      data-type="taskItem"
      data-checked={checked ? 'true' : 'false'}
      className="sn-task-item flex items-start gap-2.5 my-1.5"
    >
      {/* Interactive checkbox (contentEditable=false keeps ProseMirror cursor cleanly in the text) */}
      <span
        contentEditable={false}
        className="shrink-0 pt-0.5 flex items-center select-none"
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={checked ? 'Mark action item open' : 'Mark action item complete'}
          onClick={(e) => {
            e.preventDefault();
            updateAttributes({ checked: !checked });
          }}
          className={`w-5 h-5 rounded-md border flex items-center justify-center transition ${
            checked
              ? 'bg-blue-600 border-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-blue-500'
          }`}
        >
          {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
        </button>
      </span>

      {/* Editable action item text */}
      <NodeViewContent
        className={`sn-task-content flex-1 min-w-0 ${
          checked ? 'line-through text-slate-400 dark:text-slate-500' : ''
        }`}
      />

      {/* Optional inline due-date chip */}
      <div className="shrink-0 pt-0.5">
        <DueDatePickerButton
          dueDate={dueDate}
          checked={checked}
          onChange={(nextDate) => updateAttributes({ dueDate: nextDate })}
        />
      </div>
    </NodeViewWrapper>
  );
}
