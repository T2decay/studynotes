import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  noteToMarkdown,
  noteToPlainText,
  sanitizeFilename,
} from '../src/export/markdown';
import { buildNotePdfBytes, sanitizeForWinAnsi } from '../src/export/pdf';
import {
  buildAiDestinationUrl,
  buildAiPayload,
  buildMailtoDraft,
} from '../src/export/delivery';
import {
  DEFAULT_AI_DESTINATIONS,
  DEFAULT_AI_PROMPT_PRESETS,
  resolveAiDestinations,
  resolveAiPromptPresets,
} from '../src/db/settings';
import type { Note } from '../src/types/models';

const sampleNote: Note = {
  id: 'note-test-1',
  folderId: 'folder-ops',
  kind: 'typed',
  title: 'MRI Operations — Weekly Sync',
  plainText: '',
  createdAt: Date.UTC(2026, 11, 8, 14, 0, 0),
  updatedAt: Date.UTC(2026, 11, 8, 15, 0, 0),
  doc: {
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
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Wes', marks: [{ type: 'bold' }] },
                  { type: 'text', text: ' & ' },
                  { type: 'text', text: 'Alex', marks: [{ type: 'italic' }] },
                ],
              },
            ],
          },
        ],
      },
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Agenda' }],
      },
      {
        type: 'orderedList',
        content: [
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Scanner uptime review' }],
              },
            ],
          },
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Q1 staffing plan' }],
              },
            ],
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
            attrs: { checked: false, itemId: 'task-1', dueDate: '2026-12-10' },
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Approve chiller maintenance quote' }],
              },
            ],
          },
          {
            type: 'taskItem',
            attrs: { checked: true, itemId: 'task-2', dueDate: '2026-12-08' },
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Send schedule draft to leads' }],
              },
            ],
          },
        ],
      },
    ],
  },
};

describe('Markdown and Plain Text export', () => {
  it('serializes headings, lists, marks, checkboxes, and (due YYYY-MM-DD)', () => {
    const md = noteToMarkdown(sampleNote);
    assert.match(md, /^# MRI Operations — Weekly Sync/);
    assert.match(md, /## Attendees/);
    assert.match(md, /- \*\*Wes\*\* & \*Alex\*/);
    assert.match(md, /1\. Scanner uptime review/);
    assert.match(md, /2\. Q1 staffing plan/);
    assert.match(md, /- \[ \] Approve chiller maintenance quote \(due 2026-12-10\)/);
    assert.match(md, /- \[x\] Send schedule draft to leads \(due 2026-12-08\)/);
  });

  it('serializes readable plain text for .txt export and Email to me', () => {
    const txt = noteToPlainText(sampleNote, { folderLabel: 'Operations' });
    assert.match(txt, /MRI Operations — Weekly Sync/);
    assert.match(txt, /Folder: Operations/);
    assert.match(txt, /• Wes & Alex/);
    assert.match(txt, /\[ \] Approve chiller maintenance quote \(due 2026-12-10\)/);
    assert.match(txt, /\[x\] Send schedule draft to leads \(due 2026-12-08\)/);
  });

  it('sanitizes filenames cleanly', () => {
    assert.equal(
      sanitizeFilename('MRI Operations — Weekly Sync / Q4?', 'pdf'),
      'MRI-Operations-Weekly-Sync-Q4.pdf'
    );
  });
});

describe('Vector PDF export (lazy pdf-lib)', () => {
  it('generates a valid multi-page vector PDF without choking on emoji or smart quotes', async () => {
    const longParagraphs = Array.from({ length: 45 }, (_, idx) => ({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `Item ${idx + 1}: Operational summary “quoted” — status 🚀 ready for review across sites.`,
        },
      ],
    }));

    const longNote: Note = {
      ...sampleNote,
      doc: {
        type: 'doc',
        content: [
          ...((sampleNote.doc as { content: unknown[] }).content ?? []),
          ...longParagraphs,
        ],
      },
    };

    const bytes = await buildNotePdfBytes(longNote, { folderLabel: 'Operations' });
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');

    const parsed = await PDFDocument.load(bytes);
    assert.ok(parsed.getPageCount() >= 2, 'Expected long note to paginate across 2+ pages');
  });

  it('sanitizes unsupported WinAnsi characters cleanly', () => {
    assert.equal(sanitizeForWinAnsi('Hello “world” — 🚀'), 'Hello "world" — ');
  });
});

describe('Send to AI payload & URL prefill', () => {
  it('includes the built-in calendar preset with exact requested prompt', () => {
    const calPreset = DEFAULT_AI_PROMPT_PRESETS.find(
      (p) => p.name === 'Add action items to my calendar'
    );
    assert.ok(calPreset, 'Expected built-in calendar preset');
    assert.equal(
      calPreset.prompt,
      'Create Google Calendar events for each action item below that has a due date. Use the item text as the event title and the meeting/note title as context. Ask me before creating anything ambiguous.'
    );
  });

  it('uses ?q= prefill on Claude /new and ChatGPT root for short payloads (< 1500 chars)', () => {
    const payload = buildAiPayload('Summarize:', '# Note\n\n- [ ] Call vendor (due 2026-12-10)');
    const claude = buildAiDestinationUrl('https://claude.ai/new', payload);
    assert.equal(claude.prefilled, true);
    assert.equal(new URL(claude.url).searchParams.get('q'), payload);

    const chatgpt = buildAiDestinationUrl('https://chatgpt.com/', payload);
    assert.equal(chatgpt.prefilled, true);
    assert.equal(new URL(chatgpt.url).searchParams.get('q'), payload);
  });

  it('falls back to base URL (clipboard) for long payloads, Gemini, Grok, and custom projects', () => {
    const shortPayload = 'Short prompt';
    const longPayload = 'x'.repeat(1600);

    const longClaude = buildAiDestinationUrl('https://claude.ai/new', longPayload);
    assert.equal(longClaude.prefilled, false);
    assert.equal(longClaude.url, 'https://claude.ai/new');

    const projectUrl = 'https://claude.ai/project/mri-ops-123';
    const customProject = buildAiDestinationUrl(projectUrl, shortPayload);
    assert.equal(customProject.prefilled, false);
    assert.equal(customProject.url, projectUrl);

    const gemini = buildAiDestinationUrl('https://gemini.google.com/app', shortPayload);
    assert.equal(gemini.prefilled, false);

    const grok = buildAiDestinationUrl('https://grok.com/', shortPayload);
    assert.equal(grok.prefilled, false);
  });
});

describe('Email to me (mailto:) and AI settings resolution', () => {
  it('builds clean %20-encoded mailto drafts and handles long bodies safely', () => {
    const shortDraft = buildMailtoDraft({
      to: 'me@example.com',
      subject: 'Weekly Sync',
      body: 'Hello world',
    });
    assert.equal(shortDraft.truncated, false);
    assert.ok(shortDraft.href.startsWith('mailto:me%40example.com?subject=Weekly%20Sync&body=Hello%20world'));

    const longDraft = buildMailtoDraft({
      to: 'me@example.com',
      subject: 'Long Note',
      body: 'Line of meeting text.\n'.repeat(250),
    });
    assert.equal(longDraft.truncated, true);
    assert.ok(longDraft.href.length < 2200);
  });

  it('preserves custom AI presets and destinations while falling back to defaults when missing', () => {
    assert.deepEqual(resolveAiPromptPresets(undefined), DEFAULT_AI_PROMPT_PRESETS);
    assert.deepEqual(resolveAiDestinations(undefined), DEFAULT_AI_DESTINATIONS);

    const customDest = [
      ...DEFAULT_AI_DESTINATIONS,
      { id: 'mri-1', name: 'MRI Operations (Claude Project)', url: 'https://claude.ai/project/123' },
    ];
    assert.equal(resolveAiDestinations(customDest).length, DEFAULT_AI_DESTINATIONS.length + 1);
  });
});
