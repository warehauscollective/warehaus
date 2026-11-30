/**
 * Deploy to main (ADR-0009, decisions 14 to 22). Pure rules, no Convex here.
 *
 * A project with a deploy target can release `main` to production from the
 * Portal. The Portal never deploys itself: it starts a GitHub workflow and the
 * workflow reports back. Only Peter starts a deploy run.
 */

export type DeployTarget = {
  /** `owner/name`, matched against the project's `agentRepo`. */
  repo: string;
  /** The workflow file that deploys, dispatched on `main`. */
  workflow: string;
  /**
   * The `main` commit production ran before the Portal recorded any deploy.
   * Used until the first deploy run succeeds.
   */
  baselineCommit: string;
};

/** Warehaus Portal only, until other projects have a deploy setting. */
export const DEPLOY_TARGETS: readonly DeployTarget[] = [
  {
    repo: 'warehauscollective/warehaus',
    workflow: 'portal-deploy.yml',
    baselineCommit: '37c0fcf40b1d99dd47fbfcd36f6a188577652406',
  },
];

/**
 * Token that can start the deploy workflow and read commits on the repo.
 * It cannot write to the repository. Set on production Convex by Peter.
 */
export const DEPLOY_GITHUB_TOKEN_ENV = 'DEPLOY_GITHUB_TOKEN';
/** Shared secret the workflow sends with each report. Set on production Convex and in GitHub. */
export const DEPLOY_REPORT_SECRET_ENV = 'DEPLOY_REPORT_SECRET';
export const DEPLOY_RUN_PATH = '/deploy-run';

/** A run with no report for this long is marked failed. */
export const DEPLOY_RUN_TIMEOUT_MS = 45 * 60 * 1000;
/** The compare is not asked for again inside this window. */
export const DEPLOY_CHECK_MIN_MS = 60 * 1000;
/** A merge this recent may not be in a compare that is already on its way back. */
export const DEPLOY_SETTLE_MS = 30 * 1000;
/** Commits kept from one compare. The total is stored beside them. */
export const DEPLOY_COMMIT_LIMIT = 40;

export const DEPLOY_ONLY_PETER = 'Only Peter can deploy to main';
export const DEPLOY_NOT_SET_UP = 'Deploy to main is not set up yet';
export const DEPLOY_NO_TARGET = 'This project has no deploy set up';
export const DEPLOY_RUNNING = 'A deploy is already running';
export const DEPLOY_STALE = 'main changed since this list was made. Check it again.';
export const DEPLOY_NOTHING = 'Nothing to deploy';
export const DEPLOY_NO_REPORT = 'The workflow did not report back';
export const DEPLOY_DID_NOT_START = 'The deploy workflow did not start';

export function deployTargetFor(agentRepo: string | null | undefined): DeployTarget | null {
  const repo = agentRepo?.trim().toLowerCase() ?? '';
  if (!repo) return null;
  return DEPLOY_TARGETS.find((target) => target.repo === repo) ?? null;
}

const SHA = /^[0-9a-f]{40}$/;

export function cleanCommitSha(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const sha = value.trim().toLowerCase();
  return SHA.test(sha) ? sha : null;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export type DeployCommit = {
  sha: string;
  /** First line of the commit message. */
  title: string;
  /** The pull request this commit merged, when the title names one. */
  pr?: number;
};

const SQUASH = /\(#(\d+)\)\s*$/;
const MERGE = /^Merge pull request #(\d+)\b/;

/** The pull request a `main` commit merged: a squash title ends `(#12)`, a merge commit starts `Merge pull request #12`. */
export function pullNumberFromTitle(title: string): number | null {
  const match = SQUASH.exec(title) ?? MERGE.exec(title);
  if (!match?.[1]) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * Reads GitHub's compare response into the commits on `main` after the
 * deployed commit, oldest first. Returns null when the body is not a compare.
 */
export function readCompare(body: unknown): { total: number; commits: DeployCommit[] } | null {
  if (!body || typeof body !== 'object') return null;
  const compare = body as { total_commits?: unknown; commits?: unknown };
  if (!Array.isArray(compare.commits)) return null;
  const commits: DeployCommit[] = [];
  for (const entry of compare.commits) {
    if (!entry || typeof entry !== 'object') continue;
    const node = entry as { sha?: unknown; commit?: unknown };
    const sha = cleanCommitSha(node.sha);
    const message = node.commit && typeof node.commit === 'object' ? (node.commit as { message?: unknown }).message : null;
    if (!sha || typeof message !== 'string') continue;
    const title = (message.split('\n')[0] ?? '').trim().slice(0, 200);
    const pr = pullNumberFromTitle(title);
    commits.push({ sha, title, ...(pr != null ? { pr } : {}) });
  }
  const total = typeof compare.total_commits === 'number' && compare.total_commits >= commits.length ? compare.total_commits : commits.length;
  return { total, commits: commits.slice(-DEPLOY_COMMIT_LIMIT) };
}

export type DeployPending = {
  /** `main` when it was last compared. */
  sha: string;
  /** Commits on `main` after the deployed commit. */
  total: number;
  commits: DeployCommit[];
  checkedAt: number;
};

/** True when `main` holds commits production does not run yet. */
export function mainIsAhead(pending: DeployPending | null | undefined, deployed: string): boolean {
  return pending != null && pending.total > 0 && pending.sha !== deployed;
}

export type DeployMark = 'none' | 'not-deployed' | 'deployed';

/**
 * The mark staff see on a Shipped milestone. A milestone with no recorded
 * merge (Figma-only work, or one merged before this field existed) has none.
 */
export function deployMark(milestone: {
  status: string;
  mergedAt?: number | null;
  deployFinishedAt?: number | null;
}): DeployMark {
  if (milestone.status !== 'Shipped') return 'none';
  if (milestone.deployFinishedAt != null) return 'deployed';
  return milestone.mergedAt != null ? 'not-deployed' : 'none';
}

export type DeployRunStatus = 'starting' | 'running' | 'failed' | 'done';
export type DeployStep = 'dispatch' | 'convex' | 'vercel';
export type DeployReportEvent = 'started' | 'convex_ok' | 'vercel_ok' | 'failed';

export function isDeployReportEvent(value: unknown): value is DeployReportEvent {
  return value === 'started' || value === 'convex_ok' || value === 'vercel_ok' || value === 'failed';
}

export function isDeployStep(value: unknown): value is DeployStep {
  return value === 'dispatch' || value === 'convex' || value === 'vercel';
}

export function deployRunActive(status: DeployRunStatus): boolean {
  return status === 'starting' || status === 'running';
}

type RunState = { status: DeployRunStatus; step?: DeployStep; convexDone?: boolean };

/**
 * What one workflow report does to a run. A report for a finished run, or one
 * that repeats what is stored, changes nothing. Reports only move forward:
 * a late `started` never undoes `convex_ok`.
 */
export function applyDeployReport(
  run: RunState,
  report: { event: DeployReportEvent; step?: DeployStep },
): { changed: false } | { changed: true; next: RunState } {
  if (!deployRunActive(run.status)) return { changed: false };
  if (report.event === 'started') {
    if (run.status === 'running') return { changed: false };
    return { changed: true, next: { status: 'running', step: 'convex' } };
  }
  if (report.event === 'convex_ok') {
    if (run.convexDone) return { changed: false };
    return { changed: true, next: { status: 'running', step: 'vercel', convexDone: true } };
  }
  if (report.event === 'vercel_ok') {
    return { changed: true, next: { status: 'done', convexDone: true } };
  }
  const step = report.step ?? run.step ?? 'dispatch';
  return { changed: true, next: { status: 'failed', step, ...(run.convexDone ? { convexDone: true } : {}) } };
}

/** "Convex deployed, then Vercel failed." and its siblings, for the Ask and the dialog. */
export function deployFailureLine(step: DeployStep | undefined, convexDone: boolean): string {
  if (step === 'vercel') return 'Convex deployed, then Vercel failed. The site is still on the last Vercel build.';
  if (step === 'convex') return convexDone ? 'The deploy failed after Convex.' : 'Convex did not deploy. Nothing changed in production.';
  return 'The deploy did not start. Nothing changed in production.';
}

export function deployReportUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${DEPLOY_RUN_PATH}`;
}

/** What the project page reads for the counter, the button and the dialog. Staff only. */
export type DeploySummary = {
  /** The secrets are set, so a deploy can start. Until then only the counter shows. */
  setUp: boolean;
  isPeter: boolean;
  /** Short sha production runs. */
  deployed: string;
  /** Shipped milestones not deployed yet. */
  waiting: number;
  /** `main` holds commits production does not run. */
  ahead: boolean;
  /** `main` as last compared. Sent back when a run starts. */
  sha: string | null;
  milestones: Array<{ id: string; name: string; mergedAt: number | null }>;
  loose: Array<{ sha: string; title: string }>;
  /** Commits on `main` after the deployed commit, including ones not listed. */
  commitTotal: number;
  run: {
    id: string;
    status: 'starting' | 'running' | 'failed';
    step: DeployStep | null;
    convexDone: boolean;
    sha: string;
    milestoneCount: number;
    failure: string | null;
    workflowUrl: string | null;
  } | null;
};

export type DeployChipState = 'idle' | 'ready' | 'deploying' | 'failed';

export type DeployChipCopy = {
  state: DeployChipState;
  /** The counter. */
  label: string;
  /** Null when the viewer gets the counter only. */
  button: { label: string; disabled: boolean } | null;
};

export const DEPLOY_BUTTON = 'Deploy to main';
export const DEPLOY_BUTTON_BUSY = 'Deploying…';
export const DEPLOY_RETRY = 'Retry';

/**
 * The counter and button on the project page (Figma Organism/DeployToMain).
 * Null only when there is no deploy target. With nothing waiting the counter
 * reads "0 to deploy" (Idle) and Peter's button stays, disabled. Only Peter
 * gets the button, and only once the secrets are set.
 */
export function deployChipCopy(view: DeploySummary | null | undefined): DeployChipCopy | null {
  if (!view) return null;
  const peter = view.isPeter && view.setUp;
  if (view.run && view.run.status !== 'failed') {
    return { state: 'deploying', label: DEPLOY_BUTTON_BUSY, button: peter ? { label: DEPLOY_BUTTON_BUSY, disabled: true } : null };
  }
  if (view.run) {
    return { state: 'failed', label: 'Deploy failed', button: peter ? { label: DEPLOY_RETRY, disabled: false } : null };
  }
  if (view.waiting === 0 && !view.ahead) {
    return { state: 'idle', label: '0 to deploy', button: peter ? { label: DEPLOY_BUTTON, disabled: true } : null };
  }
  return {
    state: 'ready',
    label: `${view.waiting} to deploy`,
    // Without a compared `main` there is no commit to confirm yet, so the button stays disabled.
    button: peter ? { label: DEPLOY_BUTTON, disabled: !view.sha } : null,
  };
}

export type DeployDialogCopy = {
  state: 'confirm' | 'running' | 'failed';
  title: string;
  lead: string;
  rows: Array<{ label: string; value: string; href?: string }>;
  note: string;
  cancel: string;
  primary: { label: string; disabled: boolean };
};

function milestonesPhrase(count: number): string {
  return count === 1 ? '1 milestone' : `${count} milestones`;
}

function commitsPhrase(count: number): string {
  return count === 1 ? '1 commit' : `${count} commits`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 27", in UTC so server and browser agree. */
export function mergedDayLabel(at: number): string {
  const date = new Date(at);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/**
 * The dialog for the state the project is in (Figma Organism/ConfirmFrame,
 * Kind=deploy-main). `narrow` is the 390 bottom sheet, with shorter lines.
 */
export function deployDialogCopy(view: DeploySummary, narrow: boolean): DeployDialogCopy {
  const run = view.run;
  if (run && run.status !== 'failed') {
    const count = milestonesPhrase(run.milestoneCount);
    return {
      state: 'running',
      title: 'Deploying to main',
      lead: narrow ? `Deploying ${count}. You can close this.` : `Deploying ${count} to production. You can close this and the deploy keeps running.`,
      rows: [
        { label: 'CONVEX', value: run.convexDone ? 'Deployed' : run.status === 'starting' ? 'Starting…' : 'Deploying…' },
        { label: 'VERCEL', value: run.convexDone ? 'Building…' : 'Waiting on Convex' },
      ],
      note: 'Another deploy cannot start until this one finishes.',
      cancel: 'Close',
      primary: { label: DEPLOY_BUTTON_BUSY, disabled: true },
    };
  }
  if (run) {
    const failedStep = run.step ?? 'dispatch';
    const log = run.workflowUrl ? { href: run.workflowUrl } : {};
    return {
      state: 'failed',
      title: 'Deploy failed',
      lead: run.failure ?? deployFailureLine(failedStep, run.convexDone),
      rows: [
        {
          label: 'CONVEX',
          value: run.convexDone ? 'Deployed' : failedStep === 'convex' ? 'Failed · open the workflow log' : 'Did not start',
          ...(!run.convexDone && failedStep === 'convex' ? log : {}),
        },
        {
          label: 'VERCEL',
          value: failedStep === 'vercel' ? 'Failed · open the workflow log' : 'Did not start',
          ...(failedStep === 'vercel' ? log : {}),
        },
      ],
      note: narrow ? `Retry runs again from the same commit, ${run.sha}.` : `Retry runs the deploy again from the same commit, ${run.sha}.`,
      cancel: 'Close',
      primary: { label: DEPLOY_RETRY, disabled: false },
    };
  }
  const count = view.milestones.length;
  const looseTotal = Math.max(0, view.commitTotal - count);
  const rows: DeployDialogCopy['rows'] = view.milestones.map((milestone) => ({
    label: 'MILESTONE',
    value: narrow || milestone.mergedAt == null ? milestone.name : `${milestone.name} · merged ${mergedDayLabel(milestone.mergedAt)}`,
  }));
  if (looseTotal > 0) {
    rows.push({
      label: 'ALSO GOES OUT',
      value: narrow
        ? `${commitsPhrase(looseTotal)} since ${view.deployed}`
        : `${commitsPhrase(looseTotal)} on main with no milestone, since ${view.deployed}`,
    });
  }
  rows.push({ label: 'DEPLOYS', value: narrow ? 'Convex, then Vercel, one commit' : 'Convex, then Vercel, from one main commit' });
  const lead =
    count === 0
      ? narrow
        ? 'No milestone is waiting.'
        : 'No milestone is waiting. This deploys the commits on main since the last deploy.'
      : narrow
        ? `${milestonesPhrase(count)} ${count === 1 ? 'goes' : 'go'} to production.`
        : `${milestonesPhrase(count)} ${count === 1 ? 'goes' : 'go'} to production. This deploys everything merged to main since the last deploy.`;
  return {
    state: 'confirm',
    title: 'Deploy to main?',
    lead,
    rows,
    note: narrow
      ? 'Deploys main as it is now. Later merges wait for the next deploy.'
      : 'Deploys main as it is now. Anything merged during the run waits for the next deploy.',
    cancel: 'Cancel',
    primary: { label: DEPLOY_BUTTON, disabled: false },
  };
}

export const DEPLOY_FIXTURE_STATES = ['idle', 'ready', 'ready-staff', 'loose', 'deploying', 'failed', 'none'] as const;
export type DeployFixtureState = (typeof DEPLOY_FIXTURE_STATES)[number];

export function deployFixtureState(value: string | null | undefined): DeployFixtureState {
  return (DEPLOY_FIXTURE_STATES as readonly string[]).includes(value ?? '') ? (value as DeployFixtureState) : 'ready';
}

/** Fixture previews: `?deploy=` picks the state. The copy matches the Figma frames. */
export function deployFixture(state: DeployFixtureState): DeploySummary | null {
  if (state === 'none') return null;
  const base: DeploySummary = {
    setUp: true,
    isPeter: state !== 'ready-staff',
    deployed: '37c0fcf',
    waiting: 2,
    ahead: true,
    sha: 'f'.repeat(40),
    milestones: [
      { id: 'fixture-filters', name: 'Add filters in the project list', mergedAt: Date.UTC(2026, 10, 27, 20) },
      { id: 'fixture-iconsax', name: 'Iconsax icons across the Portal', mergedAt: Date.UTC(2026, 10, 27, 21) },
    ],
    loose: [
      { sha: 'f44c86e', title: 'Docs: ADR-0009 Shipped merges, Deploy to main' },
      { sha: 'a41e0c2', title: 'Runner: wait out the usage limit' },
    ],
    commitTotal: 4,
    run: null,
  };
  if (state === 'idle') return { ...base, waiting: 0, ahead: false, sha: null, milestones: [], loose: [], commitTotal: 0 };
  if (state === 'loose') return { ...base, waiting: 0, milestones: [], commitTotal: 2 };
  if (state === 'deploying') {
    return {
      ...base,
      run: { id: 'fixture-run', status: 'running', step: 'vercel', convexDone: true, sha: '37c0fcf', milestoneCount: 2, failure: null, workflowUrl: null },
    };
  }
  if (state === 'failed') {
    return {
      ...base,
      run: {
        id: 'fixture-run',
        status: 'failed',
        step: 'vercel',
        convexDone: true,
        sha: '37c0fcf',
        milestoneCount: 2,
        failure: deployFailureLine('vercel', true),
        workflowUrl: 'https://github.com/warehauscollective/warehaus/actions/runs/1',
      },
    };
  }
  return base;
}

/** One Deploy to main run in the Deploys tab. Staff only. */
export type DeployLogRow = {
  id: string;
  status: DeployRunStatus;
  /** The step in hand, or the step that failed. */
  step: DeployStep | null;
  convexDone: boolean;
  /** Short sha of the `main` commit the run deploys. */
  sha: string;
  /** Starts at 1. Retry adds one. */
  attempt: number;
  startedAt: number;
  finishedAt: number | null;
  /** The contact who pressed Deploy to main. Null when the contact is gone. */
  startedBy: string | null;
  workflowUrl: string | null;
  /** Commits in the run that belong to no milestone. */
  looseCount: number;
  /** The failure line, when the run failed. */
  failure: string | null;
  /** The milestones the run released. Ones deleted since are left out. */
  milestones: Array<{ id: string; name: string }>;
};

/** The most rows one page of the Deploys tab reads. */
export const DEPLOY_LOG_PAGE_SIZE = 20;

export type DeployLogTone = 'info' | 'success' | 'danger';

export type DeployLogRowCopy = {
  status: string;
  tone: DeployLogTone;
  /** "4m 12s", or "Running…" while the run is not finished. */
  duration: string;
  /** "Nov 27 · 20:14 UTC". */
  started: string;
  /** "2 milestones · 1 loose commit". */
  summary: string;
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** "4m 12s", "52s", "1h 3m". */
export function deployDurationLabel(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function failedStatusLabel(step: DeployStep | null): string {
  if (step === 'vercel') return 'Failed · Vercel';
  if (step === 'convex') return 'Failed · Convex';
  return 'Failed · Did not start';
}

/**
 * The words on one Deploys tab row. `now` is unused today and kept so a
 * running row can show elapsed time without changing callers.
 */
export function deployLogRowCopy(row: DeployLogRow, now: number): DeployLogRowCopy {
  void now;
  const finished = row.status === 'done' || row.status === 'failed';
  const status = row.status === 'done' ? 'Done' : row.status === 'failed' ? failedStatusLabel(row.step) : 'Deploying';
  const tone: DeployLogTone = row.status === 'done' ? 'success' : row.status === 'failed' ? 'danger' : 'info';
  const duration = finished && row.finishedAt != null ? deployDurationLabel(row.finishedAt - row.startedAt) : 'Running…';
  const at = new Date(row.startedAt);
  const started = `${mergedDayLabel(row.startedAt)} · ${pad2(at.getUTCHours())}:${pad2(at.getUTCMinutes())} UTC`;
  const parts = [milestonesPhrase(row.milestones.length)];
  if (row.looseCount > 0) parts.push(row.looseCount === 1 ? '1 loose commit' : `${row.looseCount} loose commits`);
  return { status, tone, duration, started, summary: parts.join(' · ') };
}

export const DEPLOY_LOG_FIXTURE_STATES = ['list', 'empty', 'failed', 'running'] as const;
export type DeployLogFixtureState = (typeof DEPLOY_LOG_FIXTURE_STATES)[number];

export function deployLogFixtureState(value: string | null | undefined): DeployLogFixtureState {
  return (DEPLOY_LOG_FIXTURE_STATES as readonly string[]).includes(value ?? '') ? (value as DeployLogFixtureState) : 'list';
}

const FIXTURE_WORKFLOW = 'https://github.com/warehauscollective/warehaus/actions/runs';

/** Fixture previews of the Deploys tab, newest first. The copy matches the Figma frames. */
export function deployLogFixture(state: DeployLogFixtureState): DeployLogRow[] {
  if (state === 'empty') return [];
  const done: DeployLogRow[] = [
    {
      id: 'fixture-log-3',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '9c1d2e4',
      attempt: 1,
      startedAt: Date.UTC(2026, 10, 28, 15, 2),
      finishedAt: Date.UTC(2026, 10, 28, 15, 6, 41),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/3`,
      looseCount: 1,
      failure: null,
      milestones: [
        { id: 'fixture-filters', name: 'Add filters in the project list' },
        { id: 'fixture-iconsax', name: 'Iconsax icons across the Portal' },
      ],
    },
    {
      id: 'fixture-log-2',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '6b0a7f3',
      attempt: 2,
      startedAt: Date.UTC(2026, 10, 27, 20, 14),
      finishedAt: Date.UTC(2026, 10, 27, 20, 18, 12),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/2`,
      looseCount: 0,
      failure: null,
      milestones: [{ id: 'fixture-building', name: 'Building indicator on the tile' }],
    },
    {
      id: 'fixture-log-1',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '37c0fcf',
      attempt: 1,
      startedAt: Date.UTC(2026, 10, 27, 14, 30),
      finishedAt: Date.UTC(2026, 10, 27, 14, 33, 52),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/1`,
      looseCount: 3,
      failure: null,
      milestones: [],
    },
  ];
  if (state === 'failed') {
    return [
      {
        id: 'fixture-log-4',
        status: 'failed',
        step: 'vercel',
        convexDone: true,
        sha: 'f44c86e',
        attempt: 1,
        startedAt: Date.UTC(2026, 10, 29, 16, 40),
        finishedAt: Date.UTC(2026, 10, 29, 16, 45, 8),
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/4`,
        looseCount: 2,
        failure: deployFailureLine('vercel', true),
        milestones: [{ id: 'fixture-figma', name: 'Figma Link Update' }],
      },
      ...done,
    ];
  }
  if (state === 'running') {
    return [
      {
        id: 'fixture-log-4',
        status: 'running',
        step: 'vercel',
        convexDone: true,
        sha: 'f44c86e',
        attempt: 1,
        startedAt: Date.UTC(2026, 10, 29, 16, 40),
        finishedAt: null,
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/4`,
        looseCount: 2,
        failure: null,
        milestones: [{ id: 'fixture-figma', name: 'Figma Link Update' }],
      },
      ...done,
    ];
  }
  return done;
}
