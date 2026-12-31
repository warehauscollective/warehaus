/**
 * Milestone rules. Portal-only. A milestone is one objective on one project.
 * Approval is a human decision in the portal. AI cannot set it.
 * Approval does not close, delete, or rewrite tasks.
 */

import type { BuildRunFacts } from './buildRun';
import { buildMogbotLink } from '@warehaus/logic/mogbot';
import { clientMaySeeProject } from '@warehaus/portal-sync';
import {
  DEFAULT_MILESTONE_STATUS,
  SHIPPED_ON_MERGE,
  UNKNOWN_STATUS,
  isMilestoneStatus,
  type MilestoneStatus,
} from './milestoneStatus';
import type { DesignGate, MilestoneWorkType, TaskKind } from './designGate';
import type { DesignPublish, FigmaLinkView } from './designPublish';
import type { DesignStep } from './designSystemProtocol';
import { blockedCause, type BlockedCause } from './troubleshoot';
import type { MilestoneCreatedVia, TaskOrigin } from './milestoneTasks';
import { classifyMilestoneTasks, roadmapCounts, taskSetGroups } from './milestoneTaskSet';
import { mergeFailureLine, mergeFault, mergeRunActive, type MergeFailureKind, type MergeRunStatus } from './shipMerge';

export const MILESTONE_APPROVALS = ['unreviewed', 'approved', 'changes_requested'] as const;

export const MILESTONE_ACTIVITY = {
  ready: 'milestone.ready',
  approved: 'milestone.approved',
  designApproved: 'milestone.design_approved',
  designPublished: 'milestone.design_published',
  designChangesRequested: 'milestone.design_changes_requested',
  designCheckOverridden: 'milestone.design_check_overridden',
  changesRequested: 'milestone.changes_requested',
  status: 'milestone.status',
  publish: 'milestone.publish',
  project: 'milestone.project',
} as const;

export type MilestoneApproval = (typeof MILESTONE_APPROVALS)[number];
export type MilestoneActor = 'human' | 'ai';
export type MilestoneActivityType = (typeof MILESTONE_ACTIVITY)[keyof typeof MILESTONE_ACTIVITY];

export const AI_CANNOT_DECIDE = 'AI cannot set milestone approval';
export const AI_LOCKED = 'AI cannot edit an approved milestone or change its tasks';
export const HUMAN_CONTENT_LOCKED =
  'Approved milestones stay as accepted until a human requests changes';
export const AI_CANNOT_PUBLISH = 'AI cannot publish a milestone';
/** The objective is the short brief on the card. A note can be longer. */
export const MILESTONE_OBJECTIVE_LIMIT = 2000;
export const OBJECTIVE_TOO_LONG = `Objective must be ${MILESTONE_OBJECTIVE_LIMIT} characters or fewer`;

export type MilestoneProjectGate = {
  name?: string | null;
  types?: readonly string[] | null;
  publishToWarehaus: boolean;
  archive: boolean;
  hidden: boolean;
  orgVisible: boolean;
};

type Rule = { ok: true } | { ok: false; reason: string };

/** Ordered text lines. Empty lines drop. Nothing becomes a checkbox or a task. */
export function normalizeGoals(goals: readonly string[]): string[] {
  return goals.map((goal) => goal.trim()).filter((goal) => goal.length > 0);
}

export function clientMaySeeMilestone(input: {
  publishToWarehaus: boolean;
  project: MilestoneProjectGate;
}): boolean {
  if (!input.publishToWarehaus) return false;
  return clientMaySeeProject(input.project);
}

export function clientMaySeeLinkedResource(input: {
  publishToWarehaus: boolean;
  archive: boolean;
  hidden: boolean;
  granolaOk: boolean;
  project: MilestoneProjectGate | null;
}): boolean {
  if (!input.publishToWarehaus || input.archive || input.hidden || !input.granolaOk) return false;
  if (!input.project) return true;
  return clientMaySeeProject(input.project);
}

export function createMilestoneDecision(input: {
  actor: MilestoneActor;
  name: string;
  objective: string;
  goals: readonly string[];
  /** Missing means Idea. A new milestone cannot start at Shipped. */
  status?: string;
  publishToWarehaus?: boolean;
  approval?: string;
}):
  | {
      ok: true;
      milestone: {
        name: string;
        objective: string;
        goals: string[];
        status: MilestoneStatus;
        approval: 'unreviewed';
        publishToWarehaus: false;
      };
      activityType: 'milestone.ready' | null;
    }
  | { ok: false; reason: string } {
  if (input.approval != null && input.approval !== 'unreviewed') {
    return { ok: false, reason: input.actor === 'ai' ? AI_CANNOT_DECIDE : 'A new milestone starts unreviewed' };
  }
  if (input.publishToWarehaus === true) {
    return {
      ok: false,
      reason: input.actor === 'ai' ? AI_CANNOT_PUBLISH : 'New milestones stay unpublished',
    };
  }
  const name = input.name.trim();
  const objective = input.objective.trim();
  if (!name) return { ok: false, reason: 'Name is required' };
  if (!objective) return { ok: false, reason: 'Objective is required' };
  if (objective.length > MILESTONE_OBJECTIVE_LIMIT) return { ok: false, reason: OBJECTIVE_TOO_LONG };
  const status = input.status ?? DEFAULT_MILESTONE_STATUS;
  if (!isMilestoneStatus(status)) return { ok: false, reason: UNKNOWN_STATUS };
  if (status === 'Shipped') return { ok: false, reason: SHIPPED_ON_MERGE };
  return {
    ok: true,
    milestone: {
      name,
      objective,
      goals: normalizeGoals(input.goals),
      status,
      approval: 'unreviewed',
      publishToWarehaus: false,
    },
    activityType: status === 'Ready to Ship' ? MILESTONE_ACTIVITY.ready : null,
  };
}

export function contentEditDecision(input: {
  actor: MilestoneActor;
  approval: MilestoneApproval;
  patch: {
    name?: string;
    objective?: string;
    goals?: readonly string[];
    approval?: string;
    publishToWarehaus?: boolean;
  };
}):
  | {
      ok: true;
      patch: { name?: string; objective?: string; goals?: string[] };
    }
  | { ok: false; reason: string } {
  if (input.patch.approval != null) {
    return { ok: false, reason: input.actor === 'ai' ? AI_CANNOT_DECIDE : 'Use the approval action' };
  }
  if (input.patch.publishToWarehaus != null) {
    return {
      ok: false,
      reason: input.actor === 'ai' ? AI_CANNOT_PUBLISH : 'Use the publish action',
    };
  }
  if (input.actor === 'ai' && input.approval === 'approved') {
    return { ok: false, reason: AI_LOCKED };
  }
  if (input.actor === 'human' && input.approval === 'approved') {
    return { ok: false, reason: HUMAN_CONTENT_LOCKED };
  }
  const patch: { name?: string; objective?: string; goals?: string[] } = {};
  if (input.patch.name != null) {
    const name = input.patch.name.trim();
    if (!name) return { ok: false, reason: 'Name is required' };
    patch.name = name;
  }
  if (input.patch.objective != null) {
    const objective = input.patch.objective.trim();
    if (!objective) return { ok: false, reason: 'Objective is required' };
    if (objective.length > MILESTONE_OBJECTIVE_LIMIT) return { ok: false, reason: OBJECTIVE_TOO_LONG };
    patch.objective = objective;
  }
  if (input.patch.goals != null) patch.goals = normalizeGoals(input.patch.goals);
  return { ok: true, patch };
}

export function resourceEditDecision(input: {
  actor: MilestoneActor;
  approval: MilestoneApproval;
}): Rule {
  if (input.actor === 'ai' && input.approval === 'approved') return { ok: false, reason: AI_LOCKED };
  if (input.actor === 'human' && input.approval === 'approved') {
    return { ok: false, reason: HUMAN_CONTENT_LOCKED };
  }
  return { ok: true };
}

export function publishDecision(input: {
  actor: MilestoneActor;
  publishToWarehaus: boolean;
}): { ok: true; publishToWarehaus: boolean } | { ok: false; reason: string } {
  if (input.actor !== 'human') return { ok: false, reason: AI_CANNOT_PUBLISH };
  return { ok: true, publishToWarehaus: input.publishToWarehaus };
}

export function resourceLinkDecision(
  milestoneOrgId: string,
  resourceOrgId: string | null,
): Rule {
  if (!resourceOrgId) return { ok: false, reason: 'Resource not found' };
  if (resourceOrgId !== milestoneOrgId) return { ok: false, reason: 'Resource belongs to another client' };
  return { ok: true };
}

export type TaskLinkInput = {
  id: string;
  orgId: string;
  projectId: string;
  parentTaskId: string | null;
  milestoneId: string | null;
};

export type AttachFailureCode = 'not_found' | 'wrong_project' | 'permission' | 'already_attached';

/** Map a known attach sentence to the code the staff API and MCP tool return. */
export function attachFailureCode(reason: string): AttachFailureCode | 'failed' {
  if (reason === 'Milestone not found' || reason === 'Task not found') return 'not_found';
  if (reason === 'Task is on another project') return 'wrong_project';
  if (
    reason === 'Task belongs to another client' ||
    reason === AI_LOCKED ||
    reason === 'This token is read-only'
  ) {
    return 'permission';
  }
  if (reason === 'Task is already on a milestone') return 'already_attached';
  return 'failed';
}

export function attachFailureStatus(code: AttachFailureCode | 'failed'): 400 | 403 | 404 | 409 {
  if (code === 'not_found') return 404;
  if (code === 'permission') return 403;
  if (code === 'already_attached') return 409;
  return 400;
}

export function attachTaskDecision(input: {
  actor: MilestoneActor;
  milestone: { id: string; orgId: string; projectId: string; approval: MilestoneApproval };
  task: TaskLinkInput;
}): { ok: true; alreadyAttached: boolean } | { ok: false; reason: string; code: AttachFailureCode } {
  if (input.actor === 'ai' && input.milestone.approval === 'approved') {
    return { ok: false, reason: AI_LOCKED, code: 'permission' };
  }
  if (input.task.orgId !== input.milestone.orgId) {
    return { ok: false, reason: 'Task belongs to another client', code: 'permission' };
  }
  if (input.task.projectId !== input.milestone.projectId) {
    return { ok: false, reason: 'Task is on another project', code: 'wrong_project' };
  }
  if (input.task.milestoneId === input.milestone.id) return { ok: true, alreadyAttached: true };
  if (input.task.milestoneId) {
    return { ok: false, reason: 'Task is already on a milestone', code: 'already_attached' };
  }
  return { ok: true, alreadyAttached: false };
}

/** Link fields only. Status, stage, and isDone stay on the task. */
export function taskLinkPatch(
  milestoneId: string,
  milestoneOrder: number,
): { milestoneId: string; milestoneOrder: number } {
  return { milestoneId, milestoneOrder };
}

export function detachTaskDecision(input: {
  actor: MilestoneActor;
  milestone: { id: string; approval: MilestoneApproval };
  task: { milestoneId: string | null };
}): Rule {
  if (input.actor === 'ai' && input.milestone.approval === 'approved') {
    return { ok: false, reason: AI_LOCKED };
  }
  if (input.task.milestoneId !== input.milestone.id) {
    return { ok: false, reason: 'Task is not on this milestone' };
  }
  return { ok: true };
}

export type RoadmapTaskInput = {
  id: string;
  name: string;
  status: string;
  isDone: boolean;
  stage: string | null;
  pullRequestUrl: string | null;
  parentTaskId: string | null;
  milestoneId: string | null;
  milestoneOrder: number | null;
  resourceCount: number;
  publishToWarehaus: boolean;
  hidden: boolean;
  /** Archived tasks stay on the row but do not block Shipped. */
  archived?: boolean;
  source?: string | null;
  origin?: TaskOrigin | null;
  round?: number | null;
  kind?: TaskKind | null;
  designStep?: DesignStep | null;
  portalOwned?: boolean;
  detail?: string | null;
  runner?: string | null;
  commit?: string | null;
  blockedReason?: string | null;
  blockedCause?: string | null;
  nextAction?: string | null;
};

export type RoadmapChild = {
  id: string;
  name: string;
  status: string;
  isDone: boolean;
  stage: string | null;
  resourceCount: number;
  pullRequestUrl?: string;
  source?: string | null;
  /** Staff only. Where the task came from. Absent for clients, including the key. */
  origin?: TaskOrigin;
  /** Staff only. Review iteration that asked for the task. */
  round?: number;
  /** Staff only, and only on a design task. A task with no kind is build. */
  kind?: 'design';
  /** Staff only. The design task's step, when it has one. */
  designStep?: DesignStep;
  /** Staff only. True when the portal owns the task, so it can be edited and removed here. */
  portalOwned?: boolean;
  /** Staff only, and only on a task the portal owns. */
  detail?: string;
  /** Staff only. Runner id working the task. */
  runner?: string;
  /** Staff only. Short commit the runner pushed for the task. */
  commit?: string;
  /** Staff only. Why the runner stopped on the task. */
  blockedReason?: string;
  /** Staff only. The Blocked cause a run left: Needs input, Failed or Stalled. */
  blockedCause?: BlockedCause;
  /** Staff only. The task's next action. On a Blocked task it is what the task is waiting on. */
  nextAction?: string;
  archived?: boolean;
  /** True only when this task's milestoneId is the milestone being shown. */
  onMilestone?: boolean;
};

export type RoadmapRow = RoadmapChild & {
  children: RoadmapChild[];
};

export function pullRequestHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function roadmapTask(
  task: RoadmapTaskInput,
  audience: 'staff' | 'client',
): RoadmapChild {
  const href = audience === 'staff' ? pullRequestHref(task.pullRequestUrl) : null;
  return {
    id: task.id,
    name: task.name,
    status: task.status,
    isDone: task.isDone,
    stage: task.stage,
    resourceCount: task.resourceCount,
    ...(task.archived ? { archived: true } : {}),
    ...(href ? { pullRequestUrl: href } : {}),
    ...(audience === 'staff' && task.source ? { source: task.source } : {}),
    ...(audience === 'staff' && task.origin ? { origin: task.origin } : {}),
    ...(audience === 'staff' && task.round != null ? { round: task.round } : {}),
    ...(audience === 'staff' && task.kind === 'design' ? { kind: 'design' as const } : {}),
    ...(audience === 'staff' && task.kind === 'design' && task.designStep ? { designStep: task.designStep } : {}),
    ...(audience === 'staff' && task.portalOwned ? { portalOwned: true } : {}),
    ...(audience === 'staff' && task.portalOwned && task.detail ? { detail: task.detail } : {}),
    ...(audience === 'staff' && task.runner ? { runner: task.runner } : {}),
    ...(audience === 'staff' && task.commit ? { commit: task.commit.slice(0, 7) } : {}),
    ...(audience === 'staff' && task.blockedReason ? { blockedReason: task.blockedReason } : {}),
    ...(audience === 'staff' && blockedCause(task.blockedCause) ? { blockedCause: blockedCause(task.blockedCause)! } : {}),
    ...(audience === 'staff' && task.nextAction ? { nextAction: task.nextAction } : {}),
  };
}

function taskVisible(task: RoadmapTaskInput, audience: 'staff' | 'client', projectVisibleToClient: boolean): boolean {
  if (audience === 'staff') return true;
  if (!projectVisibleToClient || task.hidden || !task.publishToWarehaus) return false;
  return true;
}

function milestoneOrder(a: RoadmapTaskInput, b: RoadmapTaskInput): number {
  const orderA = a.milestoneOrder ?? Number.MAX_SAFE_INTEGER;
  const orderB = b.milestoneOrder ?? Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) return orderA - orderB;
  return a.name.localeCompare(b.name);
}

/**
 * The milestone's tasks. A row is a task linked to this milestone whose parent
 * is not also linked here. Subtasks of that row stay nested, including a
 * subtask with no link of its own. A subtask linked on its own is a row when
 * its parent is not on this milestone. A subtask linked to a different
 * milestone is not nested here, so it is not counted twice. The rows are the
 * milestone task set (taskSetGroups); Parked and archived tasks show but are
 * in neither count. The counts are context, not approval. No percent complete.
 */
export function buildRoadmap(input: {
  audience: 'staff' | 'client';
  milestoneId: string;
  tasks: readonly RoadmapTaskInput[];
  projectVisibleToClient: boolean;
}): {
  openCount: number;
  doneCount: number;
  /** Staff only: whether Shipped unlocks, from the whole task set. */
  canClose?: boolean;
  countIsDecision: false;
  rows: RoadmapRow[];
} {
  const visible = input.tasks.filter((task) => taskVisible(task, input.audience, input.projectVisibleToClient));
  const rows: RoadmapRow[] = taskSetGroups(input.milestoneId, visible, { keepArchived: true })
    .sort((a, b) => milestoneOrder(a.row, b.row))
    .map(({ row, children }) => ({
      ...roadmapTask(row, input.audience),
      onMilestone: true,
      children: [...children]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((task) => ({
          ...roadmapTask(task, input.audience),
          onMilestone: task.milestoneId === input.milestoneId,
        })),
    }));
  const { openCount, doneCount } = roadmapCounts(rows);
  return {
    openCount,
    doneCount,
    ...(input.audience === 'staff'
      ? { canClose: classifyMilestoneTasks(input.milestoneId, input.tasks).canShip.ok }
      : {}),
    countIsDecision: false,
    rows,
  };
}

export function nextMilestoneOrder(orders: readonly (number | null | undefined)[]): number {
  return orders.reduce<number>((max, order) => Math.max(max, order ?? -1), -1) + 1;
}

export function milestoneActivityName(type: MilestoneActivityType, milestoneName: string): string {
  if (type === MILESTONE_ACTIVITY.ready) return milestoneName;
  if (type === MILESTONE_ACTIVITY.approved) return milestoneName;
  return milestoneName;
}

/** Activity insert for one milestone. The id is what later reads filter on. */
export function milestoneActivityInsert(input: {
  orgId: string;
  projectId: string;
  milestoneId: string;
  name: string;
  summary?: string;
  type: MilestoneActivityType;
  timestamp: number;
}): {
  orgId: string;
  projectId: string;
  milestoneId: string;
  name: string;
  summary?: string;
  type: MilestoneActivityType;
  tone: 'warn' | 'success' | 'accent';
  timestamp: number;
} {
  return {
    orgId: input.orgId,
    projectId: input.projectId,
    milestoneId: input.milestoneId,
    name: milestoneActivityName(input.type, input.name),
    ...(input.summary ? { summary: input.summary } : {}),
    type: input.type,
    tone:
      input.type === 'milestone.changes_requested' || input.type === 'milestone.design_changes_requested'
        ? 'warn'
        : input.type === 'milestone.approved' || input.type === 'milestone.design_approved' || input.type === 'milestone.design_published'
          ? 'success'
          : 'accent',
    timestamp: input.timestamp,
  };
}

export async function writeMilestoneActivity(
  ctx: {
    db: {
      insert: (
        table: 'activity',
        value: ReturnType<typeof milestoneActivityInsert>,
      ) => Promise<unknown>;
    };
  },
  milestone: { _id: string; orgId: string; projectId: string; name: string },
  type: MilestoneActivityType,
  at: number,
  summary?: string,
): Promise<void> {
  await ctx.db.insert(
    'activity',
    milestoneActivityInsert({
      orgId: milestone.orgId,
      projectId: milestone.projectId,
      milestoneId: milestone._id,
      name: milestone.name,
      summary,
      type,
      timestamp: at,
    }),
  );
}

export type MilestoneResourceView = {
  id: string;
  title: string;
  url: string | null;
  /** Resource type already stored on the row. Omitted when the row has none. */
  type?: string | null;
};

const CLIENT_ROADMAP_OMIT = [
  'canClose',
  'approval',
  'note',
  'approverName',
  'decidedAt',
  'creator',
  'localPreviewUrl',
  'figmaUrl',
  'figmaFrameUrls',
  'figmaLinks',
  'designPublish',
  'createdVia',
  'planning',
  'planningBlockedReason',
  'grill',
  'branch',
  'prUrl',
  'review',
  'updatedAt',
  'mergeRun',
  'mogbotUrl',
  'runActive',
  'deployFix',
] as const;

/** The failed deploy a Deploy fix milestone links back to. */
export type DeployFixLink = { sha: string; partly: boolean; at: number };

/** The back-link line under a Deploy fix milestone's header (Figma P03, Deploy fix header). */
export function deployFixLinkLine(link: DeployFixLink): string {
  const date = new Date(link.at);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = `${months[date.getUTCMonth()]} ${date.getUTCDate()}`;
  return `Fixes the failed deploy of ${link.sha} · ${link.partly ? 'Partly deployed' : 'Failed'} · ${day}`;
}

export const DEPLOY_FIX_LINK = 'View the failed deploy';

/**
 * The merge run as staff see it (ADR-0009, A8). `merging` locks the status.
 * `failed` is a merge that did not finish for a reason that is not the
 * branch's: the milestone is still Ready to Ship and Peter can retry.
 * `merged` is the code on `main` and not deployed yet; `deployable` says
 * whether the project has a Deploy to main to point at.
 */
export type MergeRunView =
  | { state: 'merging' }
  | { state: 'failed'; reason: string; logUrl?: string }
  | { state: 'merged'; deployable: boolean };

/**
 * The merge run for the staff view. Null when there is nothing to show: no
 * run, a branch fault (the milestone went back to Building with a task), or a
 * merged milestone that has been deployed. Clients never get it.
 */
export function mergeRunView(
  milestone: {
    status: string;
    mergedAt?: number | null;
    deployFinishedAt?: number | null;
  },
  /** The merge run in hand (`loadMergeRun`): its Workflow run row, or the old fields for a run from before it. */
  run: {
    status: MergeRunStatus;
    failureKind?: MergeFailureKind | null;
    failureReason?: string | null;
    workflowUrl?: string | null;
  } | null,
  deployable: boolean,
): MergeRunView | null {
  if (milestone.status === 'Shipped') {
    return milestone.mergedAt != null && milestone.deployFinishedAt == null ? { state: 'merged', deployable } : null;
  }
  if (!run) return null;
  if (mergeRunActive(run.status)) return { state: 'merging' };
  if (run.status !== 'failed' || milestone.status !== 'Ready to Ship') return null;
  if (mergeFault(run.failureKind) === 'branch') return null;
  const logUrl = pullRequestHref(run.workflowUrl);
  return {
    state: 'failed',
    reason: run.failureReason?.trim() || mergeFailureLine(run.failureKind),
    ...(logUrl ? { logUrl } : {}),
  };
}

/** The statuses that offer Open in Mogbot: every one except Shipped, Parked included. */
export function mogbotStatus(status: string): boolean {
  return status !== 'Shipped';
}

/**
 * The Mogbot deep link for the staff view (docs/mogbot.md). Null for clients,
 * for a staff member who has not connected Mogbot on the Account page, on
 * Shipped, and without the project's repository or the milestone's branch.
 */
export function milestoneMogbotUrl(input: {
  audience: 'staff' | 'client';
  status: string;
  agentRepo?: string | null;
  branch?: string | null;
  connected: boolean;
}): string | null {
  if (input.audience !== 'staff' || !input.connected || !mogbotStatus(input.status)) return null;
  const repo = input.agentRepo?.trim();
  const branch = input.branch?.trim();
  if (!repo || !branch) return null;
  return buildMogbotLink({ repo, branch });
}

/**
 * When a milestone last changed: the newest of the times given. The row has
 * no updated field, so this is read from what changes with it: its own
 * creation and decision, its tasks, its activity, and its run feed.
 */
export function milestoneLastChange(times: readonly (number | null | undefined)[]): number | null {
  let latest: number | null = null;
  for (const time of times) {
    if (typeof time !== 'number' || !Number.isFinite(time)) continue;
    if (latest == null || time > latest) latest = time;
  }
  return latest;
}

/** The statuses whose page header carries the Updated stamp: the live loop. */
export function showsUpdatedStamp(status: string): boolean {
  return status === 'Planning' || status === 'Building';
}

/** Staff keep every field. Clients get a copy with the private keys removed, not nulled. */
export function roadmapViewForAudience<T extends object>(view: T, audience: 'staff' | 'client'): T {
  if (audience === 'staff') return view;
  const next = { ...view } as T & Record<string, unknown>;
  for (const key of CLIENT_ROADMAP_OMIT) delete next[key];
  return next;
}

export type MilestoneGrillView = { status: 'open' | 'done'; brief: string; updatedAt: number };

/** Review surface for one milestone. `countIsDecision` is always false. */
export type MilestoneRoadmapView = {
  id: string;
  name: string;
  objective: string;
  goals: string[];
  /** The one Status field. Approval is the review result, not a status. */
  status: MilestoneStatus;
  /** Staff only. Absent for clients, including the key. */
  approval?: MilestoneApproval;
  note: string | null;
  approverName: string | null;
  /** Staff only. Absent for clients, including the key. */
  decidedAt?: number | null;
  publishToWarehaus: boolean;
  createdAt?: number | null;
  /** Contact id of the owner. Absent when unassigned. */
  ownerContactId?: string | null;
  /** Display name for the owner. Absent when unassigned. */
  ownerName?: string | null;
  /** Calendar day, YYYY-MM-DD. Absent when not set. */
  dueDate?: string | null;
  /** The person who created the milestone. Absent on older rows. Clients see it read-only. */
  creatorName?: string | null;
  resources: MilestoneResourceView[];
  openCount: number;
  doneCount: number;
  /** Staff only: whether Shipped unlocks, from the whole task set. Absent for clients, including the key. */
  canClose?: boolean;
  countIsDecision: false;
  rows: RoadmapRow[];
  attachableTasks?: { id: string; name: string }[];
  resourceChoices?: { id: string; title: string }[];
  /** Staff only. Absent for clients, including the key. */
  review?: MilestoneReviewView;
  /**
   * Staff-only localhost preview on the tile. Absent for clients, including
   * the key. Not the Vercel review link.
   */
  localPreviewUrl?: string | null;
  /**
   * Staff only, the automatic local preview (runner protocol 8). Written only
   * when it changes. Absent for clients, including the keys.
   */
  localPreviewState?: 'starting' | 'live' | 'stopped' | 'failed' | 'none';
  /** Staff only. Why the preview Stopped or Failed. */
  localPreviewReason?: string;
  /** Staff only. The runner that hosts the preview. */
  localPreviewRunnerId?: string;
  /** Staff only. That runner's Mac name: the link opens only there. */
  localPreviewHost?: string;
  /** Staff only. The port the runner serves the preview on, 3100 up. */
  localPreviewPort?: number;
  /** Staff only. `staff` when the link was typed by hand; the runner never overwrites it. */
  localPreviewSource?: 'runner' | 'staff';
  /** Staff-only Figma link on the tile. Absent for clients, including the key. */
  figmaUrl?: string | null;
  /** Staff-only Figma section links from finished design tasks. Absent for clients, including the key. */
  figmaFrameUrls?: string[];
  /** Staff only. The section links named and grouped by file, the App file's first. At the publish stop, the changed library sections. */
  figmaLinks?: FigmaLinkView[];
  /** Staff only. The library change that waits to be published, or the last one that was. */
  designPublish?: DesignPublish;
  /** Staff only. When Peter approved the design. Absent for clients and until he approves. */
  designApprovedAt?: number;
  /** Staff only. The design gate: whether build waits, the Building phase, and how many design tasks are done. */
  designGate?: Pick<DesignGate, 'visual' | 'buildLocked' | 'phase' | 'doneDesign'> &
    Partial<Pick<DesignGate, 'setupLocked' | 'openSetup' | 'openSystem' | 'screens' | 'doneScreens' | 'publishPending' | 'screensLocked'>>;
  /**
   * Staff and clients. Design tasks only, build tasks only, or both, from the
   * counted tasks (`milestoneWorkType`). Absent when no task counts. Names no task.
   */
  workType?: MilestoneWorkType;
  /** Staff only. On a Shipped milestone with a recorded merge: whether a deploy run has covered it. */
  deploy?: 'not-deployed' | 'deployed';
  /** Staff only. Where the milestone was created. Absent for clients, including the key. */
  createdVia?: MilestoneCreatedVia;
  /** Staff only. A planning job waiting for, held by, or blocked on a runner. */
  planning?: 'queued' | 'running' | 'blocked';
  /** Staff only. Why a planning run is blocked. */
  planningBlockedReason?: string;
  /**
   * Staff only. The optional grilling step: open holds planning, done means the
   * planner and task runs read the brief. Absent when grilling never started.
   */
  grill?: MilestoneGrillView;
  /** Staff only. The milestone's one branch. */
  branch?: string;
  /** Staff only. The milestone's one pull request. */
  prUrl?: string;
  /** Staff only. The merge run: merging, failed, or merged and not deployed. Absent for clients, including the key. */
  mergeRun?: MergeRunView;
  /**
   * Staff only. On a Deploy fix milestone: the failed Deploy to main it fixes,
   * for the back-link under the header. `sha` is short.
   */
  deployFix?: DeployFixLink;
  /**
   * Staff only: the `mogbot://open` link (docs/mogbot.md). Null when the
   * viewer has not connected Mogbot, on Shipped, or without a repo or branch.
   * Absent for clients, including the key.
   */
  mogbotUrl?: string | null;
  /**
   * Staff only: a run is going on the milestone (an agent run running, a
   * planning run queued or running, or Building work queued for the runner).
   * Open in Mogbot warns that pushing now may conflict. Absent for clients.
   */
  runActive?: boolean;
  /** Staff only, and only while Planning or Building. When the milestone last changed. */
  updatedAt?: number;
  /**
   * Only while Building: whether a run is going and its last sign of life,
   * for the Building indicator. Clients get no `blocked`.
   */
  buildRun?: BuildRunFacts;
};

export type MilestoneReviewHistoryItem = {
  iteration: number;
  decision: 'approve' | 'request_changes';
  notes: string;
  decidedByName: string;
  decidedAt: number;
  source: 'portal' | 'chat';
  taskCount: number;
};

export type MilestoneReviewView = {
  iteration: number;
  previewUrl: string | null;
  /** The local build on Peter's Mac. Absent on older payloads. */
  localPreviewUrl?: string | null;
  /** The Vercel link for staff. Absent on older payloads. */
  vercelPreviewUrl?: string | null;
  /** Set when staff attach the link by hand. Absent on worker previews and older rows. */
  previewAttachedBy?: string | null;
  previewAttachedAt?: number | null;
  prNumber: number | null;
  prTitle: string | null;
  branch: string | null;
  commit: string | null;
  builtAt: number | null;
  designCheck: 'pass' | 'fixes' | 'pending';
  designCheckNote: string | null;
  /** A design check result staff set by hand on this iteration. Absent or null when there is none. */
  designCheckOverride?: {
    result: 'pass' | 'fail';
    reason: string;
    name: string;
    at: number;
    was: 'pass' | 'fixes' | 'pending';
  } | null;
  previewBuild: 'building' | 'failed' | null;
  previewBuildAttempt: number | null;
  previewBuildAt: number | null;
  previewDelete: 'removing' | 'failed' | 'removed' | null;
  previewDeleteAttempt: number | null;
  previewDeleteAt: number | null;
  /** The branch's Convex code on shared dev. Absent on older payloads; null until a push is reported. */
  previewBackend?: 'pushing' | 'pushed' | 'failed' | 'replaced' | null;
  previewBackendBranch?: string | null;
  previewBackendCommit?: string | null;
  /** The Actions run of a failed push. */
  previewBackendLogUrl?: string | null;
  previewBackendAt?: number | null;
  /** The branch that replaced this one on shared dev. */
  previewBackendBy?: string | null;
  /** Absent until a production deploy finishes. Approval alone does not set it. */
  deployFinishedAt: number | null;
  history: MilestoneReviewHistoryItem[];
};
