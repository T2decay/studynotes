/**
 * Pure vector PDF generator for typed notes using `pdf-lib` (lazy-loaded).
 *
 * Design notes:
 * - `pdf-lib` is imported dynamically inside `buildNotePdfBytes()` so Vite splits
 *   it into a separate async chunk that doesn't slow down app startup, while
 *   vite-plugin-pwa still precaches it for 100% offline use.
 * - Produces crisp, selectable US Letter vector PDFs (never html2canvas bitmaps)
 *   with headings, lists, vector checkboxes (checked & unchecked), due-date badges,
 *   automatic multi-page pagination, and footer page numbers.
 */

import type { PDFFont, PDFPage } from 'pdf-lib';
import {
  US_LETTER_HEIGHT_PT,
  US_LETTER_WIDTH_PT,
  type Note,
} from '../types/models';
import { isValidIsoDate } from '../editor/dateUtils';
import type { TipTapNode } from '../editor/extractDocData';

interface TipTapMark {
  type: string;
}

interface RichTipTapNode extends TipTapNode {
  marks?: TipTapMark[];
  content?: RichTipTapNode[];
}

interface InlineRun {
  text: string;
  bold: boolean;
  italic: boolean;
  strike: boolean;
}

export interface PdfExportOptions {
  folderLabel?: string | null;
}

const PAGE_W = US_LETTER_WIDTH_PT; // 612 pt (8.5 in)
const PAGE_H = US_LETTER_HEIGHT_PT; // 792 pt (11 in)
const MARGIN_X = 54; // 0.75 in
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 54;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const pdfDateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
});

/**
 * Replaces characters outside WinAnsi (StandardFonts Helvetica encoding) so
 * pdf-lib never throws if a note contains emoji or uncommon Unicode symbols.
 */
export function sanitizeForWinAnsi(input: string): string {
  return input
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2022]/g, '');
}

/**
 * Builds a clean, vector-rendered PDF as `Uint8Array` bytes.
 * Reusable for Share Sheet, direct download, and future Google Drive sync.
 */
export async function buildNotePdfBytes(
  note: Pick<Note, 'title' | 'kind' | 'doc' | 'plainText' | 'updatedAt'>,
  options: PdfExportOptions = {}
): Promise<Uint8Array> {
  // Dynamic import keeps pdf-lib out of the initial JS bundle while still precached offline
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeForWinAnsi(note.title || 'Untitled Note'));
  pdfDoc.setCreator('StudyNotes');
  pdfDoc.setProducer('StudyNotes');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontBoldItalic = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);

  const colors = {
    ink: rgb(0.08, 0.11, 0.17),
    muted: rgb(0.42, 0.48, 0.56),
    rule: rgb(0.86, 0.89, 0.93),
    accent: rgb(0.15, 0.39, 0.92),
    badgeBg: rgb(0.94, 0.96, 0.99),
    badgeBorder: rgb(0.8, 0.86, 0.94),
    badgeText: rgb(0.24, 0.34, 0.5),
  };

  let page: PDFPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let cursorY = PAGE_H - MARGIN_TOP;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < MARGIN_BOTTOM) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      cursorY = PAGE_H - MARGIN_TOP;
    }
  };

  const pickFont = (bold: boolean, italic: boolean): PDFFont => {
    if (bold && italic) return fontBoldItalic;
    if (bold) return fontBold;
    if (italic) return fontItalic;
    return fontRegular;
  };

  /** Wraps inline runs across lines and draws them cleanly, supporting multi-page flow. */
  const drawWrappedRuns = (params: {
    runs: InlineRun[];
    x: number;
    maxWidth: number;
    fontSize: number;
    lineHeight: number;
    color: ReturnType<typeof rgb>;
    forceBold?: boolean;
    forceItalic?: boolean;
    forceStrike?: boolean;
    suffixBadge?: string | null;
  }) => {
    const {
      runs,
      x,
      maxWidth,
      fontSize,
      lineHeight,
      color,
      forceBold = false,
      forceItalic = false,
      forceStrike = false,
      suffixBadge = null,
    } = params;

    interface Token {
      text: string;
      bold: boolean;
      italic: boolean;
      strike: boolean;
      isNewline?: boolean;
    }

    const tokens: Token[] = [];
    for (const run of runs) {
      const parts = run.text.split('\n');
      parts.forEach((part, partIdx) => {
        if (partIdx > 0) {
          tokens.push({
            text: '',
            bold: false,
            italic: false,
            strike: false,
            isNewline: true,
          });
        }
        const safe = sanitizeForWinAnsi(part);
        const words = safe.match(/\S+|\s+/g) ?? [];
        for (const word of words) {
          tokens.push({
            text: word,
            bold: forceBold || run.bold,
            italic: forceItalic || run.italic,
            strike: forceStrike || run.strike,
          });
        }
      });
    }

    const lines: Token[][] = [[]];
    let currentLineWidth = 0;

    for (const token of tokens) {
      if (token.isNewline) {
        lines.push([]);
        currentLineWidth = 0;
        continue;
      }

      const font = pickFont(token.bold, token.italic);
      const tokenWidth = font.widthOfTextAtSize(token.text, fontSize);
      const isWhitespace = /^\s+$/.test(token.text);

      // Avoid leading spaces at the start of a wrapped line
      if (isWhitespace && lines[lines.length - 1].length === 0) {
        continue;
      }

      if (
        !isWhitespace &&
        currentLineWidth + tokenWidth > maxWidth &&
        lines[lines.length - 1].length > 0
      ) {
        lines.push([token]);
        currentLineWidth = tokenWidth;
      } else {
        lines[lines.length - 1].push(token);
        currentLineWidth += tokenWidth;
      }
    }

    let lastLineEndX = x;
    let lastLineBaselineY = cursorY - fontSize;

    for (const lineTokens of lines) {
      ensureSpace(lineHeight);
      const baselineY = cursorY - fontSize;
      let drawX = x;

      for (const token of lineTokens) {
        const font = pickFont(token.bold, token.italic);
        const width = font.widthOfTextAtSize(token.text, fontSize);
        if (token.text.length > 0) {
          page.drawText(token.text, {
            x: drawX,
            y: baselineY,
            size: fontSize,
            font,
            color,
          });
          if (token.strike && !/^\s+$/.test(token.text)) {
            page.drawLine({
              start: { x: drawX, y: baselineY + fontSize * 0.32 },
              end: { x: drawX + width, y: baselineY + fontSize * 0.32 },
              thickness: 0.7,
              color,
            });
          }
        }
        drawX += width;
      }

      lastLineEndX = drawX;
      lastLineBaselineY = baselineY;
      cursorY -= lineHeight;
    }

    // Draw subtle due-date pill right after the last word (or on the next line if tight)
    if (suffixBadge) {
      const safeBadge = sanitizeForWinAnsi(suffixBadge);
      const badgeFontSize = Math.max(8.5, fontSize - 2);
      const textW = fontRegular.widthOfTextAtSize(safeBadge, badgeFontSize);
      const badgeW = textW + 10;
      const badgeH = badgeFontSize + 5;

      let badgeX = lastLineEndX + 7;
      let badgeBaselineY = lastLineBaselineY;

      if (badgeX + badgeW > x + maxWidth) {
        ensureSpace(lineHeight);
        badgeX = x;
        badgeBaselineY = cursorY - fontSize;
        cursorY -= lineHeight;
      }

      page.drawRectangle({
        x: badgeX,
        y: badgeBaselineY - 2.5,
        width: badgeW,
        height: badgeH,
        color: colors.badgeBg,
        borderColor: colors.badgeBorder,
        borderWidth: 0.6,
      });
      page.drawText(safeBadge, {
        x: badgeX + 5,
        y: badgeBaselineY + 0.5,
        size: badgeFontSize,
        font: fontRegular,
        color: colors.badgeText,
      });
    }
  };

  // --- Title & metadata header ---
  const safeTitle = sanitizeForWinAnsi(note.title || 'Untitled Note');
  drawWrappedRuns({
    runs: [{ text: safeTitle, bold: true, italic: false, strike: false }],
    x: MARGIN_X,
    maxWidth: CONTENT_W,
    fontSize: 20,
    lineHeight: 26,
    color: colors.ink,
    forceBold: true,
  });

  const metaParts: string[] = [];
  if (options.folderLabel) metaParts.push(options.folderLabel);
  if (note.updatedAt) metaParts.push(pdfDateFormatter.format(note.updatedAt));
  if (metaParts.length > 0) {
    cursorY -= 2;
    drawWrappedRuns({
      runs: [
        {
          text: sanitizeForWinAnsi(metaParts.join('  •  ')),
          bold: false,
          italic: false,
          strike: false,
        },
      ],
      x: MARGIN_X,
      maxWidth: CONTENT_W,
      fontSize: 9.5,
      lineHeight: 14,
      color: colors.muted,
    });
  }

  // Crisp divider rule under header
  cursorY -= 6;
  page.drawLine({
    start: { x: MARGIN_X, y: cursorY },
    end: { x: PAGE_W - MARGIN_X, y: cursorY },
    thickness: 0.8,
    color: colors.rule,
  });
  cursorY -= 16;

  // --- Recursive TipTap block renderer ---
  const extractRuns = (nodes?: RichTipTapNode[]): InlineRun[] => {
    if (!Array.isArray(nodes)) return [];
    const out: InlineRun[] = [];
    for (const node of nodes) {
      if (node.type === 'hardBreak') {
        out.push({ text: '\n', bold: false, italic: false, strike: false });
      } else if (typeof node.text === 'string') {
        const marks = Array.isArray(node.marks) ? node.marks : [];
        out.push({
          text: node.text,
          bold: marks.some((m) => m.type === 'bold'),
          italic: marks.some((m) => m.type === 'italic'),
          strike: marks.some((m) => m.type === 'strike'),
        });
      } else if (Array.isArray(node.content)) {
        out.push(...extractRuns(node.content));
      }
    }
    return out;
  };

  const renderBlocks = (nodes: RichTipTapNode[], indentLevel: number) => {
    const indentPx = Math.min(indentLevel, 5) * 18;
    const baseX = MARGIN_X + indentPx;
    const availW = CONTENT_W - indentPx;

    for (const node of nodes) {
      switch (node.type) {
        case 'heading': {
          const level = Number(node.attrs?.level) || 1;
          const size = level === 1 ? 16 : level === 2 ? 13.5 : 11.5;
          const lineH = size + 6;
          cursorY -= 6;
          ensureSpace(lineH + 6);
          drawWrappedRuns({
            runs: extractRuns(node.content),
            x: baseX,
            maxWidth: availW,
            fontSize: size,
            lineHeight: lineH,
            color: colors.ink,
            forceBold: true,
          });
          cursorY -= 4;
          break;
        }

        case 'paragraph': {
          const runs = extractRuns(node.content);
          const hasText = runs.some((r) => r.text.trim().length > 0);
          if (hasText) {
            drawWrappedRuns({
              runs,
              x: baseX,
              maxWidth: availW,
              fontSize: 10.5,
              lineHeight: 16,
              color: colors.ink,
            });
            cursorY -= 6;
          } else {
            cursorY -= 8;
          }
          break;
        }

        case 'bulletList': {
          for (const item of node.content ?? []) {
            renderListItem(item, indentLevel, '•');
          }
          cursorY -= 4;
          break;
        }

        case 'orderedList': {
          const start = Number(node.attrs?.start) || 1;
          (node.content ?? []).forEach((item, idx) => {
            renderListItem(item, indentLevel, `${start + idx}.`);
          });
          cursorY -= 4;
          break;
        }

        case 'taskList': {
          for (const item of node.content ?? []) {
            renderTaskItem(item, indentLevel);
          }
          cursorY -= 4;
          break;
        }

        case 'blockquote': {
          const startY = cursorY;
          const startPage = page;
          const quoteX = baseX + 12;
          for (const child of node.content ?? []) {
            const runs = extractRuns(child.content);
            if (runs.length > 0) {
              drawWrappedRuns({
                runs,
                x: quoteX,
                maxWidth: availW - 12,
                fontSize: 10.5,
                lineHeight: 16,
                color: colors.muted,
                forceItalic: true,
              });
              cursorY -= 4;
            }
          }
          if (page === startPage && startY > cursorY) {
            page.drawLine({
              start: { x: baseX + 3, y: startY - 2 },
              end: { x: baseX + 3, y: cursorY + 4 },
              thickness: 2,
              color: colors.rule,
            });
          }
          cursorY -= 4;
          break;
        }

        case 'horizontalRule': {
          ensureSpace(16);
          cursorY -= 6;
          page.drawLine({
            start: { x: baseX, y: cursorY },
            end: { x: PAGE_W - MARGIN_X, y: cursorY },
            thickness: 0.7,
            color: colors.rule,
          });
          cursorY -= 10;
          break;
        }

        default: {
          const runs = extractRuns(node.content);
          if (runs.length > 0) {
            drawWrappedRuns({
              runs,
              x: baseX,
              maxWidth: availW,
              fontSize: 10.5,
              lineHeight: 16,
              color: colors.ink,
            });
            cursorY -= 6;
          }
        }
      }
    }
  };

  const renderListItem = (
    item: RichTipTapNode,
    indentLevel: number,
    marker: string
  ) => {
    const indentPx = Math.min(indentLevel, 5) * 18;
    const markerX = MARGIN_X + indentPx + 2;
    const textX = markerX + 16;
    const availW = PAGE_W - MARGIN_X - textX;

    const children = item.content ?? [];
    const ownRuns: InlineRun[] = [];
    const nestedLists: RichTipTapNode[] = [];

    for (const child of children) {
      if (
        child.type === 'bulletList' ||
        child.type === 'orderedList' ||
        child.type === 'taskList'
      ) {
        nestedLists.push(child);
      } else {
        if (ownRuns.length > 0) {
          ownRuns.push({ text: ' ', bold: false, italic: false, strike: false });
        }
        ownRuns.push(...extractRuns(child.content));
      }
    }

    ensureSpace(16);
    page.drawText(sanitizeForWinAnsi(marker), {
      x: markerX,
      y: cursorY - 10.5,
      size: 10.5,
      font: fontRegular,
      color: colors.muted,
    });

    if (ownRuns.length > 0) {
      drawWrappedRuns({
        runs: ownRuns,
        x: textX,
        maxWidth: availW,
        fontSize: 10.5,
        lineHeight: 16,
        color: colors.ink,
      });
    } else {
      cursorY -= 16;
    }
    cursorY -= 2;

    if (nestedLists.length > 0) {
      renderBlocks(nestedLists, indentLevel + 1);
    }
  };

  const renderTaskItem = (item: RichTipTapNode, indentLevel: number) => {
    const indentPx = Math.min(indentLevel, 5) * 18;
    const boxX = MARGIN_X + indentPx + 2;
    const textX = boxX + 17;
    const availW = PAGE_W - MARGIN_X - textX;

    const checked = Boolean(item.attrs?.checked);
    const dueDate = isValidIsoDate(item.attrs?.dueDate) ? item.attrs?.dueDate : null;

    const children = item.content ?? [];
    const ownRuns: InlineRun[] = [];
    const nestedLists: RichTipTapNode[] = [];

    for (const child of children) {
      if (
        child.type === 'bulletList' ||
        child.type === 'orderedList' ||
        child.type === 'taskList'
      ) {
        nestedLists.push(child);
      } else {
        if (ownRuns.length > 0) {
          ownRuns.push({ text: ' ', bold: false, italic: false, strike: false });
        }
        ownRuns.push(...extractRuns(child.content));
      }
    }

    ensureSpace(17);

    // Draw crisp vector checkbox square (9.5 × 9.5 pt) + checkmark when checked
    const boxSize = 9.5;
    const boxY = cursorY - 11.5;

    if (checked) {
      page.drawRectangle({
        x: boxX,
        y: boxY,
        width: boxSize,
        height: boxSize,
        color: colors.accent,
        borderColor: colors.accent,
        borderWidth: 0.9,
      });
      // Vector white checkmark inside checked box
      page.drawLine({
        start: { x: boxX + 2.1, y: boxY + 4.7 },
        end: { x: boxX + 4.1, y: boxY + 2.5 },
        thickness: 1.35,
        color: rgb(1, 1, 1),
      });
      page.drawLine({
        start: { x: boxX + 4.0, y: boxY + 2.5 },
        end: { x: boxX + 7.6, y: boxY + 7.1 },
        thickness: 1.35,
        color: rgb(1, 1, 1),
      });
    } else {
      page.drawRectangle({
        x: boxX,
        y: boxY,
        width: boxSize,
        height: boxSize,
        borderColor: colors.muted,
        borderWidth: 0.9,
      });
    }

    const dueLabel = dueDate ? `due ${dueDate}` : null;

    if (ownRuns.length > 0) {
      drawWrappedRuns({
        runs: ownRuns,
        x: textX,
        maxWidth: availW,
        fontSize: 10.5,
        lineHeight: 16,
        color: checked ? colors.muted : colors.ink,
        forceStrike: checked,
        suffixBadge: dueLabel,
      });
    } else {
      cursorY -= 16;
    }
    cursorY -= 3;

    if (nestedLists.length > 0) {
      renderBlocks(nestedLists, indentLevel + 1);
    }
  };

  if (note.kind === 'typed' && note.doc) {
    renderBlocks((note.doc as RichTipTapNode).content ?? [], 0);
  } else if (note.plainText?.trim()) {
    drawWrappedRuns({
      runs: [{ text: note.plainText.trim(), bold: false, italic: false, strike: false }],
      x: MARGIN_X,
      maxWidth: CONTENT_W,
      fontSize: 10.5,
      lineHeight: 16,
      color: colors.ink,
    });
  }

  // --- Footer page numbers ---
  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  allPages.forEach((p, idx) => {
    const label = `Page ${idx + 1} of ${totalPages}`;
    const labelW = fontRegular.widthOfTextAtSize(label, 8.5);
    p.drawText(label, {
      x: PAGE_W - MARGIN_X - labelW,
      y: 28,
      size: 8.5,
      font: fontRegular,
      color: colors.muted,
    });
  });

  return pdfDoc.save();
}
