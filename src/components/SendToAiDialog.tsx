import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Settings, Sparkles, X } from 'lucide-react';
import type { AiDestination, AiPromptPreset, Note } from '../types/models';
import { noteToMarkdown } from '../export/markdown';
import {
  buildAiDestinationUrl,
  buildAiPayload,
  copyTextToClipboard,
} from '../export/delivery';

interface SendToAiDialogProps {
  open: boolean;
  note: Note | null;
  presets: AiPromptPreset[];
  destinations: AiDestination[];
  onClose: () => void;
  onOpenSettings: () => void;
  onComplete: (message: string) => void;
}

const NO_PROMPT_ID = '__none__';

/**
 * Native <dialog> modal for "Send to AI":
 * 1. Choose a prompt preset (or note Markdown only).
 * 2. Pick any AI destination (Claude, ChatGPT, Gemini, Grok, or a custom project URL)
 *    to copy to clipboard and open immediately — using `?q=` prefill on Claude/ChatGPT
 *    for short notes (< 1,500 chars) and always copying to clipboard as a reliable fallback.
 */
export function SendToAiDialog({
  open,
  note,
  presets,
  destinations,
  onClose,
  onOpenSettings,
  onComplete,
}: SendToAiDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    presets[0]?.id ?? NO_PROMPT_ID
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (
        selectedPresetId !== NO_PROMPT_ID &&
        !presets.some((p) => p.id === selectedPresetId)
      ) {
        setSelectedPresetId(presets[0]?.id ?? NO_PROMPT_ID);
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, presets, selectedPresetId]);

  const noteMarkdown = useMemo(() => {
    if (!note) return '';
    return noteToMarkdown(note);
  }, [note]);

  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) ?? null,
    [presets, selectedPresetId]
  );

  const payload = useMemo(
    () => buildAiPayload(selectedPreset?.prompt ?? null, noteMarkdown),
    [selectedPreset, noteMarkdown]
  );

  const handleOpenDestination = (dest: AiDestination) => {
    const { url, prefilled } = buildAiDestinationUrl(dest.url, payload);

    // Open synchronously inside the click handler so Safari on Mac & iPad never blocks the tab/app
    window.open(url, '_blank', 'noopener,noreferrer');

    // Always copy to clipboard too so pasting works even if an app strips URL query params
    void copyTextToClipboard(payload).then((copied) => {
      onClose();
      if (prefilled) {
        onComplete(
          copied
            ? `Opened ${dest.name} with prompt prefilled (also copied to clipboard).`
            : `Opened ${dest.name} with prompt prefilled.`
        );
      } else {
        onComplete(
          copied
            ? `Copied! Paste into ${dest.name}.`
            : `Opened ${dest.name} (clipboard copy unavailable in this browser).`
        );
      }
    });
  };

  const handleCopyOnly = async () => {
    const copied = await copyTextToClipboard(payload);
    onClose();
    onComplete(
      copied
        ? 'Copied prompt + note Markdown to clipboard.'
        : 'Could not copy to clipboard.'
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="sn-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
              Send to AI
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Send to AI"
            className="min-h-11 min-w-11 -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-5">
          {/* Step 1: Choose prompt preset */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                1. Prompt preset
              </h3>
              <span className="text-[11px] tabular-nums text-slate-400">
                {payload.length.toLocaleString()} chars
              </span>
            </div>

            <div className="space-y-1.5">
              {presets.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSelectedPresetId(preset.id)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition flex items-start gap-2.5 ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-slate-900 dark:text-slate-100'
                        : 'bg-slate-50/70 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium leading-snug">
                        {preset.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                        {preset.prompt}
                      </div>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSelectedPresetId(NO_PROMPT_ID)}
                className={`w-full text-left px-3.5 py-2 rounded-xl border transition flex items-center gap-2.5 ${
                  selectedPresetId === NO_PROMPT_ID
                    ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-slate-900 dark:text-slate-100'
                    : 'bg-slate-50/70 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    selectedPresetId === NO_PROMPT_ID
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {selectedPresetId === NO_PROMPT_ID && (
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  )}
                </span>
                <span className="text-sm font-medium">Note only (no prompt)</span>
              </button>
            </div>
          </section>

          {/* Step 2: Choose destination */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Copy &amp; open destination
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {destinations.map((dest) => {
                const { prefilled } = buildAiDestinationUrl(dest.url, payload);
                return (
                  <button
                    key={dest.id}
                    type="button"
                    onClick={() => handleOpenDestination(dest)}
                    className="min-h-12 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/40 text-left flex items-center justify-between gap-2 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {dest.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {prefilled ? 'Prefills prompt + copies' : 'Copies to clipboard'}
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-6 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="min-h-10 px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Settings className="w-3.5 h-3.5" />
            Manage presets &amp; projects
          </button>

          <button
            type="button"
            onClick={() => void handleCopyOnly()}
            className="min-h-10 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 flex items-center gap-1.5"
          >
            <Copy className="w-4 h-4" />
            Copy only
          </button>
        </div>
      </div>
    </dialog>
  );
}
