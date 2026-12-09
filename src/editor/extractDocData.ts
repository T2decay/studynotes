import type { ActionItem } from '../types/models';
import { isValidIsoDate } from './dateUtils';

/** Minimal structural shape of TipTap / ProseMirror JSON nodes. */
export interface TipTapNode {
  type?: string;
  attrs?: Record<string, unknown>;
  text?: string;
  content?: TipTapNode[];
}

/** Returns a fresh blank TipTap document ready for typing. */
export function createEmptyTypedDoc(): Record<string, unknown> {
  return {
    type: 'doc',
    content: [{ type: 'paragraph' }],
  };
}

const meetingTitleDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/**
 * Creates a clean Meeting Note starter with today's date in the title and
 * Attendees, Notes, and Action Items sections ready for typing.
 */
export function createMeetingNoteStarter(now = new Date()): {
  title: string;
  doc: Record<string, unknown>;
} {
  const title = `Meeting — ${meetingTitleDateFormatter.format(now)}`;
  const doc: TipTapNode = {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Attendees' }],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph' }],
          },
        ],
      },
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Notes' }],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph' }],
          },
        ],
      },
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Action Items' }],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: {
              checked: false,
              itemId: crypto.randomUUID(),
              dueDate: null,
            },
            content: [{ type: 'paragraph' }],
          },
        ],
      },
    ],
  };

  return { title, doc: doc as Record<string, unknown> };
}

/**
 * Walks a TipTap JSON document:
 * - Guarantees every `taskItem` has a unique `attrs.itemId` UUID (even after copy/paste)
 * - Extracts all non-empty (or dated) `ActionItem` rows for IndexedDB indexing
 * - Extracts clean `plainText` for full-text search and Phase 3 Copy/Email export
 */
export function normalizeAndExtractDoc(
  rawDoc: Record<string, unknown> | null,
  noteId: string,
  timestamp = Date.now()
): {
  doc: Record<string, unknown>;
  plainText: string;
  actionItems: ActionItem[];
} {
  const doc = (rawDoc
    ? structuredClone(rawDoc)
    : createEmptyTypedDoc()) as TipTapNode;

  const seenItemIds = new Set<string>();
  const actionItems: ActionItem[] = [];
  let order = 0;

  const walkForTasks = (node: TipTapNode) => {
    if (node.type === 'taskItem') {
      const attrs = (node.attrs ??= {});
      let itemId =
        typeof attrs.itemId === 'string' && attrs.itemId.trim().length > 0
          ? attrs.itemId
          : '';
      // Assign a new UUID if missing or duplicated (e.g. copy-pasted checkbox line)
      if (!itemId || seenItemIds.has(itemId)) {
        itemId = crypto.randomUUID();
        attrs.itemId = itemId;
      }
      seenItemIds.add(itemId);

      const checked = Boolean(attrs.checked);
      const dueDate = isValidIsoDate(attrs.dueDate) ? attrs.dueDate : null;
      attrs.dueDate = dueDate;

      const text = extractOwnTaskText(node).trim();

      // Skip blank placeholder task items that have neither text nor a due date
      if (text.length > 0 || dueDate !== null) {
        actionItems.push({
          id: itemId,
          noteId,
          text: text || '(Untitled action item)',
          checked,
          dueDate,
          order: order++,
          updatedAt: timestamp,
        });
      }
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walkForTasks(child);
      }
    }
  };

  walkForTasks(doc);

  const plainText = extractPlainTextFromNode(doc).trim();

  return {
    doc: doc as Record<string, unknown>,
    plainText,
    actionItems,
  };
}

/**
 * Updates a single `taskItem`'s `checked` state and/or `dueDate` inside a TipTap JSON
 * document (used when checking off or rescheduling items from "Open Action Items").
 */
export function patchTaskItemInDoc(
  rawDoc: Record<string, unknown> | null,
  itemId: string,
  patch: { checked?: boolean; dueDate?: string | null }
): { doc: Record<string, unknown>; found: boolean } {
  const doc = (rawDoc
    ? structuredClone(rawDoc)
    : createEmptyTypedDoc()) as TipTapNode;
  let found = false;

  const walk = (node: TipTapNode) => {
    if (node.type === 'taskItem' && node.attrs?.itemId === itemId) {
      found = true;
      if (patch.checked !== undefined) {
        node.attrs.checked = patch.checked;
      }
      if (patch.dueDate !== undefined) {
        node.attrs.dueDate = patch.dueDate;
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
        if (found) return;
      }
    }
  };

  walk(doc);
  return { doc: doc as Record<string, unknown>, found };
}

/** Extracts text belonging directly to a taskItem (excluding nested sub-lists). */
function extractOwnTaskText(taskNode: TipTapNode): string {
  if (!Array.isArray(taskNode.content)) return '';
  const parts: string[] = [];
  for (const child of taskNode.content) {
    if (
      child.type === 'taskList' ||
      child.type === 'bulletList' ||
      child.type === 'orderedList'
    ) {
      continue;
    }
    const text = collectInlineText(child).trim();
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

function collectInlineText(node: TipTapNode): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return ' ';
  if (!Array.isArray(node.content)) return '';
  return node.content.map(collectInlineText).join('');
}

/** Produces readable plain text from a TipTap JSON tree for search & sharing. */
function extractPlainTextFromNode(node: TipTapNode): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';

  const children = node.content;

  switch (node.type) {
    case 'doc':
      return children.map(extractPlainTextFromNode).filter(Boolean).join('\n');
    case 'heading':
    case 'paragraph':
      return children.map(collectInlineText).join('');
    case 'bulletList':
      return children
        .map((item) => `- ${extractPlainTextFromNode(item)}`)
        .join('\n');
    case 'orderedList':
      return children
        .map((item, idx) => `${idx + 1}. ${extractPlainTextFromNode(item)}`)
        .join('\n');
    case 'taskList':
      return children.map(extractPlainTextFromNode).join('\n');
    case 'taskItem': {
      const box = node.attrs?.checked ? '[x]' : '[ ]';
      const due = isValidIsoDate(node.attrs?.dueDate)
        ? ` (due ${node.attrs?.dueDate})`
        : '';
      const body = extractOwnTaskText(node);
      const nested = children
        .filter(
          (c) =>
            c.type === 'taskList' ||
            c.type === 'bulletList' ||
            c.type === 'orderedList'
        )
        .map(extractPlainTextFromNode)
        .filter(Boolean)
        .join('\n');
      return nested ? `${box} ${body}${due}\n${nested}` : `${box} ${body}${due}`;
    }
    case 'listItem':
    case 'blockquote':
      return children.map(extractPlainTextFromNode).filter(Boolean).join('\n');
    default:
      return children.map(extractPlainTextFromNode).join('');
  }
}
