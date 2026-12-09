import { db } from './database';
import type { AiDestination, AiPromptPreset } from '../types/models';

export const SETTING_KEYS = {
  lastBackupAt: 'lastBackupAt',
  preRestoreBackupAt: 'preRestoreBackupAt',
  sidebarWidth: 'sidebarWidth',
  sidebarCollapsed: 'sidebarCollapsed',
  deviceId: 'deviceId',
  userEmail: 'userEmail',
  aiPromptPresets: 'aiPromptPresets',
  aiDestinations: 'aiDestinations',
} as const;

export const BACKUP_REMINDER_DAYS = 7;
export const DEFAULT_SIDEBAR_WIDTH = 310;
export const MIN_SIDEBAR_WIDTH = 240;
export const MAX_SIDEBAR_WIDTH = 480;

export const DEFAULT_AI_PROMPT_PRESETS: AiPromptPreset[] = [
  {
    id: 'builtin-summarize',
    name: 'Summarize',
    prompt: 'Summarize the key points from this note concisely.',
    isBuiltIn: true,
  },
  {
    id: 'builtin-action-items',
    name: 'Extract action items with owners/dates',
    prompt:
      'Extract all action items from this note, listing each task, its owner (if mentioned), and any due date.',
    isBuiltIn: true,
  },
  {
    id: 'builtin-followup-email',
    name: 'Draft a follow-up email to attendees',
    prompt:
      'Draft a clear, concise follow-up email to the attendees summarizing key points, decisions, and next steps from this note.',
    isBuiltIn: true,
  },
  {
    id: 'builtin-decisions',
    name: 'List decisions made',
    prompt:
      'List all decisions made in this note as concise bullet points, noting any open questions separately.',
    isBuiltIn: true,
  },
  {
    id: 'builtin-calendar',
    name: 'Add action items to my calendar',
    prompt:
      'Create Google Calendar events for each action item below that has a due date. Use the item text as the event title and the meeting/note title as context. Ask me before creating anything ambiguous.',
    isBuiltIn: true,
  },
];

export const DEFAULT_AI_DESTINATIONS: AiDestination[] = [
  {
    id: 'builtin-claude',
    name: 'Claude',
    url: 'https://claude.ai/new',
    isBuiltIn: true,
  },
  {
    id: 'builtin-chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    isBuiltIn: true,
  },
  {
    id: 'builtin-gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    isBuiltIn: true,
  },
  {
    id: 'builtin-grok',
    name: 'Grok',
    url: 'https://grok.com/',
    isBuiltIn: true,
  },
];

let cachedDeviceId: string | null = null;

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const entry = await db.settings.get(key);
  if (!entry || entry.value === undefined) {
    return fallback;
  }
  return entry.value as T;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await db.settings.put({ key, value });
}

/** Resolves saved AI prompt presets, falling back cleanly to the built-in defaults. */
export function resolveAiPromptPresets(raw: unknown): AiPromptPreset[] {
  if (!Array.isArray(raw)) return DEFAULT_AI_PROMPT_PRESETS;
  const valid = raw.filter(
    (item): item is AiPromptPreset =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as AiPromptPreset).id === 'string' &&
      typeof (item as AiPromptPreset).name === 'string' &&
      typeof (item as AiPromptPreset).prompt === 'string'
  );
  return valid.length > 0 ? valid : DEFAULT_AI_PROMPT_PRESETS;
}

/** Resolves saved AI destinations, falling back cleanly to the built-in defaults. */
export function resolveAiDestinations(raw: unknown): AiDestination[] {
  if (!Array.isArray(raw)) return DEFAULT_AI_DESTINATIONS;
  const valid = raw.filter(
    (item): item is AiDestination =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as AiDestination).id === 'string' &&
      typeof (item as AiDestination).name === 'string' &&
      typeof (item as AiDestination).url === 'string'
  );
  return valid.length > 0 ? valid : DEFAULT_AI_DESTINATIONS;
}

/**
 * Returns a stable random UUID identifying this device (iPad or Mac).
 * Recorded on edits so a future Google Drive sync (Phase 6) can track provenance.
 */
export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const existing = await getSetting<string | null>(SETTING_KEYS.deviceId, null);
  if (existing && typeof existing === 'string') {
    cachedDeviceId = existing;
    return existing;
  }
  const created = crypto.randomUUID();
  cachedDeviceId = created;
  await setSetting(SETTING_KEYS.deviceId, created);
  return created;
}

export function getDaysSince(timestamp: number | null): number | null {
  if (timestamp === null) return null;
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.max(0, Math.floor((Date.now() - timestamp) / msPerDay));
}

export function formatLastBackupLabel(lastBackupAt: number | null): string {
  const days = getDaysSince(lastBackupAt);
  if (days === null) return 'Never';
  if (days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

/**
 * Returns true when the gentle 7-day backup reminder should appear:
 * - Either it has been 7+ days since the last backup, OR
 * - You have never backed up and your oldest note is at least 7 days old.
 */
export function isBackupReminderDue(
  lastBackupAt: number | null,
  oldestNoteCreatedAt: number | null
): boolean {
  if (lastBackupAt !== null) {
    const days = getDaysSince(lastBackupAt);
    return days !== null && days >= BACKUP_REMINDER_DAYS;
  }
  if (oldestNoteCreatedAt !== null) {
    const daysSinceFirstNote = getDaysSince(oldestNoteCreatedAt);
    return daysSinceFirstNote !== null && daysSinceFirstNote >= BACKUP_REMINDER_DAYS;
  }
  return false;
}
