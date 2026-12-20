import { nextStatus, type MilestoneStatus } from '@convex/_lib/milestoneStatus';

type Crumb = { label: string; onClick?: () => void; testId: string };

/**
 * Milestone Page header trails (docs/design/page-width-and-header.md).
 * Desktop full: Projects / project / milestone. Compact: the trail up to the
 * parent, then the milestone name as the title. Back goes to the parent: the
 * milestone overview from Tasks, the project otherwise (and the project
 * restores the tab you came from).
 */
export function milestoneHeaderTrail({
  tasksPage,
  projectName,
  milestoneName,
  page,
  onProjects,
  onProject,
  onOverview,
}: {
  tasksPage: boolean;
  projectName: string;
  milestoneName: string;
  /** On the project page (with a Projects parent), not a project tile. */
  page: boolean;
  onProjects?: () => void;
  onProject: () => void;
  onOverview: () => void;
}): { back: { label: string; onClick: () => void }; full: Crumb[]; compact: Crumb[] } {
  const projects: Crumb[] = page && onProjects ? [{ label: 'Projects', onClick: onProjects, testId: 'nav-breadcrumb-parent' }] : [];
  const full: Crumb[] = [
    ...projects,
    { label: projectName, onClick: onProject, testId: 'nav-breadcrumb-middle' },
    tasksPage
      ? { label: milestoneName, onClick: onOverview, testId: 'nav-breadcrumb-current' }
      : { label: milestoneName, testId: 'nav-breadcrumb-current' },
  ];
  const compact: Crumb[] = [
    ...projects.map((crumb) => ({ ...crumb, testId: 'nav-compact-parent' })),
    { label: projectName, onClick: onProject, testId: 'nav-compact-middle' },
  ];
  const back = tasksPage ? { label: milestoneName, onClick: onOverview } : { label: projectName, onClick: onProject };
  return { back, full, compact };
}

/** The status the play button moves to: Shipped from Ready to Ship, else the next step. Null when there is no play. */
export function milestonePlayStatus(status: MilestoneStatus): MilestoneStatus | null {
  if (status === 'Ready to Ship') return 'Shipped';
  if (status === 'Shipped' || status === 'Parked') return null;
  return nextStatus(status);
}

/** The enabled play button for `next` in the milestone's Details panel. */
export function playButton(root: ParentNode | null, next: MilestoneStatus): HTMLButtonElement | null {
  if (typeof root?.querySelector !== 'function') return null;
  return root.querySelector<HTMLButtonElement>(
    `[data-testid="milestone-status-play"][data-next="${next}"]:not([aria-disabled="true"])`,
  );
}

/** The milestone actions trigger in the full header. */
export function overflowButton(root: ParentNode | null): HTMLButtonElement | null {
  if (typeof root?.querySelector !== 'function') return null;
  return root.querySelector<HTMLButtonElement>('[data-testid="milestone-header-overflow"] button[aria-haspopup="menu"]');
}

/**
 * Where the project page lands after a milestone closes: the tab you came from.
 * A `?milestone=` change alone never re-reads the page's tab from the address.
 */
export function projectPageSearchKey(search: string, milestoneParam: string): string {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  params.delete(milestoneParam);
  return params.toString();
}
