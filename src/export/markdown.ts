import type { Note } from '../types/models';
import { isValidIsoDate } from '../editor/dateUtils';
import type { TipTapNode } from '../editor/extractDocData';

interface TipTapMark {
  type: string;
}

interface RichTipTapNode extends TipTapNode {
  marks?: TipTapMark[];
  content?: RichTipTapNode[];
}

export interface SerializeOptions {
  /** Include the note title as an H1 / heading at the top (default: true) */
  includeTitle?: boolean;
  /** Optional folder path label included in metadata header if provided */
  folderLabel?: string | null;
}

/**
 * Converts a safe filename from a note title and extension, e.g.
 * "Weekly Ops — Dec 8" + "pdf" -> "Weekly-Ops-Dec-8.pdf".
 */
export function sanitizeFilename(title: string, extension: string): string {
  const cleaned = (title || 'Untitled-Note')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s-_]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);

  const base = cleaned || 'Untitled-Note';
  const ext = extension.replace(/^\./, '');
  return `${base}.${ext}`;
}

/**
 * Serializes a Note to clean Markdown (.md).
 * Preserves headings, bold/italic/strike/code, blockquotes, horizontal rules,
 * bullets, numbered lists, nested lists, and checkboxes formatted strictly as
 * `- [ ] Task (due YYYY-MM-DD)` / `- [x] Task`.
 */
export function noteToMarkdown(
  note: Pick<Note, 'title' | 'kind' | 'doc' | 'plainText'>,
  options: SerializeOptions = {}
): string {
  const includeTitle = options.includeTitle ?? true;
  const parts: string[] = [];

  if (includeTitle) {
    parts.push(`# ${note.title || 'Untitled Note'}`);
  }

  if (note.kind === 'typed' && note.doc) {
    const body = serializeBlocksToMarkdown(
      (note.doc as RichTipTapNode).content ?? [],
      0
    ).trim();
    if (body) parts.push(body);
  } else if (note.plainText?.trim()) {
    parts.push(note.plainText.trim());
  }

  return parts.join('\n\n').trim() + '\n';
}

/**
 * Serializes a Note to clean, readable plain text (used for `.txt` export and
 * the "Email to me" mailto: body).
 */
export function noteToPlainText(
  note: Pick<Note, 'title' | 'kind' | 'doc' | 'plainText'>,
  options: SerializeOptions = {}
): string {
  const includeTitle = options.includeTitle ?? true;
  const parts: string[] = [];

  if (includeTitle) {
    parts.push(note.title || 'Untitled Note');
    if (options.folderLabel) {
      parts.push(`Folder: ${options.folderLabel}`);
    }
  }

  if (note.kind === 'typed' && note.doc) {
    const body = serializeBlocksToPlainText(
      (note.doc as RichTipTapNode).content ?? [],
      0
    ).trim();
    if (body) parts.push(body);
  } else if (note.plainText?.trim()) {
    parts.push(note.plainText.trim());
  }

  return parts.join('\n\n').trim() + '\n';
}

function renderInlineMarkdown(nodes?: RichTipTapNode[]): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '  \n';
      if (typeof node.text !== 'string') {
        return renderInlineMarkdown(node.content);
      }
      let out = node.text;
      const marks = Array.isArray(node.marks) ? node.marks : [];
      const hasCode = marks.some((m) => m.type === 'code');
      if (hasCode) {
        out = `\`${out.replace(/`/g, '\\`')}\``;
      } else {
        if (marks.some((m) => m.type === 'bold')) out = `**${out}**`;
        if (marks.some((m) => m.type === 'italic')) out = `*${out}*`;
        if (marks.some((m) => m.type === 'strike')) out = `~~${out}~~`;
      }
      return out;
    })
    .join('');
}

function renderInlinePlainText(nodes?: RichTipTapNode[]): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '\n';
      if (typeof node.text === 'string') return node.text;
      return renderInlinePlainText(node.content);
    })
    .join('');
}

function serializeBlocksToMarkdown(nodes: RichTipTapNode[], indent: number): string {
  const blocks: string[] = [];
  const pad = '  '.repeat(indent);

  for (const node of nodes) {
    switch (node.type) {
      case 'heading': {
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
        const text = renderInlineMarkdown(node.content).trim();
        if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
        break;
      }
      case 'paragraph': {
        const text = renderInlineMarkdown(node.content).trim();
        if (text) blocks.push(`${pad}${text}`);
        break;
      }
      case 'bulletList': {
        const items = (node.content ?? []).map((item) =>
          serializeListItemMarkdown(item, indent, '-')
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'orderedList': {
        const start = Number(node.attrs?.start) || 1;
        const items = (node.content ?? []).map((item, idx) =>
          serializeListItemMarkdown(item, indent, `${start + idx}.`)
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'taskList': {
        const items = (node.content ?? []).map((item) =>
          serializeTaskItemMarkdown(item, indent)
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'blockquote': {
        const inner = serializeBlocksToMarkdown(node.content ?? [], 0);
        if (inner) {
          blocks.push(
            inner
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n')
          );
        }
        break;
      }
      case 'codeBlock': {
        const text = renderInlinePlainText(node.content);
        blocks.push(`\`\`\`\n${text}\n\`\`\``);
        break;
      }
      case 'horizontalRule': {
        blocks.push('---');
        break;
      }
      default: {
        const fallback = renderInlineMarkdown(node.content).trim();
        if (fallback) blocks.push(`${pad}${fallback}`);
      }
    }
  }

  return blocks.join('\n\n');
}

function serializeListItemMarkdown(
  item: RichTipTapNode,
  indent: number,
  marker: string
): string {
  const pad = '  '.repeat(indent);
  const children = item.content ?? [];
  const textLines: string[] = [];
  const nestedLines: string[] = [];

  for (const child of children) {
    if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      const nested = serializeBlocksToMarkdown([child], indent + 1);
      if (nested) nestedLines.push(nested);
    } else {
      const line = renderInlineMarkdown(child.content).trim();
      if (line) textLines.push(line);
    }
  }

  const head = `${pad}${marker} ${textLines.join(' ')}`.trimEnd();
  return nestedLines.length > 0 ? `${head}\n${nestedLines.join('\n')}` : head;
}

function serializeTaskItemMarkdown(item: RichTipTapNode, indent: number): string {
  const pad = '  '.repeat(indent);
  const box = item.attrs?.checked ? '[x]' : '[ ]';
  const dueSuffix = isValidIsoDate(item.attrs?.dueDate)
    ? ` (due ${item.attrs?.dueDate})`
    : '';
  const children = item.content ?? [];
  const textLines: string[] = [];
  const nestedLines: string[] = [];

  for (const child of children) {
    if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      const nested = serializeBlocksToMarkdown([child], indent + 1);
      if (nested) nestedLines.push(nested);
    } else {
      const line = renderInlineMarkdown(child.content).trim();
      if (line) textLines.push(line);
    }
  }

  const head = `${pad}- ${box} ${textLines.join(' ')}${dueSuffix}`.trimEnd();
  return nestedLines.length > 0 ? `${head}\n${nestedLines.join('\n')}` : head;
}

function serializeBlocksToPlainText(nodes: RichTipTapNode[], indent: number): string {
  const blocks: string[] = [];
  const pad = '  '.repeat(indent);

  for (const node of nodes) {
    switch (node.type) {
      case 'heading': {
        const text = renderInlinePlainText(node.content).trim();
        if (text) blocks.push(text.toUpperCase());
        break;
      }
      case 'paragraph': {
        const text = renderInlinePlainText(node.content).trim();
        if (text) blocks.push(`${pad}${text}`);
        break;
      }
      case 'bulletList': {
        const items = (node.content ?? []).map((item) =>
          serializeListItemPlainText(item, indent, '•')
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'orderedList': {
        const start = Number(node.attrs?.start) || 1;
        const items = (node.content ?? []).map((item, idx) =>
          serializeListItemPlainText(item, indent, `${start + idx}.`)
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'taskList': {
        const items = (node.content ?? []).map((item) =>
          serializeTaskItemPlainText(item, indent)
        );
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'blockquote': {
        const inner = serializeBlocksToPlainText(node.content ?? [], 0);
        if (inner) {
          blocks.push(
            inner
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n')
          );
        }
        break;
      }
      case 'codeBlock': {
        const text = renderInlinePlainText(node.content);
        if (text) blocks.push(text);
        break;
      }
      case 'horizontalRule': {
        blocks.push('----------------------------------------');
        break;
      }
      default: {
        const fallback = renderInlinePlainText(node.content).trim();
        if (fallback) blocks.push(`${pad}${fallback}`);
      }
    }
  }

  return blocks.join('\n\n');
}

function serializeListItemPlainText(
  item: RichTipTapNode,
  indent: number,
  marker: string
): string {
  const pad = '  '.repeat(indent);
  const children = item.content ?? [];
  const textLines: string[] = [];
  const nestedLines: string[] = [];

  for (const child of children) {
    if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      const nested = serializeBlocksToPlainText([child], indent + 1);
      if (nested) nestedLines.push(nested);
    } else {
      const line = renderInlinePlainText(child.content).trim();
      if (line) textLines.push(line);
    }
  }

  const head = `${pad}${marker} ${textLines.join(' ')}`.trimEnd();
  return nestedLines.length > 0 ? `${head}\n${nestedLines.join('\n')}` : head;
}

function serializeTaskItemPlainText(item: RichTipTapNode, indent: number): string {
  const pad = '  '.repeat(indent);
  const box = item.attrs?.checked ? '[x]' : '[ ]';
  const dueSuffix = isValidIsoDate(item.attrs?.dueDate)
    ? ` (due ${item.attrs?.dueDate})`
    : '';
  const children = item.content ?? [];
  const textLines: string[] = [];
  const nestedLines: string[] = [];

  for (const child of children) {
    if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      const nested = serializeBlocksToPlainText([child], indent + 1);
      if (nested) nestedLines.push(nested);
    } else {
      const line = renderInlinePlainText(child.content).trim();
      if (line) textLines.push(line);
    }
  }

  const head = `${pad}${box} ${textLines.join(' ')}${dueSuffix}`.trimEnd();
  return nestedLines.length > 0 ? `${head}\n${nestedLines.join('\n')}` : head;
}
