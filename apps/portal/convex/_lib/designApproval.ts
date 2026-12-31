/**
 * Approve designs and Request design changes: Peter's two answers to the
 * design gate (`designGate.ts`). On a visual milestone the approval unlocks
 * the build tasks. There is nothing to approve until a design task is done:
 * a milestone with no design task, or with none done yet, has no Approve
 * designs button and the mutation refuses it.
 */
import { publishAskDue, SETUP_TASK_PREFIX, type DesignGate } from './designGate';
import type { MilestoneStatus } from './milestoneStatus';

/** Statuses where the design can still be approved. Review and ship come after build. */
export const DESIGN_APPROVAL_STATUSES: readonly MilestoneStatus[] = ['Idea', 'Planning', 'Awaiting Go', 'Building'];

export const DESIGN_APPROVAL_TOO_LATE = 'Designs are approved before build. This milestone is past that.';
export const ONLY_PETER_DESIGNS = 'Only Peter can approve designs';
export const DESIGN_APPROVAL_NEEDS_DESIGN = 'This milestone has no design tasks.';
export const DESIGN_APPROVAL_NEEDS_DONE_DESIGN = 'No design task is done yet.';

/** The part of the design gate an approval reads (`designGate()`). */
export type DesignApprovalGate = { visual: boolean; doneDesign: number; setupLocked?: boolean; doneSetup?: number; openSetup?: number } & Partial<
  Pick<DesignGate, 'publishPending' | 'openSystem' | 'screens' | 'doneScreens'>
>;

export const DESIGN_APPROVAL_NEEDS_SETUP = "The 'Set up design system' task is not done yet.";

export const DESIGN_APPROVAL_NEEDS_PUBLISH = 'Publish the design system and press Published first.';
export const DESIGN_APPROVAL_NEEDS_SCREENS = 'No Screens task is done yet.';

/** Design system work is not a screen: a milestone with Screens tasks needs one of them done. */
function screensWait(gate: DesignApprovalGate): boolean {
  return (gate.screens ?? 0) > 0 && (gate.doneScreens ?? 0) === 0;
}

/** There are designs to approve: a visual milestone with a design task done, and nothing waiting to be published. */
function hasDesignsToApprove(gate: DesignApprovalGate | null | undefined): boolean {
  if (gate?.visual !== true || gate.doneDesign < 1 || gate.publishPending) return false;
  // While the setup gate holds, the press approves the design system, not the screens.
  return gate.setupLocked === true || !screensWait(gate);
}

/**
 * Approve designs on the tile. Peter only, before build, until he has
 * approved, and only once a design task is done.
 */
export function peterMayApproveDesign(input: {
  staff: boolean;
  isPeter: boolean;
  status: string;
  designApprovedAt?: number | null;
  gate?: DesignApprovalGate | null;
}): boolean {
  return Boolean(
    input.staff &&
      input.isPeter &&
      (DESIGN_APPROVAL_STATUSES as readonly string[]).includes(input.status) &&
      !input.designApprovedAt &&
      hasDesignsToApprove(input.gate),
  );
}

/** What an Approve designs press does. A second press keeps the first approval. */
export function approveDesignDecision(input: {
  status: string;
  designApprovedAt?: number | null;
  gate?: DesignApprovalGate | null;
}): { ok: true; already: boolean } | { ok: false; reason: string } {
  if (input.designApprovedAt) return { ok: true, already: true };
  if (!(DESIGN_APPROVAL_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, reason: DESIGN_APPROVAL_TOO_LATE };
  }
  if (input.gate?.visual !== true) return { ok: false, reason: DESIGN_APPROVAL_NEEDS_DESIGN };
  if (input.gate.publishPending) return { ok: false, reason: DESIGN_APPROVAL_NEEDS_PUBLISH };
  // While the setup gate holds, the press approves the design system, so that task must be done.
  if (input.gate.setupLocked && ((input.gate.openSetup ?? 0) > 0 || (input.gate.doneSetup ?? 0) < 1)) {
    return { ok: false, reason: DESIGN_APPROVAL_NEEDS_SETUP };
  }
  if (input.gate.doneDesign < 1) return { ok: false, reason: DESIGN_APPROVAL_NEEDS_DONE_DESIGN };
  if (!input.gate.setupLocked && screensWait(input.gate)) return { ok: false, reason: DESIGN_APPROVAL_NEEDS_SCREENS };
  return { ok: true, already: false };
}

export const ONLY_PETER_PUBLISHES = 'Only Peter can mark the design system published';
export const PUBLISH_NOTHING = 'No design system change waits to be published.';
export const PUBLISH_TOO_LATE = 'This milestone is past its design work.';
export const PUBLISH_NEEDS_DONE = 'A Design system task is still open. Publish once it is done.';

/** A milestone that only changes the library reaches Ready to Ship with the publish still waiting. */
const PUBLISH_STATUSES: readonly string[] = [...DESIGN_APPROVAL_STATUSES, 'Ready to Ship'];

type PublishGate = Pick<DesignGate, 'publishPending' | 'openSystem' | 'openSetup' | 'setupLocked'>;

/** The publish stop shows on the tile and the milestone page: to staff as a line, to Peter with Published. */
export function publishStopShows(input: { staff: boolean; status: string; gate?: Partial<PublishGate> | null }): boolean {
  const { publishPending = false, openSystem = 0, openSetup = 0, setupLocked = false } = input.gate ?? {};
  return input.staff && PUBLISH_STATUSES.includes(input.status) && publishAskDue({ publishPending, openSystem, openSetup, setupLocked });
}

/** What a Published press does. A second press keeps the first. */
export function designPublishedDecision(input: {
  status: string;
  publishedAt?: number | null;
  gate: PublishGate;
}): { ok: true; already: boolean } | { ok: false; reason: string } {
  if (input.publishedAt != null) return { ok: true, already: true };
  if (!input.gate.publishPending) return { ok: false, reason: PUBLISH_NOTHING };
  if (!PUBLISH_STATUSES.includes(input.status)) return { ok: false, reason: PUBLISH_TOO_LATE };
  if (!publishAskDue(input.gate)) return { ok: false, reason: PUBLISH_NEEDS_DONE };
  return { ok: true, already: false };
}

/** The line the runner's task prompt carries once the design is approved. Empty before that. */
export function designApprovalLine(designApprovedAt?: number | null): string {
  if (!designApprovedAt) return '';
  const day = new Date(designApprovedAt).toISOString().slice(0, 10);
  return `Design: approved by Peter in the Portal on ${day}. Build tasks can go ahead.`;
}

export const ONLY_PETER_DESIGN_CHANGES = 'Only Peter can request design changes';
export const DESIGN_CHANGES_NEED_NOTES = 'Say what needs to change in the designs.';
export const DESIGN_CHANGES_AFTER_APPROVAL = 'The designs are already approved.';
export const DESIGN_CHANGES_NEED_DESIGN = 'This milestone has no design tasks.';
export const DESIGN_CHANGE_TASK_LIMIT = 10;
const TITLE_MAX = 200;

export type DesignChangeDraft = { name: string; description: string };

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * What Request design changes adds: one design task per line Peter wrote, or
 * one task from his notes. Each says which design tasks it revises. Build
 * stays locked because the designs stay unapproved. Pure.
 */
export function requestDesignChangesDecision(input: {
  status: string;
  designApprovedAt?: number | null;
  visual: boolean;
  /** The setup gate holds: the changes are to the design system, so they become setup tasks. */
  setup?: boolean;
  /** At the publish stop the changes are to the library, so an earlier approval or Ready to Ship does not refuse them. */
  publish?: boolean;
  notes: string;
  revises: readonly string[];
  newTasks?: readonly string[];
}): { ok: true; drafts: DesignChangeDraft[] } | { ok: false; reason: string } {
  const statuses = input.publish ? PUBLISH_STATUSES : (DESIGN_APPROVAL_STATUSES as readonly string[]);
  if (!statuses.includes(input.status)) return { ok: false, reason: DESIGN_APPROVAL_TOO_LATE };
  if (input.designApprovedAt && !input.publish) return { ok: false, reason: DESIGN_CHANGES_AFTER_APPROVAL };
  if (!input.visual) return { ok: false, reason: DESIGN_CHANGES_NEED_DESIGN };
  const notes = input.notes.trim();
  if (!notes) return { ok: false, reason: DESIGN_CHANGES_NEED_NOTES };
  const revises = input.revises.length > 0 ? `\n\nRevises: ${input.revises.join(', ')}.` : '';
  const lines = (input.newTasks ?? []).map((line) => line.trim()).filter(Boolean).slice(0, DESIGN_CHANGE_TASK_LIMIT);
  const description = `Design changes Peter asked for:\n${notes}${revises}`;
  // Under the setup gate only setup tasks run, so each title carries the setup prefix.
  const title = (text: string) => clip(input.setup ? `${SETUP_TASK_PREFIX}: ${text}` : text, TITLE_MAX);
  const drafts =
    lines.length > 0
      ? lines.map((line) => ({ name: title(line), description }))
      : [{ name: title(`Design changes: ${notes}`), description }];
  return { ok: true, drafts };
}
