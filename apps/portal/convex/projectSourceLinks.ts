import { v } from 'convex/values';
import { adminMutation } from './_lib/wrappers';
import { PortalAuthError } from './_lib/identity';
import {
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NOT_FOUND,
  SOURCE_LINK_ORDER_MISMATCH,
  keepDesignSystemMark,
  markDesignSystemLink,
  normalizeSourceLink,
  reorderSourceLinks,
  sameSourceLinks,
  type SourceLink,
} from './_lib/sourceLinks';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';

/**
 * Staff edit a project's source links. Each mutation reads the project once,
 * skips the patch when nothing changes, and never writes to Notion. At most
 * one Figma link carries the design-system mark; `setDesignSystem` sets,
 * moves and clears it.
 */

const kindArg = v.union(v.literal('figma'), v.literal('doc'), v.literal('other'));
const linkArgs = {
  url: v.string(),
  kind: kindArg,
  name: v.string(),
  note: v.optional(v.union(v.string(), v.null())),
};

async function loadProject(ctx: MutationCtx, projectId: Id<'projects'>): Promise<Doc<'projects'>> {
  const project = await ctx.db.get(projectId);
  if (!project) throw new PortalAuthError('Project not found', 'FORBIDDEN');
  return project;
}

function normalized(input: { url: string; kind: SourceLink['kind']; name: string; note?: string | null }) {
  const result = normalizeSourceLink(input);
  if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
  return result.link;
}

async function save(ctx: MutationCtx, project: Doc<'projects'>, next: SourceLink[]) {
  const current = project.sourceLinks ?? [];
  if (sameSourceLinks(current, next)) return { ok: true as const, wrote: false, sourceLinks: current };
  await ctx.db.patch(project._id, { sourceLinks: next });
  return { ok: true as const, wrote: true, sourceLinks: next };
}

export const add = adminMutation({
  args: { projectId: v.id('projects'), ...linkArgs },
  handler: async (ctx, { projectId, ...input }) => {
    const project = await loadProject(ctx, projectId);
    const current = project.sourceLinks ?? [];
    if (current.length >= SOURCE_LINK_LIMIT) throw new PortalAuthError(SOURCE_LINK_LIMIT_REACHED, 'FORBIDDEN');
    const link: SourceLink = { id: crypto.randomUUID(), ...normalized(input) };
    const result = await save(ctx, project, [...current, link]);
    return { ...result, id: link.id };
  },
});

export const update = adminMutation({
  args: { projectId: v.id('projects'), id: v.string(), ...linkArgs },
  handler: async (ctx, { projectId, id, ...input }) => {
    const project = await loadProject(ctx, projectId);
    const current = project.sourceLinks ?? [];
    const index = current.findIndex((link) => link.id === id);
    if (index < 0) throw new PortalAuthError(SOURCE_LINK_NOT_FOUND, 'FORBIDDEN');
    const next = [...current];
    next[index] = keepDesignSystemMark(current[index], { id, ...normalized(input) });
    return save(ctx, project, next);
  },
});

export const remove = adminMutation({
  args: { projectId: v.id('projects'), id: v.string() },
  handler: async (ctx, { projectId, id }) => {
    const project = await loadProject(ctx, projectId);
    const current = project.sourceLinks ?? [];
    return save(ctx, project, current.filter((link) => link.id !== id));
  },
});

export const reorder = adminMutation({
  args: { projectId: v.id('projects'), ids: v.array(v.string()) },
  handler: async (ctx, { projectId, ids }) => {
    const project = await loadProject(ctx, projectId);
    const current = project.sourceLinks ?? [];
    if (ids.length > SOURCE_LINK_LIMIT) throw new PortalAuthError(SOURCE_LINK_LIMIT_REACHED, 'FORBIDDEN');
    const next = reorderSourceLinks(current, ids);
    if (!next) throw new PortalAuthError(SOURCE_LINK_ORDER_MISMATCH, 'FORBIDDEN');
    return save(ctx, project, next);
  },
});

/**
 * Marks one Figma link as the project's design-system file, moving the mark
 * off any other link. A null id clears it.
 */
export const setDesignSystem = adminMutation({
  args: { projectId: v.id('projects'), id: v.union(v.string(), v.null()) },
  handler: async (ctx, { projectId, id }) => {
    const project = await loadProject(ctx, projectId);
    const result = markDesignSystemLink(project.sourceLinks ?? [], id);
    if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
    return save(ctx, project, result.links);
  },
});
