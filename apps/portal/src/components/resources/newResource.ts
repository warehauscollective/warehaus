import { resourceCreateExternalId, resourceCreateTitle, resourceCreateUrl } from '@warehaus/portal-sync';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { attachmentFileError, attachmentLimitMessage, attachmentRoomLeft } from '@/lib/data/resourceAttachments';

/** A resource the form just created. Same shape as a milestone ResourceChoice. */
export type CreatedResource = { id: string; title: string };

export type NewResourceFieldErrors = { title?: string; url?: string; source?: string };

export type NewResourceCheck = {
  errors: NewResourceFieldErrors;
  /** The title to save: what staff typed, or the first file name or the link host when blank. */
  title: string;
};

/**
 * Field checks, with the copy from Figma Organism/NewResourceForm State=validation-error.
 * Same rule as `resourceCreateFieldErrors` on the server: a link or a file is
 * needed, not both, and a blank title falls back to `resourceCreateDefaultTitle`.
 * A link that is filled in must be valid even when there are files.
 */
export function newResourceFieldErrors(title: string, url: string, fileCount = 0, firstFileName?: string): NewResourceCheck {
  const errors: NewResourceFieldErrors = {};
  const link = url.trim();
  if (!link && fileCount <= 0) errors.source = 'Add a link or a file';
  else if (link && !resourceCreateUrl(link)) errors.url = 'Add a valid URL';
  return { errors, title: resourceCreateTitle({ title, url: link, firstFileName }) };
}

/** One External ID per open form, so a retry of the same form never makes a second Notion page. */
export function newResourceExternalId(): string {
  return resourceCreateExternalId(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
}

/**
 * The Attach resources list: the live choices, then any resource created in
 * this form that the live query has not returned yet. A created row drops out
 * of `created` once the live query has the same id.
 */
export function mergeCreatedChoices<T extends CreatedResource>(choices: readonly T[], created: readonly CreatedResource[]): CreatedResource[] {
  const live = new Set(choices.map((choice) => choice.id));
  return [...choices, ...created.filter((row) => !live.has(row.id))];
}

/** Created rows still waiting on the live query. */
export function pendingCreated(choices: readonly CreatedResource[], created: readonly CreatedResource[]): CreatedResource[] {
  const live = new Set(choices.map((choice) => choice.id));
  return created.filter((row) => !live.has(row.id));
}

/** After a create: remember the row and select it. It is attached when the milestone is saved. */
export function afterResourceCreated(
  state: { created: readonly CreatedResource[]; resourceIds: readonly string[] },
  resource: CreatedResource,
): { created: CreatedResource[]; resourceIds: string[] } {
  return {
    created: state.created.some((row) => row.id === resource.id) ? [...state.created] : [...state.created, resource],
    resourceIds: state.resourceIds.includes(resource.id) ? [...state.resourceIds] : [...state.resourceIds, resource.id],
  };
}

// ---------------------------------------------------------------------------
// Files on the New resource form
// ---------------------------------------------------------------------------

export type NewResourceFileStatus = 'waiting' | 'uploading' | 'done' | 'error';

/** One file on the form. `blocked` files (empty or over the cap) are never uploaded. */
export type NewResourceFile = {
  key: string;
  file: File;
  status: NewResourceFileStatus;
  progress: number;
  error: string | null;
  blocked: boolean;
};

/** Files that count toward "a link or a file": everything not refused before upload. */
export function usableFiles(files: readonly NewResourceFile[]): NewResourceFile[] {
  return files.filter((item) => !item.blocked);
}

/**
 * Add picked or dropped files. A file over the cap or empty gets an error row
 * with the design copy and is not uploaded. Past the attachment limit the rest
 * are refused and `limitError` carries the copy.
 */
export function addNewResourceFiles(
  current: readonly NewResourceFile[],
  incoming: readonly File[],
  hasUrl: boolean,
  nextKey: () => string,
): { files: NewResourceFile[]; limitError: string | null } {
  const files = [...current];
  let left = attachmentRoomLeft(hasUrl ? 1 : 0, usableFiles(current).length);
  let limitError: string | null = null;
  for (const file of incoming) {
    const problem = attachmentFileError(file);
    if (problem) {
      files.push({ key: nextKey(), file, status: 'error', progress: 0, error: problem, blocked: true });
      continue;
    }
    if (left <= 0) {
      limitError = attachmentLimitMessage();
      break;
    }
    left -= 1;
    files.push({ key: nextKey(), file, status: 'waiting', progress: 0, error: null, blocked: false });
  }
  return { files, limitError };
}

/** True when no more files fit next to the link. */
export function newResourceFilesFull(files: readonly NewResourceFile[], hasUrl: boolean): boolean {
  return attachmentRoomLeft(hasUrl ? 1 : 0, usableFiles(files).length) <= 0;
}

/** Plain description text as a Portal resource body (one paragraph). */
export function plainTextBody(text: string): string | undefined {
  const value = text.trim();
  if (!value) return undefined;
  return JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] });
}

export type NewResourceSubmitInput = {
  hostSlug?: string;
  projectId: string;
  /** The project's client, when the picker knows it. The server reads it from the project otherwise. */
  orgId?: string;
  title: string;
  url: string;
  description: string;
  visible: boolean;
  externalId: string;
  files: readonly NewResourceFile[];
  /** The Portal resource made by an earlier try of this form. A retry only sends the files left. */
  createdId: string | null;
};

export type NewResourceDeps = {
  createInNotion: (args: {
    hostSlug?: string;
    projectId: string;
    title: string;
    url: string;
    description?: string;
    visibleToClient: boolean;
    externalId: string;
  }) => Promise<{ ok: true; resourceId: string; title: string } | { ok: false; error?: string }>;
  create: (args: { hostSlug?: string; orgId?: string; projectId: string; title: string; url?: string; body?: string }) => Promise<{ id: string }>;
  generateUploadUrl: (args: { hostSlug?: string; resourceId: string; byteSize: number }) => Promise<{ uploadUrl: string; intentId: string }>;
  upload: (uploadUrl: string, file: File, onProgress: (fraction: number) => void, signal?: AbortSignal) => Promise<string>;
  addFile: (args: {
    hostSlug?: string;
    resourceId: string;
    intentId: string;
    storageId: string;
    filename: string;
    byteSize: number;
    mimeType?: string;
  }) => Promise<unknown>;
  setPublished: (args: { hostSlug?: string; resourceId: string; published: boolean }) => Promise<unknown>;
};

export type NewResourceSubmitEvents = {
  /** The Portal resource exists. Keep the id so a retry does not make a second one. */
  onResourceCreated: (id: string) => void;
  onFile: (key: string, change: Partial<Pick<NewResourceFile, 'status' | 'progress' | 'error'>>) => void;
  /** Cancel upload: an aborted file is dropped by the form and does not fail the create. */
  signalFor?: (key: string) => AbortSignal;
};

export type NewResourceSubmitResult =
  | { ok: true; resource: CreatedResource }
  | { ok: false; error: string | null };

/**
 * Create a resource from the form.
 * - No files: the Notion write-back path (`resourceCreate.createInNotion`), as before.
 * - Files: a Portal resource (`portalResources.create`), then each file in turn
 *   through the upload intent (`generateUploadUrl`, POST, `addFile`). Files go to
 *   Convex storage and never to Notion. A failed file keeps its row in error and
 *   the form open; the next try reuses `createdId` and sends only what is left.
 */
export async function submitNewResource(
  input: NewResourceSubmitInput,
  deps: NewResourceDeps,
  events: NewResourceSubmitEvents,
): Promise<NewResourceSubmitResult> {
  const toSend = usableFiles(input.files);
  const description = input.description.trim();
  const link = input.url.trim();
  if (toSend.length === 0 && !input.createdId) {
    const result = await deps.createInNotion({
      hostSlug: input.hostSlug,
      projectId: input.projectId,
      title: input.title,
      url: link,
      ...(description ? { description } : {}),
      visibleToClient: input.visible,
      externalId: input.externalId,
    });
    if (result.ok) return { ok: true, resource: { id: result.resourceId, title: result.title } };
    return { ok: false, error: result.error || null };
  }

  let resourceId = input.createdId;
  if (!resourceId) {
    const body = plainTextBody(description);
    const created = await deps.create({
      hostSlug: input.hostSlug,
      ...(input.orgId ? { orgId: input.orgId } : {}),
      projectId: input.projectId,
      title: input.title,
      ...(link ? { url: link } : {}),
      ...(body ? { body } : {}),
    });
    resourceId = created.id;
    events.onResourceCreated(resourceId);
  }

  let allSaved = true;
  for (const item of toSend) {
    if (item.status === 'done') continue;
    events.onFile(item.key, { status: 'uploading', progress: 0, error: null });
    const signal = events.signalFor?.(item.key);
    try {
      const { uploadUrl, intentId } = await deps.generateUploadUrl({ hostSlug: input.hostSlug, resourceId, byteSize: item.file.size });
      const storageId = await deps.upload(uploadUrl, item.file, (progress) => events.onFile(item.key, { progress }), signal);
      await deps.addFile({
        hostSlug: input.hostSlug,
        resourceId,
        intentId,
        storageId,
        filename: item.file.name,
        byteSize: item.file.size,
        ...(item.file.type ? { mimeType: item.file.type } : {}),
      });
      events.onFile(item.key, { status: 'done', progress: 1, error: null });
    } catch (err) {
      if (signal?.aborted) continue;
      allSaved = false;
      events.onFile(item.key, { status: 'error', error: userFacingErrorMessage(err, 'Upload failed. Try again.') });
    }
  }
  if (!allSaved) return { ok: false, error: null };
  if (input.visible) await deps.setPublished({ hostSlug: input.hostSlug, resourceId, published: true });
  return { ok: true, resource: { id: resourceId, title: input.title } };
}
