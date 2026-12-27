/**
 * Deploy to main (ADR-0009). Staff see how many Shipped milestones are not
 * deployed yet; Peter starts a deploy run. The Portal never deploys: it starts
 * the GitHub deploy workflow, and the workflow reports each step to
 * `DEPLOY_RUN_PATH`. Convex holds a token that can start workflows and read
 * commits, never one that can write to the repository or deploy.
 */

import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { ActionCtx, MutationCtx, QueryCtx } from './_generated/server';
import { httpAction, internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { closeAsk, markAskUrgent, openAsk, peterContactId, projectAskMilestone } from './_lib/askStore';
import {
  DEPLOY_CHECK_MIN_MS,
  DEPLOY_DID_NOT_START,
  DEPLOY_GITHUB_TOKEN_ENV,
  DEPLOY_LOG_PAGE_SIZE,
  DEPLOY_NO_REPORT,
  DEPLOY_NO_TARGET,
  DEPLOY_NOT_SET_UP,
  DEPLOY_NOTHING,
  DEPLOY_ONLY_PETER,
  DEPLOY_REPORT_SECRET_ENV,
  DEPLOY_SETTLE_MS,
  DEPLOY_RUNNING,
  DEPLOY_STALE,
  ALL_DEPLOY_PARTS,
  NO_DEPLOY_PARTS,
  applyDeployReport,
  cleanCommitSha,
  cleanFailureLog,
  cleanFailureReason,
  defaultDeployTargets,
  deployFailureLine,
  deployMark,
  deployPartlyDeployed,
  deployRetryRefusal,
  deployParts,
  deployRunActive,
  deploySkipSteps,
  deployStepStates,
  deployTargetFor,
  deployedCommitOf,
  deployTargetsAllowed,
  DEPLOY_MAC_ALREADY_RELEASED,
  macAlreadyReleased,
  isDeployReportEvent,
  isDeployStep,
  isMacStep,
  macDisabledReason,
  mainIsAhead,
  nextMacVersion,
  readCompare,
  runTargets,
  shortSha,
  stepsDoneOf,
  storedFailureReason,
  type DeployCommit,
  type DeployLogRow,
  type DeployParts,
  type DeployStep,
  type DeploySummary,
  type DeployWorkStep,
} from './_lib/deploy';
import { DEPLOY_FIX_WAITS, deployFixAloneOnMain, deployFixRedeployLine, deployFixStarter } from './_lib/deployFix';
import { deployResolutionView } from './_lib/deployResolutionStore';
import { isPeterEmail } from './_lib/milestoneReview';
import { PRODUCTION_DEPLOYMENT } from './_lib/reviewPreview';
import {
  authorizeWorkflowReport,
  passWorkflowReport,
  reportWhole,
  staleReportLine,
  workflowReportGate,
} from './_lib/workflowReport';
import { workflowRunEndedArgs } from './_lib/workflowRun';
import { adminMutation, adminQuery } from './_lib/wrappers';
import { latestMacRelease, latestVersion } from './runnerApp';

const stepValidator = v.union(
  v.literal('dispatch'),
  v.literal('convex'),
  v.literal('vercel'),
  v.literal('mac_build'),
  v.literal('mac_sign'),
  v.literal('mac_notarize'),
  v.literal('mac_publish'),
);
const eventValidator = v.union(
  v.literal('started'),
  v.literal('convex_ok'),
  v.literal('vercel_ok'),
  v.literal('mac_build_ok'),
  v.literal('mac_sign_ok'),
  v.literal('mac_notarize_ok'),
  v.literal('mac_publish_ok'),
  v.literal('failed'),
);
const targetValidator = v.union(v.literal('web'), v.literal('mac'));
const partsValidator = v.object({
  convexFunctions: v.boolean(),
  convexSchema: v.boolean(),
  portalWeb: v.boolean(),
  macApp: v.boolean(),
});

type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function envSet(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

/** Both secrets are in place, so a run can start and report back. */
function deploySetUp(): boolean {
  return envSet(DEPLOY_GITHUB_TOKEN_ENV) && envSet(DEPLOY_REPORT_SECRET_ENV);
}

function isPeter(identity: { role: string; email: string }): boolean {
  return identity.role === 'Warehaus Staff' && isPeterEmail(identity.email);
}

async function latestRun(ctx: QueryCtx, projectId: Id<'projects'>): Promise<Doc<'deployRuns'> | null> {
  return ctx.db
    .query('deployRuns')
    .withIndex('by_projectId', (q) => q.eq('projectId', projectId))
    .order('desc')
    .first();
}

export const DEPLOY_NO_MAC_FAILURE = 'Only a failed Mac app release can be retried';

const WEB_STEPS: readonly DeployWorkStep[] = ['convex', 'vercel'];

/**
 * Mac app or runner code changed between the last Mac app release and `main`.
 * A list from before Mac changes were measured from the release falls back:
 * with no release commit recorded the Mac app counts as changed (it was never
 * released from a known commit), otherwise the web compare's answer.
 */
function macChangedOf(pending: Doc<'projects'>['deployPending'] | null, ahead: boolean, releaseSha: string | null): boolean {
  if (pending?.macChanged != null) return pending.macChanged;
  if (!releaseSha) return true;
  return Boolean(ahead && pending?.parts?.macApp);
}

/** The failure line for a stored run. */
function runFailureLine(run: Doc<'deployRuns'>): string {
  return deployFailureLine(run.step, stepsDoneOf(run).includes('convex'), run.targets);
}

/** The project's milestone that owns a pull request number, if any. */
async function milestoneForPull(ctx: QueryCtx, projectId: Id<'projects'>, pr: number): Promise<Doc<'milestones'> | null> {
  const rows = await ctx.db
    .query('milestones')
    .withIndex('by_previewPrNumber', (q) => q.eq('previewPrNumber', pr))
    .take(4);
  return rows.find((row) => row.projectId === projectId && row.archivedAt == null) ?? null;
}

/** Splits the commits waiting on `main` into the milestones they merged and the rest. */
async function splitPending(
  ctx: QueryCtx,
  projectId: Id<'projects'>,
  commits: readonly DeployCommit[],
): Promise<{ milestones: Doc<'milestones'>[]; loose: DeployCommit[] }> {
  const milestones: Doc<'milestones'>[] = [];
  const loose: DeployCommit[] = [];
  const seen = new Set<string>();
  for (const commit of commits) {
    const milestone = commit.pr != null ? await milestoneForPull(ctx, projectId, commit.pr) : null;
    if (!milestone) {
      loose.push(commit);
      continue;
    }
    if (seen.has(milestone._id)) continue;
    seen.add(milestone._id);
    milestones.push(milestone);
  }
  return { milestones, loose };
}

/**
 * The counter and the confirm list for one project. Null when the project has
 * no deploy set up. Staff only.
 */
export const summary = adminQuery({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args): Promise<DeploySummary | null> => {
    const project = await ctx.db.get(args.projectId);
    if (!project) return null;
    const target = deployTargetFor(project.agentRepo);
    if (!target) return null;
    const deployed = deployedCommitOf(project, target);
    const pending = project.deployPending ?? null;
    const ahead = mainIsAhead(pending, deployed);
    const split = ahead && pending ? await splitPending(ctx, project._id, pending.commits) : { milestones: [], loose: [] };
    const waitingIds = new Set<string>(split.milestones.map((row) => row._id));
    const all = await ctx.db
      .query('milestones')
      .withIndex('by_projectId', (q) => q.eq('projectId', project._id))
      .collect();
    for (const row of all) {
      if (row.archivedAt == null && deployMark(row) === 'not-deployed') waitingIds.add(row._id);
    }
    const run = await latestRun(ctx, project._id);
    // A failed run for another commit than the one Deploy to main would take now
    // (main moved on, or the run released the Mac app from an older deployed
    // commit) is not shown: its Retry would rebuild that old commit and could
    // never pick up a fix. Deploy to main starts a new run for the new commit;
    // the failed run stays in the Deploys history.
    const now = ahead && pending ? pending.sha : deployed;
    const superseded = run?.status === 'failed' && pending != null && run.sha !== now;
    const shown = run && run.status !== 'done' && !superseded ? run : null;
    const release = await latestMacRelease(ctx);
    const current = release?.version ?? null;
    const macChanged = macChangedOf(pending, ahead, release?.sha ?? null);
    // Web parts come from the compare with the deployed commit; with nothing new
    // on `main` they are all unchanged. The Mac app part is measured from the
    // last Mac app release, so a Mac change that went out web only still shows.
    const webParts: DeployParts | null = !pending ? null : ahead ? (pending.parts ?? null) : NO_DEPLOY_PARTS;
    const parts: DeployParts | null = webParts ? { ...webParts, macApp: macChanged } : null;
    const viewerIsPeter = isPeter(ctx.identity);
    return {
      setUp: deploySetUp(),
      isPeter: viewerIsPeter,
      repo: target.repo,
      deployed: shortSha(deployed),
      waiting: waitingIds.size,
      ahead,
      // Nothing new on `main`: a Mac app release alone builds from the deployed commit.
      sha: ahead && pending ? pending.sha : pending ? deployed : null,
      milestones: split.milestones.map((row) => ({
        id: row._id,
        name: row.name,
        mergedAt: row.mergedAt ?? null,
        pr: row.previewPrNumber ?? null,
      })),
      loose: split.loose.map((commit) => ({ sha: shortSha(commit.sha), title: commit.title })),
      commitTotal: ahead && pending ? pending.total : 0,
      range: ahead && pending ? { from: shortSha(deployed), to: shortSha(pending.sha), count: pending.total } : null,
      parts,
      macVersion: { current, next: nextMacVersion(current) },
      defaultTargets: defaultDeployTargets(parts, ahead),
      macDisabledReason: macDisabledReason(viewerIsPeter),
      failureReason: shown && shown.status === 'failed' ? storedFailureReason(shown) : null,
      failureLog: shown && shown.status === 'failed' ? (shown.failureLog ?? null) : null,
      run: shown
        ? {
            id: shown._id,
            status: shown.status === 'done' ? 'running' : shown.status,
            step: shown.step ?? null,
            convexDone: stepsDoneOf(shown).includes('convex'),
            partlyDeployed: deployPartlyDeployed(shown),
            sha: shortSha(shown.sha),
            milestoneCount: shown.milestoneIds.length,
            failure: shown.status === 'failed' ? runFailureLine(shown) : null,
            workflowUrl: shown.workflowUrl ?? null,
            targets: runTargets(shown.targets),
            macVersion: runTargets(shown.targets).includes('mac') ? (shown.macVersion ?? null) : null,
            steps: deployStepStates(shown),
          }
        : null,
      resolution: shown?.status === 'failed' ? await deployResolutionView(ctx, shown) : null,
    };
  },
});

/**
 * The commit production web runs, so the Mac app window can tell its page is
 * an older build and reload (Mac App Updates, Matching the web). Only the
 * commit, nothing else about the deploy. Staff only, like the Mac app. One
 * indexed read of the newest run (every run is the Portal project's, the one
 * deploy target) and one get; null before the first recorded web deploy.
 */
export const webCommit = adminQuery({
  args: {},
  handler: async (ctx): Promise<{ sha: string } | null> => {
    const run = await ctx.db.query('deployRuns').order('desc').first();
    if (!run) return null;
    const project = await ctx.db.get(run.projectId);
    if (!project?.deployedCommit || !deployTargetFor(project.agentRepo)) return null;
    return { sha: project.deployedCommit };
  },
});

/**
 * The Deploys tab: Deploy to main runs for one project, newest first, at most
 * `DEPLOY_LOG_PAGE_SIZE` a page. Null when the project has no deploy target.
 * Staff only.
 */
export const history = adminQuery({
  args: { projectId: v.id('projects'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<{ page: DeployLogRow[]; isDone: boolean; continueCursor: string } | null> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || !deployTargetFor(project.agentRepo)) return null;
    const numItems = Math.max(1, Math.min(Math.floor(args.paginationOpts.numItems), DEPLOY_LOG_PAGE_SIZE));
    const result = await ctx.db
      .query('deployRuns')
      .withIndex('by_projectId', (q) => q.eq('projectId', project._id))
      .order('desc')
      .paginate({ ...args.paginationOpts, numItems });
    const page: DeployLogRow[] = [];
    for (const run of result.page) {
      const starter = await ctx.db.get(run.startedBy);
      const milestones: DeployLogRow['milestones'] = [];
      for (const milestoneId of run.milestoneIds) {
        const milestone = await ctx.db.get(milestoneId);
        if (milestone) milestones.push({ id: milestone._id, name: milestone.name });
      }
      page.push({
        id: run._id,
        status: run.status,
        step: run.step ?? null,
        convexDone: stepsDoneOf(run).includes('convex'),
        sha: shortSha(run.sha),
        attempt: run.attempt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt ?? null,
        startedBy: run.startedVia === 'deploy_fix' ? deployFixStarter(starter?.name ?? null) : (starter?.name ?? null),
        workflowUrl: run.workflowUrl ?? null,
        looseCount: run.looseCount,
        failure: run.status === 'failed' ? runFailureLine(run) : null,
        milestones,
        targets: runTargets(run.targets),
        stepsDone: stepsDoneOf(run),
        failureReason: run.status === 'failed' ? storedFailureReason(run) : null,
        macVersion: runTargets(run.targets).includes('mac') ? (run.macVersion ?? null) : null,
      });
    }
    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/**
 * Asks GitHub what `main` holds that production does not. Any staff member
 * may ask; the read is skipped when one ran in the last minute.
 */
export const check = adminMutation({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args): Promise<Outcome<{ started: boolean }>> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || !deployTargetFor(project.agentRepo)) return { ok: false, error: DEPLOY_NO_TARGET };
    if (!envSet(DEPLOY_GITHUB_TOKEN_ENV)) return { ok: true, started: false };
    const last = project.deployPending?.checkedAt ?? 0;
    // A list from before Mac changes were measured from the last release is compared again at once.
    const measured = project.deployPending == null || project.deployPending.macChanged != null;
    if (measured && Date.now() - last < DEPLOY_CHECK_MIN_MS) return { ok: true, started: false };
    await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: project._id });
    return { ok: true, started: true };
  },
});

export const deployContext = internalQuery({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (!project) return null;
    const target = deployTargetFor(project.agentRepo);
    if (!target) return null;
    const release = await latestMacRelease(ctx);
    return {
      repo: target.repo,
      workflow: target.workflow,
      deployed: deployedCommitOf(project, target),
      /** The commit the newest Mac app release was built from, when recorded. */
      macBase: release?.sha ?? null,
    };
  },
});

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/** One GitHub compare of `base` with `main`. Null when it fails. */
async function compareWithMain(token: string, repo: string, base: string): Promise<ReturnType<typeof readCompare>> {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/compare/${base}...main?per_page=100`, {
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    return readCompare(await response.json());
  } catch {
    return null;
  }
}

/**
 * Compares the deployed commit with `main`: the commits and the parts they
 * change. Then, when the last Mac app release was built from another commit,
 * one more bounded compare from that commit says whether the Mac app changed
 * since it was released. A failed first compare writes nothing; a failed Mac
 * compare counts the Mac app as changed, which only ticks its box.
 */
export const refreshMain = internalAction({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    const result = await compareMainAndStore(ctx, args.projectId);
    return { ok: result.ok };
  },
});

type MainCompare = { ok: false } | { ok: true; deployed: string; total: number; commits: DeployCommit[] };

/** The body of `refreshMain`: one bounded compare (two with the Mac app), stored. Returns what it compared. */
async function compareMainAndStore(ctx: ActionCtx, projectId: Id<'projects'>): Promise<MainCompare> {
  const token = process.env[DEPLOY_GITHUB_TOKEN_ENV]?.trim();
  if (!token) return { ok: false };
  const context = await ctx.runQuery(internal.deploys.deployContext, { projectId });
  if (!context) return { ok: false };
  const askedAt = Date.now();
  const compare = await compareWithMain(token, context.repo, context.deployed);
  if (!compare) return { ok: false };
  const head = compare.commits[compare.commits.length - 1]?.sha ?? context.deployed;
  // A file list GitHub may have cut short could hide a part, so every part counts as changed.
  const parts = compare.filesComplete ? deployParts(compare.files) : { ...ALL_DEPLOY_PARTS };
  let macChanged: boolean;
  if (!context.macBase) {
    // No release records its commit, so the Mac app on Macs was never built from a known `main`.
    macChanged = true;
  } else if (context.macBase === context.deployed) {
    macChanged = compare.total > 0 && parts.macApp;
  } else if (context.macBase === head) {
    macChanged = false;
  } else {
    const mac = await compareWithMain(token, context.repo, context.macBase);
    macChanged = !mac || !mac.filesComplete || deployParts(mac.files).macApp;
  }
  const stored: { wrote: boolean } = await ctx.runMutation(internal.deploys.storePending, {
    projectId,
    deployed: context.deployed,
    sha: head,
    total: compare.total,
    commits: compare.commits,
    parts,
    macChanged,
    ...(context.macBase ? { macBase: context.macBase } : {}),
    askedAt,
  });
  if (!stored.wrote) return { ok: false };
  return { ok: true, deployed: context.deployed, total: compare.total, commits: compare.commits };
}

export const storePending = internalMutation({
  args: {
    projectId: v.id('projects'),
    /** The deployed commit the compare started from. A deploy that finished meanwhile makes it stale. */
    deployed: v.string(),
    sha: v.string(),
    total: v.number(),
    commits: v.array(v.object({ sha: v.string(), title: v.string(), pr: v.optional(v.number()) })),
    parts: v.optional(partsValidator),
    macVersion: v.optional(v.string()),
    /** Mac app or runner code changed since the last Mac app release. */
    macChanged: v.optional(v.boolean()),
    /** The last Mac app release's commit the Mac compare started from. */
    macBase: v.optional(v.string()),
    /** When GitHub was asked. Merges recorded after this are not judged by this compare. */
    askedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (!project) return { wrote: false };
    const target = deployTargetFor(project.agentRepo);
    if (!target || deployedCommitOf(project, target) !== args.deployed) return { wrote: false };
    const same = project.deployPending?.sha === args.sha && project.deployPending.total === args.total;
    await ctx.db.patch(project._id, {
      deployPending: {
        sha: args.sha,
        total: args.total,
        commits: same && project.deployPending ? project.deployPending.commits : args.commits,
        checkedAt: Date.now(),
        ...(args.parts ? { parts: args.parts } : {}),
        ...(args.macVersion ? { macVersion: args.macVersion } : {}),
        ...(args.macChanged != null ? { macChanged: args.macChanged } : {}),
        ...(args.macBase ? { macBase: args.macBase } : {}),
      },
    });
    // A merged milestone the compare does not list is already in production: it was
    // merged by hand or went out with a commit that named no pull request.
    if (project.deployedAt != null && args.total <= args.commits.length) {
      const listed = new Set(args.commits.map((commit) => commit.pr).filter((pr): pr is number => pr != null));
      const rows = await ctx.db
        .query('milestones')
        .withIndex('by_projectId', (q) => q.eq('projectId', project._id))
        .collect();
      for (const row of rows) {
        if (deployMark(row) !== 'not-deployed' || row.mergedAt == null) continue;
        if (row.mergedAt + DEPLOY_SETTLE_MS > args.askedAt) continue;
        if (row.previewPrNumber != null && listed.has(row.previewPrNumber)) continue;
        await ctx.db.patch(row._id, { deployFinishedAt: project.deployedAt });
      }
    }
    return { wrote: true };
  },
});

/**
 * The failed deploy a just-merged Deploy fix milestone fixes, while that run
 * is still failed and still the project's newest run. Null otherwise.
 */
export const fixRedeployContext = internalQuery({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args): Promise<{ projectId: Id<'projects'>; failedSha: string } | null> => {
    const milestone = await ctx.db.get(args.milestoneId);
    const run = milestone?.deployRunId ? await ctx.db.get(milestone.deployRunId) : null;
    if (!run || run.status !== 'failed') return null;
    const last = await latestRun(ctx, run.projectId);
    if (!last || last._id !== run._id) return null;
    return { projectId: run.projectId, failedSha: run.sha };
  },
});

/**
 * A Deploy fix milestone merged (ADR-0009, Troubleshoot & fix amendment).
 * Compares the deployed commit with `main` once, through the same bounded
 * compare as `refreshMain`. Only when the sole commit after the failed deploy's
 * is this merge does it start a new web run for Peter; otherwise it says on
 * the milestone and the Ask that Peter presses Deploy to main. Scheduled once
 * per merge, never on a later failure, and never by Claude.
 */
export const redeployAfterFix = internalAction({
  args: { milestoneId: v.id('milestones'), sha: v.string() },
  handler: async (ctx, args): Promise<{ started: boolean }> => {
    const fix = await ctx.runQuery(internal.deploys.fixRedeployContext, { milestoneId: args.milestoneId });
    if (!fix) return { started: false };
    const main = await compareMainAndStore(ctx, fix.projectId);
    const onlyFix =
      main.ok &&
      deployFixAloneOnMain({ deployed: main.deployed, failedSha: fix.failedSha, mergeSha: args.sha, total: main.total, commits: main.commits });
    const settled: { outcome: FixMergeOutcome } = await ctx.runMutation(internal.deploys.settleFixMerge, {
      milestoneId: args.milestoneId,
      sha: args.sha,
      onlyFix,
    });
    return { started: settled.outcome === 'started' };
  },
});

type FixMergeOutcome = 'started' | 'waits' | 'skipped';

/** Notes on one milestone read to skip a repeat of the same line. */
const FIX_NOTE_SCAN = 20;

async function postFixNote(ctx: MutationCtx, milestone: Doc<'milestones'>, body: string, at: number): Promise<void> {
  const recent = await ctx.db
    .query('milestoneNotes')
    .withIndex('by_milestone_createdAt', (q) => q.eq('milestoneId', milestone._id))
    .order('desc')
    .take(FIX_NOTE_SCAN);
  if (recent.some((note) => note.body === body)) return;
  await ctx.db.insert('milestoneNotes', { orgId: milestone.orgId, milestoneId: milestone._id, body, addedBy: 'Deploy to main', createdAt: at });
}

/**
 * Starts the redeploy after a Deploy fix merged, or says it waits for Peter.
 * Checked again here: the failed run is still the newest run, `main` as stored
 * is the merge commit and ahead of production, and both secrets are set. The
 * run deploys the web from that one commit, started by the Portal on Peter's
 * behalf (`startedVia`). The failed run's Ask closes; if the redeploy fails,
 * that is a new failure with its own Ask, and nothing starts again by itself.
 */
export const settleFixMerge = internalMutation({
  args: { milestoneId: v.id('milestones'), sha: v.string(), onlyFix: v.boolean() },
  handler: async (ctx, args): Promise<{ outcome: FixMergeOutcome }> => {
    const milestone = await ctx.db.get(args.milestoneId);
    const run = milestone?.deployRunId ? await ctx.db.get(milestone.deployRunId) : null;
    if (!milestone || !run || run.status !== 'failed') return { outcome: 'skipped' };
    const project = await ctx.db.get(run.projectId);
    const target = project ? deployTargetFor(project.agentRepo) : null;
    if (!project || !target) return { outcome: 'skipped' };
    const last = await latestRun(ctx, project._id);
    if (!last || last._id !== run._id) return { outcome: 'skipped' };
    const now = Date.now();
    const ask = run.askId ? await ctx.db.get(run.askId) : null;
    const pending = project.deployPending ?? null;
    const sha = cleanCommitSha(args.sha);
    const peter = args.onlyFix ? await peterContactId(ctx) : null;
    if (sha && peter && !run.testFailure && deploySetUp() && pending?.sha === sha && mainIsAhead(pending, deployedCommitOf(project, target))) {
      const split = await splitPending(ctx, project._id, pending.commits);
      const runId = await ctx.db.insert('deployRuns', {
        orgId: project.orgId,
        projectId: project._id,
        sha,
        status: 'starting',
        step: 'dispatch',
        targets: ['web'],
        startedBy: peter,
        startedVia: 'deploy_fix',
        startedAt: now,
        attempt: 1,
        milestoneIds: split.milestones.map((row) => row._id),
        looseCount: Math.max(0, pending.total - split.milestones.length),
      });
      if (ask && ask.open === true) await closeAsk(ctx, ask);
      if (run.askId) await ctx.db.patch(run._id, { askId: undefined });
      await postFixNote(ctx, milestone, deployFixRedeployLine(sha), now);
      await ctx.scheduler.runAfter(0, internal.deploys.dispatch, { runId });
      return { outcome: 'started' };
    }
    await postFixNote(ctx, milestone, DEPLOY_FIX_WAITS, now);
    if (ask && ask.open === true && !ask.body.includes(DEPLOY_FIX_WAITS)) {
      await ctx.db.patch(ask._id, { body: `${ask.body}\n${DEPLOY_FIX_WAITS}` });
    }
    return { outcome: 'waits' };
  },
});

/**
 * Starts a deploy run. Peter only, from `main` only. `sha` is the commit his
 * confirm step showed: `main` as compared when it is ahead of production, or
 * the deployed commit for a Mac app release alone when nothing new is on
 * `main`. If it moved since, the run is refused so he never deploys something
 * the list did not show. `targets` is what he ticked, checked by
 * `deployTargetsAllowed`; absent means the web, as before targets. A run with
 * the Mac app takes the next Mac app version (`nextMacVersion`).
 */
export const start = adminMutation({
  args: { projectId: v.id('projects'), sha: v.string(), targets: v.optional(v.array(targetValidator)) },
  handler: async (ctx, args): Promise<Outcome<{ runId: Id<'deployRuns'> }>> => {
    if (!isPeter(ctx.identity)) return { ok: false, error: DEPLOY_ONLY_PETER };
    const project = await ctx.db.get(args.projectId);
    const target = project ? deployTargetFor(project.agentRepo) : null;
    if (!project || !target) return { ok: false, error: DEPLOY_NO_TARGET };
    if (!deploySetUp()) return { ok: false, error: DEPLOY_NOT_SET_UP };
    const last = await latestRun(ctx, project._id);
    if (last && deployRunActive(last.status)) return { ok: false, error: DEPLOY_RUNNING };
    const pending = project.deployPending ?? null;
    // Until `main` is compared nobody knows what it holds.
    if (!pending) return { ok: false, error: DEPLOY_NOTHING };
    const deployed = deployedCommitOf(project, target);
    const ahead = mainIsAhead(pending, deployed);
    const sha = ahead ? pending.sha : deployed;
    const release = await latestMacRelease(ctx);
    const allowed = deployTargetsAllowed(args.targets ?? ['web'], { ahead, sha, macReleaseSha: release?.sha ?? null });
    if (!allowed.ok) {
      // The list is older than what `main` holds: read it again so the page catches up.
      if (allowed.error === DEPLOY_MAC_ALREADY_RELEASED) await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: project._id });
      return { ok: false, error: allowed.error };
    }
    if (sha !== cleanCommitSha(args.sha)) return { ok: false, error: DEPLOY_STALE };
    const split = ahead ? await splitPending(ctx, project._id, pending.commits) : { milestones: [], loose: [] };
    const mac = allowed.targets.includes('mac');
    const now = Date.now();
    const runId = await ctx.db.insert('deployRuns', {
      orgId: project.orgId,
      projectId: project._id,
      sha,
      status: 'starting',
      step: 'dispatch',
      targets: allowed.targets,
      startedBy: ctx.identity.contactId as Id<'contacts'>,
      startedAt: now,
      attempt: 1,
      milestoneIds: split.milestones.map((row) => row._id),
      looseCount: ahead ? Math.max(0, pending.total - split.milestones.length) : 0,
      ...(mac ? { macVersion: nextMacVersion(await latestVersion(ctx)) } : {}),
    });
    await ctx.scheduler.runAfter(0, internal.deploys.dispatch, { runId });
    return { ok: true, runId };
  },
});

/**
 * Runs a failed deploy again from the same commit. Peter only. Steps that
 * already succeeded stay done, and the workflow is told to skip them.
 */
/**
 * True when Deploy to main would now take another commit than this failed run's
 * (main moved on). Retrying it would rebuild the old commit, so it is refused
 * and the summary does not show it: Peter deploys the new commit instead.
 */
async function supersededByMain(ctx: MutationCtx, run: Doc<'deployRuns'>): Promise<boolean> {
  const project = await ctx.db.get(run.projectId);
  const target = project ? deployTargetFor(project.agentRepo) : null;
  const pending = project?.deployPending ?? null;
  if (!project || !target || !pending) return false;
  const deployed = deployedCommitOf(project, target);
  const now = mainIsAhead(pending, deployed) ? pending.sha : deployed;
  return run.sha !== now;
}

export const retry = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<Outcome> => {
    const peter = isPeter(ctx.identity);
    const run = await ctx.db.get(args.runId);
    // Other staff may retry a transient outage that Troubleshoot & fix diagnosed.
    const resolution =
      peter || !run
        ? null
        : await ctx.db
            .query('deployResolutions')
            .withIndex('by_runId', (q) => q.eq('runId', run._id))
            .order('desc')
            .first();
    const refused = deployRetryRefusal({ isPeter: peter, attempt: run?.attempt ?? 0, resolution });
    if (refused) return { ok: false, error: refused };
    if (!deploySetUp()) return { ok: false, error: DEPLOY_NOT_SET_UP };
    if (!run) return { ok: false, error: DEPLOY_NOTHING };
    if (run.testFailure) return { ok: false, error: DEPLOY_TEST_FAILURE };
    const last = await latestRun(ctx, run.projectId);
    if (!last || last._id !== run._id || run.status !== 'failed') return { ok: false, error: DEPLOY_RUNNING };
    if (await supersededByMain(ctx, run)) return { ok: false, error: DEPLOY_STALE };
    const attempt = run.attempt + 1;
    // Convex and Vercel redeploy together from one commit: unless both are done,
    // a Convex that deployed (Partly deployed) runs again with Vercel.
    const done = stepsDoneOf(run);
    const webDone = done.includes('convex') && done.includes('vercel');
    const stepsDone = webDone ? done : done.filter((step) => !WEB_STEPS.includes(step));
    await ctx.db.patch(run._id, {
      status: 'starting',
      step: 'dispatch',
      finishedAt: undefined,
      workflowUrl: undefined,
      macFailure: undefined,
      failureReason: undefined,
      failureLog: undefined,
      failureLogAt: undefined,
      ...(webDone ? {} : { convexDone: undefined, stepsDone: stepsDone.length > 0 ? stepsDone : undefined }),
      attempt,
    });
    await ctx.scheduler.runAfter(0, internal.deploys.dispatch, { runId: run._id });
    return { ok: true };
  },
});

/**
 * Retry Mac release: rebuilds the Mac app from the same `main` commit after
 * its release failed. Peter only. The web deploy stands and is skipped, and
 * nothing is rolled back. The Mac app steps all run again (a build does not
 * survive between workflow runs), with the next Mac app version, which never
 * goes back.
 */
export const retryMac = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<Outcome> => {
    if (!isPeter(ctx.identity)) return { ok: false, error: DEPLOY_ONLY_PETER };
    if (!deploySetUp()) return { ok: false, error: DEPLOY_NOT_SET_UP };
    const run = await ctx.db.get(args.runId);
    if (!run) return { ok: false, error: DEPLOY_NOTHING };
    if (run.testFailure) return { ok: false, error: DEPLOY_TEST_FAILURE };
    const last = await latestRun(ctx, run.projectId);
    if (!last || last._id !== run._id || run.status !== 'failed') return { ok: false, error: DEPLOY_RUNNING };
    if (await supersededByMain(ctx, run)) return { ok: false, error: DEPLOY_STALE };
    if (!runTargets(run.targets).includes('mac') || !isMacStep(run.step)) return { ok: false, error: DEPLOY_NO_MAC_FAILURE };
    if (macAlreadyReleased(run.sha, (await latestMacRelease(ctx))?.sha)) {
      await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: run.projectId });
      return { ok: false, error: DEPLOY_MAC_ALREADY_RELEASED };
    }
    const attempt = run.attempt + 1;
    const stepsDone = stepsDoneOf(run).filter((step) => WEB_STEPS.includes(step));
    await ctx.db.patch(run._id, {
      status: 'starting',
      step: 'dispatch',
      finishedAt: undefined,
      workflowUrl: undefined,
      macFailure: undefined,
      failureReason: undefined,
      failureLog: undefined,
      failureLogAt: undefined,
      stepsDone,
      macVersion: nextMacVersion(await latestVersion(ctx)),
      attempt,
    });
    await ctx.scheduler.runAfter(0, internal.deploys.dispatch, { runId: run._id });
    return { ok: true };
  },
});

export const runForDispatch = internalQuery({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    // A test failure record never starts the real workflow.
    if (!run || run.status !== 'starting' || run.testFailure) return null;
    const project = await ctx.db.get(run.projectId);
    const target = project ? deployTargetFor(project.agentRepo) : null;
    if (!target) return null;
    const targets = runTargets(run.targets);
    return {
      repo: target.repo,
      workflow: target.workflow,
      sha: run.sha,
      attempt: run.attempt,
      targets,
      skip: deploySkipSteps(run),
      macVersion: targets.includes('mac') ? (run.macVersion ?? null) : null,
    };
  },
});

/**
 * Starts the GitHub deploy workflow on `main` with the targets and the steps
 * to skip, both comma separated, and the Mac app version when the Mac app is
 * a target. Anything but 204 fails the run at the dispatch step.
 */
export const dispatch = internalAction({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    const run = await ctx.runQuery(internal.deploys.runForDispatch, { runId: args.runId });
    if (!run) return { ok: false };
    const token = process.env[DEPLOY_GITHUB_TOKEN_ENV]?.trim();
    let started = false;
    if (token) {
      try {
        const response = await fetch(
          `https://api.github.com/repos/${run.repo}/actions/workflows/${run.workflow}/dispatches`,
          {
            method: 'POST',
            headers: { ...githubHeaders(token), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ref: 'main',
              inputs: {
                sha: run.sha,
                run_id: args.runId,
                targets: run.targets.join(','),
                skip: run.skip.join(','),
                ...(run.macVersion ? { mac_version: run.macVersion } : {}),
              },
            }),
            signal: AbortSignal.timeout(10000),
          },
        );
        started = response.status === 204;
      } catch {
        started = false;
      }
    }
    if (started) return { ok: true };
    await ctx.runMutation(internal.deploys.failRun, { runId: args.runId, attempt: run.attempt, step: 'dispatch', note: DEPLOY_DID_NOT_START });
    return { ok: false };
  },
});

/**
 * The web part of a run succeeded (Vercel reported): production runs this
 * commit. Recorded at once, so a Mac app release that fails afterwards leaves
 * the web deploy recorded as done, with nothing rolled back.
 */
async function recordWebDeployed(ctx: MutationCtx, run: Doc<'deployRuns'>, now: number) {
  const project = await ctx.db.get(run.projectId);
  if (project) {
    await ctx.db.patch(project._id, {
      deployedCommit: run.sha,
      deployedAt: now,
      // The list was made against the old deployed commit. A newer `main` is compared again below.
      deployPending: undefined,
    });
  }
  for (const milestoneId of run.milestoneIds) {
    const milestone = await ctx.db.get(milestoneId);
    if (!milestone || milestone.deployFinishedAt != null) continue;
    await ctx.db.patch(milestone._id, { deployFinishedAt: now });
    await ctx.db.insert('agentEvents', {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      type: 'note',
      summary: `Deployed to production · ${shortSha(run.sha)}`,
      key: `deployed:${run.sha}`,
      at: now,
    });
  }
  // Milestones merged before the compare ran, or by hand, that this commit also covers
  // are found by the next compare: they no longer appear after the new deployed commit.
  if (project) await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: project._id });
}

async function finishRun(ctx: MutationCtx, run: Doc<'deployRuns'>, now: number, stepsDone: DeployWorkStep[]) {
  if (run.askId) {
    const ask = await ctx.db.get(run.askId);
    if (ask) await closeAsk(ctx, ask);
  }
  await ctx.db.patch(run._id, {
    status: 'done',
    step: undefined,
    ...(stepsDone.includes('convex') ? { convexDone: true } : {}),
    stepsDone,
    finishedAt: now,
    askId: undefined,
  });
  // A new Mac app release moves the commit Mac app changes are measured from.
  if (runTargets(run.targets).includes('mac')) {
    await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: run.projectId });
  }
}

/**
 * Fails a run and keeps its failure record: the step, the reason and, from the
 * workflow, about the last 4 KB of the failed step's log. Every failure opens
 * an Ask on Peter: on the run's first milestone, or on the project's newest
 * milestone when the run released none. Partly deployed (Convex deployed,
 * Vercel failed) makes it urgent. Nothing is rolled back.
 */
async function failRunNow(
  ctx: MutationCtx,
  run: Doc<'deployRuns'>,
  step: DeployStep,
  now: number,
  note?: string,
  reason?: string | null,
  log?: string | null,
) {
  const line = note ?? deployFailureLine(step, stepsDoneOf(run).includes('convex'), run.targets);
  const urgent = deployPartlyDeployed({ ...run, status: 'failed', step });
  let askId = run.askId;
  const existing = askId ? await ctx.db.get(askId) : null;
  if (existing && existing.open !== true) askId = undefined;
  if (existing && askId && urgent) await markAskUrgent(ctx, existing);
  if (!askId) {
    const first = run.milestoneIds[0] ? await ctx.db.get(run.milestoneIds[0]) : null;
    const milestone = first ?? (await projectAskMilestone(ctx, run.projectId));
    if (milestone) {
      const lead = `${urgent ? 'Partly deployed' : 'Deploy to main failed'} · ${shortSha(run.sha)}. ${line}`;
      askId = await openAsk(ctx, milestone, {
        reason: 'blocked',
        body: `${lead}${reason ? ` Reason: ${reason}` : ''} Retry from the project page.${run.workflowUrl ? `\nWorkflow log: ${run.workflowUrl}` : ''}`,
        addedBy: 'Deploy to main',
        at: now,
        urgent,
      });
    }
  }
  // The workflow's reason (first failing test or error line), else the Portal's own note.
  const failureReason = reason ?? note ?? null;
  await ctx.db.patch(run._id, {
    status: 'failed',
    step,
    finishedAt: now,
    ...(askId ? { askId } : {}),
    ...(failureReason ? { failureReason } : {}),
    ...(log ? { failureLog: log, failureLogAt: now } : {}),
  });
}

export const failRun = internalMutation({
  args: {
    runId: v.id('deployRuns'),
    attempt: v.number(),
    step: stepValidator,
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.attempt !== args.attempt || !deployRunActive(run.status)) return { wrote: false };
    await failRunNow(ctx, run, args.step, Date.now(), args.note);
    return { wrote: true };
  },
});

/**
 * The Workflow run module finished this deploy's run itself (ADR-0014): the
 * dispatch was refused, the workflow never reported that it started, or
 * GitHub says the run is over (or past twice its limit) with no report. Only
 * the run's current, active attempt is failed, at the step it had reached,
 * with the module's reason.
 */
export const workflowRunEnded = internalMutation({
  args: workflowRunEndedArgs,
  handler: async (ctx, args) => {
    const runId = ctx.db.normalizeId('deployRuns', args.subject);
    const run = runId ? await ctx.db.get(runId) : null;
    if (!run || run.attempt !== args.attempt || !deployRunActive(run.status)) return { wrote: false };
    const note = args.outcome === 'did_not_start' ? DEPLOY_DID_NOT_START : DEPLOY_NO_REPORT;
    await failRunNow(ctx, run, run.step ?? 'dispatch', Date.now(), note, args.reason ?? null);
    return { wrote: true };
  },
});

/**
 * The old fixed timer. Nothing schedules it any more: the Workflow run
 * module's deadline sweep ends a run (`workflowRunEnded`). It stays so timers
 * scheduled before the change still find a function, and does what it did.
 */
export const expire = internalMutation({
  args: { runId: v.id('deployRuns'), attempt: v.number() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.attempt !== args.attempt || !deployRunActive(run.status)) return { wrote: false };
    await failRunNow(ctx, run, run.step ?? 'dispatch', Date.now(), DEPLOY_NO_REPORT);
    return { wrote: true };
  },
});

/** A test failure record refuses Retry and the automatic redeploy: it never starts the real workflow. */
export const DEPLOY_TEST_FAILURE = 'A test failure record never deploys';
export const DEPLOY_TEST_ONLY_SHARED_DEV = 'Test failure records are for shared dev only';

/**
 * Seeds the deploy run a test failure record reports against, on shared dev
 * only (`scripts/deploy-test-failure.mjs`, Troubleshoot & fix proof). The row
 * is marked `testFailure`: nothing dispatches it, and Retry and the automatic
 * redeploy refuse it. It takes the commit Deploy to main would take now, so
 * the project page shows it. Refused on production, while a run is active, or
 * with no Peter contact. Run with `npx convex run` against graceful-mastiff-960.
 */
export const seedTestFailureRun = internalMutation({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args): Promise<Outcome<{ runId: Id<'deployRuns'>; sha: string }>> => {
    if ((process.env.CONVEX_CLOUD_URL ?? '').includes(PRODUCTION_DEPLOYMENT)) return { ok: false, error: DEPLOY_TEST_ONLY_SHARED_DEV };
    const project = await ctx.db.get(args.projectId);
    const target = project ? deployTargetFor(project.agentRepo) : null;
    if (!project || !target) return { ok: false, error: DEPLOY_NO_TARGET };
    const last = await latestRun(ctx, project._id);
    if (last && deployRunActive(last.status)) return { ok: false, error: DEPLOY_RUNNING };
    const peter = await peterContactId(ctx);
    if (!peter) return { ok: false, error: DEPLOY_ONLY_PETER };
    const pending = project.deployPending ?? null;
    const deployed = deployedCommitOf(project, target);
    const sha = pending && mainIsAhead(pending, deployed) ? pending.sha : deployed;
    const runId = await ctx.db.insert('deployRuns', {
      orgId: project.orgId,
      projectId: project._id,
      sha,
      status: 'starting',
      step: 'dispatch',
      targets: ['web'],
      startedBy: peter,
      startedAt: Date.now(),
      attempt: 1,
      milestoneIds: [],
      looseCount: 0,
      testFailure: true,
    });
    return { ok: true, runId, sha };
  },
});

/** One step report from the deploy workflow. A repeat, or a report for another commit, writes nothing. */
export const report = internalMutation({
  args: {
    runId: v.string(),
    sha: v.string(),
    event: eventValidator,
    step: v.optional(stepValidator),
    url: v.optional(v.string()),
    /** Why a step failed, from the workflow. Kept for every step. */
    reason: v.optional(v.string()),
    /** The failed step's log tail, from the workflow. Cleaned and capped again here. */
    log: v.optional(v.string()),
    /** The attempt the Portal dispatched (ADR-0014). None from a workflow started before it. */
    attempt: v.optional(v.number()),
    githubRunId: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; wrote: boolean }> => {
    const runId = ctx.db.normalizeId('deployRuns', args.runId);
    const run = runId ? await ctx.db.get(runId) : null;
    if (!run || run.sha !== cleanCommitSha(args.sha)) return { ok: false, wrote: false };
    // A report from an older attempt changes nothing on a newer one (ADR-0014).
    if (args.attempt !== undefined && args.attempt !== run.attempt) {
      const line = { kind: 'deploy' as const, subject: run._id, attempt: args.attempt, event: args.event };
      console.log(staleReportLine({ ...line, latestAttempt: run.attempt }));
      return { ok: true, wrote: false };
    }
    const gate = await workflowReportGate(ctx, { kind: 'deploy', subject: run._id, attempt: args.attempt, event: args.event });
    if (!gate.take) return { ok: true, wrote: false };
    const result = applyDeployReport(
      { status: run.status, step: run.step, convexDone: run.convexDone, stepsDone: run.stepsDone, targets: run.targets },
      { event: args.event, step: args.step },
    );
    const url = args.url && /^https:\/\/github\.com\//.test(args.url) ? args.url.slice(0, 300) : undefined;
    const pass = (event: 'started' | 'progress' | 'succeeded' | 'failed', reason?: string) =>
      passWorkflowReport(ctx, {
        kind: 'deploy',
        subject: run._id,
        attempt: args.attempt,
        event,
        at: Date.now(),
        ...(args.githubRunId !== undefined ? { githubRunId: args.githubRunId } : {}),
        ...(url ? { workflowUrl: url } : {}),
        ...(reason ? { reason } : {}),
      });
    if (url && !run.workflowUrl) await ctx.db.patch(run._id, { workflowUrl: url });
    if (!result.changed) {
      await pass(args.event === 'started' ? 'started' : 'progress');
      return { ok: true, wrote: false };
    }
    const now = Date.now();
    const current = (await ctx.db.get(run._id)) ?? run;
    const before = stepsDoneOf(run);
    const after = result.next.stepsDone ?? before;
    if (runTargets(run.targets).includes('web') && !before.includes('vercel') && after.includes('vercel')) {
      await recordWebDeployed(ctx, current, now);
    }
    if (result.next.status === 'done') {
      await finishRun(ctx, current, now, result.next.stepsDone ?? []);
      await pass('succeeded');
    } else if (result.next.status === 'failed') {
      await failRunNow(ctx, current, result.next.step ?? 'dispatch', now, undefined, cleanFailureReason(args.reason), cleanFailureLog(args.log));
      await pass('failed', cleanFailureReason(args.reason) ?? undefined);
    } else {
      await pass(args.event === 'started' ? 'started' : 'progress');
      await ctx.db.patch(run._id, {
        status: result.next.status,
        step: result.next.step,
        ...(result.next.convexDone ? { convexDone: true } : {}),
        ...(result.next.stepsDone ? { stepsDone: result.next.stepsDone } : {}),
      });
    }
    return { ok: true, wrote: true };
  },
});

/** The deploy workflow's reports. Signed with `DEPLOY_REPORT_SECRET`. */
export const deployRunHttp = httpAction(async (ctx, request) => {
  const auth = authorizeWorkflowReport({
    configuredSecret: process.env[DEPLOY_REPORT_SECRET_ENV],
    authorizationHeader: request.headers.get('authorization'),
  });
  if (auth === 'unconfigured') return new Response('Deploy to main is not configured', { status: 503 });
  if (auth === 'unauthorized') return new Response('Unauthorized', { status: 401 });
  let body: {
    runId?: unknown;
    sha?: unknown;
    event?: unknown;
    step?: unknown;
    url?: unknown;
    reason?: unknown;
    log?: unknown;
    attempt?: unknown;
    githubRunId?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  const sha = cleanCommitSha(body.sha);
  if (typeof body.runId !== 'string' || !sha || !isDeployReportEvent(body.event)) {
    return new Response('Invalid report', { status: 400 });
  }
  const result = await ctx.runMutation(internal.deploys.report, {
    runId: body.runId,
    sha,
    event: body.event,
    ...(isDeployStep(body.step) ? { step: body.step } : {}),
    ...(typeof body.url === 'string' ? { url: body.url } : {}),
    ...(cleanFailureReason(body.reason) ? { reason: cleanFailureReason(body.reason)! } : {}),
    ...(body.event === 'failed' && cleanFailureLog(body.log) ? { log: cleanFailureLog(body.log)! } : {}),
    ...(reportWhole(body.attempt) !== undefined ? { attempt: reportWhole(body.attempt) } : {}),
    ...(reportWhole(body.githubRunId) !== undefined ? { githubRunId: reportWhole(body.githubRunId) } : {}),
  });
  return new Response(JSON.stringify(result), {
    status: result.ok ? 200 : 404,
    headers: { 'Content-Type': 'application/json' },
  });
});
