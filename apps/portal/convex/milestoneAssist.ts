import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalQuery, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { PortalAuthError, assertHostMatchesOrg, resolveIdentityFromContact } from './_lib/identity';
import {
  ANTHROPIC_MESSAGES_URL,
  ANTHROPIC_VERSION,
  GLOSSARY_TERM_LIMIT,
  MODEL_FAILED_MESSAGE,
  anthropicReplyText,
  anthropicRequestBody,
  authorizeMilestoneAssist,
  doneWhenPrompt,
  glossaryFromRows,
  improveBriefPrompt,
  parseDoneWhen,
  parseImprovedBrief,
  requireAnthropicKey,
  requireBrief,
  type AssistInput,
  type AssistPrompt,
  type GlossaryTerm,
} from './_lib/milestoneAssist';

/**
 * Milestone form assist (staff only). Improve brief and Generate from Brief.
 * Both actions read the glossary, call Anthropic from the server and write nothing.
 */

const assistArgs = {
  projectId: v.id('projects'),
  name: v.string(),
  brief: v.string(),
  hostSlug: v.optional(v.string()),
};

/** Auth plus the project glossary. Terms only, through the index, capped. Decisions are never read. */
export const prepare = internalQuery({
  args: {
    authUserId: v.string(),
    projectId: v.id('projects'),
    hostSlug: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ glossary: GlossaryTerm[] }> => {
    const contact = await ctx.db
      .query('contacts')
      .withIndex('by_authUserId', (q) => q.eq('authUserId', args.authUserId))
      .unique();
    const org = contact ? await ctx.db.get(contact.orgId) : null;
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
      client: org ? { _id: org._id, slug: org.slug, portalAccess: org.portalAccess } : null,
    });
    assertHostMatchesOrg(identity, args.hostSlug);
    authorizeMilestoneAssist(identity);

    const project = await ctx.db.get(args.projectId);
    if (!project) throw new ConvexError('Project not found');

    const rows = await ctx.db
      .query('projectContextEntries')
      .withIndex('by_projectId_kind_key', (q) => q.eq('projectId', args.projectId).eq('kind', 'term'))
      .take(GLOSSARY_TERM_LIMIT);
    return { glossary: glossaryFromRows(rows) };
  },
});

async function prepareAssist(
  ctx: ActionCtx,
  args: { projectId: Id<'projects'>; name: string; brief: string; hostSlug?: string },
): Promise<{ input: AssistInput; key: string }> {
  const auth = await ctx.auth.getUserIdentity();
  if (!auth) throw new PortalAuthError('Sign in to use AI assist', 'UNAUTHENTICATED');
  const { glossary } = await ctx.runQuery(internal.milestoneAssist.prepare, {
    authUserId: auth.subject,
    projectId: args.projectId,
    hostSlug: args.hostSlug,
  });
  const brief = requireBrief(args.brief);
  const key = requireAnthropicKey(process.env.ANTHROPIC_API_KEY);
  return { input: { name: args.name, brief, glossary }, key };
}

async function callAnthropic(key: string, prompt: AssistPrompt, maxTokens: number): Promise<string> {
  let response: Response;
  try {
    response = await fetch(ANTHROPIC_MESSAGES_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(anthropicRequestBody(prompt, maxTokens)),
    });
  } catch {
    throw new ConvexError(MODEL_FAILED_MESSAGE);
  }
  if (!response.ok) {
    console.warn(`milestoneAssist: Anthropic responded ${response.status}`);
    throw new ConvexError(MODEL_FAILED_MESSAGE);
  }
  let reply: unknown;
  try {
    reply = await response.json();
  } catch {
    throw new ConvexError(MODEL_FAILED_MESSAGE);
  }
  return anthropicReplyText(reply);
}

export const improveBrief = action({
  args: assistArgs,
  handler: async (ctx, args): Promise<{ brief: string }> => {
    const { input, key } = await prepareAssist(ctx, args);
    const text = await callAnthropic(key, improveBriefPrompt(input), 2000);
    return { brief: parseImprovedBrief(text) };
  },
});

export const generateDoneWhen = action({
  args: assistArgs,
  handler: async (ctx, args): Promise<{ doneWhen: string }> => {
    const { input, key } = await prepareAssist(ctx, args);
    const text = await callAnthropic(key, doneWhenPrompt(input), 600);
    return { doneWhen: parseDoneWhen(text) };
  },
});
