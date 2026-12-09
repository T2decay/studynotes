import { useEffect, useRef, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import {
  classifyDueDate,
  formatDueDateShort,
  getNextWeekIso,
  getTodayIso,
  getTomorrowIso,
} from '../editor/dateUtils';

interface DueDatePickerButtonProps {
  dueDate: string | null;
  checked?: boolean;
  /** Always show subtle calendar icon when true (e.g. Open Action Items); otherwise subtle until hover/tap */
  alwaysVisible?: boolean;
  onChange: (nextDate: string | null) => void;
}

/**
 * Compact, Mac- and iPad-friendly due-date chip with a lightweight popover
 * offering 1-tap Today / Tomorrow / Next Week, native date picker, and Clear.
 */
export function DueDatePickerButton({
  dueDate,
  checked = false,
  alwaysVisible = false,
  onChange,
}: DueDatePickerButtonProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const urgency = checked ? 'none' : classifyDueDate(dueDate);

  const badgeClasses = dueDate
    ? urgency === 'overdue'
      ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900'
      : urgency === 'today'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900'
        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
    : alwaysVisible
      ? 'bg-transparent text-slate-400 border-transparent hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200'
      : 'bg-transparent text-slate-400 border-transparent opacity-60 sm:opacity-35 hover:opacity-100 focus:opacity-100 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200';

  const pickDate = (iso: string | null) => {
    onChange(iso);
    setOpen(false);
  };

  return (
    <div
      ref={containerRef}
      contentEditable={false}
      className="relative inline-flex items-center shrink-0 select-none"
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={dueDate ? `Due ${dueDate} (click to change)` : 'Add due date'}
        aria-label={dueDate ? `Due date ${dueDate}` : 'Add due date'}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 min-h-7 px-2 py-0.5 rounded-lg border text-xs font-medium transition ${badgeClasses}`}
      >
        <Calendar className="w-3.5 h-3.5 shrink-0" />
        {dueDate ? (
          <span>{formatDueDateShort(dueDate)}</span>
        ) : (
          <span className="hidden sm:inline text-[11px]">Due</span>
        )}
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-full mt-1.5 z-30 w-56 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2.5 space-y-2 text-left"
        >
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Due Date
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close date picker"
              className="w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => pickDate(getTodayIso())}
              className="min-h-8 px-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => pickDate(getTomorrowIso())}
              className="min-h-8 px-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
            >
              Tomorrow
            </button>
            <button
              type="button"
              onClick={() => pickDate(getNextWeekIso())}
              className="min-h-8 px-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
            >
              +1 Wk
            </button>
          </div>

          <input
            type="date"
            value={dueDate ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              pickDate(val ? val : null);
            }}
            aria-label="Pick due date"
            className="w-full min-h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {dueDate && (
            <button
              type="button"
              onClick={() => pickDate(null)}
              className="w-full min-h-8 px-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
            >
              Clear due date
            </button>
          )}
        </div>
      )}
    </div>
  );
}
