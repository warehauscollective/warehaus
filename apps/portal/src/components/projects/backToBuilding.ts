/**
 * Back to Building on the Ready to Ship tile (ADR-0013). The Milestone
 * reconciler only moves forward, so a Ready to Ship milestone that gains an
 * open task stays there and staff see how many are open and a way back.
 * Staff only. Hidden while a merge runs.
 */

export const BACK_TO_BUILDING_LABEL = 'Back to Building';
export const BACK_TO_BUILDING_ERROR = 'Couldn’t move it back to Building. Nothing changed. Try again.';

/** "1 open task", "3 open tasks". */
export function openTasksLine(count: number): string {
  return `${count} open ${count === 1 ? 'task' : 'tasks'}`;
}

export function backToBuildingOffer(input: {
  staff: boolean;
  status: string;
  openCount: number;
  locked?: boolean;
}): { line: string } | null {
  if (!input.staff || input.locked) return null;
  if (input.status !== 'Ready to Ship') return null;
  if (input.openCount <= 0) return null;
  return { line: openTasksLine(input.openCount) };
}
