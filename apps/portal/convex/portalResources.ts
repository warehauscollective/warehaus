/**
 * Resources made in the Portal (origin 'portal'). Convex only: nothing here
 * writes the Notion outbox or calls Notion. Staff create and edit them; a new
 * resource is a draft (publishToWarehaus false) until staff publish it.
 * Notion-synced resources are read-only here and every write refuses them.
 *
 * Reads are indexed and bounded: attachments by `by_resourceId_sortOrder`,
 * capped at PORTAL_RESOURCE_ATTACHMENT_MAX.
 */
import {
  clientMayOpenGranolaRecap,
  clientSeesProjectItem,
  isOrgVisibleToClients,
  resourceCreateTitle,
} from '@warehaus/portal-sync';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { PortalAuthError } from './_lib/identity';
import {
  cleanAttachmentLabel,
  cleanResourceTitle,
  isPortalResource,
  PORTAL_RESOURCE_ATTACHMENT_MAX,
  PORTAL_RESOURCE_FILE_MAX_BYTES,
  portalResourcePageId,
  safeAttachmentUrl,
  sanitizeResourceBody,
} from './_lib/portalResources';
import { shouldDiscardUnreferencedBlob, verifyFinalizedUpload } from './_lib/uploadBlob';
import { adminMutation, adminQuery, clientQuery } from './_lib/wrappers';

type ReadCtx = Pick<QueryCtx, 'db' | 'storage'>;

/** Load a resource staff may edit. Refuses missing and Notion-synced rows. */
async function editableResource(ctx: { db: MutationCtx['db'] }, resourceId: Id<'sharedResources'>) {
  const row = await ctx.db.get(resourceId);
  if (!row) throw new ConvexError('Resource not found');
  if (!isPortalResource(row)) {
    throw new ConvexError('This resource comes from Notion and is read-only in the Portal');
  }
  return row;
}

/** A resource's attachments in order. One indexed read, bounded by the cap. */
async function attachmentsOf(ctx: { db: QueryCtx['db'] }, resourceId: Id<'sharedResources'>) {
  return ctx.db
    .query('resourceAttachments')
    .withIndex('by_resourceId_sortOrder', (q) => q.eq('resourceId', resourceId))
    .take(PORTAL_RESOURCE_ATTACHMENT_MAX + 1);
}

async function nextSortOrder(ctx: { db: QueryCtx['db'] }, resourceId: Id<'sharedResources'>) {
  const rows = await attachmentsOf(ctx, resourceId);
  if (rows.length >= PORTAL_RESOURCE_ATTACHMENT_MAX) {
    throw new ConvexError(`A resource can hold up to ${PORTAL_RESOURCE_ATTACHMENT_MAX} files and links`);
  }
  return rows.length ? rows[rows.length - 1].sortOrder + 1 : 0;
}

/** Bump the resource's updated time (lastSyncedAt doubles as updatedAt on Portal rows). */
async function touch(ctx: { db: MutationCtx['db'] }, resourceId: Id<'sharedResources'>, now: number) {
  await ctx.db.patch(resourceId, { lastSyncedAt: now });
}

/** Attachment payload. Never returns a raw storage id. */
async function attachmentView(ctx: ReadCtx, row: Doc<'resourceAttachments'>) {
  const url = row.kind === 'file' ? (row.storageId ? await ctx.storage.getUrl(row.storageId) : null) : (row.url ?? null);
  return {
    id: row._id,
    kind: row.kind,
    title: row.title ?? (row.kind === 'file' ? (row.filename ?? null) : (row.url ?? null)),
    url,
    filename: row.filename ?? null,
    mimeType: row.mimeType ?? null,
    byteSize: row.byteSize ?? null,
    sortOrder: row.sortOrder,
  };
}

async function attachmentViews(ctx: ReadCtx, resourceId: Id<'sharedResources'>) {
  const rows = await attachmentsOf(ctx, resourceId);
  return Promise.all(rows.slice(0, PORTAL_RESOURCE_ATTACHMENT_MAX).map((row) => attachmentView(ctx, row)));
}

async function deleteStored(ctx: { storage: MutationCtx['storage'] }, storageId: Id<'_storage'>) {
  try {
    await ctx.storage.delete(storageId);
  } catch {
    // The orphan sweeper removes anything left unreferenced.
  }
}

// ---------------------------------------------------------------------------
// Staff writes
// ---------------------------------------------------------------------------

/**
 * Create a Portal resource. It starts as a draft only staff can see.
 *
 * `url` (optional) is saved as the first link attachment, through the same
 * insert `addLink` uses, so a link plus files is one resource: files follow
 * with `addFile`. A blank title falls back to the link host; the form sends
 * the first file's name when there are files (`resourceCreateDefaultTitle`).
 * No reads beyond the org and project gets; a new resource has no
 * attachments, so the link takes sort order 0 without a lookup.
 */
export const create = adminMutation({
  args: {
    /** Optional when a project is given: the project's client is used. */
    orgId: v.optional(v.id('clients')),
    projectId: v.optional(v.id('projects')),
    title: v.string(),
    body: v.optional(v.string()),
    url: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let orgId = args.orgId;
    if (args.projectId) {
      const project = await ctx.db.get(args.projectId);
      if (!project || (orgId && project.orgId !== orgId)) throw new ConvexError('Project is not in this client');
      orgId = project.orgId;
    }
    if (!orgId) throw new ConvexError('Client not found');
    const org = await ctx.db.get(orgId);
    if (!org) throw new ConvexError('Client not found');
    const rawUrl = args.url?.trim() ?? '';
    const url = rawUrl ? linkAttachmentUrl(rawUrl) : null;
    const title = cleanResourceTitle(resourceCreateTitle({ title: args.title, url: url ?? undefined }));
    const body = args.body != null ? sanitizeResourceBody(args.body) : undefined;
    const now = Date.now();
    const id = await ctx.db.insert('sharedResources', {
      orgId,
      projectId: args.projectId,
      notionPageId: portalResourcePageId(crypto.randomUUID()),
      lastSyncedAt: now,
      origin: 'portal',
      title,
      body,
      publishToWarehaus: false,
      archive: false,
    });
    if (url) await insertLinkAttachment(ctx, { _id: id, orgId }, url, undefined, 0, now);
    return { id };
  },
});

/** Edit a Portal resource's title and content. A no-op edit writes nothing. */
export const update = adminMutation({
  args: {
    resourceId: v.id('sharedResources'),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await editableResource(ctx, args.resourceId);
    const patch: { title?: string; body?: string } = {};
    if (args.title != null) {
      const title = cleanResourceTitle(args.title);
      if (title !== row.title) patch.title = title;
    }
    if (args.body != null) {
      const body = sanitizeResourceBody(args.body);
      if (body !== row.body) patch.body = body;
    }
    if (!Object.keys(patch).length) return { changed: false };
    await ctx.db.patch(row._id, { ...patch, lastSyncedAt: Date.now() });
    return { changed: true };
  },
});

/**
 * Publish a Portal resource to the client, or take it back to a draft.
 * The confirm step is in the UI. Skips the write when nothing changes.
 */
export const setPublished = adminMutation({
  args: { resourceId: v.id('sharedResources'), published: v.boolean() },
  handler: async (ctx, { resourceId, published }) => {
    const row = await editableResource(ctx, resourceId);
    if (row.publishToWarehaus === published) return { changed: false };
    const now = Date.now();
    await ctx.db.patch(row._id, { publishToWarehaus: published, lastSyncedAt: now });
    if (published) {
      await ctx.db.insert('activity', {
        orgId: row.orgId,
        projectId: row.projectId,
        name: 'Resource published',
        summary: row.title,
        type: 'project',
        tone: 'muted',
        timestamp: now,
      });
    }
    return { changed: true };
  },
});

/**
 * Mint an upload URL for one file on a Portal resource. The intent binds the
 * upload to this resource and this staff member, and the declared size must be
 * under the cap. `addFile` checks the stored size again.
 */
export const generateUploadUrl = adminMutation({
  args: { resourceId: v.id('sharedResources'), byteSize: v.number() },
  handler: async (ctx, { resourceId, byteSize }) => {
    const row = await editableResource(ctx, resourceId);
    if (!(byteSize > 0) || byteSize > PORTAL_RESOURCE_FILE_MAX_BYTES) {
      throw new ConvexError(`Files must be ${Math.round(PORTAL_RESOURCE_FILE_MAX_BYTES / (1024 * 1024))} MB or smaller`);
    }
    await nextSortOrder(ctx, row._id);
    const intentId = await ctx.db.insert('uploadIntents', {
      orgId: row.orgId,
      contactId: ctx.identity.contactId as Id<'contacts'>,
      resourceId: row._id,
      createdAt: Date.now(),
    });
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { uploadUrl, intentId, maxBytes: PORTAL_RESOURCE_FILE_MAX_BYTES };
  },
});

/** Attach an uploaded file. Size and type come from Convex storage, not the browser. */
export const addFile = adminMutation({
  args: {
    resourceId: v.id('sharedResources'),
    intentId: v.id('uploadIntents'),
    storageId: v.id('_storage'),
    filename: v.string(),
    mimeType: v.optional(v.string()),
    byteSize: v.number(),
    title: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await editableResource(ctx, args.resourceId);
    const intent = await ctx.db.get(args.intentId);
    const metadata = await ctx.db.system.get(args.storageId);
    const claimed = await ctx.db
      .query('resourceAttachments')
      .withIndex('by_storageId', (q) => q.eq('storageId', args.storageId))
      .first();
    const ownsIntent =
      !!intent && intent.resourceId === row._id && String(intent.contactId) === ctx.identity.contactId;

    const discard = async () => {
      if (!ownsIntent) return;
      if (shouldDiscardUnreferencedBlob({ referenced: Boolean(claimed), metadataExists: Boolean(metadata) })) {
        await deleteStored(ctx, args.storageId);
      }
    };

    let verified: { byteSize: number; mimeType?: string };
    try {
      if (intent && intent.resourceId !== row._id) {
        throw new PortalAuthError('Upload intent is for another resource', 'FORBIDDEN');
      }
      verified = verifyFinalizedUpload({
        metadata: metadata ? { size: metadata.size, contentType: metadata.contentType } : null,
        claimedByteSize: args.byteSize,
        claimedMimeType: args.mimeType,
        intent: intent
          ? {
              orgId: intent.orgId,
              contactId: intent.contactId,
              createdAt: intent.createdAt,
              consumedAt: intent.consumedAt,
            }
          : null,
        callerOrgId: row.orgId,
        callerContactId: ctx.identity.contactId,
        alreadyClaimed: Boolean(claimed),
        nowMs: Date.now(),
      });
      if (verified.byteSize > PORTAL_RESOURCE_FILE_MAX_BYTES) {
        throw new ConvexError('File is too large');
      }
    } catch (err) {
      await discard();
      throw err;
    }

    let sortOrder: number;
    try {
      sortOrder = await nextSortOrder(ctx, row._id);
    } catch (err) {
      await discard();
      throw err;
    }

    const filename = cleanAttachmentLabel(args.filename) ?? 'File';
    const now = Date.now();
    const id = await ctx.db.insert('resourceAttachments', {
      orgId: row.orgId,
      resourceId: row._id,
      kind: 'file',
      storageId: args.storageId,
      filename,
      mimeType: verified.mimeType,
      byteSize: verified.byteSize,
      title: cleanAttachmentLabel(args.title),
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(args.intentId, { consumedAt: now, storageId: args.storageId });
    await touch(ctx, row._id, now);
    return { id };
  },
});

/** The safe link, or a ConvexError when it is not http(s). */
function linkAttachmentUrl(raw: string): string {
  const url = safeAttachmentUrl(raw);
  if (!url) throw new ConvexError('Links must start with http:// or https://');
  return url;
}

/** One link attachment row. Shared by `addLink` and `create`. */
async function insertLinkAttachment(
  ctx: { db: MutationCtx['db'] },
  resource: { _id: Id<'sharedResources'>; orgId: Id<'clients'> },
  url: string,
  title: string | undefined,
  sortOrder: number,
  now: number,
) {
  return ctx.db.insert('resourceAttachments', {
    orgId: resource.orgId,
    resourceId: resource._id,
    kind: 'link',
    url,
    title: cleanAttachmentLabel(title),
    sortOrder,
    createdAt: now,
    updatedAt: now,
  });
}

/** Attach an http(s) link. */
export const addLink = adminMutation({
  args: { resourceId: v.id('sharedResources'), url: v.string(), title: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await editableResource(ctx, args.resourceId);
    const url = linkAttachmentUrl(args.url);
    const sortOrder = await nextSortOrder(ctx, row._id);
    const now = Date.now();
    const id = await insertLinkAttachment(ctx, row, url, args.title, sortOrder, now);
    await touch(ctx, row._id, now);
    return { id };
  },
});

/** Remove a file or link. A file's stored bytes are deleted with it. */
export const removeAttachment = adminMutation({
  args: { attachmentId: v.id('resourceAttachments') },
  handler: async (ctx, { attachmentId }) => {
    const attachment = await ctx.db.get(attachmentId);
    if (!attachment) return { changed: false };
    const row = await editableResource(ctx, attachment.resourceId);
    await ctx.db.delete(attachment._id);
    if (attachment.storageId) await deleteStored(ctx, attachment.storageId);
    await touch(ctx, row._id, Date.now());
    return { changed: true };
  },
});

/**
 * Put a resource's files and links in the given order. The list must name
 * every attachment exactly once. Only rows whose position moved are written.
 */
export const reorderAttachments = adminMutation({
  args: { resourceId: v.id('sharedResources'), attachmentIds: v.array(v.id('resourceAttachments')) },
  handler: async (ctx, { resourceId, attachmentIds }) => {
    const row = await editableResource(ctx, resourceId);
    const current = await attachmentsOf(ctx, row._id);
    const byId = new Map(current.map((item) => [item._id as string, item] as const));
    const unique = new Set(attachmentIds.map(String));
    if (unique.size !== attachmentIds.length || unique.size !== current.length || ![...unique].every((id) => byId.has(id))) {
      throw new ConvexError('The order must list every file and link on this resource once');
    }
    let changed = 0;
    const now = Date.now();
    for (const [index, id] of attachmentIds.entries()) {
      const item = byId.get(id)!;
      if (item.sortOrder === index) continue;
      await ctx.db.patch(item._id, { sortOrder: index, updatedAt: now });
      changed += 1;
    }
    if (changed) await touch(ctx, row._id, now);
    return { changed: changed > 0 };
  },
});

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Staff view of one resource: content, publish state and attachments. Notion rows are read-only. */
export const getForStaff = adminQuery({
  args: { resourceId: v.id('sharedResources') },
  handler: async (ctx, { resourceId }) => {
    const row = await ctx.db.get(resourceId);
    if (!row) return null;
    const portal = isPortalResource(row);
    return {
      id: row._id,
      orgId: row.orgId,
      projectId: row.projectId ?? null,
      title: row.title,
      body: row.body ?? null,
      origin: portal ? ('portal' as const) : ('notion' as const),
      editable: portal,
      published: row.publishToWarehaus,
      updatedAt: row.lastSyncedAt,
      attachments: portal ? await attachmentViews(ctx, row._id) : [],
    };
  },
});

/**
 * Client view of a published Portal resource: rich content and its files and
 * links, with download URLs. Drafts, other orgs and Notion rows are refused.
 */
export const getForClient = clientQuery({
  args: { resourceId: v.id('sharedResources') },
  handler: async (ctx, { resourceId }) => {
    const row = await ctx.db.get(resourceId);
    const org = await ctx.db.get(ctx.orgId);
    const orgVisible = isOrgVisibleToClients(org);
    const project = row?.projectId ? await ctx.db.get(row.projectId) : null;
    const visible =
      !!row &&
      row.orgId === ctx.orgId &&
      isPortalResource(row) &&
      clientSeesProjectItem(row, project, orgVisible) &&
      clientMayOpenGranolaRecap(row);
    if (!visible || !row) throw new PortalAuthError('Resource not found', 'FORBIDDEN');
    return {
      id: row._id,
      title: row.title,
      body: row.body ?? null,
      projectName: project?.name ?? null,
      updatedAt: row.lastSyncedAt,
      attachments: await attachmentViews(ctx, row._id),
    };
  },
});
