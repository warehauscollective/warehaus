/**
 * The design gate (decisions 0016, 0020, 0024; ADR-0008). Every task has a
 * kind, Design or Build. A milestone with at least one design task is a
 * visual milestone: its build tasks stay locked until Peter approves the
 * designs. Building shows a phase derived here, never stored: Designs while a
 * design task is open, Waiting on design approval once they are all done,
 * then plain Build. Pure.
 *
 * A design task may also have a step (ADR-0018): Design system or Screens.
 * Screens tasks wait until the Design system tasks are done and, when the
 * library changed, until Peter has published it (`designPublish.ts`). A
 * milestone with no steps behaves as it did before them.
 */

import { publishPending, type DesignPublish } from './designPublish';
import type { DesignStep } from './designSystemProtocol';
import { taskState, type TaskSetRow } from './milestoneTaskSet';

export const TASK_KINDS = ['design', 'build'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** Shown on cards, the task modal and the MCP. */
export const TASK_KIND_LABELS: Record<TaskKind, string> = { design: 'Design', build: 'Build' };

export function isTaskKind(value: unknown): value is TaskKind {
  return value === 'design' || value === 'build';
}

/** A task with no kind (every task written before the gate) is a build task. */
export function taskKind(task: { kind?: string | null }): TaskKind {
  return task.kind === 'design' ? 'design' : 'build';
}

/** Accepts the stored values and the labels, any case. Null when it is neither. */
export function parseTaskKind(value: unknown): TaskKind | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return isTaskKind(lower) ? lower : null;
}

export const DESIGN_STEPS = ['system', 'screens'] as const satisfies readonly DesignStep[];

export const TASK_STEP_INVALID = 'Step is system or screens.';
export const TASK_STEP_NEEDS_DESIGN = 'Only a design task has a step.';

/** Null when the value is neither step. */
export function parseDesignStep(value: unknown): DesignStep | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return DESIGN_STEPS.find((step) => step === lower) ?? null;
}

/** A design task's step: setup by its title, else the stored one. Null for a build task and for a task written before steps. */
export function taskDesignStep(task: { kind?: string | null; name?: string | null; designStep?: string | null }): DesignStep | 'setup' | null {
  if (taskKind(task) !== 'design') return null;
  return isSetupTask(task) ? 'setup' : parseDesignStep(task.designStep);
}

export const TASK_KIND_INVALID = 'Kind is Design or Build.';
export const TASK_KIND_NEEDS_MILESTONE = 'Only a milestone task has a kind.';

export type BuildingPhase = 'designs' | 'publish' | 'design-approval' | 'build';

export type GateRow = Pick<TaskSetRow, 'stage' | 'status' | 'isDone' | 'archived' | 'parentTaskId'> & {
  kind?: string | null;
  name?: string | null;
  designStep?: string | null;
};

/** The title the planner gives the task that sets up a project's Figma design system. */
export const SETUP_TASK_PREFIX = 'Set up design system';

/** A design task whose title starts 'Set up design system' (any case). */
export function isSetupTask(task: { kind?: string | null; name?: string | null }): boolean {
  return (
    taskKind(task) === 'design' &&
    typeof task.name === 'string' &&
    task.name.trim().toLowerCase().startsWith(SETUP_TASK_PREFIX.toLowerCase())
  );
}

/** Top level, not archived, not Parked. Subtasks follow their parent's kind. */
function counted(rows: readonly GateRow[]): GateRow[] {
  return rows.filter((task) => task.archived !== true && !task.parentTaskId && taskState(task) !== 'parked');
}

/** A milestone with at least one design task. */
export function isVisualMilestone(rows: readonly GateRow[]): boolean {
  return counted(rows).some((task) => taskKind(task) === 'design');
}

/** A milestone's type on the project page: design tasks only, build tasks only, or both. */
export type MilestoneWorkType = 'design' | 'build' | 'both';

/**
 * The type from the counted tasks, by the gate's own rule: top level, not
 * archived, not Parked, and a task with no kind is build. Null when no task
 * counts, so a milestone with no work yet has no type.
 */
export function milestoneWorkType(rows: readonly GateRow[]): MilestoneWorkType | null {
  const kinds = new Set(counted(rows).map(taskKind));
  if (kinds.size === 0) return null;
  return kinds.size === 2 ? 'both' : kinds.has('design') ? 'design' : 'build';
}

export type DesignGate = {
  visual: boolean;
  approved: boolean;
  /** Build tasks wait: a visual milestone whose designs Peter has not approved. */
  buildLocked: boolean;
  phase: BuildingPhase;
  openDesign: number;
  openBuild: number;
  doneDesign: number;
  /**
   * Screen design tasks wait too: the milestone has a 'Set up design system'
   * task and Peter has not approved the design system (nor the designs).
   */
  setupLocked: boolean;
  openSetup: number;
  doneSetup: number;
  /** Open tasks that are not setup tasks: what waits on the design system. */
  openOther: number;
  /** The milestone has a Design system step, so its other design tasks are Screens tasks. */
  stepped: boolean;
  /** Open Design system step tasks. Screens tasks wait for them. */
  openSystem: number;
  /** Screens tasks (any other design task on a stepped milestone), and how many are done. */
  screens: number;
  doneScreens: number;
  /** The library changed and Peter has not pressed Published. */
  publishPending: boolean;
  /** Screens tasks wait: a Design system task is open, or the library waits to be published. */
  screensLocked: boolean;
};

export function designGate(
  rows: readonly GateRow[],
  designApprovedAt: number | null | undefined,
  designSystemApprovedAt?: number | null,
  designPublish?: Pick<DesignPublish, 'publishedAt'> | null,
): DesignGate {
  const tasks = counted(rows);
  const visual = tasks.some((task) => taskKind(task) === 'design');
  const approved = designApprovedAt != null;
  const open = tasks.filter((task) => taskState(task) === 'open');
  const openDesign = open.filter((task) => taskKind(task) === 'design').length;
  const openBuild = open.length - openDesign;
  const doneDesign = tasks.filter((task) => taskKind(task) === 'design' && taskState(task) === 'done').length;
  const buildLocked = visual && !approved;
  const setup = tasks.filter(isSetupTask);
  const openSetup = setup.filter((task) => taskState(task) === 'open').length;
  const doneSetup = setup.filter((task) => taskState(task) === 'done').length;
  const setupLocked = setup.length > 0 && designSystemApprovedAt == null && !approved;
  const openOther = open.length - openSetup;
  const system = tasks.filter((task) => taskDesignStep(task) === 'system');
  const openSystem = system.filter((task) => taskState(task) === 'open').length;
  const pending = publishPending(designPublish);
  const stepped = system.length > 0 || tasks.some((task) => taskDesignStep(task) === 'screens');
  const screens = stepped
    ? tasks.filter((task) => taskKind(task) === 'design' && !isSetupTask(task) && taskDesignStep(task) !== 'system')
    : [];
  const doneScreens = screens.filter((task) => taskState(task) === 'done').length;
  const publishDue = publishAskDue({ publishPending: pending, openSystem, openSetup, setupLocked });
  // An open design task means designs are still being made, even after an
  // approval (a late design change). Otherwise a locked milestone waits on Peter.
  const phase: BuildingPhase = !visual ? 'build' : publishDue ? 'publish' : openDesign > 0 ? 'designs' : approved ? 'build' : 'design-approval';
  return {
    visual,
    approved,
    buildLocked,
    phase,
    openDesign,
    openBuild,
    doneDesign,
    setupLocked,
    openSetup,
    doneSetup,
    openOther,
    stepped,
    openSystem,
    screens: screens.length,
    doneScreens,
    publishPending: pending,
    screensLocked: pending || openSystem > 0,
  };
}

/**
 * Peter can publish: the library changed and no task is still changing it.
 * While the setup gate holds, open Design system tasks cannot start until he
 * publishes, so they do not hold the publish back.
 */
export function publishAskDue(gate: Pick<DesignGate, 'publishPending' | 'openSystem' | 'openSetup' | 'setupLocked'>): boolean {
  return gate.publishPending && gate.openSetup === 0 && (gate.openSystem === 0 || gate.setupLocked);
}

/** The setup Ask: the design system is done, unapproved, and other tasks wait on it. */
export function designSystemAskDue(gate: DesignGate): boolean {
  return gate.setupLocked && gate.openSetup === 0 && gate.doneSetup > 0 && gate.openOther > 0;
}

/**
 * Whether the Approve designs Ask should be open: every design task is done,
 * the designs are not approved, and build work still waits on them. A
 * milestone with no build task left goes to Ready to Ship instead. Before
 * that, while the setup gate holds, it opens once the 'Set up design system'
 * task is done and other tasks still wait. A library that waits to be
 * published comes before both.
 */
export function designAskDue(gate: DesignGate): boolean {
  if (gate.publishPending) return publishAskDue(gate);
  if (gate.setupLocked) return designSystemAskDue(gate);
  return gate.buildLocked && gate.openDesign === 0 && gate.openBuild > 0;
}

/**
 * Whether a runner may take this task now. While the setup gate holds, only
 * the 'Set up design system' task; then design tasks until the designs are
 * approved; then anything. A design task that is not a Design system step
 * waits while `screensLocked`.
 */
export function claimableUnderGate(
  task: { kind?: string | null; name?: string | null; designStep?: string | null },
  gate: Pick<DesignGate, 'buildLocked'> & Partial<Pick<DesignGate, 'setupLocked' | 'screensLocked'>>,
): boolean {
  if (gate.setupLocked) return isSetupTask(task);
  const step = taskDesignStep(task);
  if (gate.screensLocked && taskKind(task) === 'design' && step !== 'system' && step !== 'setup') return false;
  return !gate.buildLocked || taskKind(task) === 'design';
}

export const DESIGN_ASK_PREFIX = 'Approve designs:';

export const PUBLISH_ASK_PREFIX = 'Publish the design system:';

const DESIGN_SYSTEM_ASK_MARK = 'the design system is set up';

/** The Approve designs Ask that asks for the design system, not the screens. */
export function isDesignSystemAsk(body: string | null | undefined): boolean {
  return typeof body === 'string' && body.includes(DESIGN_SYSTEM_ASK_MARK);
}

export type DesignAskKind = 'publish' | 'system' | 'designs';

/** Which design Ask is due: the publish stop, then the design system's approval, then the designs'. */
export function designAskKind(gate: Pick<DesignGate, 'publishPending' | 'setupLocked'>): DesignAskKind {
  return gate.publishPending ? 'publish' : gate.setupLocked ? 'system' : 'designs';
}

/** Which design Ask a stored one is. */
export function storedDesignAskKind(body: string | null | undefined): DesignAskKind {
  if (body?.startsWith(PUBLISH_ASK_PREFIX)) return 'publish';
  return isDesignSystemAsk(body) ? 'system' : 'designs';
}

export function publishAskBody(input: { milestoneName: string; summary: string }): string {
  return `${PUBLISH_ASK_PREFIX} ${input.summary} On "${input.milestoneName}". Publish the library in Figma, then press Published in the Portal, or request design changes.`;
}

export function designAskBody(input: { milestoneName: string; designDone: number; designSystem?: boolean }): string {
  if (input.designSystem) {
    return `${DESIGN_ASK_PREFIX} ${DESIGN_SYSTEM_ASK_MARK} on "${input.milestoneName}". Approve it in the Portal to start the screen designs, or request design changes.`;
  }
  const tasks = input.designDone === 1 ? '1 design task is' : `${input.designDone} design tasks are`;
  return `${DESIGN_ASK_PREFIX} ${tasks} done on "${input.milestoneName}". Approve the designs in the Portal to unlock build, or request design changes.`;
}

export const LOCKED_LINE = 'Waits for design approval';
