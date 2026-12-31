/**
 * The runner's side of a milestone: claim a task or a planning job, record
 * what happened, and finish. Every function here is internal and is reached
 * only through the runner HTTP routes in `agentHttp.ts`, plus the staff queries
 * for the run feed and the runner health chip. No client query reads `agentRuns`, `agentEvents` or
 * `agentRunners`. Nothing here calls a model.
 */

import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { internalMutation, internalQuery } from './_generated/server';
import {
  PLAN_NOT_PLANNING,
  RUNNER_NEEDS_REPO,
  RUNNER_UNAUTHORIZED,
  RUN_ENDED,
  RUN_NOT_FOUND,
  RUN_NOT_YOURS,
  RELEASE_KIND_INVALID,
  agentRepo,
  blockedNote,
  buildAgent,
  buildTaskState,
  completeDecision,
  cursorAgentToResume,
  cursorBuildTooLong,
  CURSOR_BUILD_TOO_LONG,
  cursorAgentUrl,
  eventSummary,
  redactSecrets,
  eventType,
  feedLimit,
  milestoneBranch,
  planningBlockedNote,
  planningRetryDecision,
  projectServedBy,
  pullRequestUrl,
  releaseReason,
  retryLeaseDecision,
  runnerRepos,
  runIsStuck,
  stuckRunReason,
  runMode,
  runToolLabel,
  runnerOnline,
  runnerTouchDecision,
  shortSha,
  STUCK_RUN_SCAN,
  taskRetryDecision,
  trimEventPayload,
  heldRunIds,
  openRunDecision,
  RUNNER_BUSY,
  RUNNER_MAX_SLOTS,
  runnerSlots,
  RERUN_NOT_NEEDS_INPUT,
  rerunAnswerText,
  STOP_NO_RUN,
  stopRunDecision,
  stoppedReason,
  type BlockedCause,
  type RunMode,
  runAgentPatch,
  USAGE_RUN_SCAN,
  addUsage,
  emptyUsageTotals,
  usageAverages,
  type UsageTotals,
  FEED_RUNS,
  LOCAL_PREVIEW_DEFAULT,
  runnerOf,
} from './_lib/agentRun';
import { runRows } from './_lib/runRows';
import {
  LOCAL_PREVIEW_BAD_REPORT,
  LOCAL_PREVIEW_PAUSED_REASON,
  localPreviewClaimPatch,
  localPreviewReportDecision,
  readLocalPreviewReport,
} from './_lib/localPreview';
import { hostedPreviews, stopRunnerPreviews } from './_lib/localPreviewStore';
import { TROUBLESHOOT_EVENTS, troubleshootView, type TroubleshootView } from './_lib/troubleshoot';
import { closeAsk, closeAsksOnMilestone, openAsk, openAsks, openAsksOnMilestone, runnerOwnerContactId, type AskReason } from './_lib/askStore';
import { proposedTasksDecision } from './_lib/milestoneBot';
import { changeMilestoneStatus } from './_lib/milestoneLifecycle';
import type { MilestoneStatus } from './_lib/milestoneStatus';
import { PORTAL_MILESTONE_TASK_SOURCE, plannerDraftToArchive, stageForNewMilestoneTask } from './_lib/milestoneTasks';
import { isVisualMilestone, taskDesignStep, taskKind } from './_lib/designGate';
import {
  DESIGN_CHECK_ACTOR,
  DESIGN_CHECK_NOT_A_CHECK,
  DESIGN_CHECK_NOT_WANTED,
  DESIGN_CHECK_RUN_SCAN,
  designCheckClaim,
  designCheckFailureReason,
  designCheckPayload,
  designCheckPending,
  designCheckStartedLine,
} from './_lib/designCheckRun';
import {
  addFindingTasks,
  designCheckResultLine,
  dropDesignCheckDraft,
  recordDesignCheck,
  saveDesignCheckScreenshot as keepDesignCheckScreenshot,
} from './_lib/designCheckStore';
import { figmaFrameUrlsAfter } from './_lib/tileLinks';
import { designPublishAfter, figmaLinkNamesAfter, libraryReport } from './_lib/designPublish';
import { loadClaimableTasks, loadLinkedTasks, loadMilestoneTaskSet, loadedTask, type LoadedTask } from './_lib/milestoneTaskSet';
import { PortalAuthError } from './_lib/identity';
import { adminMutation, adminQuery } from './_lib/wrappers';
import { RUNNER_READY_WITHIN_MS, runnerUsagePatch, type RunnerHealthView } from './_lib/runnerHealth';
import { latestMacRelease } from './runnerApp';
import {
  NO_RUNNER_NOTE_SCAN,
  NO_RUNNER_SCAN,
  anyRunnerOnline,
  isNoRunnerNote,
  noRunnerNoteFor,
  runnerAccess,
  runnerPausePatch,
} from './_lib/runnerRegistry';
import { recordRunnerGrilling, registeredRunners, runnerAssistPatch, sweepExpiredPairings } from './_lib/runnerRegistryStore';
import { runnerAppUpdatePatch, runnerAppUpdateValidator } from './_lib/runnerAppUpdate';
import { runnerUsageLimitsValidator } from './_lib/runnerUsageLimits';
import { JOB_QUEUE_PROTOCOL, RUNNER_PROTOCOL_MIN, STOP_RUN_PROTOCOL, deployDiagnosis, designCheckReport, isCursorKeyBlock } from '@warehaus/runner-protocol';
import { aliveWriteDue } from './_lib/buildRun';
import { PRODUCTION_DEPLOYMENT } from './_lib/reviewPreview';
import { uniqueMilestoneBranch } from './_lib/milestoneBranchStore';
import { planningRunsInWindow, queuePlanning } from './planningQueue';
import { grillHoldsPlanning, milestoneBrief } from './_lib/milestoneGrill';
import { runnerSources } from './_lib/sourceLinks';
import { type AgentContextKind } from './_lib/agentContext';
import { readAgentContext, type ReadAgentContextArgs } from './_lib/agentContextStore';
import { pendingBranchCleanups, reportBranchCleanup } from './_lib/branchCleanupStore';
import { GRILL_DEFAULT_FAILURE, GRILL_NOT_A_GRILL, readGrillReport, savedCounts } from './_lib/grillRun';
import { openDeployStepsAsk } from './_lib/deployFix';
import { deployResolvePayload, failResolution, nextDeployResolution, requeueDeployResolution, resolutionRows, runResolution } from './_lib/deployResolutionStore';
import { failLostTarget, grillSessionPayload, grillTargetRows, requeueGrillSession, writeGrillSaves } from './_lib/grillRunStore';
import { SESSION_NOT_RUNNING, addRoundDecision, failSessionDecision, finishSessionDecision } from './_lib/grillSession';
import { recordRunnerSetup } from './_lib/runnerSetupAskStore';
import { applyTaskChangeBatch, applyTaskChanges, type TaskChange, type TaskChangeCause } from './_lib/taskChange';
import { refreshBuildJob, sweepBuildingMilestones } from './_lib/milestoneReconciler';
import { REPORT_OLD_ATTEMPT } from './_lib/jobReport';
import {
  dropQueuedJobs,
  startQueuedRun,
  syncDeployResolveJob,
  requeueRun,
  stallRequeues,
  syncGrillJob,
  syncGrillJobOf,
  syncPlanningJob,
  type JobKind,
} from './_lib/runQueue';
import {
  QUEUE_CLAIM_PER_KIND,
  claimableKinds,
  jobReady,
  jobRunnable,
  kindRunnable,
  runnerTools,
  usageHeldTools,
  type JobTool,
} from './_lib/queueClaim';

/** Building milestones looked at for one claim. Oldest first. */
const CLAIM_MILESTONE_SCAN = 25;
/** Milestones one claim inspects for a single project, inside that scan. */
const CLAIM_PER_PROJECT = 5;
/** Linked tasks read per milestone when a run's claimed tasks are blocked, released or listed. */
const CLAIM_TASK_SCAN = 100;
const DEDUPE_SCAN = 30;

type Failure = { ok: false; status: number; error: string };

/**
 * A task change from a run (ADR-0013): the runner, the stuck sweep, or a staff
 * action on a run (Retry, Stop run, revoke). Goes through the Task change
 * module, so the claim and the status that goes with it are one write. A
 * refusal (an archived task, a Notion write refused earlier) writes nothing
 * and returns false: the run still ends, and the task is left as it is.
 */
export async function changeRunTask(
  ctx: MutationCtx,
  task: Doc<'tasks'>,
  changes: TaskChange[],
  cause: TaskChangeCause,
  actorId: string,
  at: number,
): Promise<boolean> {
  const actor = cause === 'person' ? 'staff' : 'runner';
  const result = await applyTaskChanges(ctx, task, changes, { actor, cause, actorId, at });
  return result.ok;
}

/** A run takes the task: In Progress, held by the runner, nothing blocking it. */
function claimChanges(runnerId: string, at: number): TaskChange[] {
  return [
    { field: 'status', status: 'In Progress' },
    { field: 'run', claimedBy: runnerId, claimedAt: at, blockedReason: null, blockedCause: null },
  ];
}

/** A run hands the task back to the queue. */
function handBackChanges(): TaskChange[] {
  return [
    { field: 'status', status: 'To Do' },
    { field: 'run', claimedBy: null, blockedReason: null, blockedCause: null },
  ];
}

/** A run finished the task with a commit. */
function doneChanges(commitSha: string): TaskChange[] {
  return [
    { field: 'status', status: 'Done' },
    { field: 'run', claimedBy: null, blockedReason: null, blockedCause: null, lastCommitSha: commitSha },
  ];
}

function failure(status: number, error: string): Failure {
  return { ok: false, status, error };
}

/** The milestone a run works on, or null. A project grilling run has none. */
async function runMilestone(ctx: QueryCtx | MutationCtx, run: Doc<'agentRuns'>): Promise<Doc<'milestones'> | null> {
  return run.milestoneId ? ctx.db.get(run.milestoneId) : null;
}

/**
 * One line on a milestone's run feed. A run with no milestone (a project
 * grilling turn) has no feed, so nothing is written and null comes back.
 */
export async function writeEvent(
  ctx: MutationCtx,
  input: {
    orgId: Id<'clients'>;
    milestoneId: Id<'milestones'> | undefined;
    runId?: Id<'agentRuns'>;
    type: string;
    summary: string;
    payload?: string | null;
    key?: string;
    at: number;
  },
) {
  if (!input.milestoneId) return null;
  return ctx.db.insert('agentEvents', {
    orgId: input.orgId,
    milestoneId: input.milestoneId,
    ...(input.runId ? { runId: input.runId } : {}),
    type: eventType(input.type),
    summary: input.summary,
    ...(input.payload ? { payload: input.payload } : {}),
    ...(input.key ? { key: input.key } : {}),
    at: input.at,
  });
}

/** The first open tasks a person has to close, from the whole task set. */
async function waitingOnPersonNames(ctx: QueryCtx, milestone: Doc<'milestones'>): Promise<string[]> {
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return [];
  return loaded.set.waitingOnPerson.slice(0, 5).map((task) => task.doc.name);
}

/** What a runner is told about the milestone, including the project's repository, so it works in its own clone. */
async function milestoneContext(ctx: QueryCtx, milestone: Doc<'milestones'>, branch: string) {
  const project = await ctx.db.get(milestone.projectId);
  return {
    id: milestone._id,
    repo: agentRepo(project?.agentRepo),
    name: milestone.name,
    objective: milestone.objective,
    goals: milestone.goals,
    status: milestone.status,
    branch,
    prUrl: milestone.prUrl ?? null,
    /** Set once Peter presses Approve designs. The task prompt says so. */
    designApprovedAt: milestone.designApprovedAt ?? null,
    /** Set once Peter approves the 'Set up design system' task. Screen design tasks wait for it. */
    designSystemApprovedAt: milestone.designSystemApprovedAt ?? null,
    /** The settled answers from milestone grilling, or null. The planner and task prompts carry it. */
    brief: milestoneBrief(milestone),
  };
}

/**
 * The claim payload's `context` field: the Agent context module's sections
 * for this job kind (ADR-0016). The project, sources, design-system file,
 * protocol and resources come only from here; the milestone fields carry the
 * milestone itself.
 */
async function claimContext(
  ctx: QueryCtx,
  kind: AgentContextKind,
  args: Omit<ReadAgentContextArgs, 'kind'>,
) {
  return readAgentContext(ctx, { kind, ...args });
}

/** The milestone's stored branch. An older milestone gets one the first time a runner works it. */
async function branchFor(ctx: MutationCtx, milestone: Doc<'milestones'>): Promise<string> {
  if (milestone.branch) return milestone.branch;
  const branch = await uniqueMilestoneBranch(ctx, milestone.name);
  await ctx.db.patch(milestone._id, { branch });
  return branch;
}

/**
 * Called first by every runner route. A runner is let in only by its
 * registration: the hash of its bearer token matches.
 * The runner row is patched at most once a minute. Calls inside that minute
 * do not write, unless the runner's protocol version or its paused flag changed.
 * `paused` comes from the runner app: absent means "not saying", so an older
 * runner never clears a pause.
 *
 * The answer also lists the merged milestone branches this runner still has
 * to remove from its Mac (`cleanup`): one indexed read of at most five rows.
 */
export const touchRunner = internalMutation({
  args: {
    runnerId: v.string(),
    tokenHash: v.optional(v.string()),
    protocolVersion: v.optional(v.number()),
    paused: v.optional(v.boolean()),
    /** Protocol 4: the run ids the runner holds right now. Each gets a sign of life. */
    alive: v.optional(v.array(v.string())),
    /** The Mac app version from the ping body. Stored only when it changed. */
    appVersion: v.optional(v.string()),
    /** The runner takes milestone form assist jobs. Absent means "not saying". Stored only when it changed. */
    assist: v.optional(v.boolean()),
    /** Where the Mac app's self-update stands, from the ping body. Stored only when it changed. */
    appUpdate: v.optional(runnerAppUpdateValidator),
    /** Protocol 8, on a claim or a ping: answer with the local previews this runner hosts. */
    previews: v.optional(v.boolean()),
    /** Protocol 9: the plan limits used on the runner's Mac, from the ping body. At most one write every 5 minutes, only when it changed. */
    usage: v.optional(runnerUsageLimitsValidator),
  },
  handler: async (ctx, { runnerId, tokenHash, protocolVersion, paused, alive, appVersion, assist, appUpdate, previews, usage }) => {
    const now = Date.now();
    const row = await ctx.db
      .query('agentRunners')
      .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerId))
      .unique();
    const access = runnerAccess({ row, tokenHash });
    if (!access) return failure(401, RUNNER_UNAUTHORIZED);
    const registered = access === 'registered';
    const decision = runnerTouchDecision({
      lastSeenAt: row?.lastSeenAt,
      windowStart: row?.windowStart,
      count: row?.count,
      now,
    });
    if (!decision.ok) return failure(429, decision.reason);
    // Protocol 5: a held run staff stopped is named in the answer until the runner lets go of it.
    const stop = alive?.length ? await markRunsAlive(ctx, runnerId, alive, now) : [];
    const stops = stop.length && (protocolVersion ?? 0) >= STOP_RUN_PROTOCOL ? { stop } : {};
    const pending = await pendingBranchCleanups(ctx, runnerId);
    const cleanup = pending.length ? { cleanup: pending } : {};
    const versionChanged = protocolVersion != null && row?.protocolVersion !== protocolVersion;
    const pause = runnerPausePatch(row?.pausedAt, paused, now);
    const appChanged = appVersion != null && row?.appVersion !== appVersion;
    const app = appChanged ? { appVersion } : {};
    const assistPatch = runnerAssistPatch(row?.assist, assist);
    const updatePatch = runnerAppUpdatePatch(row?.appUpdate, appUpdate);
    const usagePatch = runnerUsagePatch(row, usage, now);
    // Pausing stops the previews this runner hosts, once, as the pause is stored.
    if (pause?.pausedAt != null) await stopRunnerPreviews(ctx, runnerId, LOCAL_PREVIEW_PAUSED_REASON);
    const hosted = previews && paused !== true ? await hostedPreviews(ctx, runnerId) : null;
    const previewList = hosted ? { previews: hosted } : {};
    if (!decision.write) {
      if (row && (versionChanged || pause || appChanged || assistPatch || updatePatch || usagePatch)) {
        await ctx.db.patch(row._id, {
          ...(versionChanged ? { protocolVersion } : {}),
          ...(pause ?? {}),
          ...app,
          ...(assistPatch ?? {}),
          ...(updatePatch ?? {}),
          ...(usagePatch ?? {}),
        });
      }
      return { ok: true as const, registered, ...stops, ...cleanup, ...previewList };
    }
    const version = protocolVersion != null ? { protocolVersion } : {};
    if (row) {
      const same =
        row.windowStart === decision.windowStart &&
        row.count === decision.count &&
        row.lastSeenAt === decision.lastSeenAt &&
        !versionChanged &&
        !pause &&
        !appChanged &&
        !assistPatch &&
        !updatePatch &&
        !usagePatch;
      if (!same) {
        await ctx.db.patch(row._id, {
          windowStart: decision.windowStart,
          count: decision.count,
          lastSeenAt: decision.lastSeenAt,
          ...version,
          ...(pause ?? {}),
          ...app,
          ...(assistPatch ?? {}),
          ...(updatePatch ?? {}),
          ...(usagePatch ?? {}),
        });
      }
    } else {
      await ctx.db.insert('agentRunners', {
        runnerId,
        windowStart: decision.windowStart,
        count: decision.count,
        lastSeenAt: decision.lastSeenAt,
        ...version,
        ...app,
        ...(appUpdate ? { appUpdate } : {}),
        ...(usagePatch ?? {}),
      });
    }
    return { ok: true as const, registered, ...stops, ...cleanup, ...previewList };
  },
});

/**
 * Signs of life (protocol 4). Each run id the runner says it holds, that is
 * its own and still running, gets `aliveAt`, at most once a minute. A point
 * read per id, capped at the runner's slots, so this stays a few reads.
 * Returns the held runs staff stopped (Stop run), and held runs the stuck
 * sweep sent back to the queue, from the same reads: the runner still works
 * them and has to be told.
 */
async function markRunsAlive(ctx: MutationCtx, runnerId: string, runIds: readonly string[], now: number): Promise<string[]> {
  const stopped: string[] = [];
  for (const raw of runIds.slice(0, RUNNER_MAX_SLOTS * 2)) {
    const id = ctx.db.normalizeId('agentRuns', raw);
    if (!id) continue;
    const run = await ctx.db.get(id);
    if (!run) continue;
    if (run.runnerId !== runnerId) {
      // The stuck sweep sent the run back to the queue (ADR-0015): it is no longer this runner's to work.
      if (run.status === 'queued' || run.status === 'running') stopped.push(run._id);
      continue;
    }
    if (run.status !== 'running') {
      if (run.stoppedAt != null) stopped.push(run._id);
      continue;
    }
    if (!aliveWriteDue(run.aliveAt, now)) continue;
    await ctx.db.patch(run._id, { aliveAt: now });
  }
  return stopped;
}

/** The runner's open runs, oldest first. Capped: a runner holds at most RUNNER_MAX_SLOTS. */
async function runningRunsFor(ctx: MutationCtx, runnerId: string) {
  return ctx.db
    .query('agentRuns')
    .withIndex('by_runner_status', (q) => q.eq('runnerId', runnerId).eq('status', 'running'))
    .take(RUNNER_MAX_SLOTS * 2);
}

/** Marks an ended run as settled: the runner answered for it. Writes once. */
async function settleRun(ctx: MutationCtx, run: Doc<'agentRuns'>, at: number) {
  if (run.status === 'running' || run.settledAt != null) return;
  await ctx.db.patch(run._id, { settledAt: at });
}

/** Runs one idle claim settles for a runner. */
const SETTLE_SCAN = 5;

/**
 * A runner that asks for work says which runs it is still working on. Any
 * task or planning run the stuck sweep closed under it that it does not list
 * is over, so its hold on the milestone ends here. A Cursor build is left
 * alone: its agent runs in the cloud whether or not the runner is busy.
 */
async function settleIdleRunner(ctx: MutationCtx, runnerId: string, held: ReadonlySet<string>, at: number) {
  const closed = await ctx.db
    .query('agentRuns')
    .withIndex('by_runner_status', (q) => q.eq('runnerId', runnerId).eq('status', 'cancelled'))
    .order('desc')
    .take(SETTLE_SCAN);
  for (const run of closed) {
    if (run.kind !== 'build' && !held.has(run._id)) await settleRun(ctx, run, at);
  }
}

/** The milestone's tasks for a design check, so a finding can name the one it revises. None when there are too many to read. */
async function designCheckTasks(ctx: MutationCtx, milestone: Doc<'milestones'>) {
  const linked = await loadLinkedTasks(ctx, milestone);
  return linked.ok ? linked.rows : [];
}

/**
 * A grilling turn's payload, or null when its session is no longer this run's
 * to work. A session whose milestone or project is gone is failed here.
 */
async function grillRunPayload(ctx: MutationCtx, run: Doc<'agentRuns'>) {
  const session = run.grillSessionId ? await ctx.db.get(run.grillSessionId) : null;
  if (!session || session.status !== 'running' || session.runId !== run._id) return null;
  const rows = await grillTargetRows(ctx, session);
  if (!rows) {
    await failLostTarget(ctx, session, Date.now());
    return null;
  }
  return {
    kind: 'grilling' as const,
    driver: 'claude_code' as const,
    runId: run._id,
    session: await grillSessionPayload(ctx, session, rows),
    context: await claimContext(
      ctx,
      'grilling',
      rows.milestone ? { milestoneId: rows.milestone._id } : { projectId: rows.project._id },
    ),
  };
}

async function runPayload(ctx: MutationCtx, run: Doc<'agentRuns'>) {
  if (run.kind === 'grilling') return grillRunPayload(ctx, run);
  if (run.kind === 'deploy_resolve') return deployResolvePayload(ctx, run);
  const milestone = await runMilestone(ctx, run);
  if (!milestone) return null;
  const branch = await branchFor(ctx, milestone);
  if (run.kind === 'planning') {
    return {
      kind: 'planning' as const,
      driver: 'claude_code' as const,
      runId: run._id,
      milestone: await milestoneContext(ctx, milestone, branch),
      context: await claimContext(ctx, 'planning', { milestoneId: milestone._id }),
    };
  }
  if (run.kind === 'design_check') {
    // The milestone left Ready to Ship, or the check got its result another way. Nothing to resume.
    if (!designCheckPending(milestone)) return null;
    const project = await ctx.db.get(milestone.projectId);
    return {
      kind: 'design_check' as const,
      driver: 'claude_code' as const,
      runId: run._id,
      milestone: await milestoneContext(ctx, milestone, branch),
      check: designCheckPayload(
        milestone,
        await designCheckTasks(ctx, milestone),
        runnerSources(project?.sourceLinks, milestone.figmaUrl),
      ),
      context: await claimContext(ctx, 'designCheck', { milestoneId: milestone._id }),
    };
  }
  if (run.kind === 'build') {
    const claim = await loadClaimableTasks(ctx, milestone);
    const linked = await loadLinkedTasks(ctx, milestone);
    const visual = linked.ok && isVisualMilestone(linked.rows.map(loadedTask));
    return {
      kind: 'build' as const,
      driver: 'cursor' as const,
      runId: run._id,
      externalId: run.externalId ?? null,
      externalUrl: run.externalUrl ?? null,
      milestone: await milestoneContext(ctx, milestone, branch),
      tasks: claim.ok ? claim.openBuild.map(buildTaskPayload) : [],
      context: await claimContext(ctx, 'cursorBuild', { milestoneId: milestone._id, visual }),
    };
  }
  const task = run.taskId ? await ctx.db.get(run.taskId) : null;
  if (!task) return null;
  const designTask = taskKind(task) === 'design';
  return {
    kind: 'task' as const,
    runId: run._id,
    milestone: await milestoneContext(ctx, milestone, branch),
    task: {
      id: task._id,
      order: (task.milestoneOrder ?? 0) + 1,
      title: task.name,
      detail: task.description ?? '',
      origin: task.origin ?? null,
      round: task.round ?? null,
      /** Design tasks work in Figma and never change code (task.md). */
      kind: taskKind(task),
      /** `setup`, `system` or `screens` (ADR-0018). Null on a build task and on a design task with no step. */
      step: taskDesignStep(task),
      /** Staff's answer to what the last run asked (Answer and rerun). It goes into the prompt. */
      answer: task.rerunAnswer ? { question: task.rerunAnswer.question, answer: task.rerunAnswer.answer } : null,
    },
    /** The protocol rides here only on a design task (ADR-0016). */
    context: await claimContext(ctx, designTask ? 'designTask' : 'buildTask', {
      milestoneId: milestone._id,
      task: { title: task.name, detail: task.description ?? null },
      designStep: taskDesignStep(task),
    }),
    driver: 'claude_code' as const,
  };
}

/** One task in a Cursor build's payload. */
function buildTaskPayload({ doc: task }: LoadedTask) {
  return {
    id: task._id,
    order: (task.milestoneOrder ?? 0) + 1,
    title: task.name,
    detail: task.description ?? '',
    kind: taskKind(task),
  };
}

/**
 * Hands the runner its next piece of work in one transaction: the diagnosis of
 * a failed deploy or a grilling turn first (runners that ask for them), then a planning job, then a design check on a visual milestone at Ready to Ship (protocol
 * 6 runners only), else the lowest-order To do task on the oldest Building
 * milestone. The check comes before build work because it is short and Peter's
 * approval waits on it.
 * A runner works up to `slots` runs at once, each on a different milestone,
 * and lists the runs it holds. An open run it does not list comes back to it,
 * so a repeated call never claims twice.
 */
export const claimNext = internalMutation({
  args: {
    runnerId: v.string(),
    mode: v.optional(v.string()),
    tool: v.optional(v.string()),
    /** Repositories this runner serves, as owner/name. Work for any other project is not handed over. */
    repos: v.optional(v.any()),
    /**
     * A registered runner that names no repository serves every project that
     * names one (ADR-0005 amendment). It still gets nothing for a project with none.
     */
    anyRepo: v.optional(v.boolean()),
    /** Run slots: how many runs the runner works at once, one per milestone (1 to RUNNER_MAX_SLOTS). */
    slots: v.optional(v.number()),
    /** The run ids the runner is working on now. */
    held: v.optional(v.array(v.string())),
    /** Protocol 4: the runner sends a sign of life for each run, so a new run starts with one. */
    signsOfLife: v.optional(v.boolean()),
    /** Protocol 6: the runner can run a design check. Absent for an older runner, which is never handed one. */
    designChecks: v.optional(v.boolean()),
    /** The runner can work a grilling turn. Absent for an older runner, which is never handed one. */
    grilling: v.optional(v.boolean()),
    /** The runner can diagnose a failed deploy. Absent for an older runner, which is never handed one. */
    deployResolve: v.optional(v.boolean()),
    /** The runner takes milestone form assist jobs. Absent means "not saying". */
    assist: v.optional(v.boolean()),
    /** Protocol 8: the runner hosts the local preview of a Building milestone it works. */
    localPreviews: v.optional(v.boolean()),
    /** The runner's protocol. From 11 (ADR-0015) the claim reads the runner job queue; below it, the scanning claim. */
    protocolVersion: v.optional(v.number()),
    /** Protocol 11: the agents the runner drives (`claude_code`, `cursor`). Absent means both. */
    agents: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    // The grilling modal reads this to tell staff when no online runner can grill.
    // The milestone form reads `assist` to tell staff when the runner needs updating.
    await recordRunnerGrilling(ctx, args.runnerId, args.grilling === true, args.assist);
    const repos = runnerRepos(args.repos);
    const slots = runnerSlots(args.slots);
    const held = heldRunIds(args.held);
    const anyRepo = args.anyRepo === true && repos.length === 0;
    // Fail safe: a runner that names no repository, and is not registered, is handed nothing.
    if (repos.length === 0 && !anyRepo) return { ok: true as const, resumed: false, kind: 'none' as const, reason: RUNNER_NEEDS_REPO };
    const served = async (projectId: Id<'projects'>) => {
      const project = await ctx.db.get(projectId);
      return anyRepo ? agentRepo(project?.agentRepo) != null : projectServedBy(project, repos);
    };
    // Assist runs outside the run slots (ADR-0015 decision 8): it neither fills a slot nor comes back to the runner.
    const open = (await runningRunsFor(ctx, args.runnerId)).filter((run) => run.kind !== 'assist');
    const decision = openRunDecision({ open: open.map((run) => run._id), held, slots });
    const lost = decision.resume ? open.find((run) => run._id === decision.resume) : undefined;
    if (lost) {
      const payload = await runPayload(ctx, lost);
      if (payload) return { ok: true as const, resumed: true, ...payload, ...jobOf(lost) };
      // The task or milestone behind the run is gone. Close it and look again.
      const closedAt = Date.now();
      await ctx.db.patch(lost._id, { status: 'cancelled', endedAt: closedAt, settledAt: closedAt });
    }
    const now = Date.now();
    await settleIdleRunner(ctx, args.runnerId, new Set(held), now);
    const mode = runMode(args.mode);
    const runner: ClaimRunner = {
      runnerId: args.runnerId,
      mode,
      signsOfLife: args.signsOfLife === true,
      localPreviews: args.localPreviews === true,
      now,
    };

    if ((args.protocolVersion ?? 0) >= JOB_QUEUE_PROTOCOL) {
      // Protocol 11 (ADR-0015): the claim reads the queue. Assist runs outside the run slots.
      const row = await ctx.db
        .query('agentRunners')
        .withIndex('by_runnerId', (q) => q.eq('runnerId', args.runnerId))
        .unique();
      const tools = runnerTools(args.agents ?? null, usageHeldTools(row?.usageLimits, now));
      const kinds = claimableKinds({
        assist: args.assist === true,
        deployResolve: args.deployResolve === true,
        grilling: args.grilling === true,
        designChecks: args.designChecks === true,
      }).filter((kind) => !decision.full || kind === 'assist');
      const payload = await claimFromQueue(ctx, runner, { kinds, tools, served });
      if (payload) {
        const job = await ctx.db.get(payload.runId);
        return { ok: true as const, resumed: false, ...payload, ...(job ? jobOf(job) : {}) };
      }
      if (decision.full) return { ok: true as const, resumed: false, kind: 'none' as const, reason: RUNNER_BUSY };
      return { ok: true as const, resumed: false, kind: 'none' as const };
    }

    // Protocol 10 and older: the scanning claim, kept for one release (ADR-0015 decision 10).
    if (decision.full) return { ok: true as const, resumed: false, kind: 'none' as const, reason: RUNNER_BUSY };
    const inspected = new Map<string, number>();
    const roomFor = (projectId: string) => (inspected.get(projectId) ?? 0) < CLAIM_PER_PROJECT;
    const noteProject = (projectId: string) => inspected.set(projectId, (inspected.get(projectId) ?? 0) + 1);

    if (args.deployResolve === true) {
      // Production is waiting on a failed deploy, and the diagnosis is short, so it goes first.
      const resolution = await nextDeployResolution(ctx, served, now);
      if (resolution) {
        const payload = await startDeployResolve(ctx, runner, resolution);
        if (payload) return { ok: true as const, resumed: false, ...payload };
      }
    }

    if (args.grilling === true) {
      // Staff wait in the grilling modal for each round, so a queued session goes first. Oldest first.
      const sessions = await ctx.db
        .query('grillSessions')
        .withIndex('by_status', (q) => q.eq('status', 'queued'))
        .take(CLAIM_MILESTONE_SCAN);
      for (const session of sessions) {
        const rows = await grillTargetRows(ctx, session);
        if (!rows) {
          await failLostTarget(ctx, session, now);
          continue;
        }
        const projectId = rows.project._id;
        if (!roomFor(projectId)) continue;
        if (!(await served(projectId))) continue;
        noteProject(projectId);
        const payload = await startGrilling(ctx, runner, session, rows.milestone);
        if (payload) return { ok: true as const, resumed: false, ...payload };
      }
    }

    const queued = await ctx.db
      .query('milestones')
      .withIndex('by_planning', (q) => q.eq('planning', 'queued'))
      .take(CLAIM_MILESTONE_SCAN);
    for (const planning of queued) {
      if (planning.archivedAt != null) continue;
      if (!roomFor(planning.projectId)) continue;
      if (!(await served(planning.projectId))) continue;
      noteProject(planning.projectId);
      const payload = await startPlanning(ctx, runner, planning);
      if (payload) return { ok: true as const, resumed: false, ...payload };
    }

    if (args.designChecks === true) {
      // Its own count per project: milestones waiting at Ready to Ship do not use up the Building scan.
      const checked = new Map<string, number>();
      const ready = await ctx.db
        .query('milestones')
        .withIndex('by_status', (q) => q.eq('status', 'Ready to Ship'))
        .take(CLAIM_MILESTONE_SCAN);
      for (const milestone of ready) {
        // From the row alone, before any other read: most milestones here already have a result.
        if (!designCheckPending(milestone)) continue;
        if ((checked.get(milestone.projectId) ?? 0) >= CLAIM_PER_PROJECT) continue;
        if (!(await served(milestone.projectId))) continue;
        checked.set(milestone.projectId, (checked.get(milestone.projectId) ?? 0) + 1);
        const started = await startDesignCheck(ctx, runner, milestone);
        if ('payload' in started && started.payload) return { ok: true as const, resumed: false, ...started.payload };
      }
    }

    const building = await ctx.db
      .query('milestones')
      .withIndex('by_status', (q) => q.eq('status', 'Building'))
      .take(CLAIM_MILESTONE_SCAN);
    for (const milestone of building) {
      // An archived milestone is not built.
      if (milestone.archivedAt != null) continue;
      if (!roomFor(milestone.projectId)) continue;
      if (!(await served(milestone.projectId))) continue;
      noteProject(milestone.projectId);
      const payload = await startBuild(ctx, runner, milestone);
      if (payload) return { ok: true as const, resumed: false, ...payload };
    }
    return { ok: true as const, resumed: false, kind: 'none' as const };
  },
});

/**
 * What a protocol 11 runner sends back on `/agent/report` (ADR-0015 decision
 * 9): the job, and which try of it this run is. A run that was never queued
 * counts as attempt 1.
 */
function jobOf(run: Doc<'agentRuns'>) {
  return { jobId: run._id, attempt: run.attempt ?? 1 };
}

/** The runner a claim starts work for. */
type ClaimRunner = {
  runnerId: string;
  mode: RunMode;
  signsOfLife: boolean;
  localPreviews: boolean;
  now: number;
};

/** The fields every run a claim starts has. */
function runningFields(runner: ClaimRunner) {
  return {
    runnerId: runner.runnerId,
    mode: runner.mode,
    status: 'running' as const,
    startedAt: runner.now,
    ...(runner.signsOfLife ? { aliveAt: runner.now } : {}),
  };
}

/** Whether a run is going on the milestone. One running job per milestone: two runners never push to the same branch. */
async function milestoneBusy(ctx: MutationCtx, milestoneId: Id<'milestones'>): Promise<boolean> {
  const busy = await ctx.db
    .query('agentRuns')
    .withIndex('by_milestone_status', (q) => q.eq('milestoneId', milestoneId).eq('status', 'running'))
    .first();
  return busy != null;
}

/** Start the diagnosis of a failed deploy. The caller checked it is queued and served. */
async function startDeployResolve(ctx: MutationCtx, runner: ClaimRunner, resolution: Doc<'deployResolutions'>) {
  const runId = await startQueuedRun(ctx, { kind: 'deploy_resolve', deployResolutionId: resolution._id }, {
    orgId: resolution.orgId,
    deployResolutionId: resolution._id,
    kind: 'deploy_resolve',
    tool: 'claude_code',
    ...runningFields(runner),
  });
  await ctx.db.patch(resolution._id, { status: 'running', agentRunId: runId, updatedAt: runner.now });
  return runPayload(ctx, (await ctx.db.get(runId)) as Doc<'agentRuns'>);
}

/** Start a grilling turn on a queued session. The caller checked its target and repository. */
async function startGrilling(
  ctx: MutationCtx,
  runner: ClaimRunner,
  session: Doc<'grillSessions'>,
  milestone: Doc<'milestones'> | null | undefined,
) {
  const runId = await startQueuedRun(ctx, { kind: 'grilling', grillSessionId: session._id, ...(milestone ? { milestoneId: milestone._id } : {}) }, {
    orgId: session.orgId,
    ...(milestone ? { milestoneId: milestone._id } : {}),
    grillSessionId: session._id,
    kind: 'grilling',
    tool: 'claude_code',
    ...runningFields(runner),
  });
  await ctx.db.patch(session._id, { status: 'running', runId, updatedAt: runner.now });
  await writeEvent(ctx, {
    orgId: session.orgId,
    milestoneId: milestone?._id,
    runId,
    type: 'run',
    summary: `Grilling turn started · round ${session.rounds.length + 1} · ${runner.runnerId} · ${runToolLabel('claude_code')}`,
    at: runner.now,
  });
  return runPayload(ctx, (await ctx.db.get(runId)) as Doc<'agentRuns'>);
}

/**
 * Start the planning run of a milestone with a plan queued. Null, with the
 * queue put right, when there is nothing to plan any more: it left Planning,
 * grilling is open, or tasks were written meanwhile.
 */
async function startPlanning(ctx: MutationCtx, runner: ClaimRunner, planning: Doc<'milestones'>) {
  const now = runner.now;
  if (planning.status !== 'Planning') {
    await ctx.db.patch(planning._id, { planning: undefined, planningReplace: undefined });
    await syncPlanningJob(ctx, { ...planning, planning: undefined }, now);
    return null;
  }
  if (grillHoldsPlanning(planning)) {
    // Grilling is open. Finishing it queues the plan again.
    await ctx.db.patch(planning._id, { planning: undefined });
    await syncPlanningJob(ctx, { ...planning, planning: undefined }, now);
    return null;
  }
  const existing = await ctx.db
    .query('tasks')
    .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', planning.orgId).eq('milestoneId', planning._id))
    .first();
  if (existing && !planning.planningReplace) {
    // Someone already wrote tasks. Nothing to plan.
    await ctx.db.patch(planning._id, { planning: undefined });
    await syncPlanningJob(ctx, { ...planning, planning: undefined }, now);
    return null;
  }
  await ctx.db.patch(planning._id, { planning: 'running', loopChangedAt: now });
  const runId = await startQueuedRun(ctx, { kind: 'planning', milestoneId: planning._id }, {
    orgId: planning.orgId,
    milestoneId: planning._id,
    kind: 'planning',
    tool: 'claude_code',
    ...runningFields(runner),
  });
  await writeEvent(ctx, {
    orgId: planning.orgId,
    milestoneId: planning._id,
    runId,
    type: 'planning',
    summary: `Planning run started · ${runner.runnerId} · ${runToolLabel('claude_code')}`,
    at: now,
  });
  return {
    kind: 'planning' as const,
    driver: 'claude_code' as const,
    runId,
    milestone: await milestoneContext(ctx, planning, await branchFor(ctx, planning)),
    context: await claimContext(ctx, 'planning', { milestoneId: planning._id }),
  };
}

/**
 * Start the design check of a milestone waiting at Ready to Ship, or say why
 * not: `busy` while a run goes on it, else a reason it will not run at all.
 */
async function startDesignCheck(
  ctx: MutationCtx,
  runner: ClaimRunner,
  milestone: Doc<'milestones'>,
): Promise<{ payload: Awaited<ReturnType<typeof runPayload>> } | { why: 'not_pending' | 'busy' | 'could_not_run' | 'not_visual' }> {
  const runs = await ctx.db
    .query('agentRuns')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
    .order('desc')
    .take(DESIGN_CHECK_RUN_SCAN);
  // Decide from the runs first: a milestone with a run going, or a check that could not run, reads no tasks.
  const decided = designCheckClaim({ milestone, visual: true, runs });
  if (!decided.claim) return { why: decided.why === 'not_visual' ? 'not_visual' : decided.why };
  const linked = await loadLinkedTasks(ctx, milestone);
  if (!linked.ok || !isVisualMilestone(linked.rows.map(loadedTask))) return { why: 'not_visual' };
  const runId = await startQueuedRun(ctx, { kind: 'design_check', milestoneId: milestone._id }, {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    kind: 'design_check',
    tool: 'claude_code',
    ...runningFields(runner),
  });
  await writeEvent(ctx, {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    runId,
    type: 'run',
    summary: designCheckStartedLine(runner.runnerId),
    at: runner.now,
  });
  return { payload: await runPayload(ctx, (await ctx.db.get(runId)) as Doc<'agentRuns'>) };
}

/**
 * Start a Building milestone's build: the next task from the Milestone task
 * set (run order and design gate) for Claude Code, or every open build task
 * for a Cursor agent. Null when nothing can start now.
 */
async function startBuild(ctx: MutationCtx, runner: ClaimRunner, milestone: Doc<'milestones'>) {
  const now = runner.now;
  const project = await ctx.db.get(milestone.projectId);
  const driver = buildAgent(project?.agentDriver);
  // One task run per milestone at a time. Two runners never push to the same branch.
  if (await milestoneBusy(ctx, milestone._id)) return null;
  const claim = await loadClaimableTasks(ctx, milestone);
  if (!claim.ok) return null;
  if (driver === 'cursor') {
    const open = claim.openBuild;
    if (open.length === 0) return null;
    const recent = await ctx.db
      .query('agentRuns')
      .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(10);
    if (recent.some((run) => run.kind === 'build' && run.status === 'failed')) return null;
    // The stuck sweep closed or requeued the last build but nobody saw its
    // cloud agent stop. Follow that agent. A second one would push to the same branch.
    const requeued = recent.find((run) => run.kind === 'build' && run.status === 'queued' && run.externalId);
    const resume = requeued?.externalId
      ? { externalId: requeued.externalId, externalUrl: requeued.externalUrl ?? null }
      : cursorAgentToResume(recent);
    const followed = requeued ?? (resume ? recent.find((run) => run.kind === 'build' && run.externalId === resume.externalId) : undefined);
    const runId = await startQueuedRun(ctx, { kind: 'build', milestoneId: milestone._id }, {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      kind: 'build',
      tool: 'cursor',
      ...runningFields(runner),
      ...(resume ? { externalId: resume.externalId } : {}),
      ...(resume?.externalUrl ? { externalUrl: resume.externalUrl } : {}),
      agentStartedAt: followed ? (followed.agentStartedAt ?? followed.startedAt) : now,
    });
    await writeEvent(ctx, {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      runId,
      type: 'run',
      summary: resume
        ? `Cursor agent picked up again · ${runner.runnerId} · ${open.length} tasks`
        : `Cursor agent started · ${runner.runnerId} · ${open.length} tasks`,
      at: now,
    });
    await claimLocalPreview(ctx, milestone, runner.runnerId, runner.localPreviews);
    // The Cursor agent takes every open build task in one change.
    const claimed = await applyTaskChangeBatch(
      ctx,
      open.map(({ doc: task }) => ({ task, changes: claimChanges(runner.runnerId, now) })),
      { actor: 'runner', cause: 'runner', actorId: `runner:${runner.runnerId}`, at: now },
    );
    if (!claimed.ok) throw new Error(`Cursor build claim refused: ${claimed.error}`);
    return runPayload(ctx, (await ctx.db.get(runId)) as Doc<'agentRuns'>);
  }
  if (!claim.nextClaimable) return null;
  const task = claim.nextClaimable.doc;
  // The milestone's build job becomes this task run, before the task change:
  // the reconciler would otherwise drop the queued job, and its attempt with it.
  const runId = await startQueuedRun(ctx, { kind: 'build', milestoneId: milestone._id }, {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    taskId: task._id,
    kind: 'task',
    tool: 'claude_code',
    ...runningFields(runner),
  });
  if (!(await changeRunTask(ctx, task, claimChanges(runner.runnerId, now), 'runner', `runner:${runner.runnerId}`, now))) {
    // The task refused the claim: the job goes back as it was, and the reconciler decides whether it stays.
    const started = await ctx.db.get(runId);
    if (started) await requeueRun(ctx, started, { attempt: started.attempt ?? 1, at: now });
    await refreshBuildJob(ctx, milestone._id, now);
    return null;
  }
  await claimLocalPreview(ctx, milestone, runner.runnerId, runner.localPreviews);
  const order = String((task.milestoneOrder ?? 0) + 1).padStart(2, '0');
  await writeEvent(ctx, {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    runId,
    type: 'run',
    summary: `Run started · task ${order} ${task.name} · ${runner.runnerId} · ${runToolLabel('claude_code')}`,
    at: now,
  });
  return runPayload(ctx, (await ctx.db.get(runId)) as Doc<'agentRuns'>);
}

/**
 * Start an assist job: outside the run slots, no checkout (ADR-0015 decision
 * 8). The queue row holds the request, and becomes the running run.
 */
async function startAssist(
  ctx: MutationCtx,
  runner: ClaimRunner,
  job: Doc<'agentRuns'>,
  assist: NonNullable<Doc<'agentRuns'>['assist']>,
) {
  await ctx.db.patch(job._id, runningFields(runner));
  return {
    kind: 'assist' as const,
    driver: 'claude_code' as const,
    runId: job._id,
    job: { jobId: job._id, kind: assist.kind, prompt: assist.prompt },
  };
}

type QueuePayload = NonNullable<Awaited<ReturnType<typeof runPayload>>> | NonNullable<Awaited<ReturnType<typeof startPlanning>>> | Awaited<ReturnType<typeof startAssist>>;

/**
 * The claim from the queue (ADR-0015 decisions 4 and 5). Kinds in claim
 * order, the runner's own only; per kind the oldest ready jobs, at most
 * `QUEUE_CLAIM_PER_KIND`. A job on an agent this runner does not drive or is
 * held off by its usage, on a repository it does not serve, or on a milestone
 * with a run going is skipped and stays queued. A job whose work is gone is
 * put right through its kind's queue sync. Milestones are never scanned.
 */
async function claimFromQueue(
  ctx: MutationCtx,
  runner: ClaimRunner,
  input: {
    kinds: readonly JobKind[];
    tools: ReadonlySet<JobTool>;
    served: (projectId: Id<'projects'>) => Promise<boolean>;
  },
): Promise<QueuePayload | null> {
  for (const kind of input.kinds) {
    if (!kindRunnable(kind, input.tools)) continue;
    const jobs = await ctx.db
      .query('agentRuns')
      .withIndex('by_status_kind_readyAt', (q) => q.eq('status', 'queued').eq('kind', kind).lte('readyAt', runner.now))
      .take(QUEUE_CLAIM_PER_KIND);
    for (const job of jobs) {
      if (!jobReady(job, runner.now) || !jobRunnable(job, input.tools)) continue;
      const payload = await takeQueuedJob(ctx, runner, job, input.served);
      if (payload) return payload;
    }
  }
  return null;
}

/** Try one queued job. Null when it is skipped or its work is gone. */
async function takeQueuedJob(
  ctx: MutationCtx,
  runner: ClaimRunner,
  job: Doc<'agentRuns'>,
  served: (projectId: Id<'projects'>) => Promise<boolean>,
): Promise<QueuePayload | null> {
  const now = runner.now;
  switch (job.kind) {
    case 'assist': {
      // A job with no request (queued before assist moved into the queue) can never run.
      if (!job.assist) {
        await ctx.db.delete(job._id);
        return null;
      }
      if (!(await served(job.assist.projectId))) return null;
      return startAssist(ctx, runner, job, job.assist);
    }
    case 'deploy_resolve': {
      const resolution = job.deployResolutionId ? await ctx.db.get(job.deployResolutionId) : null;
      if (!resolution || resolution.status !== 'queued') {
        if (resolution) await syncDeployResolveJob(ctx, resolution, now);
        else await ctx.db.delete(job._id);
        return null;
      }
      if (!(await served(resolution.projectId))) return null;
      // A run that moved on or is gone fails the resolution, which drops its job.
      if (!(await resolutionRows(ctx, resolution, now))) return null;
      return startDeployResolve(ctx, runner, resolution);
    }
    case 'grilling': {
      const session = job.grillSessionId ? await ctx.db.get(job.grillSessionId) : null;
      if (!session || session.status !== 'queued') {
        if (session) await syncGrillJob(ctx, session, now);
        else await ctx.db.delete(job._id);
        return null;
      }
      const rows = await grillTargetRows(ctx, session);
      if (!rows) {
        // Fails the session, which drops its job.
        await failLostTarget(ctx, session, now);
        return null;
      }
      if (!(await served(rows.project._id))) return null;
      if (rows.milestone && (await milestoneBusy(ctx, rows.milestone._id))) return null;
      return startGrilling(ctx, runner, session, rows.milestone);
    }
    case 'planning': {
      const milestone = job.milestoneId ? await ctx.db.get(job.milestoneId) : null;
      if (!milestone) {
        await ctx.db.delete(job._id);
        return null;
      }
      if (milestone.archivedAt != null || milestone.planning !== 'queued') {
        await syncPlanningJob(ctx, milestone, now);
        return null;
      }
      if (!(await served(milestone.projectId))) return null;
      if (await milestoneBusy(ctx, milestone._id)) return null;
      return startPlanning(ctx, runner, milestone);
    }
    case 'design_check': {
      const milestone = job.milestoneId ? await ctx.db.get(job.milestoneId) : null;
      if (!milestone) {
        await ctx.db.delete(job._id);
        return null;
      }
      if (milestone.archivedAt != null) {
        await dropQueuedJobs(ctx, { kind: 'design_check', milestoneId: milestone._id });
        return null;
      }
      if (!(await served(milestone.projectId))) return null;
      const started = await startDesignCheck(ctx, runner, milestone);
      if ('payload' in started) return started.payload;
      // Busy waits its turn. Anything else will not run from this job: it leaves the queue.
      if (started.why !== 'busy') await dropQueuedJobs(ctx, { kind: 'design_check', milestoneId: milestone._id });
      return null;
    }
    case 'build': {
      const milestone = job.milestoneId ? await ctx.db.get(job.milestoneId) : null;
      if (!milestone) {
        await ctx.db.delete(job._id);
        return null;
      }
      if (milestone.status !== 'Building' || milestone.archivedAt != null) {
        await refreshBuildJob(ctx, milestone._id, now);
        return null;
      }
      if (!(await served(milestone.projectId))) return null;
      if (await milestoneBusy(ctx, milestone._id)) return null;
      const payload = await startBuild(ctx, runner, milestone);
      if (payload) return payload;
      // Nothing to start: the reconciler's rule decides whether the job stays.
      await refreshBuildJob(ctx, milestone._id, now);
      return null;
    }
    default:
      // A running kind (task) is never queued. Leave it for the sweep.
      return null;
  }
}

/**
 * A claim on a Building milestone. A protocol 8 runner becomes the host of
 * its local preview, which goes to Starting unless it already starts or runs
 * there. An older runner gets the default link when none is stored.
 */
async function claimLocalPreview(ctx: MutationCtx, milestone: Doc<'milestones'>, runnerId: string, automatic: boolean) {
  const patch = localPreviewClaimPatch(milestone, { runnerId, automatic, defaultUrl: LOCAL_PREVIEW_DEFAULT });
  if (patch) await ctx.db.patch(milestone._id, patch);
}

/**
 * Protocol 8: the runner's word on one milestone's local preview, sent only
 * when it changes. Only the runner that hosts it is heard, and only a change
 * of state, port or reason is written. The link follows the port unless staff
 * typed it by hand.
 */
export const localPreviewReport = internalMutation({
  args: {
    runnerId: v.string(),
    milestoneId: v.string(),
    state: v.any(),
    port: v.optional(v.any()),
    reason: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const report = readLocalPreviewReport(args);
    if (!report) return failure(400, LOCAL_PREVIEW_BAD_REPORT);
    const id = ctx.db.normalizeId('milestones', args.milestoneId);
    const milestone = id ? await ctx.db.get(id) : null;
    if (!milestone) return failure(404, 'Milestone not found');
    const decision = localPreviewReportDecision(milestone, args.runnerId, report);
    if (!decision.ok) return failure(decision.status, decision.error);
    if (decision.patch) await ctx.db.patch(milestone._id, decision.patch);
    return { ok: true as const, wrote: decision.patch != null };
  },
});

/**
 * Protocol 10: a runner's setup check for the repository of a run it holds.
 * Opens, links, updates or closes the setup Ask (`_lib/runnerSetupAskStore.ts`).
 * It never touches the run or its tasks: a missing setup does not hold up the build.
 */
export const runnerSetupReport = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), body: v.any() },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId);
    if (!owned.ok) return owned;
    return recordRunnerSetup(ctx, { runnerId: args.runnerId, run: owned.run, body: args.body, at: Date.now() });
  },
});

/** Protocol 8: the local previews a runner hosts, for its claim answer. Two indexed reads, each limited. */
export const hostedLocalPreviews = internalQuery({
  args: { runnerId: v.string() },
  handler: async (ctx, { runnerId }) => hostedPreviews(ctx, runnerId),
});

/**
 * A runner's word on one merged milestone branch from its `cleanup` list:
 * `cleaned` once its worktree and local branch are gone, or `kept` with why
 * it left them. See `_lib/branchCleanupStore.ts`. A repeat writes nothing.
 */
export const branchCleanup = internalMutation({
  args: {
    runnerId: v.string(),
    milestoneId: v.string(),
    status: v.string(),
    removed: v.optional(v.boolean()),
    reason: v.optional(v.any()),
  },
  handler: async (ctx, args) =>
    reportBranchCleanup(ctx, {
      runnerId: args.runnerId,
      milestoneId: args.milestoneId,
      status: args.status,
      removed: args.removed === true,
      reason: args.reason,
      at: Date.now(),
    }),
});

/**
 * The kind of the job a `/agent/report` names, so the route picks its
 * handler. One read by id. The handler checks the runner and the attempt.
 */
export const reportJobKind = internalQuery({
  args: { jobId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId('agentRuns', args.jobId);
    const run = id ? await ctx.db.get(id) : null;
    return run ? { ok: true as const, kind: run.kind } : failure(404, RUN_NOT_FOUND);
  },
});

/**
 * The run a runner reports on. With `attempt` (the one report route, ADR-0015
 * decision 9) a report for any other attempt of the job is refused with
 * `REPORT_OLD_ATTEMPT` before anything is read or written: the job went back
 * to the queue and another try owns it. The route answers that as ignored.
 */
async function ownedRun(ctx: MutationCtx, runnerId: string, runId: string, attempt?: number) {
  const id = ctx.db.normalizeId('agentRuns', runId);
  const run = id ? await ctx.db.get(id) : null;
  if (!run) return failure(404, RUN_NOT_FOUND);
  if (attempt !== undefined && attempt !== (run.attempt ?? 1)) return failure(409, REPORT_OLD_ATTEMPT);
  if (run.runnerId !== runnerId) return failure(403, RUN_NOT_YOURS);
  return { ok: true as const, run };
}

/**
 * One short line for the run feed, from a Claude Code hook or the runner.
 * The summary and payload are masked and cut down before storage. A repeat
 * with the same `key` is not written again.
 */
export const recordEvent = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    type: v.optional(v.string()),
    summary: v.any(),
    payload: v.optional(v.any()),
    key: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.status !== 'running') return failure(409, RUN_ENDED);
    const summary = eventSummary(args.summary);
    if (!summary.ok) return failure(400, summary.reason);
    const key = args.key?.trim().slice(0, 120) || undefined;
    if (key) {
      const recent = await ctx.db
        .query('agentEvents')
        .withIndex('by_run', (q) => q.eq('runId', run._id))
        .order('desc')
        .take(DEDUPE_SCAN);
      const seen = recent.find((row) => row.key === key);
      if (seen) return { ok: true as const, id: seen._id, duplicate: true };
    }
    const id = await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: eventType(args.type),
      summary: summary.summary,
      payload: trimEventPayload(args.payload),
      key,
      at: Date.now(),
    });
    return { ok: true as const, id, duplicate: false };
  },
});

/**
 * Ends a task run. `done` closes the task and stores the commit. `blocked`
 * and `failed` both leave the task Blocked with its reason and Blocked cause
 * (Needs input or Failed) and open an Ask; a failed run also keeps the end of
 * its output. When the last open task is done the milestone moves to Ready to
 * Ship. A done design task adds its Figma section links to the milestone. A
 * repeat for a run that already ended returns the stored outcome and writes
 * nothing: that is also what keeps a late result from undoing Stop run.
 */
export const completeTask = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    /** Protocol 11 (ADR-0015): the job attempt the report is for. A report for an older attempt is ignored. */
    attempt: v.optional(v.number()),
    status: v.any(),
    commitSha: v.optional(v.any()),
    reason: v.optional(v.any()),
    /** The milestone's pull request, when the runner opened or found one. */
    prUrl: v.optional(v.any()),
    /** Figma section links from a design task's done note. Kept only for a done design task. */
    figmaFrameUrls: v.optional(v.any()),
    /** A design task's section links with their names (`{ url, name, page }`). */
    figmaLinks: v.optional(v.any()),
    /** A Design system task's library report (`{ changed, parts }`, `_lib/designPublish.ts`). */
    library: v.optional(v.any()),
    /** Protocol 5: why a run that is not done stopped (`needs_input` or `failed`). */
    cause: v.optional(v.any()),
    /** Protocol 5: the end of the agent's output. Kept on a failed run only. */
    output: v.optional(v.any()),
    /** Protocol 7: `{ model, effort, usage }`. Written in the patch that closes the run. */
    agent: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'task' || !run.taskId) return failure(400, 'That run is not a task run');
    const milestone = await runMilestone(ctx, run);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return {
        ok: true as const,
        duplicate: true,
        run: run.status,
        milestoneStatus: milestone?.status ?? null,
      };
    }
    const decision = completeDecision(args);
    if (!decision.ok) return failure(400, decision.reason);
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const task = await ctx.db.get(run.taskId);
    const now = Date.now();
    await ctx.db.patch(run._id, {
      status: decision.run,
      endedAt: now,
      settledAt: now,
      ...(decision.status !== 'done' && decision.reason ? { blockedReason: decision.reason } : {}),
      ...(decision.output ? { failureOutput: decision.output } : {}),
      ...agent.patch,
    });
    if (!task || !milestone) return { ok: true as const, duplicate: false, run: decision.run, milestoneStatus: null };

    // The pull request and design frames go on the milestone first: the task change may move it to Ready to Ship.
    const prUrl = pullRequestUrl(args.prUrl);
    if (prUrl && milestone.prUrl !== prUrl) await ctx.db.patch(milestone._id, { prUrl });
    if (decision.status === 'done' && taskKind(task) === 'design') {
      const step = taskDesignStep(task);
      const figmaFrameUrls = figmaFrameUrlsAfter(milestone.figmaFrameUrls, args.figmaFrameUrls);
      const figmaLinkNames = figmaLinkNamesAfter(
        milestone.figmaLinkNames,
        args.figmaLinks,
        figmaFrameUrls ?? milestone.figmaFrameUrls ?? [],
        step === 'setup' ? null : step,
      );
      // A changed library stops the design work until Peter publishes it.
      const designPublish = designPublishAfter({
        stored: milestone.designPublish,
        step,
        report: libraryReport(args.library),
        links: figmaFrameUrlsAfter(undefined, args.figmaFrameUrls) ?? [],
        at: now,
      });
      if (figmaFrameUrls || figmaLinkNames || designPublish) {
        await ctx.db.patch(milestone._id, {
          ...(figmaFrameUrls ? { figmaFrameUrls } : {}),
          ...(figmaLinkNames ? { figmaLinkNames } : {}),
          ...(designPublish ? { designPublish } : {}),
        });
      }
    }

    // A done task's blocked Asks close in the same change, and the Milestone reconciler runs after it.
    await changeRunTask(
      ctx,
      task,
      [
        { field: 'status', status: decision.task.status },
        {
          field: 'run',
          // A blocked task keeps its claim for Rerun.
          claimedBy: decision.status === 'blocked' ? (task.claimedBy ?? null) : null,
          claimedAt: decision.status === 'blocked' ? (task.claimedAt ?? null) : null,
          blockedReason: decision.status === 'done' ? null : decision.reason,
          blockedCause: decision.cause,
          // The answer is spent once the task is done, or once the run asks something new.
          clearRerunAnswer: decision.status === 'done' || decision.cause === 'needs_input',
          ...(decision.commitSha ? { lastCommitSha: decision.commitSha } : {}),
        },
      ],
      'runner',
      `runner:${args.runnerId}`,
      now,
    );
    const order = String((task.milestoneOrder ?? 0) + 1).padStart(2, '0');
    const sha = shortSha(decision.commitSha);
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: decision.status === 'done' ? 'commit' : decision.status === 'blocked' ? 'blocked' : 'failed',
      summary:
        decision.status === 'done'
          ? `${sha ? `Commit ${sha}` : 'Done'} · ${task.name} · pushed to ${milestone.branch ?? milestoneBranch(milestone.name)}`
          : decision.status === 'blocked'
            ? `Task ${order} blocked · ${decision.reason}`
            : `Task ${order} failed${decision.reason ? ` · ${decision.reason}` : ''}`,
      at: now,
    });

    if (decision.task.status === 'Blocked') {
      await openAsk(ctx, milestone, {
        reason: 'blocked',
        taskId: task._id,
        addedBy: `runner:${args.runnerId}`,
        at: now,
        body: blockedNote({
          milestoneName: milestone.name,
          taskOrder: order,
          taskName: task.name,
          reason: decision.reason ?? 'no reason given',
          runnerId: args.runnerId,
        }),
      });
    }

    const milestoneStatus: MilestoneStatus = (await ctx.db.get(milestone._id))?.status ?? milestone.status;
    return { ok: true as const, duplicate: false, run: decision.run, milestoneStatus };
  },
});

/**
 * The task list a planning run wrote. 3 to 10 tasks, stored in the portal
 * only, with origin planner. The milestone stays in Planning so staff can
 * edit the draft. A repeat for a run that already ended writes nothing.
 */
export const writePlannedTasks = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), tasks: v.any(), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'planning') return failure(400, PLAN_NOT_PLANNING);
    const milestone = await runMilestone(ctx, run);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true, taskIds: [] as Id<'tasks'>[], milestoneStatus: milestone?.status ?? null };
    }
    if (!milestone) return failure(404, 'Milestone not found');
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    if (milestone.status !== 'Planning') {
      const now = Date.now();
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, settledAt: now, ...agent.patch });
      await ctx.db.patch(milestone._id, { planning: undefined, planningReplace: undefined });
      return failure(409, 'Planning stopped because the milestone left Planning');
    }
    const planned = proposedTasksDecision(args.tasks);
    if (!planned.ok) return failure(400, planned.reason);
    if (planned.tasks.length === 0) return failure(400, 'A planning run has to write 3 to 10 tasks');
    const now = Date.now();
    if (milestone.planningReplace) {
      const existing = await ctx.db
        .query('tasks')
        .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
        .take(CLAIM_TASK_SCAN);
      for (const task of existing) {
        if (plannerDraftToArchive(task)) await ctx.db.patch(task._id, { archivedAt: now });
      }
    }
    const taskIds: Id<'tasks'>[] = [];
    for (const [index, task] of planned.tasks.entries()) {
      const key = `${PORTAL_MILESTONE_TASK_SOURCE}:${milestone._id}:plan:${run._id}:${index}`;
      taskIds.push(
        await ctx.db.insert('tasks', {
          orgId: milestone.orgId,
          projectId: milestone.projectId,
          notionPageId: key,
          externalId: key,
          lastSyncedAt: now,
          name: task.title,
          ...(task.detail ? { description: task.detail, descriptionSource: 'property' as const } : {}),
          status: 'To Do',
          isDone: false,
          stage: stageForNewMilestoneTask(milestone.status),
          publishToWarehaus: false,
          source: PORTAL_MILESTONE_TASK_SOURCE,
          origin: 'planner',
          ...(task.kind === 'design' ? { kind: 'design' as const } : {}),
          ...(task.step ? { designStep: task.step } : {}),
          milestoneId: milestone._id,
          milestoneOrder: index,
          updatedAt: now,
        }),
      );
    }
    await ctx.db.patch(run._id, { status: 'succeeded', endedAt: now, settledAt: now, ...agent.patch });
    await ctx.db.patch(milestone._id, {
      planning: undefined,
      planningReplace: undefined,
      planningBlockedReason: undefined,
      loopChangedAt: now,
    });
    await writeEvent(ctx, {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      runId: run._id,
      type: 'planning',
      summary: `Planning run wrote ${taskIds.length} tasks`,
      at: now,
    });
    return { ok: true as const, duplicate: false, taskIds, milestoneStatus: milestone.status };
  },
});

/**
 * Ends a planning run that wrote nothing. The planning job is blocked with its
 * reason and leaves an Ask waiting on Peter; staff press Retry to queue it again.
 * It is not put straight back in the queue (ADR-0001, amendment 2026-11-22).
 */
export const failPlanning = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), reason: v.optional(v.any()), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'planning') return failure(400, PLAN_NOT_PLANNING);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const reason = eventSummary(typeof args.reason === 'string' && args.reason.trim() ? args.reason : 'The planning run failed');
    const why = reason.ok ? reason.summary : 'The planning run failed';
    await ctx.db.patch(run._id, { status: 'failed', endedAt: now, blockedReason: why, settledAt: now, ...agent.patch });
    const milestone = await runMilestone(ctx, run);
    if (milestone?.planning === 'running') {
      await ctx.db.patch(milestone._id, { planning: 'blocked', planningBlockedReason: why, loopChangedAt: now });
      await openAsk(ctx, milestone, {
        reason: 'blocked',
        addedBy: `runner:${args.runnerId}`,
        at: now,
        body: planningBlockedNote({ milestoneName: milestone.name, reason: why }),
      });
    }
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: 'failed',
      summary: `Planning run stopped · ${why}`,
      at: now,
    });
    return { ok: true as const, duplicate: false };
  },
});

/**
 * Ends a design check that could not run (protocol 6): the build would not
 * start, a screenshot failed, Figma could not be read. No result is recorded,
 * so the milestone's design check stays pending and staff can still pass it
 * by hand. The run is failed with its reason and the feed says why. It is not
 * taken again during this stay at Ready to Ship (`designCheckClaim`), so a
 * check that cannot run does not start over on every claim. A repeat for a
 * run that already ended writes nothing.
 */
export const failDesignCheck = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), reason: v.optional(v.any()), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'design_check') return failure(400, DESIGN_CHECK_NOT_A_CHECK);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const why = designCheckFailureReason(args.reason);
    await ctx.db.patch(run._id, { status: 'failed', endedAt: now, blockedReason: why, settledAt: now, ...agent.patch });
    await dropDesignCheckDraft(ctx, run._id);
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: 'failed',
      summary: `Design check could not run · ${why}`,
      at: now,
    });
    return { ok: true as const, duplicate: false };
  },
});

/**
 * Keeps one screenshot of a running design check (protocol 6). The file is
 * already in storage; this ties it to the run, so the report can only name
 * files its own run sent. Refused for a run that is not this runner's, not a
 * design check, or over: the caller then deletes the file.
 */
export const saveDesignCheckScreenshot = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), screen: v.string(), frame: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'design_check') return failure(400, DESIGN_CHECK_NOT_A_CHECK);
    if (run.status !== 'running') return failure(409, RUN_ENDED);
    const milestone = await runMilestone(ctx, run);
    if (!milestone) return failure(404, 'Milestone not found');
    const saved = await keepDesignCheckScreenshot(ctx, {
      run,
      milestone,
      screen: args.screen,
      frame: args.frame,
      storageId: args.storageId,
    });
    if (!saved.ok) return failure(400, saved.error);
    if (saved.replaced) await ctx.storage.delete(saved.replaced);
    return { ok: true as const, storageId: args.storageId };
  },
});

/**
 * Ends a design check that ran, with its result (protocol 6). The one way a
 * runner writes a milestone's design check: the report is checked, stored
 * with the screenshots this run sent, and the milestone reads pass or fixes.
 * A pass opens Peter's approval Ask. A fail adds one top-level iteration task
 * per finding, starts the next iteration and moves the milestone back to
 * Building through the lifecycle module. A milestone that left Ready to Ship, or
 * got its result another way while the check ran, records nothing: the run is
 * cancelled and its screenshots are deleted. A repeat for a run that already
 * ended writes nothing.
 */
export const reportDesignCheck = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), report: v.any(), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'design_check') return failure(400, DESIGN_CHECK_NOT_A_CHECK);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const checked = designCheckReport(args.report);
    if (!checked.ok) return failure(400, checked.error);
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const milestone = await runMilestone(ctx, run);
    if (!milestone || !designCheckPending(milestone)) {
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, settledAt: now, blockedReason: DESIGN_CHECK_NOT_WANTED, ...agent.patch });
      await dropDesignCheckDraft(ctx, run._id);
      await writeEvent(ctx, {
        orgId: run.orgId,
        milestoneId: run.milestoneId,
        runId: run._id,
        type: 'note',
        summary: `Design check result not recorded · ${DESIGN_CHECK_NOT_WANTED}`,
        at: now,
      });
      return { ok: true as const, duplicate: false, recorded: false };
    }
    await ctx.db.patch(run._id, { status: 'succeeded', endedAt: now, settledAt: now, ...agent.patch });
    const { checkId, stored } = await recordDesignCheck(ctx, { run, milestone, report: checked.report, at: now });
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: checked.report.result === 'pass' ? 'run' : 'failed',
      summary: designCheckResultLine(checked.report),
      at: now,
    });
    if (checked.report.result !== 'fail') {
      return { ok: true as const, duplicate: false, recorded: true, result: checked.report.result, checkId, screenshots: stored };
    }
    // A fail is work: each finding becomes an iteration task, and the milestone goes back to Building.
    const added = await addFindingTasks(ctx, { milestone, checkId, at: now });
    const failed = (await ctx.db.get(milestone._id)) ?? milestone;
    const moved = await changeMilestoneStatus(ctx, failed, {
      cause: 'design_check_fail',
      actorName: DESIGN_CHECK_ACTOR,
      noteAuthor: `runner:${run.runnerId}`,
      at: now,
    });
    if (!moved.ok) throw new Error(moved.reason);
    return {
      ok: true as const,
      duplicate: false,
      recorded: true,
      result: checked.report.result,
      checkId,
      screenshots: stored,
      taskIds: added.taskIds,
      iteration: added.iteration,
      milestoneStatus: moved.status,
    };
  },
});

/**
 * A grilling turn's result: the next round of questions, or done with the
 * session's summary. Saves can come with either: the brief on a milestone,
 * brief fields, glossary terms and decisions on a project. Everything is
 * checked before anything is written. Questions put the session to
 * awaiting_answers for staff; done closes it. The run succeeds either way,
 * and the next answered round is a new claim. A repeat for a run that already
 * ended writes nothing.
 */
export const reportGrillRound = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    /** Protocol 11 (ADR-0015): the job attempt the report is for. A report for an older attempt is ignored. */
    attempt: v.optional(v.number()),
    questions: v.optional(v.any()),
    done: v.optional(v.any()),
    summary: v.optional(v.any()),
    saves: v.optional(v.any()),
    agent: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'grilling') return failure(400, GRILL_NOT_A_GRILL);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const session = run.grillSessionId ? await ctx.db.get(run.grillSessionId) : null;
    if (!session || session.status !== 'running' || session.runId !== run._id) {
      // Staff cancelled the session while the turn ran. The run is over and holds nothing.
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, settledAt: now, blockedReason: SESSION_NOT_RUNNING, ...agent.patch });
      return failure(409, SESSION_NOT_RUNNING);
    }
    const read = readGrillReport(session.target, args);
    if (!read.ok) return failure(400, read.reason);
    const { report } = read;
    const decision = report.kind === 'round' ? addRoundDecision(session, report.questions) : finishSessionDecision(session, report.summary);
    if (!decision.ok) return failure(400, decision.reason);
    const rows = await grillTargetRows(ctx, session);
    if (!rows) {
      await failLostTarget(ctx, session, now);
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, settledAt: now, blockedReason: SESSION_NOT_RUNNING, ...agent.patch });
      return failure(409, SESSION_NOT_RUNNING);
    }
    if (report.saves) {
      const saved = await writeGrillSaves(ctx, rows, report.saves, `runner:${args.runnerId}`, now);
      if (!saved.ok) return failure(409, saved.reason);
    }
    let summary: string;
    if (report.kind === 'round' && 'rounds' in decision) {
      await ctx.db.patch(session._id, { rounds: decision.rounds, status: decision.status, runId: undefined, updatedAt: now });
      summary = `Grilling round ${decision.rounds.length} ready · ${report.questions.length} questions`;
    } else {
      const summaryText = 'summary' in decision ? decision.summary : session.summary;
      await ctx.db.patch(session._id, { status: 'done', summary: summaryText, runId: undefined, updatedAt: now });
      summary = 'Grilling done · summary saved';
    }
    await ctx.db.patch(run._id, { status: 'succeeded', endedAt: now, settledAt: now, ...agent.patch });
    await writeEvent(ctx, { orgId: run.orgId, milestoneId: run.milestoneId, runId: run._id, type: 'note', summary, at: now });
    return {
      ok: true as const,
      duplicate: false,
      status: report.kind === 'round' ? ('awaiting_answers' as const) : ('done' as const),
      saved: savedCounts(report.saves),
    };
  },
});

/**
 * Ends a grilling turn that could not finish. The session is failed with the
 * reason, credentials masked, and staff can start a new one. A repeat for a
 * run that already ended writes nothing.
 */
export const failGrilling = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), reason: v.optional(v.any()), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'grilling') return failure(400, GRILL_NOT_A_GRILL);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const reason = eventSummary(typeof args.reason === 'string' && args.reason.trim() ? args.reason : GRILL_DEFAULT_FAILURE);
    const why = reason.ok ? reason.summary : GRILL_DEFAULT_FAILURE;
    await ctx.db.patch(run._id, { status: 'failed', endedAt: now, blockedReason: why, settledAt: now, ...agent.patch });
    const session = run.grillSessionId ? await ctx.db.get(run.grillSessionId) : null;
    if (session && session.runId === run._id) {
      const decision = failSessionDecision(session, why);
      if (decision.ok && decision.wrote) {
        await ctx.db.patch(session._id, { status: decision.status, reason: decision.reason, runId: undefined, updatedAt: now });
      }
    }
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: 'failed',
      summary: `Grilling turn stopped · ${why}`,
      at: now,
    });
    return { ok: true as const, duplicate: false };
  },
});

export const RESOLVE_NOT_A_RESOLVE = 'That run is not a deploy diagnosis';
export const RESOLVE_NOT_OPEN = 'That deploy resolution is no longer open';
const RESOLVE_DEFAULT_FAILURE = 'The diagnosis failed';

/**
 * Ends a deploy diagnosis (Troubleshoot & fix): its category, summary and
 * next action, or the reason there is none. Credentials are masked. A code fix
 * stores its plan and expected files and opens nothing: the fix milestone
 * waits for a staff member to approve the plan. A diagnosis that needs Peter
 * stores the manual steps and opens an Ask on Peter whose body is those steps,
 * numbered. The deploy run is not touched, and nothing is dispatched. A repeat
 * for a run that already ended writes nothing.
 */
export const reportDeployResolve = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    /** Protocol 11 (ADR-0015): the job attempt the report is for. A report for an older attempt is ignored. */
    attempt: v.optional(v.number()),
    diagnosis: v.optional(v.any()),
    reason: v.optional(v.any()),
    agent: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'deploy_resolve') return failure(400, RESOLVE_NOT_A_RESOLVE);
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const read = args.diagnosis !== undefined ? deployDiagnosis(args.diagnosis) : null;
    if (read && !read.ok) return failure(400, read.error);
    const now = Date.now();
    const resolution = await runResolution(ctx, run);
    if (!resolution) {
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, settledAt: now, blockedReason: RESOLVE_NOT_OPEN, ...agent.patch });
      return failure(409, RESOLVE_NOT_OPEN);
    }
    if (read) {
      const { category } = read.diagnosis;
      const summary = redactSecrets(read.diagnosis.summary);
      const nextAction = redactSecrets(read.diagnosis.nextAction);
      const plan = read.diagnosis.plan ? redactSecrets(read.diagnosis.plan) : undefined;
      const expectedFiles = read.diagnosis.expectedFiles?.map(redactSecrets);
      const manualSteps = read.diagnosis.manualSteps?.map(redactSecrets);
      const askId = category === 'operator' && manualSteps ? await openDeployStepsAsk(ctx, resolution, { summary, manualSteps }, now) : null;
      await ctx.db.patch(resolution._id, {
        status: 'done',
        category,
        summary,
        nextAction,
        ...(plan ? { plan, expectedFiles: expectedFiles ?? [] } : {}),
        ...(manualSteps ? { manualSteps } : {}),
        ...(askId ? { askId } : {}),
        updatedAt: now,
      });
      await ctx.db.patch(run._id, { status: 'succeeded', endedAt: now, settledAt: now, ...agent.patch });
      return { ok: true as const, duplicate: false, status: 'done' as const, askId };
    }
    const reason = eventSummary(args.reason);
    const why = reason.ok ? reason.summary : RESOLVE_DEFAULT_FAILURE;
    await failResolution(ctx, resolution, why, now);
    await ctx.db.patch(run._id, { status: 'failed', endedAt: now, settledAt: now, blockedReason: why, ...agent.patch });
    return { ok: true as const, duplicate: false, status: 'failed' as const };
  },
});

/**
 * A running run goes back to the queue as the same job (ADR-0015 decision 6),
 * and its work with it: a task back to To do, a plan, grilling session or
 * deploy diagnosis back to queued, an assist job back in the queue, a design
 * check's draft dropped. No Ask: the next claim by any runner takes it. Work
 * that moved on meanwhile drops the job through its kind's queue sync.
 * Returns the feed line, without the reason.
 */
async function returnRunToQueue(
  ctx: MutationCtx,
  run: Doc<'agentRuns'>,
  milestone: Doc<'milestones'> | null,
  input: { attempt: number; at: number; cause: 'runner' | 'sweep' },
): Promise<string> {
  const now = input.at;
  await requeueRun(ctx, run, { attempt: input.attempt, at: now });
  switch (run.kind) {
    case 'task': {
      const task = run.taskId ? await ctx.db.get(run.taskId) : null;
      let handedBack = false;
      if (task && !task.isDone && run.runnerId != null && task.claimedBy === run.runnerId) {
        handedBack = await changeRunTask(ctx, task, handBackChanges(), input.cause, `runner:${run.runnerId}`, now);
      }
      // A task change already asked the reconciler whether the build job stays.
      if (!handedBack && milestone) await refreshBuildJob(ctx, milestone._id, now);
      return task ? `Task ${String((task.milestoneOrder ?? 0) + 1).padStart(2, '0')} went back to To do` : 'Build went back to the queue';
    }
    case 'build':
      // The Cursor agent keeps its tasks: the next claim follows the same agent.
      if (milestone) await refreshBuildJob(ctx, milestone._id, now);
      return 'Cursor build went back to the queue';
    case 'planning':
      if (milestone?.planning === 'running') {
        await ctx.db.patch(milestone._id, { planning: 'queued', loopChangedAt: now });
        await syncPlanningJob(ctx, { ...milestone, planning: 'queued' }, now);
      } else if (milestone) {
        await syncPlanningJob(ctx, milestone, now);
      }
      return 'Planning went back to the queue';
    case 'design_check':
      await dropDesignCheckDraft(ctx, run._id);
      return 'Design check went back to the queue';
    case 'grilling':
      if (!(await requeueGrillSession(ctx, run, now)) && run.grillSessionId) await syncGrillJobOf(ctx, run.grillSessionId, now);
      return 'Grilling went back to the queue';
    case 'deploy_resolve':
      if (!(await requeueDeployResolution(ctx, run, now)) && run.deployResolutionId) {
        const resolution = await ctx.db.get(run.deployResolutionId);
        if (resolution) await syncDeployResolveJob(ctx, resolution, now);
      }
      return 'Deploy diagnosis went back to the queue';
    case 'assist':
      // The row is the request: requeueRun put it back as it was asked. Its 2-minute expiry still stands.
      return 'Assist went back to the queue';
  }
}

/**
 * The runner hands a run back untouched, because Claude hit the account usage
 * limit. The job goes back to the queue with the same attempt: a usage-limit
 * release does not count as a stall (ADR-0015 decision 6). A task goes back
 * to To do and a plan back to the queue, with no Ask: another runner can take
 * it now, and this one once the limit resets. Idempotent on the run.
 */
export const releaseRun = internalMutation({
  args: { runnerId: v.string(), runId: v.string(), attempt: v.optional(v.number()), reason: v.optional(v.any()), agent: v.optional(v.any()) },
  handler: async (ctx, args) => {
    // A repeat of a release that went through: the job is back in the queue, at the same attempt.
    const id = ctx.db.normalizeId('agentRuns', args.runId);
    const queued = id ? await ctx.db.get(id) : null;
    if (queued?.status === 'queued' && (args.attempt === undefined || args.attempt === (queued.attempt ?? 1))) {
      return { ok: true as const, duplicate: true };
    }
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    // Every kind but a Cursor build, whose agent keeps going in the cloud.
    if (run.kind === 'build') {
      return failure(400, RELEASE_KIND_INVALID);
    }
    if (run.status !== 'running') {
      await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true };
    }
    const agent = runAgentPatch(args.agent);
    if (!agent.ok) return failure(400, agent.reason);
    const now = Date.now();
    const why = releaseReason(args.reason);
    const milestone = await runMilestone(ctx, run);
    const line = await returnRunToQueue(ctx, run, milestone, { attempt: run.attempt ?? 1, at: now, cause: 'runner' });
    // The queued job keeps why and what the handed-back try reported, until its next try starts.
    if (await ctx.db.get(run._id)) await ctx.db.patch(run._id, { blockedReason: why, ...agent.patch });
    const summary = `${line} · ${why}`;
    await writeEvent(ctx, {
      orgId: run.orgId,
      milestoneId: run.milestoneId,
      runId: run._id,
      type: 'note',
      summary,
      at: now,
    });
    return { ok: true as const, duplicate: false };
  },
});

/** A grilling turn that stalled twice fails its session, so no claim takes it again. Staff start a new round. */
async function failStalledGrill(ctx: MutationCtx, run: Doc<'agentRuns'>, why: string, now: number) {
  const session = run.grillSessionId ? await ctx.db.get(run.grillSessionId) : null;
  if (!session || session.runId !== run._id) return;
  const decision = failSessionDecision(session, why);
  if (!decision.ok || !decision.wrote) return;
  await ctx.db.patch(session._id, { status: decision.status, reason: decision.reason, runId: undefined, updatedAt: now });
  await syncGrillJobOf(ctx, session._id, now);
}

/**
 * Releases stuck runs: a protocol 4 run with no sign of life for 15 minutes,
 * or an older run whose runner went quiet for 30 (ADR-0015 decision 6). The
 * first stall sends any kind back to the queue as the same job with attempt
 * + 1, for any runner, with no Ask: the branch on GitHub is the truth, since
 * the runner pushes after every task. A second stall is Blocked (cause
 * Stalled): a task run is cancelled and its task Blocked, a plan blocked for
 * Retry, a grilling session or deploy diagnosis failed, a design check failed
 * for staff to mark by hand. A Cursor build uses the same failed hold as a
 * stopped agent, so the next claim does not start another cloud agent and
 * Retry can clear it. An assist job is only ended: its 2-minute expiry has
 * long passed. Reads only running runs, through an index, a few at a time.
 * Called by a cron.
 */
export const releaseStuckRuns = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const running = await ctx.db
      .query('agentRuns')
      .withIndex('by_status', (q) => q.eq('status', 'running'))
      .take(STUCK_RUN_SCAN);
    let released = 0;
    for (const run of running) {
      const runner = await ctx.db
        .query('agentRunners')
        .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(run)))
        .unique();
      if (run.kind === 'build' && cursorBuildTooLong({ agentStartedAt: run.agentStartedAt, startedAt: run.startedAt, now })) {
        // One Cursor agent per milestone, and none past 2 hours: blocked with an Ask waiting on Peter.
        const long = await runMilestone(ctx, run);
        if (long) {
          await blockCursorBuild(ctx, run, long, runnerOf(run), CURSOR_BUILD_TOO_LONG, now, false, 'failed');
          released += 1;
          continue;
        }
      }
      if (!runIsStuck({ lastSeenAt: runner?.lastSeenAt, startedAt: run.startedAt, now, aliveAt: run.aliveAt })) continue;
      const why = stuckRunReason(run.aliveAt);
      const milestone = await runMilestone(ctx, run);
      if (run.kind === 'assist') {
        await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, blockedReason: why });
        released += 1;
        continue;
      }
      if (stallRequeues(run.attempt)) {
        const line = await returnRunToQueue(ctx, run, milestone, { attempt: (run.attempt ?? 1) + 1, at: now, cause: 'sweep' });
        await writeEvent(ctx, {
          orgId: run.orgId,
          milestoneId: run.milestoneId,
          runId: run._id,
          type: 'note',
          summary: `${line} · ${why}`,
          at: now,
        });
        released += 1;
        continue;
      }
      if (run.kind === 'build' && milestone) {
        await blockCursorBuild(ctx, run, milestone, runnerOf(run), why, now, false, 'stalled');
        released += 1;
        continue;
      }
      // A design check that stalled twice could not run: staff mark it passed or failed by hand.
      const ended = run.kind === 'design_check' ? 'failed' : 'cancelled';
      await ctx.db.patch(run._id, { status: ended, endedAt: now, blockedReason: why });
      if (run.kind === 'design_check') await dropDesignCheckDraft(ctx, run._id);
      if (run.kind === 'grilling') {
        await failStalledGrill(ctx, run, why, now);
      } else if (run.kind === 'deploy_resolve') {
        const resolution = await runResolution(ctx, run);
        if (resolution) await failResolution(ctx, resolution, why, now);
      } else if (run.kind === 'task' && run.taskId) {
        const task = await ctx.db.get(run.taskId);
        if (task && !task.isDone && run.runnerId != null && task.claimedBy === run.runnerId) {
          await changeRunTask(
            ctx,
            task,
            [
              { field: 'status', status: 'Blocked' },
              { field: 'run', claimedBy: null, blockedReason: why, blockedCause: 'stalled' },
            ],
            'sweep',
            `runner:${run.runnerId}`,
            now,
          );
          if (milestone) {
            const order = String((task.milestoneOrder ?? 0) + 1).padStart(2, '0');
            await openAsk(ctx, milestone, {
              reason: 'blocked',
              taskId: task._id,
              addedBy: `runner:${run.runnerId}`,
              at: now,
              body: blockedNote({
                milestoneName: milestone.name,
                taskOrder: order,
                taskName: task.name,
                reason: why,
                runnerId: run.runnerId,
              }),
            });
          }
        }
      } else if (run.kind === 'planning' && milestone?.planning === 'running') {
        await ctx.db.patch(milestone._id, { planning: 'blocked', planningBlockedReason: why, loopChangedAt: now });
        await openAsk(ctx, milestone, {
          reason: 'blocked',
          addedBy: `runner:${run.runnerId}`,
          at: now,
          body: planningBlockedNote({ milestoneName: milestone.name, reason: why }),
        });
      }
      await writeEvent(ctx, {
        orgId: run.orgId,
        milestoneId: run.milestoneId,
        runId: run._id,
        type: 'failed',
        summary:
          run.aliveAt != null
            ? `Run blocked · stalled, no sign of life from ${run.runnerId} for 15 minutes`
            : `Run blocked · ${run.runnerId} went quiet for 30 minutes`,
        at: now,
      });
      released += 1;
    }
    // Expired runner pairings ride on the same cron: one indexed read, at most 50 deletes.
    const pairingsSwept = await sweepExpiredPairings(ctx, now);
    const noRunner = await noteMissingRunner(ctx, now);
    // The Milestone reconciler's backstop rides on the same cron: 25 Building milestones by cursor.
    const reconciled = await sweepBuildingMilestones(ctx, now);
    return { scanned: running.length, released, pairingsSwept, ...noRunner, reconciled };
  },
});

/**
 * ADR-0005 amendment, alerts. A Building milestone with a repository that has
 * waited 30 minutes while no registered runner is online gets one open "needs
 * Peter" note, saying whether no runner is set up at all. The notes close when
 * a runner is online again, or when the milestone leaves Building. Bounded:
 * at most 10 runners, 50 open notes and 10 Building milestones per sweep.
 */
async function noteMissingRunner(ctx: MutationCtx, now: number) {
  const runners = await registeredRunners(ctx);
  const online = anyRunnerOnline(runners, now, RUNNER_READY_WITHIN_MS);
  const open = await openAsks(ctx, { limit: NO_RUNNER_NOTE_SCAN });
  const noted = new Map<string, Doc<'milestoneNotes'>>();
  for (const note of open) if (note.reason === 'blocked' && isNoRunnerNote(note.body)) noted.set(note.milestoneId, note);
  let closed = 0;
  let opened = 0;
  for (const note of noted.values()) {
    const milestone = online ? null : await ctx.db.get(note.milestoneId);
    if (!online && milestone?.status === 'Building' && milestone.archivedAt == null) continue;
    await closeAsk(ctx, note);
    closed += 1;
  }
  if (online) return { noRunnerOpened: opened, noRunnerClosed: closed };
  const building = await ctx.db
    .query('milestones')
    .withIndex('by_status', (q) => q.eq('status', 'Building'))
    .take(NO_RUNNER_SCAN);
  for (const milestone of building) {
    if (milestone.archivedAt != null || noted.has(milestone._id)) continue;
    const project = await ctx.db.get(milestone.projectId);
    const body = noRunnerNoteFor({
      online,
      registeredCount: runners.length,
      hasRepo: agentRepo(project?.agentRepo) != null,
      buildingSince: milestone.statusChangedAt ?? milestone._creationTime,
      now,
    });
    if (!body) continue;
    await openAsk(ctx, milestone, { reason: 'blocked', body, addedBy: 'portal', at: now });
    opened += 1;
  }
  return { noRunnerOpened: opened, noRunnerClosed: closed };
}

async function rememberAgentLink(
  ctx: MutationCtx,
  task: Doc<'tasks'>,
  url: string,
  runnerId: string,
  now: number,
) {
  const existing = await ctx.db
    .query('taskLinks')
    .withIndex('by_taskId_url', (q) => q.eq('taskId', task._id).eq('url', url))
    .first();
  if (existing) return;
  await ctx.db.insert('taskLinks', {
    orgId: task.orgId,
    taskId: task._id,
    kind: 'agent',
    url,
    title: 'Cursor agent',
    addedBy: `runner:${runnerId}`,
    createdAt: now,
  });
}

/** One open note for a blocked build. A repeat failure does not add another. */
async function noteBlockedBuild(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { runnerId: string; at: number; body: string; waitingOn?: Id<'contacts'> },
) {
  const open = await openAsksOnMilestone(ctx, milestone._id);
  if (open.some((note) => note.reason === 'blocked' && !note.taskId)) return;
  await openAsk(ctx, milestone, {
    reason: 'blocked',
    addedBy: `runner:${input.runnerId}`,
    at: input.at,
    body: input.body,
    ...(input.waitingOn ? { waitingOn: input.waitingOn } : {}),
  });
}

/**
 * Holds a Cursor build until staff press Retry. Tasks this run claimed go
 * to Blocked. The run stays failed so the next claim does not start another agent.
 */
async function blockCursorBuild(
  ctx: MutationCtx,
  run: Doc<'agentRuns'>,
  milestone: Doc<'milestones'>,
  runnerId: string,
  why: string,
  now: number,
  /** True when the runner reported it. The stuck sweep leaves the run unsettled. */
  settled: boolean,
  /** The Blocked cause its tasks carry: Stalled from the stuck sweep, else Failed. */
  cause: BlockedCause,
) {
  await ctx.db.patch(run._id, { status: 'failed', endedAt: now, blockedReason: why, ...(settled ? { settledAt: now } : {}) });
  const tasks = await ctx.db
    .query('tasks')
    .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
    .take(CLAIM_TASK_SCAN);
  for (const task of tasks) {
    if (task.claimedBy !== run.runnerId || task.isDone) continue;
    if (task.claimedAt == null || task.claimedAt < run.startedAt) continue;
    // The claim stays, so Retry can find the tasks this build held.
    await changeRunTask(
      ctx,
      task,
      [
        { field: 'status', status: 'Blocked' },
        { field: 'run', blockedReason: why, blockedCause: cause },
      ],
      settled ? 'runner' : 'sweep',
      `runner:${runnerId}`,
      now,
    );
  }
  // Only the Mac's owner can fix its Cursor key, so that Ask waits on whoever paired the runner (else Peter).
  const owner = isCursorKeyBlock(why) ? await runnerOwnerContactId(ctx, runnerId) : null;
  await noteBlockedBuild(ctx, milestone, {
    runnerId,
    at: now,
    body: planningBlockedNote({ milestoneName: milestone.name, reason: why }),
    ...(owner ? { waitingOn: owner } : {}),
  });
  await writeEvent(ctx, {
    orgId: run.orgId,
    milestoneId: run.milestoneId,
    runId: run._id,
    type: 'failed',
    summary: `Cursor agent stopped · ${why}`,
    at: now,
  });
}

function runClaimedTask(task: Doc<'tasks'>, run: Doc<'agentRuns'>): boolean {
  return task.claimedBy === run.runnerId && task.claimedAt != null && task.claimedAt >= run.startedAt;
}

/**
 * Progress from the one Cursor agent on a milestone. Finished tasks are
 * closed with their commit, the same way a Claude task run ends.
 */
export const reportBuild = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    /** Protocol 11 (ADR-0015): the job attempt the report is for. A report for an older attempt is ignored. */
    attempt: v.optional(v.number()),
    status: v.string(),
    agentId: v.optional(v.string()),
    agentUrl: v.optional(v.string()),
    tasks: v.optional(v.any()),
    prUrl: v.optional(v.any()),
    reason: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const owned = await ownedRun(ctx, args.runnerId, args.runId, args.attempt);
    if (!owned.ok) return owned;
    const { run } = owned;
    if (run.kind !== 'build') return failure(400, 'That run is not a build');
    const milestone = await runMilestone(ctx, run);
    if (run.status !== 'running') {
      // The runner saw the agent end. A report that it is still running settles nothing.
      if (args.status === 'failed' || args.status === 'finished') await settleRun(ctx, run, Date.now());
      return { ok: true as const, duplicate: true, milestoneStatus: milestone?.status ?? null };
    }
    if (!milestone) return failure(404, 'Milestone not found');
    const now = Date.now();
    const agentUrl = cursorAgentUrl(args.agentUrl);
    const agentId = args.agentId?.trim().slice(0, 80) || undefined;
    if (agentId || agentUrl) {
      await ctx.db.patch(run._id, {
        ...(agentId ? { externalId: agentId } : {}),
        ...(agentUrl ? { externalUrl: agentUrl } : {}),
      });
    }
    if (args.status === 'running') return { ok: true as const, duplicate: false, milestoneStatus: milestone.status };
    if (args.status === 'failed') {
      const reason = eventSummary(typeof args.reason === 'string' && args.reason.trim() ? args.reason : 'The Cursor agent stopped');
      const why = reason.ok ? reason.summary : 'The Cursor agent stopped';
      await blockCursorBuild(ctx, run, milestone, args.runnerId, why, now, true, 'failed');
      return { ok: true as const, duplicate: false, milestoneStatus: milestone.status };
    }
    if (args.status !== 'finished') return failure(400, 'Status must be running, finished, or failed');
    const reported = Array.isArray(args.tasks) ? args.tasks : [];
    const prUrl = pullRequestUrl(args.prUrl);
    if (prUrl && milestone.prUrl !== prUrl) await ctx.db.patch(milestone._id, { prUrl });
    const done: { task: Doc<'tasks'>; commitSha: string }[] = [];
    for (const item of reported.slice(0, CLAIM_TASK_SCAN)) {
      const row = item != null && typeof item === 'object' ? (item as { taskId?: unknown; commitSha?: unknown }) : {};
      const taskId = typeof row.taskId === 'string' ? ctx.db.normalizeId('tasks', row.taskId) : null;
      const task = taskId ? await ctx.db.get(taskId) : null;
      if (!task || task.milestoneId !== milestone._id || task.isDone || !runClaimedTask(task, run)) continue;
      if (done.some((item) => item.task._id === task._id)) continue;
      const decision = completeDecision({ status: 'done', commitSha: row.commitSha });
      if (!decision.ok || !decision.commitSha) continue;
      done.push({ task, commitSha: decision.commitSha });
    }
    // Every task the build finished is one change; its blocked Asks close with it.
    const actorId = `runner:${args.runnerId}`;
    const batch = done.map(({ task, commitSha }) => ({ task, changes: doneChanges(commitSha) }));
    const finished =
      batch.length > 0 ? await applyTaskChangeBatch(ctx, batch, { actor: 'runner', cause: 'runner', actorId, at: now }) : null;
    let closed = 0;
    for (const { task, commitSha } of done) {
      // A refused batch falls back to one change per task, so one refusal does not hold the rest.
      if (finished && !finished.ok && !(await changeRunTask(ctx, task, doneChanges(commitSha), 'runner', actorId, now))) continue;
      closed += 1;
      if (agentUrl) await rememberAgentLink(ctx, task, agentUrl, args.runnerId, now);
      await writeEvent(ctx, {
        orgId: run.orgId,
        milestoneId: run.milestoneId,
        runId: run._id,
        type: 'commit',
        summary: `Commit ${shortSha(commitSha)} · ${task.name} · pushed to ${milestone.branch ?? milestoneBranch(milestone.name)}`,
        at: now,
      });
    }
    if (closed === 0) {
      await blockCursorBuild(
        ctx,
        run,
        milestone,
        args.runnerId,
        'The Cursor agent finished without a Portal-Task trailer',
        now,
        true,
        'failed',
      );
      return { ok: true as const, duplicate: false, milestoneStatus: milestone.status };
    }
    await ctx.db.patch(run._id, { status: 'succeeded', endedAt: now, settledAt: now });
    // The task changes ran the Milestone reconciler while the build still held the milestone: queue what is left.
    await refreshBuildJob(ctx, milestone._id, now);
    const milestoneStatus: MilestoneStatus = (await ctx.db.get(milestone._id))?.status ?? milestone.status;
    return { ok: true as const, duplicate: false, milestoneStatus };
  },
});

/** Newest runs on a milestone that Retry looks at. */
const RETRY_RUN_SCAN = 10;

async function recentRuns(ctx: MutationCtx, milestoneId: Id<'milestones'>) {
  return ctx.db
    .query('agentRuns')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestoneId))
    .order('desc')
    .take(RETRY_RUN_SCAN);
}

async function failedBuildRun(ctx: MutationCtx, milestoneId: Id<'milestones'>) {
  const recent = await recentRuns(ctx, milestoneId);
  return recent.find((run) => run.kind === 'build' && run.status === 'failed') ?? null;
}

/**
 * Clears a blocked task, a blocked Cursor build, or a blocked planning run.
 * Staff only. Refused, with nothing written, while the run it would replace
 * is still going or still winding down: see `retryLeaseDecision`.
 */
export async function retryBlockedWork(
  ctx: MutationCtx,
  args: { milestoneId: Id<'milestones'>; taskId?: Id<'tasks'> },
): Promise<{ ok: true } | Failure> {
  const milestone = await ctx.db.get(args.milestoneId);
  if (!milestone) return failure(404, 'Milestone not found');
  const now = Date.now();
  const lease = retryLeaseDecision({ runs: await recentRuns(ctx, milestone._id), taskId: args.taskId ?? null, now });
  if (!lease.ok) return failure(409, lease.reason);
  if (args.taskId) {
    const task = await ctx.db.get(args.taskId);
    const decision = taskRetryDecision(task && task.milestoneId === milestone._id ? task : null);
    if (!decision.ok && !(await failedBuildRun(ctx, milestone._id))) return failure(400, decision.reason);
    if (decision.ok && task) {
      // Leaving Blocked closes the task's blocked Asks in the same change.
      const retried = await changeRunTask(ctx, task, handBackChanges(), 'person', 'retry', now);
      if (!retried) return failure(409, 'This task cannot be retried. Restore it or check it in Notion.');
    }
  }
  const held = await failedBuildRun(ctx, milestone._id);
  if (held) {
    await ctx.db.patch(held._id, { status: 'cancelled' });
    const tasks = await ctx.db
      .query('tasks')
      .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
      .take(CLAIM_TASK_SCAN);
    for (const task of tasks) {
      if (task.claimedBy !== held.runnerId || task.isDone) continue;
      if (task.status !== 'Blocked' && task.status !== 'In Progress') continue;
      await changeRunTask(ctx, task, handBackChanges(), 'person', 'retry', now);
    }
    await closeAsksOnMilestone(ctx, milestone._id, (ask) => ask.reason === 'blocked' && !ask.taskId);
    // The failed build no longer holds the milestone: its build job goes back in the queue.
    await refreshBuildJob(ctx, milestone._id, now);
    return { ok: true };
  }
  if (args.taskId) return { ok: true };
  const decision = planningRetryDecision({
    status: milestone.status,
    planning: milestone.planning ?? null,
    recentRuns: await planningRunsInWindow(ctx, milestone._id, now),
  });
  if (!decision.ok) return failure(400, decision.reason);
  await ctx.db.patch(milestone._id, { planning: 'queued', planningBlockedReason: undefined, loopChangedAt: now });
  await syncPlanningJob(ctx, { ...milestone, planning: 'queued' }, now);
  await closeAsksOnMilestone(ctx, milestone._id, (ask) => ask.reason === 'blocked' && !ask.taskId);
  return { ok: true };
}

export const retryBlocked = adminMutation({
  args: { milestoneId: v.id('milestones'), taskId: v.optional(v.id('tasks')) },
  handler: async (ctx, args) => {
    const result = await retryBlockedWork(ctx, args);
    if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
    return { ok: true as const };
  },
});

const taskOrderLabel = (task: Doc<'tasks'>) => String((task.milestoneOrder ?? 0) + 1).padStart(2, '0');

export const RERUN_DONE_TASK = 'A Done task is never rerun.';
export const FIX_TASK_NOT_FOUND = 'Task not found';
export const FIX_TASK_NO_MILESTONE = 'That task is not on a milestone.';

/**
 * Rerun, and Answer and rerun (decision 0013). Puts one Blocked task back in
 * To do, whichever task it is, and closes its Ask; the next claim runs it.
 * With an answer the task must be Needs input, and the answer is kept with
 * the question it answers for the next run's prompt. A Done task is never
 * rerun. Refused, with nothing written, while the task's last run is still
 * going or winding down. `by` is the staff member or bot, for the feed.
 */
export async function rerunTaskWork(
  ctx: MutationCtx,
  args: { taskId: Id<'tasks'>; by: string; answer?: unknown },
): Promise<{ ok: true } | Failure> {
  const task = await ctx.db.get(args.taskId);
  if (!task) return failure(404, FIX_TASK_NOT_FOUND);
  if (!task.milestoneId) return failure(400, FIX_TASK_NO_MILESTONE);
  if (task.isDone) return failure(400, RERUN_DONE_TASK);
  const blocked = taskRetryDecision(task);
  if (!blocked.ok) return failure(400, blocked.reason);
  let answer: string | null = null;
  if (args.answer !== undefined) {
    if (task.blockedCause !== 'needs_input') return failure(400, RERUN_NOT_NEEDS_INPUT);
    const parsed = rerunAnswerText(args.answer);
    if (!parsed.ok) return failure(400, parsed.reason);
    answer = parsed.answer;
  }
  const retried = await retryBlockedWork(ctx, { milestoneId: task.milestoneId, taskId: task._id });
  if (!retried.ok) return retried;
  const now = Date.now();
  if (answer) {
    await ctx.db.patch(task._id, { rerunAnswer: { question: task.blockedReason ?? '', answer, by: args.by, at: now } });
  }
  await writeEvent(ctx, {
    orgId: task.orgId,
    milestoneId: task.milestoneId,
    type: 'note',
    summary: `Task ${taskOrderLabel(task)} ${answer ? 'answered and queued to rerun' : 'queued to rerun'} · ${args.by}`,
    at: now,
  });
  return { ok: true };
}

/** Runs read to find the one going on a task. One runs at a time; the rest are its history. */
const TASK_RUN_SCAN = 3;

/**
 * Stop run (decision 0014). Closes the task's running run at once and leaves
 * the task Blocked, so the next claim does not start it again: staff Rerun it
 * when they want it back. The run is not settled, so it holds the task until
 * the runner lets go of it, and the runner is told to stop on its next claim
 * or ping (`touchRunner`). Commits already pushed stay on the branch, and
 * whatever the run reports afterwards is ignored: it has ended. Only for a
 * task run on a runner that honours stop. A second press writes nothing.
 */
export async function stopRunWork(
  ctx: MutationCtx,
  args: { taskId: Id<'tasks'>; by: string },
): Promise<{ ok: true; stopped: boolean } | Failure> {
  const task = await ctx.db.get(args.taskId);
  if (!task) return failure(404, FIX_TASK_NOT_FOUND);
  const runs = await ctx.db
    .query('agentRuns')
    .withIndex('by_task', (q) => q.eq('taskId', task._id))
    .order('desc')
    .take(TASK_RUN_SCAN);
  const run = runs.find((row) => row.status === 'running');
  // Already stopped: the same press twice.
  if (!run && runs[0]?.stoppedAt != null) return { ok: true, stopped: false };
  if (!run) return failure(409, STOP_NO_RUN);
  const runner = await ctx.db
    .query('agentRunners')
    .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(run)))
    .unique();
  const decision = stopRunDecision({ run, runnerProtocol: runner?.protocolVersion });
  if (!decision.ok) return failure(409, decision.reason);
  const now = Date.now();
  const why = stoppedReason(args.by);
  await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, stoppedAt: now, blockedReason: why });
  if (!task.isDone && run.runnerId != null && task.claimedBy === run.runnerId) {
    await changeRunTask(
      ctx,
      task,
      [
        { field: 'status', status: 'Blocked' },
        { field: 'run', claimedBy: null, blockedReason: why, blockedCause: 'failed' },
      ],
      'person',
      args.by,
      now,
    );
  }
  await writeEvent(ctx, {
    orgId: run.orgId,
    milestoneId: run.milestoneId,
    runId: run._id,
    type: 'stop',
    summary: `Run stopped · task ${taskOrderLabel(task)} · ${args.by}`,
    at: now,
  });
  return { ok: true, stopped: true };
}

/** Rerun on a Blocked card or in the Troubleshoot section. Any staff member. */
export const rerunTask = adminMutation({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => {
    const result = await rerunTaskWork(ctx, { taskId: args.taskId, by: ctx.identity.name });
    if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
    return { ok: true as const };
  },
});

/** Answer and rerun on a Needs input task. Any staff member. */
export const answerAndRerun = adminMutation({
  args: { taskId: v.id('tasks'), answer: v.string() },
  handler: async (ctx, args) => {
    const result = await rerunTaskWork(ctx, { taskId: args.taskId, by: ctx.identity.name, answer: args.answer });
    if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
    return { ok: true as const };
  },
});

/** Stop run in the Troubleshoot section. Any staff member. */
export const stopRun = adminMutation({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => {
    const result = await stopRunWork(ctx, { taskId: args.taskId, by: ctx.identity.name });
    if (!result.ok) throw new PortalAuthError(result.error, 'FORBIDDEN');
    return { ok: true as const, stopped: result.stopped };
  },
});

export const regeneratePlan = adminMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) throw new PortalAuthError('Milestone not found', 'FORBIDDEN');
    const result = await queuePlanning(ctx, milestone, { regenerate: true });
    if (!result.enqueued && result.reason) throw new PortalAuthError(result.reason, 'FORBIDDEN');
    return { ok: true as const, enqueued: result.enqueued };
  },
});

/**
 * Per-task state while Building, the active agent, and the latest feed lines.
 * Indexed and capped.
 */
export const buildingProgress = adminQuery({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) return null;
    const project = await ctx.db.get(milestone.projectId);
    const tasks = await ctx.db
      .query('tasks')
      .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
      .take(CLAIM_TASK_SCAN);
    const events = await ctx.db
      .query('agentEvents')
      .withIndex('by_milestone_time', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(10);
    const latest = await ctx.db
      .query('agentRuns')
      .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .first();
    const runner = latest
      ? await ctx.db
          .query('agentRunners')
          .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(latest)))
          .unique()
      : null;
    return {
      agent: buildAgent(project?.agentDriver),
      agentLabel: runToolLabel(buildAgent(project?.agentDriver)),
      planning: milestone.planning ?? null,
      planningBlockedReason: milestone.planningBlockedReason ?? null,
      branch: milestone.branch ?? null,
      prUrl: milestone.prUrl ?? null,
      run: latest
        ? {
            status: latest.status,
            kind: latest.kind,
            tool: latest.tool,
            blockedReason: latest.blockedReason ?? null,
            runnerId: latest.runnerId,
            endedAt: latest.endedAt ?? null,
            lastSeenAt: runner?.lastSeenAt ?? null,
          }
        : null,
      tasks: tasks
        .filter((task) => task.archivedAt == null && !task.parentTaskId)
        .sort((a, b) => (a.milestoneOrder ?? Number.MAX_SAFE_INTEGER) - (b.milestoneOrder ?? Number.MAX_SAFE_INTEGER))
        .map((task) => ({
          id: task._id,
          order: (task.milestoneOrder ?? 0) + 1,
          title: task.name,
          state: buildTaskState(task),
          commit: shortSha(task.lastCommitSha),
          blockedReason: task.blockedReason ?? null,
          blockedCause: task.blockedCause ?? null,
        })),
      events: events.map((row) => ({ id: row._id, type: eventType(row.type), summary: row.summary, at: row.at })),
    };
  },
});

/**
 * The staff-only Troubleshoot section of the task modal (decision 0012): the
 * task's cause and reason or its run going, that run's events, the end of a
 * failed run's output, the branch and the last commit. Null when there is
 * nothing to troubleshoot. Indexed and capped: the task's newest runs, one
 * run's newest events and one runner row. Clients have no query here.
 */
export const taskTroubleshoot = adminQuery({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args): Promise<TroubleshootView | null> => {
    const task = await ctx.db.get(args.taskId);
    if (!task || !task.milestoneId || task.isDone) return null;
    const runs = await ctx.db
      .query('agentRuns')
      .withIndex('by_task', (q) => q.eq('taskId', task._id))
      .order('desc')
      .take(TASK_RUN_SCAN);
    const run = runs.find((row) => row.status === 'running') ?? runs[0] ?? null;
    if (run?.status !== 'running' && !(task.status === 'Blocked' && task.blockedCause)) return null;
    const events = run
      ? await ctx.db
          .query('agentEvents')
          .withIndex('by_run', (q) => q.eq('runId', run._id))
          .order('desc')
          .take(TROUBLESHOOT_EVENTS)
      : [];
    const runner =
      run?.status === 'running'
        ? await ctx.db
            .query('agentRunners')
            .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(run)))
            .unique()
        : null;
    const milestone = await ctx.db.get(task.milestoneId);
    return troubleshootView({
      task,
      run,
      events: events.map((row) => ({ id: row._id, summary: row.summary, at: row.at })),
      branch: milestone?.branch ?? null,
      runnerStops: stopRunDecision({ run, runnerProtocol: runner?.protocolVersion }).ok,
    });
  },
});

/**
 * Staff run feed for one milestone: the newest events, and the runner behind
 * the latest run. Reactive, indexed, and capped. Clients have no query here.
 */
export const feedForMilestone = adminQuery({
  args: { milestoneId: v.id('milestones'), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) return null;
    const limit = feedLimit(args.limit);
    const rows = await ctx.db
      .query('agentEvents')
      .withIndex('by_milestone_time', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(limit + 1);
    const recent = await ctx.db
      .query('agentRuns')
      .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(FEED_RUNS);
    const latest = recent[0] ?? null;
    const runner = latest
      ? await ctx.db
          .query('agentRunners')
          .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(latest)))
          .unique()
      : null;
    return {
      events: rows.slice(0, limit).map((row) => ({
        id: row._id,
        type: eventType(row.type),
        summary: row.summary,
        at: row.at,
      })),
      hasMore: rows.length > limit,
      run: latest
        ? {
            runnerId: latest.runnerId,
            mode: latest.mode,
            tool: latest.tool,
            status: latest.status,
            kind: latest.kind,
            online: runnerOnline(runner?.lastSeenAt, Date.now()),
            lastSeenAt: runner?.lastSeenAt ?? null,
            // Protocol 7. Staff only, like the rest of this feed.
            model: latest.model ?? null,
            effort: latest.effort ?? null,
            usage: latest.usage ?? null,
          }
        : null,
      // Protocol 7: the newest runs with their model and usage. Staff only.
      runs: await runRows(ctx, recent),
      planning: milestone.planning ?? null,
      branch: milestone.branch ?? null,
      prUrl: milestone.prUrl ?? null,
      waitingOnPerson:
        milestone.status === 'Building'
          ? await waitingOnPersonNames(ctx, milestone)
          : [],
    };
  },
});

type RunKind = Doc<'agentRuns'>['kind'];

/**
 * Staff usage totals for one milestone: tokens, cost, time and turns over its
 * newest runs, overall and split by kind, with the models used. One indexed
 * read capped at 200 runs; `truncated` says the milestone had more. Runs from
 * an older runner count as runs with no usage. Clients have no query here.
 */
export const milestoneUsage = adminQuery({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) return null;
    const runs = await ctx.db
      .query('agentRuns')
      .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(USAGE_RUN_SCAN + 1);
    const counted = runs.slice(0, USAGE_RUN_SCAN);
    const total = emptyUsageTotals();
    const byKind: Partial<Record<RunKind, UsageTotals>> = {};
    const models = new Set<string>();
    for (const run of counted) {
      addUsage(total, run.usage);
      addUsage((byKind[run.kind] ??= emptyUsageTotals()), run.usage);
      if (run.model) models.add(run.model);
    }
    return {
      total,
      averages: usageAverages(total),
      byKind,
      models: [...models].sort(),
      truncated: runs.length > USAGE_RUN_SCAN,
    };
  },
});

/** Running runs one runner is checked for. A runner holds one at a time. */
const HEALTH_RUN_SCAN = 5;
/** Milestones read to find one in Building. Same cap as the agent lock. */
const HEALTH_MILESTONE_SCAN = 100;

/**
 * Staff runner health for one project: is a repository set, which runners
 * may serve it, when each last called, and what is being worked on. Indexed
 * and capped. Runner ids and names only: a token never leaves this function.
 * Clients have no query here.
 */
export const runnerHealth = adminQuery({
  args: { projectId: v.id('projects') },
  handler: async (ctx, args): Promise<RunnerHealthView | null> => {
    const project = await ctx.db.get(args.projectId);
    if (!project) return null;
    const repo = agentRepo(project.agentRepo);
    const production = (process.env.CONVEX_CLOUD_URL ?? '').includes(PRODUCTION_DEPLOYMENT);
    // Registered runners serve every project with a repository.
    const registered = await registeredRunners(ctx);
    // The latest Mac app release, for the version on the chip: one row with `.first()`.
    const release = await latestMacRelease(ctx);
    const latestRelease = release ? { version: release.version, publishedAt: release.publishedAt } : null;
    const base = { production, protocolMin: RUNNER_PROTOCOL_MIN, registeredCount: registered.length, latestRelease };
    if (!repo) return { ...base, repoSet: false, repo: null, runnerAllowed: false, runners: [], working: null, building: null };
    const runners: RunnerHealthView['runners'] = registered.map((row) => ({
      id: row.runnerId,
      lastSeenAt: row.lastSeenAt ?? null,
      registered: true,
      protocolVersion: row.protocolVersion ?? null,
      paused: row.pausedAt != null,
      appVersion: row.appVersion ?? null,
      appUpdate: row.appUpdate ?? null,
      // Protocol 9 usage, staff only: this is an admin query.
      usageLimits: row.usageLimits ?? null,
      usageReportedAt: row.usageReportedAt ?? null,
    }));
    if (runners.length === 0) return { ...base, repoSet: true, repo, runnerAllowed: false, runners: [], working: null, building: null };
    let working: RunnerHealthView['working'] = null;
    for (const { id } of runners) {
      if (working) break;
      const runs = await ctx.db
        .query('agentRuns')
        .withIndex('by_runner_status', (q) => q.eq('runnerId', id).eq('status', 'running'))
        .take(HEALTH_RUN_SCAN);
      for (const run of runs) {
        const milestone = await runMilestone(ctx, run);
        if (milestone && milestone.projectId === project._id) {
          working = { milestoneId: milestone._id, milestoneName: milestone.name };
          break;
        }
      }
    }
    const milestones = await ctx.db
      .query('milestones')
      .withIndex('by_projectId', (q) => q.eq('projectId', project._id))
      .take(HEALTH_MILESTONE_SCAN);
    const held = milestones.find((row) => row.status === 'Building' && row.archivedAt == null);
    return {
      ...base,
      repoSet: true,
      repo,
      runnerAllowed: true,
      runners,
      working,
      building: held ? { milestoneId: held._id, milestoneName: held.name } : null,
    };
  },
});
