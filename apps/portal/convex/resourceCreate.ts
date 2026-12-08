import {
  buildResourceCreateProperties,
  IDEMPOTENCY_IN_PROGRESS_ERROR,
  isNotionPageId,
  planCreateResume,
  projectCreateStaffAllowed,
  RESOURCE_CREATE_TYPE,
  resourceCreateConvexFields,
  resourceCreateFieldErrors,
  resourceCreateIdempotencyKey,
  resourceCreateTitle,
  type ResourceCreateProperties,
} from '@warehaus/portal-sync';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { PortalAuthError, assertHostMatchesOrg, resolveIdentityFromContact } from './_lib/identity';
import { portalResourcePageId } from './_lib/portalResources';
import { userFacingErrorMessage } from './_lib/userFacingError';
import { writebackAllowed } from './sync/notion';

/**
 * Staff creates one link resource for a project. Title is optional: a blank
 * one becomes the link's host (`resourceCreateDefaultTitle`). Notion is the source of
 * truth: a project and client with real Notion pages go through the Notion
 * outbox, then the page is copied into Convex at once. A project or client
 * with no Notion page, or write-back off, gets a resource the Portal owns,
 * stored in Convex only and never sent to Notion.
 *
 * Hidden from the client (Publish to Warehaus off) unless staff turn on
 * Visible to client. Reads are indexed only.
 */

type Draft = {
  title: string;
  url: string;
  description?: string;
  publish: boolean;
  externalId: string;
};

type Prepared =
  | {
      ok: true;
      orgId: Id<'clients'>;
      projectId: Id<'projects'>;
      draft: Draft;
      properties: ResourceCreateProperties | null;
    }
  | { ok: false; error: string };

export type ResourceCreateResult =
  | { ok: true; resourceId: Id<'sharedResources'>; title: string }
  | { ok: false; error: string; status?: 409 };

export const prepare = internalQuery({
  args: {
    authUserId: v.string(),
    hostSlug: v.optional(v.string()),
    projectId: v.id('projects'),
    title: v.string(),
    url: v.optional(v.string()),
    description: v.optional(v.string()),
    visibleToClient: v.boolean(),
    externalId: v.string(),
  },
  handler: async (ctx, args): Promise<Prepared> => {
    const contact = await ctx.db
      .query('contacts')
      .withIndex('by_authUserId', (q) => q.eq('authUserId', args.authUserId))
      .unique();
    const staffOrg = contact ? await ctx.db.get(contact.orgId) : null;
    const identity = resolveIdentityFromContact({
      authUserId: args.authUserId,
      contact: contact
        ? {
            _id: contact._id,
            orgId: contact.orgId,
            name: contact.name,
            email: contact.email,
            authUserId: contact.authUserId,
            role: contact.role,
            portalAccess: contact.portalAccess,
          }
        : null,
      client: staffOrg
        ? {
            _id: staffOrg._id,
            slug: staffOrg.slug,
            portalAccess: staffOrg.portalAccess,
          }
        : null,
    });
    assertHostMatchesOrg(identity, args.hostSlug);
    if (!projectCreateStaffAllowed(identity.role)) {
      throw new PortalAuthError('Staff role required', 'FORBIDDEN');
    }

    const project = await ctx.db.get(args.projectId);
    if (!project) return { ok: false, error: 'Project not found' };
    const client = await ctx.db.get(project.orgId);
    if (!client) return { ok: false, error: 'Client not found' };

    // Link only on this path: files make a Portal resource (portalResources.create).
    const errors = resourceCreateFieldErrors(args);
    if (errors.length > 0) return { ok: false, error: errors.join(' ') };
    const url = args.url?.trim() ?? '';
    const description = args.description?.trim() || undefined;
    const draft: Draft = {
      title: resourceCreateTitle({ title: args.title, url }),
      url,
      ...(description ? { description } : {}),
      publish: args.visibleToClient === true,
      externalId: args.externalId,
    };

    let properties: ResourceCreateProperties | null = null;
    if (isNotionPageId(project.notionPageId) && isNotionPageId(client.notionPageId)) {
      const built = buildResourceCreateProperties({
        title: draft.title,
        url: draft.url,
        description: draft.description,
        projectNotionPageId: project.notionPageId,
        clientNotionPageId: client.notionPageId,
        publish: draft.publish,
        externalId: draft.externalId,
      });
      if (!built.ok) return { ok: false, error: built.errors.join(' ') };
      properties = built.properties;
    }
    return { ok: true, orgId: client._id, projectId: project._id, draft, properties };
  },
});

/**
 * A resource the Portal owns: Convex only, no Notion page, no outbox. The
 * External ID makes a retry return the same row. Indexed reads only.
 */
export const insertPortalResource = internalMutation({
  args: {
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    title: v.string(),
    url: v.string(),
    description: v.optional(v.string()),
    publish: v.boolean(),
    externalId: v.string(),
  },
  handler: async (ctx, args): Promise<ResourceCreateResult> => {
    const existing = await ctx.db
      .query('sharedResources')
      .withIndex('by_externalId', (q) => q.eq('externalId', args.externalId))
      .first();
    if (existing) {
      if (existing.projectId !== args.projectId) {
        return { ok: false, error: 'That External ID belongs to another resource' };
      }
      return { ok: true, resourceId: existing._id, title: existing.title };
    }
    const resourceId = await ctx.db.insert('sharedResources', {
      orgId: args.orgId,
      projectId: args.projectId,
      notionPageId: portalResourcePageId(args.externalId),
      externalId: args.externalId,
      lastSyncedAt: Date.now(),
      origin: 'portal',
      title: args.title,
      url: args.url,
      ...(args.description ? { description: args.description } : {}),
      type: RESOURCE_CREATE_TYPE,
      publishToWarehaus: args.publish,
      archive: false,
      source: 'portal',
    });
    return { ok: true, resourceId, title: args.title };
  },
});

export const createInNotion = action({
  args: {
    hostSlug: v.optional(v.string()),
    projectId: v.id('projects'),
    title: v.string(),
    url: v.optional(v.string()),
    description: v.optional(v.string()),
    visibleToClient: v.boolean(),
    externalId: v.string(),
  },
  handler: async (ctx, args): Promise<ResourceCreateResult> => {
    const auth = await ctx.auth.getUserIdentity();
    if (!auth) return { ok: false, error: 'Not authenticated' };

    let prepared: Prepared;
    try {
      prepared = await ctx.runQuery(internal.resourceCreate.prepare, {
        authUserId: auth.subject,
        hostSlug: args.hostSlug,
        projectId: args.projectId,
        title: args.title,
        url: args.url,
        description: args.description,
        visibleToClient: args.visibleToClient,
        externalId: args.externalId,
      });
    } catch (err) {
      return { ok: false, error: userFacingErrorMessage(err, 'Could not create the resource') };
    }
    if (!prepared.ok) return prepared;
    return finishResourceCreate(ctx, prepared);
  },
});

async function finishResourceCreate(
  ctx: ActionCtx,
  ready: Extract<Prepared, { ok: true }>,
): Promise<ResourceCreateResult> {
  if (!ready.properties || !writebackAllowed()) {
    return ctx.runMutation(internal.resourceCreate.insertPortalResource, {
      orgId: ready.orgId,
      projectId: ready.projectId,
      title: ready.draft.title,
      url: ready.draft.url,
      ...(ready.draft.description ? { description: ready.draft.description } : {}),
      publish: ready.draft.publish,
      externalId: ready.draft.externalId,
    });
  }
  const properties = ready.properties;

  const queued = await ctx.runMutation(internal.sync.outbox.enqueue, {
    idempotencyKey: resourceCreateIdempotencyKey(properties['External ID']),
    kind: 'resource-create',
    orgId: ready.orgId,
    database: 'sharedResources',
    payload: JSON.stringify({ properties }),
    actor: 'staff',
    schedule: false,
  });
  if (!queued.ok) return queued;
  if (queued.duplicate) {
    const resume = planCreateResume({ status: queued.status, resultJson: queued.resultJson });
    if (resume.action === 'busy') {
      return { ok: false, status: 409, error: IDEMPOTENCY_IN_PROGRESS_ERROR };
    }
    if (resume.action === 'replay') {
      return copyIntoConvex(ctx, ready, properties, resume.notionPageId);
    }
  }

  const processed = await ctx.runAction(internal.sync.outboxWork.processOne, { id: queued.outboxId });
  if (!processed.ok) return processed;
  return copyIntoConvex(ctx, ready, properties, processed.notionPageId);
}

/** Copy the confirmed Notion page into Convex. The upsert is keyed by page id, so a replay writes the same row. */
async function copyIntoConvex(
  ctx: ActionCtx,
  ready: Extract<Prepared, { ok: true }>,
  properties: ResourceCreateProperties,
  notionPageId: string,
): Promise<ResourceCreateResult> {
  const fields = resourceCreateConvexFields(properties);
  const resourceId = await ctx.runMutation(internal.sync.upsert.upsertSharedResource, {
    notionPageId,
    orgId: ready.orgId,
    projectId: ready.projectId,
    title: fields.title,
    url: fields.url,
    ...(fields.description ? { description: fields.description } : {}),
    type: fields.type,
    publishToWarehaus: fields.publishToWarehaus,
    archive: fields.archive,
    externalId: fields.externalId,
    source: fields.source,
  });
  if (!resourceId) return { ok: false, error: 'Could not copy the resource into the Portal' };
  return { ok: true, resourceId, title: fields.title };
}
