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
  migrateDesignSystemUrl,
  normalizeSourceLink,
  reorderSourceLinks,
  sameSourceLinks,
  type SourceLink,
} from './_lib/sourceLinks';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';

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

const DESIGN_SYSTEM_MIGRATION_PAGE = 50;

/**
 * One-off: moves each project's old `designSystemUrl` onto its source links
 * (ADR-0012). The Figma link with the same file key is marked as the design
 * system file, or a new marked Figma link is added; a link staff already
 * marked keeps the mark. Then the old field is cleared. A value with no Figma
 * file key, or a project already holding 20 links, is left alone and reported.
 *
 * One page of projects per call; run again with the returned cursor until
 * `isDone`. Without `apply` it writes nothing and reports what it would do.
 *
 * Shared dev first (graceful-mastiff-960):
 *   npx convex run projectSourceLinks:migrateDesignSystemUrls '{}'
 *   npx convex run projectSourceLinks:migrateDesignSystemUrls '{"apply":true}'
 * Production (unique-turtle-383) only after Peter's Deploy to main, by Peter.
 */
export const migrateDesignSystemUrls = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), apply: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const apply = args.apply === true;
    const page = await ctx.db
      .query('projects')
      .paginate({ cursor: args.cursor ?? null, numItems: DESIGN_SYSTEM_MIGRATION_PAGE });
    const projects: { projectId: Id<'projects'>; name: string; url: string; action: string; linkId?: string }[] = [];
    let wrote = 0;
    for (const project of page.page) {
      const url = project.designSystemUrl;
      const plan = migrateDesignSystemUrl(project.sourceLinks, url, () => crypto.randomUUID());
      if (plan.action === 'none') continue;
      projects.push({
        projectId: project._id,
        name: project.name,
        url: url ?? '',
        action: plan.action,
        ...('linkId' in plan ? { linkId: plan.linkId } : {}),
      });
      if (!apply || !('links' in plan)) continue;
      const linksChanged = !sameSourceLinks(project.sourceLinks ?? [], plan.links);
      await ctx.db.patch(project._id, {
        ...(linksChanged ? { sourceLinks: plan.links } : {}),
        designSystemUrl: undefined,
      });
      wrote += 1;
    }
    return {
      dryRun: !apply,
      scanned: page.page.length,
      projects,
      wrote,
      cursor: page.isDone ? null : page.continueCursor,
      isDone: page.isDone,
    };
  },
});
