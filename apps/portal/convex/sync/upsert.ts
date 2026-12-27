import {
  clientIsStaffVisible,
  companyNameKey,
  decideResourceLink,
  isApprovedInternalWarehausProject,
  isOrgVisibleToClients,
  isWarehausInternalClient,
  mergePulledTask,
  pullFieldsChanged,
  pullUpdatedAt,
  storedPullLastEditedTime,
  projectCountsForTaskGate,
  projectStaffVisibleForTasks,
  resolveParentLink,
  taskTouchesIncrementalSet,
} from '@warehaus/portal-sync';
import { pulledAuthUserId } from '../_lib/devAccess';
import { authMirrorAllowedHere } from './notion';
import { heldTaskProjectId } from '../_lib/milestoneDetails';
import { v } from 'convex/values';
import { notionWriteAllowedForTask } from '../_lib/milestoneReview';
import { isPortalResource } from '../_lib/portalResources';
import { mergeSeed, seedFromNotion } from '../_lib/sourceLinks';
import { internal } from '../_generated/api';
import { internalMutation, internalQuery } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { matchingQuarantineId } from '../_lib/quarantineRow';
import { linkTaskToCreateMilestone, milestoneIdFromPayload } from '../_lib/taskMilestoneLink';
import { ensureSourceLinks } from '../_lib/taskSourceLinks';
import { applyPulledTaskChange, deleteUnsentStageRows } from '../_lib/taskChange';

const hiddenReasonArg = v.optional(
  v.union(v.literal('gate'), v.literal('ancestor'), v.literal('trashed')),
);

function visibilityStamp(
  hiddenReason: 'gate' | 'ancestor' | 'trashed' | undefined,
  now: number,
  existing: boolean,
) {
  if (hiddenReason) return { syncHiddenAt: now, syncHiddenReason: hiddenReason };
  if (existing) return { syncHiddenAt: undefined, syncHiddenReason: undefined };
  return {};
}

export const upsertClient = internalMutation({
  args: {
    notionPageId: v.string(),
    companyName: v.string(),
    slug: v.string(),
    status: v.string(),
    portalAccess: v.union(v.literal('Enabled'), v.literal('Disabled')),
    primaryEmail: v.optional(v.string()),
    phone: v.optional(v.string()),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    hiddenReason: hiddenReasonArg,
  },
  handler: async (ctx, args) => {
    const { hiddenReason, ...fields } = args;
    const existing = await ctx.db
      .query('clients')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    const now = Date.now();
    const patch = {
      ...fields,
      nameKey: companyNameKey(args.companyName),
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
    };
    if (existing) {
      // taskPlatform is portal-owned and is not in this patch, so a pull leaves it.
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('clients', patch);
  },
});

export const upsertProject = internalMutation({
  args: {
    notionPageId: v.string(),
    orgId: v.id('clients'),
    name: v.string(),
    description: v.optional(v.string()),
    status: v.string(),
    progress: v.optional(v.number()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    liveUrl: v.optional(v.string()),
    figmaLink: v.optional(v.string()),
    docsUrl: v.optional(v.string()),
    stack: v.optional(v.array(v.string())),
    type: v.array(v.string()),
    archive: v.boolean(),
    publishToWarehaus: v.boolean(),
    priority: v.optional(v.string()),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    hiddenReason: hiddenReasonArg,
  },
  handler: async (ctx, args) => {
    const { hiddenReason, ...fields } = args;
    const existing = await ctx.db
      .query('projects')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    const now = Date.now();
    // Source links are copied from the Notion Figma Link and Docs URL once.
    // After sourceLinksSeededAt is set, a pull never touches sourceLinks again.
    const seed =
      existing?.sourceLinksSeededAt == null
        ? {
            sourceLinks: mergeSeed(existing?.sourceLinks ?? [], seedFromNotion(fields.figmaLink, fields.docsUrl)),
            sourceLinksSeededAt: now,
          }
        : {};
    const patch = {
      ...fields,
      ...seed,
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('projects', patch);
  },
});

/** Stored edit time and description source, so a pull can skip unchanged page bodies. */
export const taskEditStamp = internalQuery({
  args: { notionPageId: v.string() },
  handler: async (ctx, { notionPageId }) => {
    const row = await ctx.db
      .query('tasks')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', notionPageId))
      .unique();
    if (!row) return null;
    return {
      lastEditedTime: row.lastEditedTime ?? null,
      descriptionSource: row.descriptionSource ?? null,
    };
  },
});

export const upsertTask = internalMutation({
  args: {
    notionPageId: v.string(),
    orgId: v.id('clients'),
    projectId: v.id('projects'),
    name: v.string(),
    status: v.string(),
    isDone: v.boolean(),
    date: v.optional(v.string()),
    assigneeName: v.optional(v.string()),
    stage: v.optional(v.union(v.string(), v.null())),
    parentNotionPageId: v.optional(v.union(v.string(), v.null())),
    resourceNotionIds: v.optional(v.array(v.string())),
    pullRequestUrl: v.optional(v.union(v.string(), v.null())),
    figmaFrame: v.optional(v.union(v.string(), v.null())),
    repoBranch: v.optional(v.union(v.string(), v.null())),
    nextAction: v.optional(v.union(v.string(), v.null())),
    lastEditedTime: v.optional(v.union(v.string(), v.null())),
    publishToWarehaus: v.boolean(),
    estimate: v.optional(v.string()),
    priority: v.optional(v.string()),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    description: v.optional(v.union(v.string(), v.null())),
    descriptionSource: v.optional(
      v.union(v.literal('body'), v.literal('property'), v.literal('none'), v.null()),
    ),
    hiddenReason: hiddenReasonArg,
    syncNotice: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const { hiddenReason, syncNotice, description, descriptionSource, nextAction, figmaFrame, repoBranch, assigneeName, ...fields } = args;
    const existing = await ctx.db
      .query('tasks')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    if (
      existing &&
      !notionWriteAllowedForTask({ source: existing.source, notionPageId: existing.notionPageId })
    ) {
      return existing._id;
    }
    if (!notionWriteAllowedForTask({ source: args.source, notionPageId: args.notionPageId })) {
      return existing?._id ?? null;
    }
    const now = Date.now();
    const merged = mergePulledTask(existing, {
      name: fields.name,
      notionPageId: args.notionPageId,
      status: fields.status,
      isDone: fields.isDone,
      stage: fields.stage ?? null,
      lastEditedTime: fields.lastEditedTime ?? null,
      priority: fields.priority ?? null,
      nextAction: nextAction ?? null,
      date: fields.date ?? null,
      estimate: fields.estimate ?? null,
      source: fields.source ?? null,
      publishToWarehaus: fields.publishToWarehaus,
      ...(description !== undefined || descriptionSource !== undefined ? { description, descriptionSource } : {}),
      ...(fields.resourceNotionIds !== undefined ? { resourceNotionIds: fields.resourceNotionIds } : {}),
    });
    const descriptionPatch = merged.description
      ? {
          description: merged.description.description ?? undefined,
          descriptionSource: merged.description.descriptionSource ?? undefined,
        }
      : {};
    const fieldStamps = merged.fieldStamps;
    const { status, isDone, stage, priority } = merged;
    const mergedNextAction = merged.nextAction;
    const mergedDescription = merged.description ? merged.description.description : (existing?.description ?? null);
    const before = existing
      ? {
          name: existing.name,
          date: existing.date ?? null,
          description: existing.description ?? null,
          status: existing.status,
          isDone: existing.isDone,
          stage: existing.stage ?? null,
          priority: existing.priority ?? null,
          nextAction: existing.nextAction ?? null,
          pullRequestUrl: existing.pullRequestUrl ?? null,
          figmaFrame: existing.figmaFrame ?? null,
          repoBranch: existing.repoBranch ?? null,
        }
      : null;
    const after = {
      name: fields.name,
      date: merged.date,
      description: mergedDescription,
      status,
      isDone,
      stage,
      priority,
      nextAction: mergedNextAction,
      pullRequestUrl: fields.pullRequestUrl ?? null,
      figmaFrame: figmaFrame ?? null,
      repoBranch: repoBranch ?? null,
    };
    const fieldsChanged = pullFieldsChanged(before, after);
    const linksChanged = existing
      ? await ensureSourceLinks(ctx, {
          orgId: args.orgId,
          taskId: existing._id,
          pullRequestUrl: fields.pullRequestUrl,
          figmaFrame,
          repoBranch,
        })
      : false;
    const updatedAt = pullUpdatedAt({
      previousUpdatedAt: existing?.updatedAt,
      now,
      fieldsChanged,
      linksChanged,
    });
    // Tasks.Projects is SERVER. A portal move is not written to Notion, and
    // this pull must not put the task back on the old project.
    const heldProject = heldTaskProjectId({
      held: existing?.portalProjectId,
      incoming: fields.projectId,
    });
    const patch = {
      ...fields,
      projectId: heldProject.projectId,
      ...(heldProject.clearHold ? { portalProjectId: undefined } : {}),
      stage,
      date: merged.date ?? undefined,
      estimate: merged.estimate ?? undefined,
      source: merged.source ?? undefined,
      publishToWarehaus: merged.publishToWarehaus,
      ...(merged.resourceNotionIds ? { resourceNotionIds: merged.resourceNotionIds } : {}),
      lastEditedTime: storedPullLastEditedTime(merged.lastEditedTime, existing?.lastEditedTime),
      ...merged.stagePatch,
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
      ...descriptionPatch,
      status,
      isDone,
      priority: priority ?? undefined,
      nextAction: mergedNextAction,
      ...(existing?.assigneeContactId
        ? {}
        : assigneeName?.trim()
          ? { assigneeName: assigneeName.trim() }
          : existing
            ? { assigneeName: undefined }
            : {}),
      figmaFrame: figmaFrame ?? null,
      repoBranch: repoBranch ?? null,
      ...(Object.keys(fieldStamps).length > 0 ? { fieldStamps } : {}),
      ...(updatedAt != null ? { updatedAt } : {}),
      ...(syncNotice
        ? { syncNotice }
        : syncNotice === null && existing
          ? { syncNotice: undefined }
          : {}),
    };
    // An existing task's pulled status goes through the Task change module (cause notion_pull).
    const taskId = existing
      ? (await applyPulledTaskChange(ctx, existing, patch, now), existing._id)
      : await ctx.db.insert('tasks', patch);
    if (!existing) {
      await ensureSourceLinks(ctx, {
        orgId: args.orgId,
        taskId,
        pullRequestUrl: fields.pullRequestUrl,
        figmaFrame,
        repoBranch,
      });
    }
    if (!existing) {
      const created = await ctx.db.get(taskId);
      if (created) {
        const creates = await ctx.db
          .query('notionOutbox')
          .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
          .collect();
        const payload = creates.find((row) => row.kind === 'create' && row.database === 'tasks')?.payload;
        const milestoneId = payload ? milestoneIdFromPayload(payload) : null;
        if (milestoneId) await linkTaskToCreateMilestone(ctx, created, milestoneId);
      }
    }
    if (merged.deleteUnsent) await deleteUnsentStageRows(ctx, args.notionPageId);
    if (merged.notice) {
      await ctx.runMutation(internal.invitesSync.recordStaffNotice, {
        orgId: args.orgId,
        message: merged.notice.message,
        edgeCase: merged.notice.edgeCase,
      });
    }
    return taskId;
  },
});

export const upsertContact = internalMutation({
  args: {
    notionPageId: v.string(),
    orgId: v.id('clients'),
    name: v.string(),
    email: v.string(),
    authUserId: v.optional(v.string()),
    role: v.union(
      v.literal('Client Admin'),
      v.literal('Client Member'),
      v.literal('Warehaus Staff'),
    ),
    portalAccess: v.union(v.literal('Enabled'), v.literal('Disabled')),
    phone: v.optional(v.string()),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    hiddenReason: hiddenReasonArg,
  },
  handler: async (ctx, args) => {
    const { hiddenReason, ...fields } = args;
    const byNotion = await ctx.db
      .query('contacts')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    const byEmail = await ctx.db
      .query('contacts')
      .withIndex('by_email', (q) => q.eq('email', args.email.toLowerCase()))
      .unique();
    const existing = byNotion ?? byEmail;
    const email = fields.email.toLowerCase();
    // Notion's Auth User ID is taken only where this deployment mirrors it.
    const authUserId = pulledAuthUserId({
      notionValue: fields.authUserId,
      localValue: existing?.authUserId,
      mirrorAllowed: authMirrorAllowedHere(),
    });
    const now = Date.now();
    const patch = {
      ...fields,
      email,
      authUserId,
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('contacts', patch);
  },
});

export const upsertSharedResource = internalMutation({
  args: {
    notionPageId: v.string(),
    orgId: v.id('clients'),
    projectId: v.optional(v.id('projects')),
    title: v.string(),
    description: v.optional(v.string()),
    type: v.optional(v.string()),
    url: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    byteSize: v.optional(v.number()),
    checksum: v.optional(v.string()),
    blobPathname: v.optional(v.string()),
    blobUrl: v.optional(v.string()),
    sourceNotionUrl: v.optional(v.string()),
    publishToWarehaus: v.boolean(),
    archive: v.boolean(),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    hiddenReason: hiddenReasonArg,
  },
  handler: async (ctx, args) => {
    const { hiddenReason, ...fields } = args;
    const existing = await ctx.db
      .query('sharedResources')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    // A Portal resource is Convex-only. A pull never creates or overwrites one.
    if (isPortalResource(existing)) return existing!._id;
    if (isPortalResource({ notionPageId: args.notionPageId })) return null;
    const now = Date.now();
    // Preserve Blob metadata when this pull did not re-copy (undefined args).
    const patch = {
      ...fields,
      mimeType: fields.mimeType ?? existing?.mimeType,
      byteSize: fields.byteSize ?? existing?.byteSize,
      checksum: fields.checksum ?? existing?.checksum,
      blobPathname: fields.blobPathname ?? existing?.blobPathname,
      blobUrl: fields.blobUrl ?? existing?.blobUrl,
      sourceNotionUrl: fields.sourceNotionUrl ?? existing?.sourceNotionUrl,
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('sharedResources', patch);
  },
});

export const upsertClientDoc = internalMutation({
  args: {
    notionPageId: v.string(),
    orgId: v.id('clients'),
    projectId: v.optional(v.id('projects')),
    title: v.string(),
    summary: v.optional(v.string()),
    docType: v.string(),
    order: v.optional(v.number()),
    body: v.optional(v.string()),
    status: v.union(v.literal('Draft'), v.literal('Published')),
    publishToWarehaus: v.boolean(),
    externalId: v.optional(v.string()),
    source: v.optional(v.string()),
    hiddenReason: hiddenReasonArg,
  },
  handler: async (ctx, args) => {
    const { hiddenReason, ...fields } = args;
    const existing = await ctx.db
      .query('clientDocs')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .unique();
    const now = Date.now();
    const patch = {
      ...fields,
      ...visibilityStamp(hiddenReason, now, Boolean(existing)),
      lastSyncedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('clientDocs', patch);
  },
});

/** Replace Blob image rows for a Client Doc after body sync. */
export const replaceClientDocImages = internalMutation({
  args: {
    orgId: v.id('clients'),
    docId: v.id('clientDocs'),
    images: v.array(
      v.object({
        blobPathname: v.string(),
        blobUrl: v.string(),
        alt: v.optional(v.string()),
        checksum: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { orgId, docId, images }) => {
    const existing = await ctx.db
      .query('clientDocImages')
      .withIndex('by_orgId_docId', (q) => q.eq('orgId', orgId).eq('docId', docId))
      .collect();
    for (const row of existing) {
      await ctx.db.delete(row._id);
    }
    const now = Date.now();
    for (const img of images) {
      await ctx.db.insert('clientDocImages', {
        orgId,
        docId,
        blobPathname: img.blobPathname,
        blobUrl: img.blobUrl,
        alt: img.alt,
        checksum: img.checksum,
        lastSyncedAt: now,
      });
    }
  },
});

export const getSyncMeta = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    return ctx.db
      .query('syncMeta')
      .withIndex('by_key', (q) => q.eq('key', key))
      .unique();
  },
});

export const writeQuarantine = internalMutation({
  args: {
    orgId: v.optional(v.id('clients')),
    notionPageId: v.string(),
    database: v.string(),
    reason: v.string(),
    payload: v.optional(v.string()),
    editedAtMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('quarantine')
      .withIndex('by_notionPageId', (q) => q.eq('notionPageId', args.notionPageId))
      .collect();
    const matchId = matchingQuarantineId(
      existing.map((row) => ({
        id: row._id,
        notionPageId: row.notionPageId,
        editedAtMs: row.editedAtMs ?? null,
      })),
      args,
    );
    if (matchId) return matchId;
    return ctx.db.insert('quarantine', {
      ...args,
      createdAt: Date.now(),
    });
  },
});

export const writeSyncMeta = internalMutation({
  args: {
    key: v.string(),
    /** When true, persist lastSyncedAt. Omit to leave the cursor unchanged. */
    setLastSyncedAt: v.optional(v.boolean()),
    lastSyncedAt: v.optional(v.number()),
    /** When true and lastError is empty, remove the stored error. */
    clearLastError: v.optional(v.boolean()),
    lastError: v.optional(v.string()),
    details: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('syncMeta')
      .withIndex('by_key', (q) => q.eq('key', args.key))
      .unique();

    const patch: {
      lastSyncedAt?: number;
      lastError?: string;
      details?: string;
    } = {};
    if (args.setLastSyncedAt) {
      if (args.lastSyncedAt === undefined) {
        throw new Error('writeSyncMeta setLastSyncedAt requires lastSyncedAt');
      }
      patch.lastSyncedAt = args.lastSyncedAt;
    }
    if (args.lastError) {
      patch.lastError = args.lastError;
    } else if (args.clearLastError) {
      patch.lastError = undefined;
    }
    if (args.details !== undefined) patch.details = args.details;

    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return ctx.db.insert('syncMeta', {
      key: args.key,
      ...(patch.lastSyncedAt !== undefined ? { lastSyncedAt: patch.lastSyncedAt } : {}),
      ...(args.lastError ? { lastError: args.lastError } : {}),
      ...(args.details !== undefined ? { details: args.details } : {}),
    });
  },
});

export const resolveIds = internalMutation({
  args: {},
  handler: async (ctx) => {
    const clients = await ctx.db.query('clients').collect();
    const projects = await ctx.db.query('projects').collect();
    const clientEnabledByNotion: Record<string, boolean> = {};
    const clientStaffVisibleByNotion: Record<string, boolean> = {};
    const warehausInternalByNotion: Record<string, boolean> = {};
    const enabledClientIds = new Set<Id<'clients'>>();
    const staffVisibleClientIds = new Set<Id<'clients'>>();
    const warehausInternalOrgIds = new Set<Id<'clients'>>();
    for (const client of clients) {
      const enabled = isOrgVisibleToClients(client);
      clientEnabledByNotion[client.notionPageId] = enabled;
      const staffVisible = clientIsStaffVisible(client);
      clientStaffVisibleByNotion[client.notionPageId] = staffVisible;
      if (enabled) enabledClientIds.add(client._id);
      if (staffVisible) staffVisibleClientIds.add(client._id);
      const internal = isWarehausInternalClient({
        slug: client.slug,
        externalId: client.externalId,
      });
      warehausInternalByNotion[client.notionPageId] = internal;
      if (internal) warehausInternalOrgIds.add(client._id);
    }
    return {
      clientByNotion: Object.fromEntries(
        clients.map((c) => [c.notionPageId, c._id as Id<'clients'>]),
      ),
      clientEnabledByNotion,
      clientStaffVisibleByNotion,
      warehausInternalByNotion,
      projectByNotion: Object.fromEntries(
        projects.map((p) => [p.notionPageId, p._id as Id<'projects'>]),
      ),
      projectOrgByNotion: Object.fromEntries(
        projects.map((p) => [p.notionPageId, p.orgId as Id<'clients'>]),
      ),
      projectVisibleByNotion: Object.fromEntries(
        projects.map((p) => [
          p.notionPageId,
          p.publishToWarehaus &&
            !p.archive &&
            !p.type.includes('Internal') &&
            p.syncHiddenAt == null &&
            enabledClientIds.has(p.orgId),
        ]),
      ),
      projectTaskParentByNotion: Object.fromEntries(
        projects.map((p) => {
          // Staff roster. Client reads still use isOrgVisibleToClients.
          const visibleToClients = projectStaffVisibleForTasks({
            publishToWarehaus: p.publishToWarehaus,
            archive: p.archive,
            types: p.type,
            syncHiddenAt: p.syncHiddenAt,
            clientStaffVisible: staffVisibleClientIds.has(p.orgId),
          });
          return [
            p.notionPageId,
            projectCountsForTaskGate({
              visibleToClients,
              approvedInternal: isApprovedInternalWarehausProject({
                types: p.type,
                publishToWarehaus: p.publishToWarehaus,
                archive: p.archive,
                clientIsWarehausInternal: warehausInternalOrgIds.has(p.orgId),
              }),
              hiddenReason: p.syncHiddenReason ?? null,
            }),
          ];
        }),
      ),
    };
  },
});

/**
 * Resolve parent links and resource joins after a pull. Mismatches are quarantined.
 * A full pull visits every task. An incremental pull passes the Notion ids it
 * touched and skips tasks that cannot see those ids.
 */
export const resolveTaskGraph = internalMutation({
  args: { notionPageIds: v.optional(v.array(v.string())) },
  handler: async (ctx, { notionPageIds }) => {
    const touched = notionPageIds ? new Set(notionPageIds) : null;
    const tasks = await ctx.db.query('tasks').collect();
    const resources = await ctx.db.query('sharedResources').collect();
    const byNotion = new Map(tasks.map((task) => [task.notionPageId, task]));
    const resourceByNotion = new Map(resources.map((row) => [row.notionPageId, row]));
    for (const task of tasks) {
      if (
        !taskTouchesIncrementalSet(
          {
            notionPageId: task.notionPageId,
            parentNotionPageId: task.parentNotionPageId,
            resourceNotionIds: task.resourceNotionIds,
          },
          touched,
        )
      ) {
        continue;
      }
      const parentNotionId = task.parentNotionPageId ?? null;
      const parent = parentNotionId ? byNotion.get(parentNotionId) ?? null : null;
      const decision = resolveParentLink({
        parentNotionId,
        taskOrgId: task.orgId,
        parent: parent
          ? { orgId: parent.orgId, hasParent: Boolean(parent.parentNotionPageId) }
          : null,
      });
      if (decision.quarantine) {
        const notionPageId = `${task.notionPageId}:parent`;
        const prior = await ctx.db
          .query('quarantine')
          .withIndex('by_notionPageId', (q) => q.eq('notionPageId', notionPageId))
          .collect();
        if (prior.length === 0) {
          await ctx.db.insert('quarantine', {
            orgId: task.orgId,
            notionPageId,
            database: 'tasks',
            reason: decision.quarantine,
            createdAt: Date.now(),
          });
        }
      }
      const parentTaskId = decision.link && parent ? parent._id : undefined;
      if ((task.parentTaskId ?? undefined) !== parentTaskId) {
        await ctx.db.patch(task._id, { parentTaskId });
      }
      if (task.resourceNotionIds == null) continue;
      const existing = await ctx.db
        .query('taskResources')
        .withIndex('by_orgId_taskId', (q) => q.eq('orgId', task.orgId).eq('taskId', task._id))
        .collect();
      for (const link of existing) await ctx.db.delete(link._id);
      for (const notionId of task.resourceNotionIds) {
        const resource = resourceByNotion.get(notionId) ?? null;
        const choice = decideResourceLink(task.orgId, resource ? String(resource.orgId) : null);
        if (choice === 'store' && resource && resource.orgId === task.orgId) {
          await ctx.db.insert('taskResources', {
            orgId: task.orgId,
            taskId: task._id,
            resourceId: resource._id,
          });
        } else if (choice === 'quarantine') {
          const notionPageId = `${task.notionPageId}:resource:${notionId}`;
          const prior = await ctx.db
            .query('quarantine')
            .withIndex('by_notionPageId', (q) => q.eq('notionPageId', notionPageId))
            .collect();
          if (prior.length === 0) {
            await ctx.db.insert('quarantine', {
              orgId: task.orgId,
              notionPageId,
              database: 'taskResources',
              reason: 'Resource belongs to another client',
              createdAt: Date.now(),
            });
          }
        }
      }
    }
  },
});
