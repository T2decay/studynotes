import TaskItem from '@tiptap/extension-task-item';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ActionTaskItemView } from './ActionTaskItemView';

const uniqueItemIdPluginKey = new PluginKey('actionTaskItemUniqueIds');

/**
 * Extends TipTap's MIT-licensed TaskItem with:
 * - `itemId`: stable UUID (auto-assigned and deduplicated on paste without polluting Undo)
 * - `dueDate`: optional local ISO date string ('YYYY-MM-DD')
 * - Custom React NodeView with inline due-date picker
 */
export const ActionTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      itemId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-item-id'),
        renderHTML: (attributes) =>
          attributes.itemId ? { 'data-item-id': attributes.itemId } : {},
      },
      dueDate: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-due-date'),
        renderHTML: (attributes) =>
          attributes.dueDate ? { 'data-due-date': attributes.dueDate } : {},
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ActionTaskItemView);
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: uniqueItemIdPluginKey,
        appendTransaction(_transactions, _oldState, newState) {
          const seen = new Set<string>();
          let tr = newState.tr;
          let modified = false;

          newState.doc.descendants((node, pos) => {
            if (node.type.name === 'taskItem') {
              const existingId =
                typeof node.attrs.itemId === 'string' ? node.attrs.itemId : '';
              if (!existingId || seen.has(existingId)) {
                const nextId = crypto.randomUUID();
                seen.add(nextId);
                tr = tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  itemId: nextId,
                });
                modified = true;
              } else {
                seen.add(existingId);
              }
            }
          });

          if (!modified) return null;
          // Keep automatic ID assignment out of Cmd+Z undo history
          tr.setMeta('addToHistory', false);
          return tr;
        },
      }),
    ];
  },
});
