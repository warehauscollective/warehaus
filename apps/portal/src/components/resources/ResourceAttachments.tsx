'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { PORTAL_RESOURCE_URL_MAX } from '@convex/_lib/portalResources';
import { Icon } from '@/components/ui/Icon';
import { OutlineButton } from '@/components/ui/primitives';
import {
  ATTACHMENT_FILE_MAX_MB,
  attachmentFileError,
  attachmentLabel,
  attachmentLimitMessage,
  attachmentRoomLeft,
  cleanLinkTitle,
  fileTypeLabel,
  formatByteSize,
  isImageMime,
  linkHost,
  moveAttachment,
  normalizeAttachmentUrl,
  orderedAttachments,
  type ResourceAttachmentView,
} from '@/lib/data/resourceAttachments';
import type { ResourceAttachmentOps } from '@/lib/data/resourcesPage';

/**
 * Files and links on a Portal resource (Figma: Organism/Resource editor, Files
 * and links block; Organism/Resource detail, Files & links section).
 *
 * - `ResourceAttachmentList`: read-only rows. Files download, links open in a
 *   new tab. Staff and clients see the same rows.
 * - `ResourceAttachmentsEditor`: staff only. Drop or pick files (with
 *   progress and errors), add a link (validated), reorder and remove. On a
 *   saved resource every change writes at once. On a new resource the files
 *   and links wait, and the sheet calls `flush` with the new id after create.
 */

/** Secondary meta line for a saved row: "PDF · 2.4 MB" or "figma.com". */
export function attachmentMeta(item: ResourceAttachmentView): string {
  if (item.kind === 'link') return linkHost(item.url) ?? 'Link';
  return [fileTypeLabel(item.filename, item.mimeType), formatByteSize(item.byteSize)].filter(Boolean).join(' · ');
}

/**
 * The row's leading tile: the file or link icon, or the image itself for an
 * image file (Figma DropZone State=image: cover, radius 10 at 36).
 */
export function RowIcon({ kind, thumb, size = 40 }: { kind: 'file' | 'link'; thumb?: string | null; size?: number }) {
  const radius = size <= 36 ? 10 : 12;
  if (thumb) {
    return (
      <span
        aria-hidden
        data-testid="resource-attachment-thumb"
        className="inline-flex shrink-0 overflow-hidden"
        style={{ width: size, height: size, borderRadius: radius, border: '1px solid var(--border)', background: 'var(--surface-2)' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- object URLs and Convex storage URLs, not optimizable */}
        <img src={thumb} alt="" width={size} height={size} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: radius, border: '1px solid var(--border)', background: 'var(--surface-2)' }}
    >
      <Icon name={kind === 'file' ? 'DocumentText' : 'Link'} color="muted" />
    </span>
  );
}

/** An object URL for a picked image file while it waits or uploads. Revoked on unmount. */
export function usePendingImageUrl(file: File | null | undefined, override?: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const image = Boolean(file && isImageMime(file.type)) && !override;
  useEffect(() => {
    if (!file || !image || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file, image]);
  return override ?? url;
}

/** Leading tile for a file that is not saved yet: the image preview, or the file icon. */
export function PendingFileIcon({ file, thumb, size }: { file: File; thumb?: string | null; size?: number }) {
  const url = usePendingImageUrl(file, thumb);
  return <RowIcon kind="file" thumb={url} size={size} />;
}

/** A saved file's thumbnail: its storage URL when it is an image. */
function savedThumb(item: ResourceAttachmentView): string | null {
  return item.kind === 'file' && item.url && isImageMime(item.mimeType) ? item.url : null;
}

export function ResourceAttachmentList({
  items,
  staff,
  testId = 'resource-attachments',
}: {
  items: readonly ResourceAttachmentView[];
  staff: boolean;
  testId?: string;
}) {
  const rows = orderedAttachments(items);
  if (rows.length === 0) {
    return (
      <div data-testid={`${testId}-empty`} style={{ border: '1px dashed var(--border)', borderRadius: 18, padding: '20px 16px' }}>
        <p style={{ fontSize: 14, fontWeight: 500 }}>No files or links</p>
        <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 6 }}>
          {staff ? 'Use Edit to upload files or add links.' : 'Warehaus has not shared files or links here yet.'}
        </p>
      </div>
    );
  }
  return (
    <ul data-testid={testId} className="flex flex-col gap-3">
      {rows.map((item) => {
        const label = attachmentLabel(item);
        const isFile = item.kind === 'file';
        return (
          <li
            key={item.id}
            data-testid="resource-attachment-row"
            data-kind={item.kind}
            className="flex items-center gap-3"
            style={ROW_STYLE}
          >
            <RowIcon kind={item.kind} thumb={savedThumb(item)} />
            <span className="min-w-0 flex-1">
              <span className="attachment-title block" style={{ fontWeight: 600, fontSize: 14 }}>{label}</span>
              <span className="ds-mono block" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                {attachmentMeta(item)}
              </span>
            </span>
            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                {...(isFile ? { download: item.filename ?? label } : {})}
                data-testid={isFile ? 'resource-attachment-download' : 'resource-attachment-open'}
                aria-label={`${isFile ? 'Download' : 'Open'} ${label}`}
                className="inline-flex shrink-0 items-center gap-2"
                style={ROW_ACTION_STYLE}
              >
                <Icon name={isFile ? 'ArrowDown2' : 'ExportSquare'} size="sm" />
                <span className="attachment-action-label">{isFile ? 'Download' : 'Open'}</span>
              </a>
            ) : (
              <span className="ds-mono shrink-0" style={{ fontSize: 12, color: 'var(--muted)' }}>Unavailable</span>
            )}
          </li>
        );
      })}
      <style>{ATTACHMENT_CSS}</style>
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

type PendingStatus = 'waiting' | 'uploading' | 'done' | 'error';

type Pending =
  | { key: string; kind: 'file'; file: File; status: PendingStatus; progress: number; error: string | null }
  | { key: string; kind: 'link'; url: string; title?: string; status: PendingStatus; progress: number; error: string | null };

export type ResourceAttachmentsEditorHandle = {
  /** New resources: send every waiting file and link in order. Resolves true when all saved. */
  flush: (resourceId: string) => Promise<boolean>;
  /** Files or links are still uploading. */
  busy: () => boolean;
  /** Files or links wait for a resource id. */
  hasWaiting: () => boolean;
};

export const ResourceAttachmentsEditor = forwardRef<
  ResourceAttachmentsEditorHandle,
  {
    /** Null on a new resource: additions wait until `flush`. */
    resourceId: string | null;
    saved: readonly ResourceAttachmentView[];
    ops: ResourceAttachmentOps;
    disabled?: boolean;
    narrow?: boolean;
    onBusyChange?: (busy: boolean) => void;
  }
>(function ResourceAttachmentsEditor({ resourceId, saved, ops, disabled, narrow, onBusyChange }, ref) {
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const pendingRef = useRef<Pending[]>([]);
  const aborts = useRef(new Map<string, AbortController>());
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const nextKey = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);

  const rows = orderedAttachments(saved);
  // While a reorder is in flight, show the requested order.
  const shown = order
    ? order.map((id) => rows.find((row) => row.id === id)).filter((row): row is ResourceAttachmentView => Boolean(row))
    : rows;
  const savedKey = rows.map((row) => `${row.id}:${row.sortOrder}`).join(',');
  useEffect(() => setOrder(null), [savedKey]);

  const update = useCallback((next: Pending[] | ((current: Pending[]) => Pending[])) => {
    const value = typeof next === 'function' ? next(pendingRef.current) : next;
    pendingRef.current = value;
    setPending(value);
  }, []);
  const patch = useCallback(
    (key: string, change: Partial<Pending>) =>
      update((current) => current.map((item) => (item.key === key ? ({ ...item, ...change } as Pending) : item))),
    [update],
  );
  const drop = useCallback((key: string) => update((current) => current.filter((item) => item.key !== key)), [update]);

  const uploading = pending.some((item) => item.status === 'uploading');
  useEffect(() => onBusyChange?.(uploading), [uploading, onBusyChange]);
  useEffect(() => {
    const map = aborts.current;
    return () => map.forEach((controller) => controller.abort());
  }, []);

  /** Send one pending item. Live mode drops it on success; the saved list shows it. */
  const run = useCallback(
    async (key: string, targetId: string, keepDone: boolean): Promise<boolean> => {
      const item = pendingRef.current.find((entry) => entry.key === key);
      if (!item || item.status === 'done') return true;
      patch(key, { status: 'uploading', progress: 0, error: null });
      try {
        if (item.kind === 'file') {
          const controller = new AbortController();
          aborts.current.set(key, controller);
          await ops.uploadFile(targetId, item.file, (progress) => patch(key, { progress }), controller.signal);
        } else {
          await ops.addLink(targetId, item.url, item.title);
        }
        if (keepDone) patch(key, { status: 'done', progress: 1 });
        else drop(key);
        return true;
      } catch (err) {
        if (!pendingRef.current.some((entry) => entry.key === key)) return false; // cancelled and removed
        patch(key, {
          status: 'error',
          error: userFacingErrorMessage(err, item.kind === 'file' ? 'Upload failed. Try again.' : 'Could not add the link'),
        });
        return false;
      } finally {
        aborts.current.delete(key);
      }
    },
    [ops, patch, drop],
  );

  /** Live mode: one at a time, in the order added, so the saved order matches. */
  const enqueue = useCallback(
    (key: string) => {
      if (!resourceId) return;
      const target = resourceId;
      chain.current = chain.current.then(() => run(key, target, false));
    },
    [resourceId, run],
  );

  useImperativeHandle(
    ref,
    () => ({
      flush: async (targetId) => {
        let ok = true;
        for (const item of [...pendingRef.current]) {
          if (item.status === 'done') continue;
          // eslint-disable-next-line no-await-in-loop -- sequential keeps the order staff chose
          ok = (await run(item.key, targetId, true)) && ok;
        }
        return ok;
      },
      busy: () => pendingRef.current.some((item) => item.status === 'uploading'),
      hasWaiting: () => pendingRef.current.some((item) => item.status === 'waiting' || item.status === 'error'),
    }),
    [run],
  );

  const activePending = pending.filter((item) => item.status !== 'done').length;
  const room = attachmentRoomLeft(saved.length, activePending);
  const locked = Boolean(disabled);

  const add = (entries: Pending[]) => {
    if (!entries.length) return;
    update((current) => [...current, ...entries]);
    if (resourceId) for (const entry of entries) if (entry.status === 'waiting') enqueue(entry.key);
  };

  const addFiles = (list: FileList | File[] | null) => {
    if (!list || locked) return;
    const files = Array.from(list);
    if (!files.length) return;
    setError(null);
    let left = room;
    const entries: Pending[] = [];
    for (const file of files) {
      const key = `p${nextKey.current++}`;
      const problem = attachmentFileError(file);
      if (problem) {
        entries.push({ key, kind: 'file', file, status: 'error', progress: 0, error: problem });
        continue;
      }
      if (left <= 0) {
        setError(attachmentLimitMessage());
        break;
      }
      left -= 1;
      entries.push({ key, kind: 'file', file, status: 'waiting', progress: 0, error: null });
    }
    add(entries);
  };

  const submitLink = () => {
    if (locked) return;
    const url = normalizeAttachmentUrl(linkUrl);
    if (!url) {
      setLinkError('Enter a web address that starts with http:// or https://');
      return;
    }
    if (room <= 0) {
      setLinkError(attachmentLimitMessage());
      return;
    }
    setLinkError(null);
    add([
      { key: `p${nextKey.current++}`, kind: 'link', url, title: cleanLinkTitle(linkTitle), status: 'waiting', progress: 0, error: null },
    ]);
    setLinkUrl('');
    setLinkTitle('');
  };

  const onLinkKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // The sheet's form must not submit from the link fields.
    if (event.key === 'Enter') {
      event.preventDefault();
      submitLink();
    }
  };

  const cancelPending = (key: string) => {
    aborts.current.get(key)?.abort();
    drop(key);
  };

  const retryPending = (key: string) => {
    const item = pendingRef.current.find((entry) => entry.key === key);
    if (!item || (item.kind === 'file' && attachmentFileError(item.file))) return;
    patch(key, { status: 'waiting', error: null, progress: 0 });
    if (resourceId) enqueue(key);
  };

  const movePending = (index: number, delta: -1 | 1) => {
    const next = moveAttachment(pendingRef.current.map((item) => item.key), index, delta);
    if (!next) return;
    update(next.map((key) => pendingRef.current.find((item) => item.key === key)!));
  };

  const moveSaved = async (index: number, delta: -1 | 1) => {
    if (!resourceId || locked) return;
    const next = moveAttachment(shown.map((row) => row.id), index, delta);
    if (!next) return;
    setOrder(next);
    setRowBusy(shown[index]!.id);
    setError(null);
    try {
      await ops.reorder(resourceId, next);
    } catch (err) {
      setOrder(null);
      setError(userFacingErrorMessage(err, 'Could not change the order'));
    } finally {
      setRowBusy(null);
    }
  };

  const removeSaved = async (id: string) => {
    if (locked) return;
    setConfirmRemove(null);
    setRowBusy(id);
    setError(null);
    try {
      await ops.remove(id);
    } catch (err) {
      setError(userFacingErrorMessage(err, 'Could not remove it'));
    } finally {
      setRowBusy(null);
    }
  };

  const onDragOver = (event: DragEvent) => {
    if (locked || !Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const empty = shown.length === 0 && pending.length === 0;

  return (
    <div className="flex flex-col gap-3" data-testid="resource-attachments-editor">
      <div
        data-testid="resource-attachments-drop"
        data-dragging={dragging || undefined}
        onDragOver={onDragOver}
        onDragEnter={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
        className="flex items-center gap-4"
        style={{
          flexWrap: narrow ? 'wrap' : 'nowrap',
          border: `1px dashed ${dragging ? 'var(--fg)' : 'var(--border)'}`,
          borderRadius: 18,
          padding: '20px',
          background: dragging ? 'var(--surface-2)' : 'transparent',
          opacity: locked ? 0.55 : 1,
        }}
      >
        <Icon name="Cloud" color="muted" className="shrink-0" />
        <span className="min-w-0" style={{ flex: '1 1 200px' }}>
          <span className="block" style={{ fontSize: 14, fontWeight: 500, lineHeight: '20px' }}>
            {dragging ? 'Drop to upload' : 'Drop files here'}
          </span>
          <span className="ds-mono mt-1 block" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
            Up to {ATTACHMENT_FILE_MAX_MB} MB each{resourceId ? '' : ' · uploads when you save'}
          </span>
        </span>
        <OutlineButton
          onClick={() => fileInput.current?.click()}
          disabled={locked || room <= 0}
          testId="resource-attachments-choose"
        >
          Choose files
        </OutlineButton>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          data-testid="resource-attachments-input"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className={narrow ? 'flex flex-col gap-2' : 'flex items-start gap-2'}>
          <input
            id={`${ids}-url`}
            data-testid="resource-attachments-link-url"
            type="url"
            inputMode="url"
            aria-label="Link URL"
            placeholder="https://"
            value={linkUrl}
            maxLength={PORTAL_RESOURCE_URL_MAX}
            disabled={locked}
            aria-invalid={linkError ? true : undefined}
            aria-describedby={linkError ? `${ids}-link-error` : undefined}
            onChange={(event) => {
              setLinkUrl(event.target.value);
              if (linkError) setLinkError(null);
            }}
            onKeyDown={onLinkKey}
            style={{ ...FIELD_STYLE, flex: '2 1 auto' }}
          />
          <input
            data-testid="resource-attachments-link-title"
            aria-label="Link title (optional)"
            placeholder="Title (optional)"
            value={linkTitle}
            maxLength={200}
            disabled={locked}
            onChange={(event) => setLinkTitle(event.target.value)}
            onKeyDown={onLinkKey}
            style={{ ...FIELD_STYLE, flex: '1 1 auto' }}
          />
          <OutlineButton
            onClick={submitLink}
            disabled={locked || !linkUrl.trim()}
            testId="resource-attachments-add-link"
            nowrap={!narrow}
          >
            <Icon name="Link" size="sm" /> <span style={{ marginLeft: 6 }}>Add link</span>
          </OutlineButton>
        </div>
        {linkError ? (
          <p id={`${ids}-link-error`} role="alert" data-testid="resource-attachments-link-error" style={ERROR_STYLE}>
            {linkError}
          </p>
        ) : null}
      </div>

      {error ? (
        <p role="alert" data-testid="resource-attachments-error" style={ERROR_STYLE}>
          {error}
        </p>
      ) : null}

      {empty ? null : (
        <ul className="flex flex-col gap-2" data-testid="resource-attachments-rows" aria-label="Files and links">
          {shown.map((item, index) => {
            const label = attachmentLabel(item);
            const busy = rowBusy === item.id;
            const confirming = confirmRemove === item.id;
            return (
              <li key={item.id} data-testid="resource-attachment-row" data-kind={item.kind} className="flex items-center gap-3" style={{ ...ROW_STYLE, opacity: busy ? 0.6 : 1 }}>
                <RowIcon kind={item.kind} thumb={savedThumb(item)} />
                <span className="min-w-0 flex-1">
                  <span className="attachment-title block" style={{ fontWeight: 600, fontSize: 14 }}>{label}</span>
                  <span className="ds-mono block" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{attachmentMeta(item)}</span>
                </span>
                {confirming ? (
                  <span className="flex shrink-0 items-center gap-2">
                    <button type="button" data-testid="resource-attachment-remove-confirm" onClick={() => void removeSaved(item.id)} style={{ ...ICON_BUTTON, width: 'auto', padding: '0 12px', color: 'var(--danger-text)' }}>
                      Remove
                    </button>
                    <button type="button" onClick={() => setConfirmRemove(null)} style={{ ...ICON_BUTTON, width: 'auto', padding: '0 12px' }}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Move ${label} up`}
                      data-testid="resource-attachment-up"
                      disabled={locked || busy || index === 0 || rowBusy != null}
                      onClick={() => void moveSaved(index, -1)}
                      style={ICON_BUTTON}
                    >
                      <Icon name="ArrowUp2" size="sm" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${label} down`}
                      data-testid="resource-attachment-down"
                      disabled={locked || busy || index === shown.length - 1 || rowBusy != null}
                      onClick={() => void moveSaved(index, 1)}
                      style={ICON_BUTTON}
                    >
                      <Icon name="ArrowDown2" size="sm" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${label}`}
                      data-testid="resource-attachment-remove"
                      disabled={locked || busy}
                      onClick={() => setConfirmRemove(item.id)}
                      style={ICON_BUTTON}
                    >
                      <Icon name="X" size="sm" />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
          {pending.map((item, index) => {
            const label = item.kind === 'file' ? item.file.name : item.title ?? linkHost(item.url) ?? item.url;
            const meta =
              item.status === 'error'
                ? item.error
                : item.status === 'uploading'
                  ? item.kind === 'file'
                    ? `Uploading · ${Math.round(item.progress * 100)}%`
                    : 'Adding…'
                  : item.status === 'done'
                    ? 'Added'
                    : resourceId
                      ? 'Waiting…'
                      : item.kind === 'file'
                        ? `${formatByteSize(item.file.size) ?? ''} · uploads when you save`
                        : `${linkHost(item.url) ?? 'Link'} · adds when you save`;
            const canRetry = item.status === 'error' && !(item.kind === 'file' && attachmentFileError(item.file));
            return (
              <li
                key={item.key}
                data-testid="resource-attachment-pending"
                data-status={item.status}
                className="flex flex-col gap-2"
                style={{ ...ROW_STYLE, borderColor: item.status === 'error' ? 'var(--danger)' : 'var(--border)' }}
              >
                <span className="flex items-center gap-3">
                  {item.kind === 'file' ? <PendingFileIcon file={item.file} /> : <RowIcon kind="link" />}
                  <span className="min-w-0 flex-1">
                    <span className="attachment-title block" style={{ fontWeight: 600, fontSize: 14 }}>{label}</span>
                    <span
                      className="ds-mono block"
                      role={item.status === 'error' ? 'alert' : undefined}
                      style={{ fontSize: 12, marginTop: 2, color: item.status === 'error' ? 'var(--danger-text)' : 'var(--muted)' }}
                    >
                      {meta}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {!resourceId && item.status === 'waiting' ? (
                      <>
                        <button type="button" aria-label={`Move ${label} up`} disabled={locked || index === 0} onClick={() => movePending(index, -1)} style={ICON_BUTTON}>
                          <Icon name="ArrowUp2" size="sm" />
                        </button>
                        <button type="button" aria-label={`Move ${label} down`} disabled={locked || index === pending.length - 1} onClick={() => movePending(index, 1)} style={ICON_BUTTON}>
                          <Icon name="ArrowDown2" size="sm" />
                        </button>
                      </>
                    ) : null}
                    {canRetry ? (
                      <button type="button" data-testid="resource-attachment-retry" disabled={locked} onClick={() => retryPending(item.key)} style={{ ...ICON_BUTTON, width: 'auto', padding: '0 12px' }}>
                        Retry
                      </button>
                    ) : null}
                    {item.status !== 'done' ? (
                      <button
                        type="button"
                        aria-label={item.status === 'uploading' ? `Cancel ${label}` : `Remove ${label}`}
                        data-testid="resource-attachment-cancel"
                        disabled={locked && item.status !== 'uploading'}
                        onClick={() => cancelPending(item.key)}
                        style={ICON_BUTTON}
                      >
                        <Icon name="X" size="sm" />
                      </button>
                    ) : (
                      <Icon name="TickCircle" color="muted" size="sm" />
                    )}
                  </span>
                </span>
                {item.status === 'uploading' && item.kind === 'file' ? (
                  <span
                    role="progressbar"
                    aria-label={`Uploading ${label}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(item.progress * 100)}
                    style={{ display: 'block', height: 4, borderRadius: 999, background: 'var(--border)', overflow: 'hidden' }}
                  >
                    <span style={{ display: 'block', height: '100%', width: `${Math.round(item.progress * 100)}%`, background: 'var(--fg)', transition: 'width 120ms linear' }} />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <style>{ATTACHMENT_CSS}</style>
    </div>
  );
});

const ATTACHMENT_CSS = `
  .attachment-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (max-width: 480px) { .attachment-action-label { display: none; } }
`;

const ROW_STYLE: CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--border)',
  borderRadius: 18,
  padding: '12px 14px',
  minWidth: 0,
};

const ROW_ACTION_STYLE: CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 9,
  padding: '10px 14px',
  fontSize: 14,
  fontWeight: 500,
  color: 'var(--fg)',
  textDecoration: 'none',
  minHeight: 40,
};

const ICON_BUTTON: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 36,
  height: 36,
  borderRadius: 9,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--fg)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
};

const ERROR_STYLE: CSSProperties = { fontSize: 13, color: 'var(--danger-text)' };

const FIELD_STYLE: CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  border: '1px solid var(--border)',
  borderRadius: 12,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  padding: '10px 14px',
  minHeight: 44,
};
