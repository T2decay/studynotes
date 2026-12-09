/**
 * Local-timezone-safe date helpers for Action Item due dates (`YYYY-MM-DD`).
 *
 * Storing due dates as local ISO strings (instead of UTC timestamps) prevents
 * off-by-one-day bugs across timezones and plugs cleanly into Phase 3 `.ics` export.
 */

export type DueDateUrgency = 'overdue' | 'today' | 'upcoming' | 'none';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

/** Formats a local Date object as 'YYYY-MM-DD'. */
export function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Adds `days` to today (in local time) and returns 'YYYY-MM-DD'. */
export function getOffsetIsoDate(daysFromToday: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0); // Midday avoids DST boundary shifts
  date.setDate(date.getDate() + daysFromToday);
  return toLocalIsoDate(date);
}

export function getTodayIso(): string {
  return getOffsetIsoDate(0);
}

export function getTomorrowIso(): string {
  return getOffsetIsoDate(1);
}

export function getNextWeekIso(): string {
  return getOffsetIsoDate(7);
}

/** Classifies a 'YYYY-MM-DD' due date relative to today's local calendar date. */
export function classifyDueDate(dueDate: string | null): DueDateUrgency {
  if (!dueDate || !isValidIsoDate(dueDate)) return 'none';
  const today = getTodayIso();
  if (dueDate < today) return 'overdue';
  if (dueDate === today) return 'today';
  return 'upcoming';
}

/** Parses 'YYYY-MM-DD' into a local Date at noon (never shifts day across timezones). */
function parseLocalIsoDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

const shortMonthDay = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});

const shortMonthDayYear = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/** Formats a 'YYYY-MM-DD' string into a compact label like "Today", "Tomorrow", or "Dec 10". */
export function formatDueDateShort(dueDate: string): string {
  if (!isValidIsoDate(dueDate)) return dueDate;
  const today = getTodayIso();
  if (dueDate === today) return 'Today';
  if (dueDate === getTomorrowIso()) return 'Tomorrow';
  if (dueDate === getOffsetIsoDate(-1)) return 'Yesterday';

  const parsed = parseLocalIsoDate(dueDate);
  const currentYear = new Date().getFullYear();
  return parsed.getFullYear() === currentYear
    ? shortMonthDay.format(parsed)
    : shortMonthDayYear.format(parsed);
}
