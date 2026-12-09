/**
 * Delivery helpers for sharing files, downloading exports, copying to clipboard,
 * building AI destination URLs (with optional short-payload `?q=` prefill), and
 * constructing `mailto:` links cleanly on Mac & iPad.
 */

export const MAX_PREFILL_URL_PAYLOAD_CHARS = 1500;
export const MAX_MAILTO_BODY_ENCODED_CHARS = 1800;

export type FileDeliveryResult =
  | { status: 'shared'; fileName: string }
  | { status: 'downloaded'; fileName: string }
  | { status: 'cancelled' }
  | { status: 'ready_to_share'; file: File; fileName: string };

/**
 * Shares a File via the native iOS/macOS Share Sheet when supported & requested,
 * or falls back cleanly to a browser file download.
 */
export async function deliverFile(
  file: File,
  options: { preferShareSheet?: boolean } = {}
): Promise<FileDeliveryResult> {
  const preferShareSheet = options.preferShareSheet ?? true;

  const canShareFiles =
    preferShareSheet &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] });

  if (canShareFiles) {
    try {
      // Pass only `files` to avoid iOS Safari's known files+title quirk
      await navigator.share({ files: [file] });
      return { status: 'shared', fileName: file.name };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'cancelled' };
      }
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        // Gesture window expired while lazy-loading pdf-lib / building PDF;
        // let the UI offer an immediate 1-tap Share button.
        return { status: 'ready_to_share', file, fileName: file.name };
      }
      throw err;
    }
  }

  triggerDownload(file);
  return { status: 'downloaded', fileName: file.name };
}

/** Triggers a standard browser download for any File/Blob. */
export function triggerDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Copies text to clipboard using the Clipboard API with a synchronous fallback
 * (`execCommand('copy')`) for Safari contexts where async clipboard writes are strict.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Combines an optional AI prompt preset with the note's Markdown cleanly. */
export function buildAiPayload(
  presetPrompt: string | null,
  noteMarkdown: string
): string {
  const trimmedPrompt = (presetPrompt ?? '').trim();
  const trimmedNote = noteMarkdown.trim();
  if (!trimmedPrompt) return trimmedNote;
  return `${trimmedPrompt}\n\n---\n\n${trimmedNote}`;
}

/**
 * Builds the target URL for an AI destination.
 * For short payloads (< 1,500 chars), appends `?q=<payload>` on Claude (`/new`)
 * and ChatGPT (`chatgpt.com/`) where prefilled prompt URLs are supported; for
 * longer payloads or custom project URLs, opens the base destination URL and
 * relies on the clipboard copy.
 */
export function buildAiDestinationUrl(
  destinationUrl: string,
  payload: string
): { url: string; prefilled: boolean } {
  const trimmedUrl = destinationUrl.trim();
  if (payload.length === 0 || payload.length >= MAX_PREFILL_URL_PAYLOAD_CHARS) {
    return { url: trimmedUrl, prefilled: false };
  }

  try {
    const parsed = new URL(trimmedUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, '');

    const supportsQueryPrefill =
      (host === 'claude.ai' && path === '/new') ||
      ((host === 'chatgpt.com' || host === 'chat.openai.com') && path === '');

    if (supportsQueryPrefill) {
      parsed.searchParams.set('q', payload);
      return { url: parsed.toString(), prefilled: true };
    }
  } catch {
    // Return raw URL if parsing fails
  }

  return { url: trimmedUrl, prefilled: false };
}

/**
 * Builds a clean `mailto:` URL using `encodeURIComponent` (preserving `%20`
 * spaces rather than `+` for Apple Mail compatibility) and caps overly long
 * bodies so mail clients never silently refuse to open the draft.
 */
export function buildMailtoDraft(params: {
  to: string;
  subject: string;
  body: string;
}): { href: string; truncated: boolean } {
  const to = params.to.trim();
  const encodedSubject = encodeURIComponent(params.subject || 'StudyNotes');
  const fullEncodedBody = encodeURIComponent(params.body);

  if (fullEncodedBody.length <= MAX_MAILTO_BODY_ENCODED_CHARS) {
    return {
      href: `mailto:${encodeURIComponent(to)}?subject=${encodedSubject}&body=${fullEncodedBody}`,
      truncated: false,
    };
  }

  // Trim safely to fit well within Safari/Mail URL limits and tell the user the full text was copied
  const notice =
    '\n\n[Note truncated for email draft limit — the full note has been copied to your clipboard so you can paste it here.]';
  const budget = Math.max(200, MAX_MAILTO_BODY_ENCODED_CHARS - encodeURIComponent(notice).length);

  let snippet = params.body.slice(0, 1200);
  while (snippet.length > 0 && encodeURIComponent(snippet).length > budget) {
    snippet = snippet.slice(0, Math.floor(snippet.length * 0.85));
  }

  const encodedBody = encodeURIComponent(`${snippet.trimEnd()}${notice}`);
  return {
    href: `mailto:${encodeURIComponent(to)}?subject=${encodedSubject}&body=${encodedBody}`,
    truncated: true,
  };
}
