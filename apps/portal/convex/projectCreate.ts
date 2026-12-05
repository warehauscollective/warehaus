import {
  buildPortalProjectCreate,
  buildProjectCreateProperties,
  clientIsStaffVisible,
  isNotionPageId,
  portalProjectPageId,
  PROJECT_CREATE_CONVEX_STATUS,
  projectCreateOwner,
  type PortalProjectCreateDraft,
  IDEMPOTENCY_IN_PROGRESS_ERROR,
  planCreateResume,
  projectCreateConvexFields,
  projectCreateIdempotencyKey,
  projectCreateStaffAllowed,
  type ProjectCreateProperties,
} from '@warehaus/portal-sync';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type QueryCtx,
} from './_generated/server';
import type { Id } from './_generated/dataModel';
import {
  PortalAuthError,
  assertHostMatchesOrg,
  resolveIdentityFromContact,
} from './_lib/identity';
import { userFacingErrorMessage } from './_lib/userFacingError';
import { writebackAllowed } from './sync/notion';

/**
 * Staff creates one project. A client with a real Notion page goes through
 * the Notion outbox, then that page is upserted into Convex. A client with no
 * Notion page (the Warehaus Internal staff org, a client made in the Portal),
 * or write-back off, gets a project the Portal owns, stored in Convex only.
 * No tasks, resources, or activity rows.
 */
export const prepare = internalQuery({
  args: {
    authUserId: v.string(),
    hostSlug: v.optional(v.string()),
    orgId: v.id('clients'),
    name: v.string(),
    externalId: v.string(),
    publish: v.boolean(),
  },
  handler: async (ctx, args) => {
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

    const client = await ctx.db.get(args.orgId);
    if (!client) {
      throw new PortalAuthError('Client not found', 'FORBIDDEN');
    }

    return prepareFor(client, args.name, args.externalId, args.publish);
  },
});

type Prepared =
  | {
      ok: true;
      orgId: Id<'clients'>;
      clientNotionPageId: string;
      draft: PortalProjectCreateDraft;
      properties: ProjectCreateProperties | null;
    }
  | { ok: false; error: string };

/** Name and External ID checks for every client. The Notion properties only when the client has a Notion page. */
function prepareFor(
  client: { _id: Id<'clients'>; notionPageId: string },
  name: string,
  externalId: string,
  publish: boolean,
): Prepared {
  const portal = buildPortalProjectCreate({ name, externalId, publish });
  if (!portal.ok) return { ok: false, error: portal.errors.join(' ') };
  let properties: ProjectCreateProperties | null = null;
  if (isNotionPageId(client.notionPageId)) {
    const built = buildProjectCreateProperties({
      name,
      clientNotionPageId: client.notionPageId,
      externalId,
      publish,
    });
    if (!built.ok) return { ok: false, error: built.errors.join(' ') };
    properties = built.properties;
  }
  return {
    ok: true,
    orgId: client._id,
    clientNotionPageId: client.notionPageId,
    draft: portal.draft,
    properties,
  };
}

async function projectByExternalId(ctx: QueryCtx, externalId: string) {
  return ctx.db
    .query('projects')
    .withIndex('by_externalId', (q) => q.eq('externalId', externalId))
    .first();
}

/**
 * A project the Portal owns: Convex only, no Notion page, no outbox. The
 * External ID makes a retry return the same row. Indexed reads only.
 */
export const insertPortalProject = internalMutation({
  args: {
    orgId: v.id('clients'),
    name: v.string(),
    externalId: v.string(),
    publish: v.boolean(),
  },
  handler: async (ctx, args): Promise<ProjectCreateResult> => {
    const client = await ctx.db.get(args.orgId);
    if (!client) return { ok: false, error: 'Client not found' };
    const notionPageId = portalProjectPageId(args.externalId);
    const existing = await projectByExternalId(ctx, args.externalId);
    if (existing) {
      if (existing.orgId !== args.orgId) {
        return { ok: false, error: 'That External ID belongs to another client' };
      }
      return { ok: true, projectId: existing._id, notionPageId: existing.notionPageId, reused: true };
    }
    const at = Date.now();
    const projectId = await ctx.db.insert('projects', {
      orgId: args.orgId,
      notionPageId,
      externalId: args.externalId,
      lastSyncedAt: at,
      name: args.name,
      status: PROJECT_CREATE_CONVEX_STATUS,
      type: [],
      archive: false,
      publishToWarehaus: args.publish,
      source: 'portal',
    });
    return { ok: true, projectId, notionPageId, reused: false };
  },
});

export const createInNotion = action({
  args: {
    hostSlug: v.optional(v.string()),
    orgId: v.id('clients'),
    name: v.string(),
    externalId: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<ProjectCreateResult> => {
    const auth = await ctx.auth.getUserIdentity();
    if (!auth) {
      return { ok: false, error: 'Not authenticated' };
    }

    let prepared: Prepared;
    try {
      prepared = await ctx.runQuery(internal.projectCreate.prepare, {
        authUserId: auth.subject,
        hostSlug: args.hostSlug,
        orgId: args.orgId,
        name: args.name,
        externalId: args.externalId,
        publish: true,
      });
    } catch (err) {
      const message = userFacingErrorMessage(err, 'Could not create the project');
      return { ok: false, error: message };
    }
    if (!prepared.ok) return prepared;
    return finishProjectCreate(ctx, prepared);
  },
});

type ProjectCreateOk = { ok: true; projectId: string; notionPageId: string; reused: boolean };
type ProjectCreateResult = ProjectCreateOk | { ok: false; error: string; status?: 409 };

async function finishProjectCreate(
  ctx: ActionCtx,
  ready: Extract<Prepared, { ok: true }>,
): Promise<ProjectCreateResult> {
  const owner = projectCreateOwner({
    clientNotionPageId: ready.clientNotionPageId,
    writebackEnabled: writebackAllowed(),
  });
  if (owner === 'portal' || !ready.properties) {
    return ctx.runMutation(internal.projectCreate.insertPortalProject, {
      orgId: ready.orgId,
      name: ready.draft.name,
      externalId: ready.draft.externalId,
      publish: ready.draft.publish,
    });
  }
  const prepared = { orgId: ready.orgId, properties: ready.properties };

  const queued = await ctx.runMutation(internal.sync.outbox.enqueue, {
    idempotencyKey: projectCreateIdempotencyKey(prepared.properties['External ID']),
    kind: 'project-create',
    orgId: prepared.orgId,
    database: 'projects',
    payload: JSON.stringify({ properties: prepared.properties }),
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
      if (resume.projectId) {
        return {
          ok: true,
          projectId: resume.projectId,
          notionPageId: resume.notionPageId,
          reused: true,
        };
      }
      const fields = projectCreateConvexFields(prepared.properties);
      const projectId = await ctx.runMutation(internal.sync.upsert.upsertProject, {
        notionPageId: resume.notionPageId,
        orgId: prepared.orgId,
        name: fields.name,
        status: fields.status,
        type: fields.type,
        archive: fields.archive,
        publishToWarehaus: fields.publishToWarehaus,
        externalId: fields.externalId,
        source: fields.source,
      });
      return { ok: true, projectId, notionPageId: resume.notionPageId, reused: true };
    }
  }

  const processed = await ctx.runAction(internal.sync.outboxWork.processOne, {
    id: queued.outboxId,
  });
  if (!processed.ok) return processed;
  if (processed.projectId) {
    return {
      ok: true,
      projectId: processed.projectId,
      notionPageId: processed.notionPageId,
      reused: processed.reused,
    };
  }

  const fields = projectCreateConvexFields(prepared.properties);
  const projectId = await ctx.runMutation(internal.sync.upsert.upsertProject, {
    notionPageId: processed.notionPageId,
    orgId: prepared.orgId,
    name: fields.name,
    status: fields.status,
    type: fields.type,
    archive: fields.archive,
    publishToWarehaus: fields.publishToWarehaus,
    externalId: fields.externalId,
    source: fields.source,
  });

  return {
    ok: true,
    projectId,
    notionPageId: processed.notionPageId,
    reused: processed.reused,
  };
}

/** Same property builder and outbox path as the staff form. The caller is a staff API token. Publish stays off unless the caller opts in. */
export const prepareForToken = internalQuery({
  args: {
    orgId: v.id('clients'),
    name: v.string(),
    externalId: v.string(),
    publishToWarehaus: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const client = await ctx.db.get(args.orgId);
    if (!client || !clientIsStaffVisible(client)) {
      return { ok: false as const, error: 'Client not found' };
    }
    return prepareFor(client, args.name, args.externalId, args.publishToWarehaus === true);
  },
});

export const createForToken = internalAction({
  args: {
    orgId: v.id('clients'),
    name: v.string(),
    externalId: v.string(),
    publishToWarehaus: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<ProjectCreateResult> => {
    const prepared = await ctx.runQuery(internal.projectCreate.prepareForToken, args);
    if (!prepared.ok) return prepared;
    return finishProjectCreate(ctx, prepared);
  },
});
