/**
 * Files and links on a Portal resource: the pure rules the attachments UI
 * shares with tests. The server checks every one of these again
 * (`convex/portalResources.ts`); these only give staff a fast, clear error.
 */
import {
  PORTAL_RESOURCE_ATTACHMENT_MAX,
  PORTAL_RESOURCE_FILE_MAX_BYTES,
  PORTAL_RESOURCE_LABEL_MAX,
  safeAttachmentUrl,
} from '@convex/_lib/portalResources';

/** One saved file or link, as `getForStaff` and `getForClient` return it. */
export type ResourceAttachmentView = {
  id: string;
  kind: 'file' | 'link';
  title: string | null;
  url: string | null;
  filename: string | null;
  mimeType: string | null;
  byteSize: number | null;
  sortOrder: number;
};

export const ATTACHMENT_FILE_MAX_MB = Math.round(PORTAL_RESOURCE_FILE_MAX_BYTES / (1024 * 1024));

/** Why a picked file cannot be uploaded, or null when it can. */
export function attachmentFileError(file: { size: number }): string | null {
  if (!(file.size > 0)) return 'This file is empty';
  if (file.size > PORTAL_RESOURCE_FILE_MAX_BYTES) return `Files must be ${ATTACHMENT_FILE_MAX_MB} MB or smaller`;
  return null;
}

/** How many more files and links fit, given what is saved and what is on its way. */
export function attachmentRoomLeft(saved: number, pending: number): number {
  return Math.max(0, PORTAL_RESOURCE_ATTACHMENT_MAX - saved - pending);
}

export function attachmentLimitMessage(): string {
  return `A resource can hold up to ${PORTAL_RESOURCE_ATTACHMENT_MAX} files and links`;
}

/**
 * A typed link, normalized to an http(s) URL. A bare domain gets https://.
 * Returns null for anything else (other schemes, no host, too long).
 */
export function normalizeAttachmentUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  const href = safeAttachmentUrl(withScheme);
  if (!href) return null;
  try {
    const host = new URL(href).hostname;
    if (!host || (!host.includes('.') && host !== 'localhost')) return null;
  } catch {
    return null;
  }
  return href;
}

export function cleanLinkTitle(input: string): string | undefined {
  const title = input.trim().replace(/\s+/g, ' ');
  return title ? title.slice(0, PORTAL_RESOURCE_LABEL_MAX) : undefined;
}

/** "2.4 MB", "820 KB", "512 B". */
export function formatByteSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** Short file type label from a filename or MIME type: "PDF", "PNG", "File". */
export function fileTypeLabel(filename: string | null | undefined, mimeType: string | null | undefined): string {
  const ext = filename?.match(/\.([a-z0-9]{1,5})$/i)?.[1];
  if (ext) return ext.toUpperCase();
  const sub = mimeType?.split('/')[1]?.split(/[+;.-]/)[0];
  return sub ? sub.toUpperCase().slice(0, 5) : 'File';
}

/** The host of a link, without www, for the row's subtitle. */
export function linkHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

/** Display name of a saved row. */
export function attachmentLabel(item: Pick<ResourceAttachmentView, 'kind' | 'title' | 'filename' | 'url'>): string {
  return item.title ?? (item.kind === 'file' ? item.filename : linkHost(item.url) ?? item.url) ?? (item.kind === 'file' ? 'File' : 'Link');
}

/** The ids with the one at `index` moved by `delta`, or null when it cannot move. */
export function moveAttachment(ids: readonly string[], index: number, delta: -1 | 1): string[] | null {
  const target = index + delta;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return null;
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}

/** Ids in `sortOrder` order. */
export function orderedAttachments<T extends Pick<ResourceAttachmentView, 'sortOrder'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Send one file to a Convex upload URL, reporting progress from 0 to 1.
 * Resolves to the storage id. Rejects with a short message on failure or abort.
 */
export function uploadToConvexStorage(
  uploadUrl: string,
  file: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl);
    if (file.type) xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error('Upload failed. Try again.'));
        return;
      }
      try {
        const storageId = (JSON.parse(xhr.responseText) as { storageId?: unknown }).storageId;
        if (typeof storageId !== 'string' || !storageId) throw new Error('missing storageId');
        onProgress(1);
        resolve(storageId);
      } catch {
        reject(new Error('Upload failed. Try again.'));
      }
    };
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(file);
  });
}

/** An image file, by MIME type: the row shows a thumbnail instead of the file icon. */
export function isImageMime(mimeType: string | null | undefined): boolean {
  return typeof mimeType === 'string' && /^image\//i.test(mimeType.trim());
}
