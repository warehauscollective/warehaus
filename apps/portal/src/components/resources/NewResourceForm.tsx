'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { useAction, useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { ATTACHMENT_FILE_MAX_MB, attachmentLimitMessage, fileTypeLabel, formatByteSize, uploadToConvexStorage } from '@/lib/data/resourceAttachments';
import { PendingFileIcon } from './ResourceAttachments';
import {
  addNewResourceFiles,
  newResourceExternalId,
  newResourceFieldErrors,
  newResourceFilesFull,
  submitNewResource,
  usableFiles,
  type CreatedResource,
  type NewResourceDeps,
  type NewResourceFieldErrors,
  type NewResourceFile,
} from './newResource';

/**
 * Figma Organism/NewResourceForm (1468:41120) with Molecule/DropZone (1477:54824).
 * `fixed`: opened from Attach resources, the project is the milestone's and shown read-only.
 * `picker`: opened from Add resource on the Resources page, staff choose the project.
 * `orgId` is the project's client when the caller knows it; the server reads it from the project otherwise.
 */
export type NewResourceProject =
  | { kind: 'fixed'; id: string; name: string; orgId?: string }
  | { kind: 'picker'; options: readonly { id: string; name: string; orgId?: string }[]; initialId?: string };

/** Fixture states for the /preview route (`?tab=resources&newResource=<state>`). */
export const NEW_RESOURCE_FIXTURE_STATES = ['empty', 'drag-over', 'files', 'uploading', 'error'] as const;
export type NewResourceFixtureState = (typeof NEW_RESOURCE_FIXTURE_STATES)[number];

const SERVER_ERROR_FALLBACK = 'Notion did not respond. Your entries are kept. Try again.';
const FILES_ERROR_FALLBACK = 'The resource was not saved. Your entries are kept. Try again.';

const TITLE_HINT = 'Optional. Leave it blank to use the first file name or the link’s site.';
const URL_HINT = 'Add a link, a file or both. One of them is enough.';

const inputStyle: CSSProperties = {
  width: '100%',
  minHeight: 44,
  boxSizing: 'border-box',
  border: '1px solid var(--border-2)',
  borderRadius: 18,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  padding: '10px 12px',
};

const invalidStyle: CSSProperties = { border: '2px solid var(--danger)', padding: '9px 11px' };

const captionStyle: CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--muted)' };

const errorLineStyle: CSSProperties = { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--danger)' };

/** Live form: Convex writes. Fixture preview writes nothing. */
export function NewResourceForm(props: {
  project: NewResourceProject;
  fixtures: boolean;
  fixtureState?: NewResourceFixtureState;
  hostSlug?: string;
  onClose: () => void;
  onCreated: (resource: CreatedResource) => void;
}) {
  const createInNotion = useAction(api.resourceCreate.createInNotion);
  const create = useMutation(api.portalResources.create);
  const generateUploadUrl = useMutation(api.portalResources.generateUploadUrl);
  const addFile = useMutation(api.portalResources.addFile);
  const setPublished = useMutation(api.portalResources.setPublished);
  const deps = useMemo<NewResourceDeps>(
    () => ({
      createInNotion: async ({ projectId, ...args }) => {
        const result = await createInNotion({ ...args, projectId: projectId as Id<'projects'> });
        return result.ok ? { ok: true, resourceId: String(result.resourceId), title: result.title } : { ok: false, error: result.error };
      },
      create: async ({ orgId, projectId, ...args }) => {
        const { id } = await create({
          ...args,
          ...(orgId ? { orgId: orgId as Id<'clients'> } : {}),
          projectId: projectId as Id<'projects'>,
        });
        return { id: String(id) };
      },
      generateUploadUrl: async ({ resourceId, ...args }) => {
        const { uploadUrl, intentId } = await generateUploadUrl({ ...args, resourceId: resourceId as Id<'sharedResources'> });
        return { uploadUrl, intentId: String(intentId) };
      },
      upload: (uploadUrl, file, onProgress, signal) => uploadToConvexStorage(uploadUrl, file, onProgress, signal),
      addFile: ({ resourceId, intentId, storageId, ...args }) =>
        addFile({
          ...args,
          resourceId: resourceId as Id<'sharedResources'>,
          intentId: intentId as Id<'uploadIntents'>,
          storageId: storageId as Id<'_storage'>,
        }),
      setPublished: ({ resourceId, ...args }) => setPublished({ ...args, resourceId: resourceId as Id<'sharedResources'> }),
    }),
    [createInNotion, create, generateUploadUrl, addFile, setPublished],
  );
  return <NewResourceFormView {...props} deps={deps} />;
}

// Fixture sample values from docs/design/new-resource-form.md.
const MB = 1024 * 1024;
const FIXTURE_THUMB =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c9b8a3"/><stop offset="1" stop-color="#3d4a5c"/></linearGradient></defs><rect width="72" height="72" fill="url(#g)"/><circle cx="50" cy="22" r="9" fill="#f1e6d4"/></svg>',
  );

function fakeFile(name: string, size: number, type: string): File {
  // A sized stand-in: the preview never reads the bytes.
  return { name, size, type } as File;
}

function fixtureStart(state: NewResourceFixtureState | undefined): {
  title: string;
  url: string;
  files: NewResourceFile[];
  thumbs: Record<string, string>;
  dragging: boolean;
  pending: boolean;
  fieldErrors: NewResourceFieldErrors;
} {
  const base = { title: '', url: '', files: [] as NewResourceFile[], thumbs: {} as Record<string, string>, dragging: false, pending: false, fieldErrors: {} };
  if (state === 'drag-over') return { ...base, dragging: true };
  if (state === 'files') {
    return {
      ...base,
      title: 'Launch checklist',
      url: 'https://www.notion.so/warehaus/launch-checklist',
      files: [
        { key: 'fx-image', file: fakeFile('Moodboard.png', 1.8 * MB, 'image/png'), status: 'waiting', progress: 0, error: null, blocked: false },
        { key: 'fx-pdf', file: fakeFile('Homepage wireframes v3.pdf', 2.4 * MB, 'application/pdf'), status: 'waiting', progress: 0, error: null, blocked: false },
      ],
      thumbs: { 'fx-image': FIXTURE_THUMB },
    };
  }
  if (state === 'uploading') {
    return {
      ...base,
      title: 'Launch checklist',
      pending: true,
      files: [
        { key: 'fx-image', file: fakeFile('Moodboard.png', 1.8 * MB, 'image/png'), status: 'done', progress: 1, error: null, blocked: false },
        { key: 'fx-zip', file: fakeFile('Brand photography.zip', 18 * MB, 'application/zip'), status: 'uploading', progress: 0.62, error: null, blocked: false },
      ],
      thumbs: { 'fx-image': FIXTURE_THUMB },
    };
  }
  if (state === 'error') {
    return {
      ...base,
      files: [
        {
          key: 'fx-mov',
          file: fakeFile('Shoot raw footage.mov', 312 * MB, 'video/quicktime'),
          status: 'error',
          progress: 0,
          error: `Files must be ${ATTACHMENT_FILE_MAX_MB} MB or smaller`,
          blocked: true,
        },
      ],
      fieldErrors: { source: 'Add a link or a file' },
    };
  }
  return base;
}

export function NewResourceFormView({
  project,
  fixtures,
  fixtureState,
  hostSlug,
  deps,
  onClose,
  onCreated,
}: {
  project: NewResourceProject;
  fixtures: boolean;
  fixtureState?: NewResourceFixtureState;
  hostSlug?: string;
  deps: NewResourceDeps;
  onClose: () => void;
  onCreated: (resource: CreatedResource) => void;
}) {
  const phone = useMaxWidth(767);
  const [start] = useState(() => fixtureStart(fixtures ? fixtureState : undefined));
  const [title, setTitle] = useState(start.title);
  const [url, setUrl] = useState(start.url);
  const [description, setDescription] = useState('');
  const [visible, setVisible] = useState(false);
  const [projectId, setProjectId] = useState(
    project.kind === 'fixed' ? project.id : (project.initialId ?? project.options[0]?.id ?? ''),
  );
  const [fieldErrors, setFieldErrors] = useState<NewResourceFieldErrors>(start.fieldErrors);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(start.pending);
  const [files, setFiles] = useState<NewResourceFile[]>(start.files);
  const filesRef = useRef<NewResourceFile[]>(start.files);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(start.dragging);
  // One External ID for the life of this form, kept across retries.
  const [externalId] = useState(newResourceExternalId);
  // The Portal resource made by an earlier try. A retry sends only the files left.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const aborts = useRef(new Map<string, AbortController>());
  const nextKey = useRef(0);
  const urlRef = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const map = aborts.current;
    return () => map.forEach((controller) => controller.abort());
  }, []);

  const setFileList = useCallback((next: NewResourceFile[] | ((current: NewResourceFile[]) => NewResourceFile[])) => {
    const value = typeof next === 'function' ? next(filesRef.current) : next;
    filesRef.current = value;
    setFiles(value);
  }, []);
  const patchFile = useCallback(
    (key: string, change: Partial<NewResourceFile>) =>
      setFileList((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item))),
    [setFileList],
  );

  const locked = pending;
  // After the resource exists, its project, title, link and description are set.
  const settled = createdId != null;
  const hasUrl = url.trim().length > 0;
  const full = newResourceFilesFull(files, hasUrl);

  const close = () => {
    if (!pending) onClose();
  };

  const addFiles = (list: FileList | readonly File[] | null) => {
    if (!list || locked) return;
    const incoming = Array.from(list);
    if (!incoming.length) return;
    const result = addNewResourceFiles(filesRef.current, incoming, hasUrl, () => `f${nextKey.current++}`);
    setFileList(result.files);
    setLimitError(result.limitError);
    if (usableFiles(result.files).length > 0 && fieldErrors.source) setFieldErrors((current) => ({ ...current, source: undefined }));
  };

  const removeFile = (key: string) => {
    aborts.current.get(key)?.abort();
    setFileList((current) => current.filter((item) => item.key !== key));
    setLimitError(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const usable = usableFiles(filesRef.current);
    const checked = newResourceFieldErrors(title, url, usable.length, usable[0]?.file.name);
    setFieldErrors(checked.errors);
    if (checked.errors.url || checked.errors.source) {
      if (checked.errors.url) urlRef.current?.focus();
      return;
    }
    const resourceTitle = checked.title;
    if (!projectId) return;
    setServerError(null);
    if (fixtures) {
      onCreated({ id: createdId ?? `r-local-${externalId}`, title: resourceTitle });
      return;
    }
    const withFiles = usable.length > 0 || settled;
    const orgId =
      project.kind === 'fixed' ? project.orgId : project.options.find((option) => option.id === projectId)?.orgId;
    setPending(true);
    try {
      const result = await submitNewResource(
        {
          hostSlug,
          projectId,
          orgId,
          title: resourceTitle,
          url,
          description,
          visible,
          externalId,
          files: filesRef.current,
          createdId,
        },
        deps,
        {
          onResourceCreated: setCreatedId,
          onFile: (key, change) => patchFile(key, change),
          signalFor: (key) => {
            const controller = new AbortController();
            aborts.current.set(key, controller);
            return controller.signal;
          },
        },
      );
      if (result.ok) {
        onCreated(result.resource);
        return;
      }
      if (result.error) setServerError(result.error);
      else if (!withFiles) setServerError(SERVER_ERROR_FALLBACK);
    } catch (err) {
      setServerError(userFacingErrorMessage(err, withFiles ? FILES_ERROR_FALLBACK : SERVER_ERROR_FALLBACK));
    } finally {
      aborts.current.clear();
      setPending(false);
    }
  };

  const retryFile = (key: string) => {
    patchFile(key, { status: 'waiting', error: null, progress: 0 });
    formRef.current?.requestSubmit();
  };

  const acceptsFiles = (event: DragEvent) => !locked && Array.from(event.dataTransfer.types).includes('Files');
  const onDragOver = (event: DragEvent) => {
    if (!acceptsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = full ? 'none' : 'copy';
    if (!full) setDragging(true);
  };
  const onDrop = (event: DragEvent) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    setDragging(false);
    if (full) {
      setLimitError(null);
      return;
    }
    addFiles(event.dataTransfer.files);
  };

  const sourceError = fieldErrors.source;
  const tooMany = full && files.length > 0 ? attachmentLimitMessage() : null;
  const filesError = sourceError ?? limitError ?? tooMany;

  return (
    <PortalModal
      testId="new-resource-dialog"
      label="New resource"
      onClose={close}
      narrow={phone}
      sheet="bottom"
      width={640}
      header="default"
      blueFocus
      locked={pending}
      panelStyle={{ padding: '8px 24px 16px' }}
      footer={
        phone ? (
          <PrimaryButton type="submit" form="new-resource-form" loading={pending} testId="new-resource-create" className="w-full">
            {pending ? 'Creating…' : 'Create resource'}
          </PrimaryButton>
        ) : (
          <div className="flex w-full items-center gap-2">
            <p className="ds-mono" style={captionStyle}>↵ to create · Esc to close</p>
            <span className="flex-1" />
            <OutlineButton disabled={pending} onClick={close}>
              Cancel
            </OutlineButton>
            <PrimaryButton type="submit" form="new-resource-form" loading={pending} testId="new-resource-create">
              {pending ? 'Creating…' : 'Create resource'}
            </PrimaryButton>
          </div>
        )
      }
    >
      <form
        ref={formRef}
        id="new-resource-form"
        data-testid="new-resource-form"
        data-dragging={dragging || undefined}
        className="flex flex-col gap-4"
        noValidate
        onSubmit={onSubmit}
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <Field label="Title" hint={TITLE_HINT} hintId="new-resource-title-hint">
          <input
            data-testid="new-resource-title"
            value={title}
            disabled={pending || settled}
            aria-describedby="new-resource-title-hint"
            onChange={(event) => setTitle(event.target.value)}
            className="milestone-field"
            style={inputStyle}
          />
        </Field>
        <Field label="URL" hint={URL_HINT} hintId="new-resource-url-hint" error={fieldErrors.url} errorId="new-resource-url-error">
          <input
            ref={urlRef}
            data-testid="new-resource-url"
            type="url"
            inputMode="url"
            value={url}
            disabled={pending || settled}
            aria-invalid={fieldErrors.url || sourceError ? true : undefined}
            aria-describedby={fieldErrors.url ? 'new-resource-url-error' : 'new-resource-url-hint'}
            onChange={(event) => {
              setUrl(event.target.value);
              if (fieldErrors.url || fieldErrors.source) setFieldErrors({});
            }}
            className="milestone-field"
            style={fieldErrors.url || sourceError ? { ...inputStyle, ...invalidStyle } : inputStyle}
          />
        </Field>
        <div className="flex flex-col" style={{ gap: 6 }}>
          <span className="ds-mono" style={captionStyle}>Files</span>
          <div className="flex flex-col" style={{ gap: 8 }}>
            <div
              data-testid="new-resource-drop"
              data-state={dragging ? 'drag-over' : full && files.length > 0 ? 'error-too-many' : 'empty'}
              className="flex items-center"
              style={{
                gap: 16,
                padding: 20,
                borderRadius: 18,
                border: dragging
                  ? '1px solid var(--fg)'
                  : `1px dashed ${sourceError ? 'var(--danger)' : 'var(--border-2)'}`,
                background: dragging ? 'var(--surface-2)' : 'transparent',
                opacity: full && files.length > 0 && !dragging ? 0.55 : 1,
                transition: 'background 120ms ease-out, border-color 120ms ease-out',
              }}
            >
              <Icon name="Cloud" size="sm" color="muted" style={{ flex: '0 0 auto' }} />
              <span className="flex min-w-0 flex-1 flex-col" style={{ gap: 4 }}>
                <span style={{ fontSize: 14, lineHeight: '20px', fontWeight: 500, color: 'var(--fg)' }}>
                  {dragging ? (
                    'Drop to upload'
                  ) : (
                    <>
                      Drop files or images here, or{' '}
                      <button
                        type="button"
                        data-testid="new-resource-browse"
                        disabled={locked || full}
                        onClick={() => fileInput.current?.click()}
                        style={{
                          font: 'inherit',
                          color: 'inherit',
                          background: 'none',
                          border: 0,
                          padding: 0,
                          textDecoration: 'underline',
                          textUnderlineOffset: 3,
                          cursor: locked || full ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Browse
                      </button>
                    </>
                  )}
                </span>
                <span className="ds-mono" style={captionStyle}>
                  Any file type · up to {ATTACHMENT_FILE_MAX_MB} MB each
                </span>
              </span>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                data-testid="new-resource-file-input"
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>
            {files.length > 0 ? (
              <ul className="flex flex-col" style={{ gap: 8, margin: 0, padding: 0, listStyle: 'none' }} aria-label="Files">
                {files.map((item) => (
                  <FileRow
                    key={item.key}
                    item={item}
                    thumb={start.thumbs[item.key]}
                    locked={locked}
                    onRemove={() => removeFile(item.key)}
                    onRetry={() => retryFile(item.key)}
                  />
                ))}
              </ul>
            ) : null}
            {filesError ? (
              <p role="alert" data-testid="new-resource-files-error" style={errorLineStyle}>
                {filesError}
              </p>
            ) : null}
          </div>
        </div>
        <Field label="Description (optional)">
          <input
            data-testid="new-resource-description"
            value={description}
            disabled={pending || settled}
            onChange={(event) => setDescription(event.target.value)}
            className="milestone-field"
            style={inputStyle}
          />
        </Field>
        {project.kind === 'fixed' ? (
          <div className="flex flex-col" style={{ gap: 6 }}>
            <span className="ds-mono" style={captionStyle}>Project</span>
            <p data-testid="new-resource-project" className="flex items-center" style={{ minHeight: 44, margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)' }}>
              {project.name}
            </p>
            <p className="ds-mono flex items-start" style={{ ...captionStyle, gap: 6, margin: 0 }}>
              <Icon name="Lock" size="sm" color="muted" style={{ flex: '0 0 auto', marginTop: 2 }} />
              <span>Set from this milestone. The resource is added to its project.</span>
            </p>
          </div>
        ) : (
          <Field label="Project *">
            <span className="relative flex items-center">
              <span className="pointer-events-none absolute" style={{ left: 12, display: 'inline-flex' }}>
                <Icon name="Kanban" color="muted" />
              </span>
              <select
                data-testid="new-resource-project"
                value={projectId}
                disabled={pending || settled}
                onChange={(event) => setProjectId(event.target.value)}
                className="milestone-field"
                style={{ ...inputStyle, appearance: 'none', padding: '10px 36px', cursor: 'pointer' }}
              >
                {project.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute" style={{ right: 12, display: 'inline-flex' }}>
                <Icon name="ArrowDown2" size="sm" color="muted" />
              </span>
            </span>
          </Field>
        )}
        <div
          className="flex items-center"
          style={{ gap: 12, padding: 12, border: '1px solid var(--border)', borderRadius: 18 }}
        >
          <Icon name={visible ? 'Eye' : 'EyeSlash'} color="muted" style={{ flex: '0 0 auto' }} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span id="new-resource-visible-label" style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500, color: 'var(--fg)' }}>
              Visible to client
            </span>
            <span className="ds-mono" style={captionStyle}>
              {visible ? 'On · the client can see it.' : 'Off · staff only. Turn on to share it with the client.'}
            </span>
          </div>
          <PortalSwitch
            checked={visible}
            disabled={pending}
            labelledBy="new-resource-visible-label"
            testId="new-resource-visible"
            onChange={setVisible}
          />
        </div>
        {serverError ? (
          <div
            role="alert"
            data-testid="new-resource-error"
            className="flex items-start"
            style={{ gap: 12, padding: '16px 24px', border: '1px solid var(--danger)', borderRadius: 18, background: 'var(--surface)' }}
          >
            <span
              aria-hidden
              className="inline-flex items-center justify-center"
              style={{ flex: '0 0 auto', width: 20, height: 20, borderRadius: 999, border: '1.25px solid var(--danger)', color: 'var(--danger)', fontSize: 11, fontWeight: 600 }}
            >
              !
            </span>
            <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 4 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: '20px', fontWeight: 600, color: 'var(--danger)' }}>Could not create the resource</p>
              <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>{serverError}</p>
            </div>
          </div>
        ) : null}
      </form>
    </PortalModal>
  );
}

/** Figma Molecule/Row/Attachment inside DropZone: no reorder, Remove only, Retry after a failed upload. */
function FileRow({
  item,
  thumb,
  locked,
  onRemove,
  onRetry,
}: {
  item: NewResourceFile;
  thumb?: string;
  locked: boolean;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const { file } = item;
  const percent = Math.round(item.progress * 100);
  const failed = item.status === 'error';
  const meta = failed
    ? item.error
    : item.status === 'uploading'
      ? `Uploading · ${megabytes(file.size * item.progress)} of ${megabytes(file.size)} MB`
      : [fileTypeLabel(file.name, file.type), formatByteSize(file.size)].filter(Boolean).join(' · ');
  return (
    <li
      data-testid="new-resource-file"
      data-status={item.status}
      className="flex flex-col"
      style={{
        gap: 8,
        padding: '12px 14px',
        borderRadius: 18,
        background: 'var(--bg)',
        border: `1px solid ${failed ? 'var(--danger)' : 'var(--border)'}`,
        minWidth: 0,
      }}
    >
      <span className="flex items-center" style={{ gap: 12 }}>
        {failed ? (
          <span
            aria-hidden
            className="inline-flex shrink-0 items-center justify-center"
            style={{ width: 36, height: 36, borderRadius: 10, border: '1px solid var(--danger)', background: 'var(--surface-2)' }}
          >
            <Icon name="Warning2" size="sm" style={{ color: 'var(--danger)' }} />
          </span>
        ) : (
          <PendingFileIcon file={file} thumb={thumb} size={36} />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span style={{ fontSize: 14, lineHeight: '20px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {file.name}
          </span>
          <span
            className="ds-mono"
            role={failed ? 'alert' : undefined}
            style={{ ...captionStyle, marginTop: 2, color: failed ? 'var(--danger)' : 'var(--muted)' }}
          >
            {meta}
          </span>
        </span>
        {item.status === 'uploading' ? (
          <span className="ds-mono" style={captionStyle}>{percent}%</span>
        ) : null}
        {failed && !item.blocked ? (
          <button type="button" data-testid="new-resource-file-retry" disabled={locked} onClick={onRetry} style={{ ...rowButton, width: 'auto', padding: '0 12px' }}>
            Retry
          </button>
        ) : null}
        {item.status === 'done' ? (
          <Icon name="TickCircle" size="sm" color="muted" />
        ) : (
          <button
            type="button"
            data-testid="new-resource-file-remove"
            aria-label={item.status === 'uploading' ? `Cancel upload of ${file.name}` : `Remove ${file.name}`}
            disabled={locked && item.status !== 'uploading'}
            onClick={onRemove}
            style={rowButton}
          >
            <Icon name="X" size="sm" />
          </button>
        )}
      </span>
      {item.status === 'uploading' ? (
        <span
          role="progressbar"
          aria-label={`Uploading ${file.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          style={{ display: 'block', height: 4, borderRadius: 999, background: 'var(--border)', overflow: 'hidden' }}
        >
          <span style={{ display: 'block', height: '100%', width: `${percent}%`, background: 'var(--fg)', transition: 'width 120ms linear' }} />
        </span>
      ) : null}
    </li>
  );
}

function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? mb.toFixed(1).replace(/\.0$/, '') : mb.toFixed(1);
}

const rowButton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 36,
  height: 36,
  flex: '0 0 auto',
  borderRadius: 9,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--fg)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
};

function Field({
  label,
  hint,
  hintId,
  error,
  errorId,
  children,
}: {
  label: string;
  hint?: string;
  hintId?: string;
  error?: string;
  errorId?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col" style={{ gap: 6 }}>
      <span className="ds-mono" style={captionStyle}>{label}</span>
      {children}
      {error ? (
        <span id={errorId} role="alert" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--danger)' }}>
          {error}
        </span>
      ) : hint ? (
        <span id={hintId} className="ds-mono" style={{ ...captionStyle, margin: 0 }}>
          {hint}
        </span>
      ) : null}
    </label>
  );
}

/** Figma Atom/Switch (278:7686), 40 by 22. */
function PortalSwitch({
  checked,
  disabled,
  labelledBy,
  testId,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  labelledBy: string;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: 'relative',
        flex: '0 0 auto',
        width: 40,
        height: 22,
        boxSizing: 'border-box',
        borderRadius: 999,
        border: '1px solid var(--border-2)',
        background: checked ? 'var(--fg)' : 'var(--surface-2)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'background 150ms ease-out',
      }}
    >
      <span
        aria-hidden
        style={{
          position: 'absolute',
          top: 2,
          left: checked ? 20 : 2,
          width: 16,
          height: 16,
          borderRadius: 999,
          background: checked ? 'var(--bg)' : 'var(--muted)',
          transition: 'left 150ms ease-out',
        }}
      />
    </button>
  );
}
