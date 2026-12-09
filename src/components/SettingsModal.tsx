import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  Keyboard,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Share,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { APP_VERSION } from '../db/database';
import {
  DEFAULT_AI_DESTINATIONS,
  DEFAULT_AI_PROMPT_PRESETS,
  SETTING_KEYS,
  formatLastBackupLabel,
  setSetting,
} from '../db/settings';
import { getStorageStatus, type StorageStatus } from '../storage/opfs';
import {
  SafetySnapshotError,
  estimateBackupSize,
  exportBackupToDevice,
  formatBytes,
  hasExistingDataToProtect,
  hasSafetySnapshot,
  inspectBackupFile,
  restoreFromBackupFile,
  shareOrDownloadBackupFile,
  undoLastRestore,
  type BackupSizeEstimate,
} from '../storage/backup';
import type {
  AiDestination,
  AiPromptPreset,
  BackupInspection,
  BackupProgress,
} from '../types/models';
import { ConfirmDialog } from './ConfirmDialog';

interface SettingsModalProps {
  open: boolean;
  lastBackupAt: number | null;
  preRestoreBackupAt: number | null;
  userEmail: string;
  aiPromptPresets: AiPromptPreset[];
  aiDestinations: AiDestination[];
  onClose: () => void;
  onRestored: (message: string, canUndo: boolean) => void;
}

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const SHORTCUTS = [
  { keys: '⌃ ⌥ N', label: 'New typed note' },
  { keys: '⌃ ⌥ M', label: 'New Meeting Note' },
  { keys: '⌃ ⌥ K', label: 'Search notes' },
  { keys: '⌃ ⌥ A', label: 'Open Action Items' },
  { keys: '⌃ ⌥ S', label: 'Share note as PDF' },
  { keys: '⌃ ⌥ I', label: 'Send to AI' },
  { keys: '⌃ ⌥ \\', label: 'Toggle sidebar' },
  { keys: '⌃ ⌥ ,', label: 'Settings & Backup' },
  { keys: '⌃ ⌥ 1–3', label: 'Heading 1, 2, or 3 (in editor)' },
  { keys: '⌃ ⌥ 0', label: 'Normal text (in editor)' },
  { keys: '⌘ ⇧ 9', label: 'Action item checkbox (in editor)' },
  { keys: '⌘ ⇧ 8 / 7', label: 'Bullet / numbered list (in editor)' },
  { keys: '⌘ B / ⌘ I', label: 'Bold / italic (in editor)' },
  { keys: '⌘ Z / ⌘ ⇧ Z', label: 'Undo / redo (in editor)' },
];

/**
 * Settings modal built on the native HTML <dialog> element.
 * Handles Share/Email/AI customization (presets & named project URLs),
 * full backup export, safe restore with automatic pre-restore snapshot,
 * Mac shortcut reference, and device storage info.
 */
export function SettingsModal({
  open,
  lastBackupAt,
  preRestoreBackupAt,
  userEmail,
  aiPromptPresets,
  aiDestinations,
  onClose,
  onRestored,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [estimate, setEstimate] = useState<BackupSizeEstimate | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [safetyAvailable, setSafetyAvailable] = useState(false);
  const [hasCurrentData, setHasCurrentData] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

  // Email draft state (persists to Dexie settings)
  const [emailDraft, setEmailDraft] = useState(userEmail);

  // Inline editor state for AI Prompt Presets
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');

  // Inline editor state for AI Destinations
  const [editingDestId, setEditingDestId] = useState<string | null>(null);
  const [destNameDraft, setDestNameDraft] = useState('');
  const [destUrlDraft, setDestUrlDraft] = useState('');
  const [destError, setDestError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [pendingShareFile, setPendingShareFile] = useState<File | null>(null);

  const [pendingRestore, setPendingRestore] = useState<{
    file: File;
    inspection: BackupInspection;
  } | null>(null);

  const [safetyFailurePrompt, setSafetyFailurePrompt] = useState<{
    file: File;
    reason: string;
  } | null>(null);

  const [confirmUndoOpen, setConfirmUndoOpen] = useState(false);

  const refreshStats = async () => {
    const [est, status, hasSafety, hasData] = await Promise.all([
      estimateBackupSize(),
      getStorageStatus(),
      hasSafetySnapshot(),
      hasExistingDataToProtect(),
    ]);
    setEstimate(est);
    setStorageStatus(status);
    setSafetyAvailable(hasSafety);
    setHasCurrentData(hasData);
  };

  useEffect(() => {
    setEmailDraft(userEmail);
  }, [userEmail]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setStatusMessage(null);
      setPendingShareFile(null);
      setEditingPresetId(null);
      setEditingDestId(null);
      setDestError(null);
      void refreshStats();
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // --- Email & AI settings handlers ---
  const commitEmail = () => {
    const trimmed = emailDraft.trim();
    setEmailDraft(trimmed);
    if (trimmed !== userEmail) {
      void setSetting(SETTING_KEYS.userEmail, trimmed);
    }
  };

  const startNewPreset = () => {
    setEditingPresetId('__new__');
    setPresetNameDraft('');
    setPresetPromptDraft('');
  };

  const startEditPreset = (preset: AiPromptPreset) => {
    setEditingPresetId(preset.id);
    setPresetNameDraft(preset.name);
    setPresetPromptDraft(preset.prompt);
  };

  const savePreset = async () => {
    const name = presetNameDraft.trim();
    const prompt = presetPromptDraft.trim();
    if (!name || !prompt) return;

    const next =
      editingPresetId === '__new__'
        ? [
            ...aiPromptPresets,
            { id: crypto.randomUUID(), name, prompt, isBuiltIn: false },
          ]
        : aiPromptPresets.map((p) =>
            p.id === editingPresetId ? { ...p, name, prompt } : p
          );

    await setSetting(SETTING_KEYS.aiPromptPresets, next);
    setEditingPresetId(null);
  };

  const deletePreset = async (id: string) => {
    const next = aiPromptPresets.filter((p) => p.id !== id);
    await setSetting(SETTING_KEYS.aiPromptPresets, next);
    if (editingPresetId === id) setEditingPresetId(null);
  };

  const resetPresets = async () => {
    await setSetting(SETTING_KEYS.aiPromptPresets, DEFAULT_AI_PROMPT_PRESETS);
    setEditingPresetId(null);
  };

  const startNewDest = () => {
    setEditingDestId('__new__');
    setDestNameDraft('');
    setDestUrlDraft('https://');
    setDestError(null);
  };

  const startEditDest = (dest: AiDestination) => {
    setEditingDestId(dest.id);
    setDestNameDraft(dest.name);
    setDestUrlDraft(dest.url);
    setDestError(null);
  };

  const saveDest = async () => {
    const name = destNameDraft.trim();
    const rawUrl = destUrlDraft.trim();
    if (!name || !rawUrl) return;

    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setDestError('URL must start with https:// or http://');
        return;
      }
    } catch {
      setDestError('Please enter a valid URL (e.g. https://claude.ai/project/...)');
      return;
    }

    const next =
      editingDestId === '__new__'
        ? [
            ...aiDestinations,
            { id: crypto.randomUUID(), name, url: rawUrl, isBuiltIn: false },
          ]
        : aiDestinations.map((d) =>
            d.id === editingDestId ? { ...d, name, url: rawUrl } : d
          );

    await setSetting(SETTING_KEYS.aiDestinations, next);
    setEditingDestId(null);
    setDestError(null);
  };

  const deleteDest = async (id: string) => {
    const next = aiDestinations.filter((d) => d.id !== id);
    await setSetting(SETTING_KEYS.aiDestinations, next);
    if (editingDestId === id) setEditingDestId(null);
  };

  const resetDests = async () => {
    await setSetting(SETTING_KEYS.aiDestinations, DEFAULT_AI_DESTINATIONS);
    setEditingDestId(null);
    setDestError(null);
  };

  // --- Backup & restore handlers ---
  const handleBackup = async () => {
    setBusy(true);
    setStatusMessage(null);
    setPendingShareFile(null);
    setProgress({ phase: 'preparing', label: 'Starting backup…', percent: 2 });

    try {
      const result = await exportBackupToDevice((p) => setProgress(p));
      if (result.status === 'shared') {
        setStatusMessage({
          tone: 'success',
          text: `Backup saved (${formatBytes(result.byteSize)}).`,
        });
      } else if (result.status === 'downloaded') {
        setStatusMessage({
          tone: 'success',
          text: `Downloaded ${result.fileName} (${formatBytes(result.byteSize)}).`,
        });
      } else if (result.status === 'cancelled') {
        setStatusMessage({
          tone: 'info',
          text: 'Backup cancelled. Last backup date was not changed.',
        });
      } else if (result.status === 'ready_to_share') {
        setPendingShareFile(result.file);
        setStatusMessage({
          tone: 'info',
          text: `Backup is ready (${formatBytes(result.byteSize)}). Tap "Save backup file" below to open the Share Sheet.`,
        });
      }
      await refreshStats();
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Backup failed. Please try again.',
      });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleSharePreparedFile = async () => {
    if (!pendingShareFile) return;
    setBusy(true);
    try {
      const result = await shareOrDownloadBackupFile(pendingShareFile);
      if (result.status === 'shared' || result.status === 'downloaded') {
        setPendingShareFile(null);
        setStatusMessage({
          tone: 'success',
          text: `Backup saved (${formatBytes(result.byteSize)}).`,
        });
      } else if (result.status === 'cancelled') {
        setStatusMessage({
          tone: 'info',
          text: 'Share cancelled. You can tap "Save backup file" again.',
        });
      }
      await refreshStats();
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not share backup file.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePickRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setStatusMessage(null);
    try {
      const [inspection, hasData] = await Promise.all([
        inspectBackupFile(file),
        hasExistingDataToProtect(),
      ]);
      setHasCurrentData(hasData);
      setPendingRestore({ file, inspection });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not read that backup file.',
      });
    } finally {
      setBusy(false);
    }
  };

  const executeRestore = async (file: File, skipSafetySnapshot: boolean) => {
    setBusy(true);
    setStatusMessage(null);
    setProgress({
      phase: skipSafetySnapshot ? 'restoring' : 'safety',
      label: skipSafetySnapshot
        ? 'Reading backup archive…'
        : 'Preparing restore…',
      percent: 5,
    });

    try {
      const { manifest, savedSafetySnapshot } = await restoreFromBackupFile(file, {
        skipSafetySnapshot,
        onProgress: (p) => setProgress(p),
      });
      await refreshStats();
      const summary = `Restored ${manifest.counts.folders} folder${manifest.counts.folders === 1 ? '' : 's'} and ${manifest.counts.notes} note${manifest.counts.notes === 1 ? '' : 's'}.`;
      onRestored(summary, savedSafetySnapshot);
      onClose();
    } catch (err) {
      if (err instanceof SafetySnapshotError) {
        setSafetyFailurePrompt({ file, reason: err.message });
      } else {
        setStatusMessage({
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Restore failed. Your existing notes were not changed.',
        });
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    const { file } = pendingRestore;
    setPendingRestore(null);
    await executeRestore(file, false);
  };

  const handleContinueWithoutSafetyBackup = async () => {
    if (!safetyFailurePrompt) return;
    const { file } = safetyFailurePrompt;
    setSafetyFailurePrompt(null);
    await executeRestore(file, true);
  };

  const handleConfirmUndoRestore = async () => {
    setConfirmUndoOpen(false);
    setBusy(true);
    setStatusMessage(null);
    setProgress({
      phase: 'restoring',
      label: 'Restoring your previous notes…',
      percent: 20,
    });

    try {
      const manifest = await undoLastRestore((p) => setProgress(p));
      await refreshStats();
      const summary = `Restored previous state (${manifest.counts.folders} folder${manifest.counts.folders === 1 ? '' : 's'}, ${manifest.counts.notes} note${manifest.counts.notes === 1 ? '' : 's'}).`;
      onRestored(summary, false);
      onClose();
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not undo restore.',
      });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <>
      <dialog
        ref={dialogRef}
        className="sn-dialog"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) onClose();
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current && !busy) {
            onClose();
          }
        }}
      >
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Settings &amp; Backup
            </h2>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              aria-label="Close settings"
              className="min-h-11 min-w-11 -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="overflow-y-auto p-6 space-y-6">
            {/* Share, Email & AI Settings */}
            <section className="space-y-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Sparkles className="w-3.5 h-3.5" />
                Email &amp; Send to AI
              </h3>

              {/* Email address for "Email to me" */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <label
                  htmlFor="settings-user-email"
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  My email address (for &ldquo;Email to me&rdquo;)
                </label>
                <input
                  id="settings-user-email"
                  type="email"
                  value={emailDraft}
                  onChange={(e) => setEmailDraft(e.target.value)}
                  onBlur={commitEmail}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  placeholder="you@example.com"
                  className="w-full min-h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Opens a prefilled plain-text draft in your mail app. To attach a PDF,
                  use the toolbar Share button instead.
                </p>
              </div>

              {/* AI Prompt Presets */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    AI Prompt Presets
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void resetPresets()}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline underline-offset-2"
                    >
                      Reset defaults
                    </button>
                    <button
                      type="button"
                      onClick={startNewPreset}
                      className="inline-flex items-center gap-1 min-h-8 px-2.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-500/12 hover:bg-blue-500/20"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {editingPresetId && (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-800 p-3 space-y-2.5">
                    <input
                      type="text"
                      value={presetNameDraft}
                      onChange={(e) => setPresetNameDraft(e.target.value)}
                      placeholder="Preset name (e.g. Executive summary)"
                      className="w-full min-h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <textarea
                      rows={3}
                      value={presetPromptDraft}
                      onChange={(e) => setPresetPromptDraft(e.target.value)}
                      placeholder="Prompt instructions pasted above your note…"
                      className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingPresetId(null)}
                        className="min-h-8 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!presetNameDraft.trim() || !presetPromptDraft.trim()}
                        onClick={() => void savePreset()}
                        className="min-h-8 px-3 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40"
                      >
                        Save preset
                      </button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {aiPromptPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="py-2 first:pt-0 last:pb-0 flex items-start gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {preset.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {preset.prompt}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => startEditPreset(preset)}
                        aria-label={`Edit ${preset.name}`}
                        className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePreset(preset.id)}
                        aria-label={`Delete ${preset.name}`}
                        className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* AI Destinations (including custom project URLs) */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    AI Destinations &amp; Projects
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void resetDests()}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline underline-offset-2"
                    >
                      Reset defaults
                    </button>
                    <button
                      type="button"
                      onClick={startNewDest}
                      className="inline-flex items-center gap-1 min-h-8 px-2.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-500/12 hover:bg-blue-500/20"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {editingDestId && (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-800 p-3 space-y-2.5">
                    <input
                      type="text"
                      value={destNameDraft}
                      onChange={(e) => setDestNameDraft(e.target.value)}
                      placeholder="Name (e.g. MRI Operations (Claude Project))"
                      className="w-full min-h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="url"
                      value={destUrlDraft}
                      onChange={(e) => {
                        setDestUrlDraft(e.target.value);
                        setDestError(null);
                      }}
                      placeholder="https://claude.ai/project/..."
                      className="w-full min-h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {destError && (
                      <p className="text-[11px] text-red-600 dark:text-red-400">
                        {destError}
                      </p>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDestId(null);
                          setDestError(null);
                        }}
                        className="min-h-8 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!destNameDraft.trim() || !destUrlDraft.trim()}
                        onClick={() => void saveDest()}
                        className="min-h-8 px-3 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40"
                      >
                        Save destination
                      </button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {aiDestinations.map((dest) => (
                    <div
                      key={dest.id}
                      className="py-2 first:pt-0 last:pb-0 flex items-center gap-2"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {dest.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">
                          {dest.url}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => startEditDest(dest)}
                        aria-label={`Edit ${dest.name}`}
                        className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteDest(dest.id)}
                        aria-label={`Delete ${dest.name}`}
                        className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Backup & Restore section */}
            <section className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Backup &amp; Restore
              </h3>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Last backup</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatLastBackupLabel(lastBackupAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">
                    Estimated backup size
                  </span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {estimate ? formatBytes(estimate.estimatedBytes) : 'Calculating…'}
                  </span>
                </div>
                {estimate && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/80 dark:border-slate-800">
                    {estimate.folderCount}{' '}
                    {estimate.folderCount === 1 ? 'folder' : 'folders'} ·{' '}
                    {estimate.noteCount}{' '}
                    {estimate.noteCount === 1 ? 'note' : 'notes'}
                    {estimate.actionItemCount > 0
                      ? ` · ${estimate.actionItemCount} action ${estimate.actionItemCount === 1 ? 'item' : 'items'}`
                      : ''}
                    {estimate.assetCount > 0
                      ? ` · ${estimate.assetCount} attached ${estimate.assetCount === 1 ? 'file' : 'files'}`
                      : ''}
                  </p>
                )}
              </div>

              {progress && (
                <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium text-blue-800 dark:text-blue-200">
                    <span>{progress.label}</span>
                    <span className="tabular-nums">{progress.percent}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-150"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {statusMessage && (
                <div
                  className={`rounded-xl p-3.5 text-sm ${
                    statusMessage.tone === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                      : statusMessage.tone === 'error'
                        ? 'bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {statusMessage.text}
                </div>
              )}

              <div className="space-y-2.5">
                {pendingShareFile ? (
                  <button
                    type="button"
                    onClick={handleSharePreparedFile}
                    disabled={busy}
                    className="w-full min-h-12 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Share className="w-4 h-4" />
                    Save backup file ({formatBytes(pendingShareFile.size)})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleBackup}
                    disabled={busy}
                    className="w-full min-h-12 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    Back up everything
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                  className="w-full min-h-12 px-4 rounded-xl text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  Restore from backup
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.studynotes,application/zip,application/octet-stream"
                  onChange={handlePickRestoreFile}
                  className="hidden"
                />

                {safetyAvailable && (
                  <button
                    type="button"
                    onClick={() => setConfirmUndoOpen(true)}
                    disabled={busy}
                    className="w-full min-h-12 px-4 rounded-xl text-sm font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 hover:bg-amber-100 dark:hover:bg-amber-950/70 flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      Undo last restore
                      {preRestoreBackupAt
                        ? ` (${dateTimeFormatter.format(preRestoreBackupAt)})`
                        : ''}
                    </span>
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Saves one <code className="font-mono">.studynotes.zip</code> file
                including all notes, folders, action items, email address, AI presets,
                and project destinations.
              </p>
            </section>

            {/* Keyboard shortcuts reference for Mac */}
            <section className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Keyboard className="w-3.5 h-3.5" />
                Mac Keyboard Shortcuts
              </h3>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800/80 text-xs">
                {SHORTCUTS.map((row) => (
                  <div
                    key={row.keys}
                    className="flex items-center justify-between gap-3 px-3.5 py-2"
                  >
                    <span className="text-slate-600 dark:text-slate-300">
                      {row.label}
                    </span>
                    <kbd className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200 shrink-0">
                      {row.keys}
                    </kbd>
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                App shortcuts use <strong>Control + Option (⌃⌥)</strong> so Safari and
                Chrome never intercept them. You can also type{' '}
                <code className="font-mono"># </code>,{' '}
                <code className="font-mono">- </code>,{' '}
                <code className="font-mono">1. </code>, or{' '}
                <code className="font-mono">[] </code> directly in a note.
              </p>
            </section>

            {/* Storage & Offline status section */}
            <section className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Device Storage &amp; Offline Status
              </h3>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    {isOnline ? (
                      <Wifi className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-amber-500" />
                    )}
                    Network
                  </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {isOnline ? 'Online (offline copy ready)' : 'Offline mode'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    <ShieldCheck className="w-4 h-4 text-blue-500" />
                    Storage protection
                  </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                    {storageStatus?.persisted ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        Persistent
                      </>
                    ) : (
                      'Standard'
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    <HardDrive className="w-4 h-4 text-slate-400" />
                    On-device usage
                  </span>
                  <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {storageStatus
                      ? formatBytes(storageStatus.usageBytes)
                      : 'Calculating…'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/80 dark:border-slate-800">
                  <span>
                    StudyNotes v{APP_VERSION} ·{' '}
                    {storageStatus?.storageBackend === 'opfs'
                      ? 'OPFS storage'
                      : storageStatus?.storageBackend === 'indexeddb'
                        ? 'IndexedDB storage'
                        : 'Checking storage…'}
                  </span>
                  <span>All data stays on this device</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </dialog>

      {/* Confirmation modal before replacing device data from a backup */}
      <ConfirmDialog
        open={pendingRestore !== null}
        title="Restore from backup?"
        tone="primary"
        confirmLabel={hasCurrentData ? 'Replace & Restore' : 'Restore Backup'}
        description={
          pendingRestore && (
            <div className="space-y-2.5">
              <p>
                Backup from{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {dateTimeFormatter.format(pendingRestore.inspection.manifest.exportedAt)}
                </strong>{' '}
                ({formatBytes(pendingRestore.inspection.fileSize)}):
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>
                  {pendingRestore.inspection.manifest.counts.folders}{' '}
                  {pendingRestore.inspection.manifest.counts.folders === 1
                    ? 'folder'
                    : 'folders'}
                </li>
                <li>
                  {pendingRestore.inspection.manifest.counts.notes}{' '}
                  {pendingRestore.inspection.manifest.counts.notes === 1
                    ? 'note'
                    : 'notes'}
                </li>
                {(pendingRestore.inspection.manifest.counts.actionItems ?? 0) > 0 && (
                  <li>
                    {pendingRestore.inspection.manifest.counts.actionItems} action{' '}
                    {pendingRestore.inspection.manifest.counts.actionItems === 1
                      ? 'item'
                      : 'items'}
                  </li>
                )}
              </ul>
              <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                {hasCurrentData
                  ? 'This will replace the notes currently on this device. A safety backup of your current notes will be saved automatically first so you can undo the restore if needed.'
                  : 'StudyNotes is currently empty, so this backup will be restored directly.'}
              </p>
            </div>
          )
        }
        onConfirm={() => void handleConfirmRestore()}
        onClose={() => setPendingRestore(null)}
      />

      {/* Fallback prompt if saving the automatic pre-restore safety snapshot fails */}
      <ConfirmDialog
        open={safetyFailurePrompt !== null}
        title="Safety backup could not be saved"
        tone="danger"
        confirmLabel="Continue Restore Anyway"
        description={
          safetyFailurePrompt && (
            <div className="space-y-2.5">
              <p>
                StudyNotes could not save an automatic safety backup of your current
                notes before restoring:
              </p>
              <p className="rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300">
                {safetyFailurePrompt.reason}
              </p>
              <p>
                Your existing notes have <strong>not</strong> been changed. You can
                cancel now, or continue restoring without an automatic undo snapshot.
              </p>
            </div>
          )
        }
        onConfirm={() => void handleContinueWithoutSafetyBackup()}
        onClose={() => setSafetyFailurePrompt(null)}
      />

      {/* Confirmation modal before rolling back to the pre-restore safety snapshot */}
      <ConfirmDialog
        open={confirmUndoOpen}
        title="Undo last restore?"
        confirmLabel="Restore Previous Notes"
        description={
          <p>
            This will switch back to the automatic safety backup saved right before
            your last restore
            {preRestoreBackupAt
              ? ` (${dateTimeFormatter.format(preRestoreBackupAt)})`
              : ''}
            .
          </p>
        }
        onConfirm={() => void handleConfirmUndoRestore()}
        onClose={() => setConfirmUndoOpen(false)}
      />
    </>
  );
}
