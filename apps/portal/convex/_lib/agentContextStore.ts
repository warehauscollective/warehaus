import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import {
  AGENT_CONTEXT_RULES,
  RESOURCE_LIMIT,
  buildAgentContext,
  buildFullAgentContext,
  type AgentContext,
  type AgentContextInput,
  type AgentContextKind,
} from './agentContext';
import { designTaskProtocol, type DesignStep } from './designSystemProtocol';
import { milestoneBrief } from './milestoneGrill';
import { readProjectContext } from './projectContextStore';
import { runnerSources } from './sourceLinks';

/**
 * The Agent context for one runner job (ADR-0016). Every read is a point read
 * or one bounded indexed range: the milestone, its project, the project's
 * context rows (`readProjectContext`) only when the kind uses them, and at most
 * RESOURCE_LIMIT milestone resources (title and link only).
 *
 * Give a milestone, or a project for a job that has none (assist on a new
 * milestone form). The caller decides who may call.
 */
export type ReadAgentContextArgs = {
  kind: AgentContextKind;
  milestoneId?: Id<'milestones'>;
  projectId?: Id<'projects'>;
  task?: { title: string; detail?: string | null } | null;
  formText?: string | null;
  /** A milestone with a design task. Only the Cursor build uses it. */
  visual?: boolean;
  /** Which rules a design task's protocol ends with (ADR-0018). Only a design task uses it. */
  designStep?: DesignStep | 'setup' | null;
};

async function readResources(ctx: QueryCtx, milestone: Doc<'milestones'>) {
  const links = await ctx.db
    .query('milestoneResources')
    .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
    .take(RESOURCE_LIMIT + 1);
  const ordered = links.sort((a, b) => a.sortOrder - b.sortOrder);
  const more = Math.max(0, ordered.length - RESOURCE_LIMIT);
  const resources: Array<{ title: string; url: string | null }> = [];
  for (const link of ordered.slice(0, RESOURCE_LIMIT)) {
    const resource = await ctx.db.get(link.resourceId);
    if (!resource || resource.orgId !== milestone.orgId || resource.archive) continue;
    resources.push({ title: resource.title, url: resource.url ?? resource.blobUrl ?? null });
  }
  return { resources, more };
}

export async function readAgentContext(ctx: QueryCtx, args: ReadAgentContextArgs): Promise<AgentContext> {
  const rule = AGENT_CONTEXT_RULES[args.kind];
  const milestone = args.milestoneId ? await ctx.db.get(args.milestoneId) : null;
  if (args.milestoneId && !milestone) throw new ConvexError('Milestone not found');
  const projectId = milestone?.projectId ?? args.projectId;
  if (!projectId) throw new ConvexError('Agent context needs a milestone or a project');
  if (milestone && args.projectId && milestone.projectId !== args.projectId) {
    throw new ConvexError('Milestone is not in this project');
  }
  const project = await ctx.db.get(projectId);
  if (!project) throw new ConvexError('Project not found');

  const needsProjectContext = rule.projectBrief !== 'no' || rule.glossary || rule.decisions;
  const projectContext = needsProjectContext ? await readProjectContext(ctx, projectId) : null;
  const sources = runnerSources(project.sourceLinks, milestone?.figmaUrl);
  const { resources, more } =
    rule.resources && milestone ? await readResources(ctx, milestone) : { resources: [], more: 0 };

  const input: AgentContextInput = {
    kind: args.kind,
    project: { name: project.name, sourceLinks: project.sourceLinks ?? null },
    projectContext,
    milestone: milestone
      ? {
          name: milestone.name,
          objective: milestone.objective,
          goals: milestone.goals,
          brief: milestoneBrief(milestone),
          visual: args.visual === true,
        }
      : null,
    sources,
    resources,
    resourcesMore: more,
    task: args.task ?? null,
    formText: args.formText ?? null,
    protocol: rule.protocol ? designTaskProtocol(args.designStep ?? null) : undefined,
  };
  return buildAgentContext(input);
}

/**
 * The full view for MCP `get_project_context` (GET /api/v1/context) and the
 * Context tab (ADR-0016, decision 1): the project context as stored, plus the
 * module's sources, design-system file and untrimmed sections. One indexed
 * read of the project's context rows and one point read of the project.
 */
export async function readFullAgentContext(ctx: QueryCtx, projectId: Id<'projects'>) {
  const view = await readProjectContext(ctx, projectId);
  const project = await ctx.db.get(projectId);
  if (!project) throw new ConvexError('Project not found');
  const full = buildFullAgentContext({
    project: { name: project.name, sourceLinks: project.sourceLinks ?? null },
    projectContext: view,
    sources: runnerSources(project.sourceLinks),
  });
  return {
    ...view,
    designSystemUrl: full.designSystem.marked?.url ?? null,
    appFileUrl: full.designSystem.app?.url ?? null,
    ...full,
  };
}
