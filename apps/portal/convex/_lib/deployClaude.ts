/**
 * The CLAUDE card on a failed deploy (Figma Organism/ConfirmFrame/Body,
 * Kind=deploy-main, States failed, failed-mac, resolving, diagnosed,
 * diagnosed-transient and fix-pr; docs/design/deploy-modal.md). Pure: what
 * staff read about a resolution, and the words for it. It names no deploy
 * action. The modal's own Retry and Retry Mac release stay the only ones.
 */

/** What staff read about the resolution of the failed run shown. */
export type DeployResolutionView = {
  status: 'queued' | 'running' | 'done' | 'failed';
  requestedAt: number;
  /** The runner working it and when it started. Null while queued. */
  runner: { id: string; startedAt: number } | null;
  /** How long the diagnosis took, once it ended. */
  tookMs: number | null;
  category: 'transient' | 'operator' | 'code_fix' | null;
  summary: string | null;
  nextAction: string | null;
  /** On a code fix: what the fix will change, waiting for approval. */
  plan: string | null;
  /** On a code fix: the files it expects to change. */
  expectedFiles: string[];
  /** On a diagnosis that needs Peter: the steps to take by hand, in order. */
  manualSteps: string[];
  /** When staff approved the plan. Null until then. */
  approvedAt: number | null;
  /** Why there is no diagnosis, on a failed one. */
  failure: string | null;
  /** The fix milestone of a code fix. `pr` is null until the runner opens the pull request. */
  fix: { id: string; name: string; status: string; pr: number | null; merged: boolean } | null;
};

export type DeployClaudeTone = 'live' | 'queued' | 'muted' | 'fg' | 'danger' | 'accent' | 'warning';

/**
 * The Troubleshoot & fix states on a failed Deploy to main (Figma
 * Organism/DeployToMain and Organism/ConfirmFrame/Body, Deployment
 * Troubleshooting Flow). `offer` and `partly` are the first press on a failed
 * and a Partly deployed run; `diagnose-failed` is a diagnosis that did not
 * finish.
 */
export type TroubleshootState =
  | 'offer'
  | 'partly'
  | 'queued'
  | 'diagnosing'
  | 'plan-ready'
  | 'transient'
  | 'needs-peter'
  | 'fix-open'
  | 'diagnose-failed';

/** What a card button does. `resolve` is the first press, `approve` the second. */
export type DeployClaudeActionKind = 'resolve' | 'approve' | 'stop' | 'retry';

export type DeployClaudeCopy = {
  /** The Mac release card keeps the Resolve with Claude states; a web failure has the Troubleshoot & fix ones. */
  state: 'offer' | 'queued' | 'resolving' | 'diagnosed' | 'diagnosed-transient' | 'fix-pr' | TroubleshootState;
  /** The card header: CLAUDE, or TROUBLESHOOT & FIX. */
  heading: string;
  /** The pill on the right of the header. Null on the offer. */
  category: { label: string; tone: DeployClaudeTone } | null;
  /** What has happened so far, oldest first. */
  feed: Array<{ at: number; text: string }>;
  body: string | null;
  /** Why the last diagnosis ended without a result. */
  failure: string | null;
  /** On a plan ready: the plan, and the files it expects to change. */
  plan: string | null;
  files: string[];
  /** NEXT, or STEPS FOR PETER, with the text under it. */
  next: { label: string; text: string } | null;
  /** The card's button. Null when there is nothing to press. */
  action: { kind: DeployClaudeActionKind; label: string } | null;
  fix: { id: string; name: string; line: string } | null;
  note: string;
};

export const RESOLVE_WITH_CLAUDE = 'Resolve with Claude';
export const OPEN_FIX_MILESTONE = 'Open fix milestone';
export const TROUBLESHOOT_HEADING = 'TROUBLESHOOT & FIX';
export const TROUBLESHOOT_AND_FIX = 'Troubleshoot & fix';
export const APPROVE_FIX = 'Approve fix';
export const STOP_RUN = 'Stop run';
export const OPEN_DEPLOY_FIX = 'Open Deploy fix';
export const TROUBLESHOOT_RETRY = 'Retry';
const READS_ONLY = 'Claude only reads and reports. It never deploys, retries or merges.';

/** The number in a GitHub pull request link, or null. */
export function pullNumberFromUrl(url: string | null | undefined): number | null {
  const match = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)(?:[/?#]|$)/.exec(url ?? '');
  return match ? Number(match[1]) : null;
}

/** The fix still has to ship, so the next action is the fix milestone and not a retry that would fail the same way. */
export function fixStillOpen(resolution: DeployResolutionView | null | undefined): boolean {
  const fix = resolution?.status === 'done' && resolution.category === 'code_fix' ? resolution.fix : null;
  return fix != null && fix.status !== 'Shipped' && fix.status !== 'Parked';
}

function fixLine(fix: NonNullable<DeployResolutionView['fix']>): string {
  const pull = fix.pr == null ? 'No pull request yet' : `PR #${fix.pr} ${fix.merged ? 'merged' : 'open'}`;
  return `${pull} · ${fix.status}`;
}

/**
 * The card for a failed run. Null for staff other than Peter until there is
 * something to read, because only Peter can ask. `took` is the diagnosis time
 * as words.
 */
export function deployClaudeCopy(
  resolution: DeployResolutionView | null,
  { narrow, isPeter, took }: { narrow: boolean; isPeter: boolean; took: string | null },
): DeployClaudeCopy | null {
  const empty = { heading: 'CLAUDE', category: null, feed: [], body: null, failure: null, plan: null, files: [], next: null, action: null, fix: null, note: READS_ONLY };
  if (!resolution || resolution.status === 'failed') {
    if (!isPeter) return null;
    return {
      ...empty,
      state: 'offer',
      body: narrow
        ? 'Not sure why? Claude reads the job log and what changed since production, then says what to do.'
        : "Not sure why it failed? Claude reads the failed job's log and what changed in the workflow and deploy code since production, then tells you what to do.",
      failure: resolution ? `The last diagnosis did not finish: ${resolution.failure ?? 'no reason was given'}` : null,
      action: { kind: 'resolve', label: RESOLVE_WITH_CLAUDE },
    };
  }
  if (resolution.status === 'queued') {
    return {
      ...empty,
      state: 'queued',
      category: { label: 'Queued', tone: 'queued' },
      feed: [{ at: resolution.requestedAt, text: 'Waiting for a runner' }],
    };
  }
  if (resolution.status === 'running') {
    const { runner } = resolution;
    return {
      ...empty,
      state: 'resolving',
      category: { label: 'Investigating', tone: 'live' },
      feed: runner ? [{ at: runner.startedAt, text: `Runner ${runner.id} started${narrow ? '' : ' the diagnosis'}` }] : [],
    };
  }
  const note = took ? `Diagnosed in ${took} · ${READS_ONLY}` : READS_ONLY;
  if (resolution.category === 'code_fix') {
    const { fix } = resolution;
    return {
      ...empty,
      state: 'fix-pr',
      category: { label: 'Code fix', tone: 'danger' },
      body: resolution.summary,
      // With no milestone to open, the diagnosis's own next action is what there is to go on.
      next: fix || !resolution.nextAction ? null : { label: 'NEXT', text: resolution.nextAction },
      fix: fix ? { id: fix.id, name: fix.name, line: fixLine(fix) } : null,
      note: !fix
        ? note
        : narrow || fix.pr == null
          ? 'Ship the fix, then press Deploy to main. Claude never merges or deploys.'
          : 'Ship the fix, then press Deploy to main. Claude opened the milestone and pull request; it never merges or deploys.',
    };
  }
  const transient = resolution.category === 'transient';
  return {
    ...empty,
    state: transient ? 'diagnosed-transient' : 'diagnosed',
    category: transient ? { label: 'Transient', tone: 'muted' } : { label: 'Operator action', tone: 'fg' },
    body: resolution.summary,
    next: resolution.nextAction ? { label: 'NEXT', text: resolution.nextAction } : null,
    note,
  };
}

/** Which Troubleshoot & fix state a failed web deploy is in. `partly` is Convex deployed and Vercel failed. */
export function troubleshootState(resolution: DeployResolutionView | null, partly: boolean): TroubleshootState {
  if (!resolution) return partly ? 'partly' : 'offer';
  if (resolution.status === 'failed') return 'diagnose-failed';
  if (resolution.status === 'queued') return 'queued';
  if (resolution.status === 'running') return 'diagnosing';
  if (resolution.category === 'code_fix') return resolution.fix ? 'fix-open' : 'plan-ready';
  if (resolution.category === 'transient') return 'transient';
  return 'needs-peter';
}

/** The counter on the project page for each state (Figma Organism/DeployToMain). */
export const TROUBLESHOOT_COUNTER: Record<TroubleshootState, { label: string; tone: DeployClaudeTone }> = {
  offer: { label: 'Deploy failed', tone: 'danger' },
  partly: { label: 'Partly deployed', tone: 'danger' },
  queued: { label: 'Diagnosing', tone: 'queued' },
  diagnosing: { label: 'Diagnosing', tone: 'live' },
  'plan-ready': { label: 'Plan ready', tone: 'accent' },
  transient: { label: 'Transient outage', tone: 'warning' },
  'needs-peter': { label: 'Needs Peter', tone: 'warning' },
  'fix-open': { label: 'Deploy fix open', tone: 'accent' },
  'diagnose-failed': { label: 'Deploy failed', tone: 'danger' },
};

/** The states where Peter's Retry shows in the Deploy to main row. */
export function troubleshootRowRetry(state: TroubleshootState): boolean {
  return state === 'offer' || state === 'partly' || state === 'transient' || state === 'needs-peter';
}

/**
 * The TROUBLESHOOT & FIX card on a failed Deploy to main, in the panel on the
 * project page and in the Deploy modal. Any staff member gets the same card:
 * Troubleshoot & fix, Stop run, Approve fix and Retry on a transient outage
 * are open to all staff. `sha` is the short commit of the failed run, `took`
 * the diagnosis time as words.
 */
export function troubleshootCopy(
  resolution: DeployResolutionView | null,
  { narrow, partly, sha, took }: { narrow: boolean; partly: boolean; sha: string; took: string | null },
): DeployClaudeCopy {
  const state = troubleshootState(resolution, partly);
  const base: DeployClaudeCopy = {
    state,
    heading: TROUBLESHOOT_HEADING,
    category: null,
    feed: [],
    body: null,
    failure: null,
    plan: null,
    files: [],
    next: null,
    action: null,
    fix: null,
    note: '',
  };
  const diagnosed = (rest: string) => (took ? `Diagnosed in ${took} · ${rest}` : rest);
  if (state === 'offer' || state === 'partly' || state === 'diagnose-failed') {
    const action = { kind: 'resolve' as const, label: TROUBLESHOOT_AND_FIX };
    if (state === 'diagnose-failed') {
      return {
        ...base,
        failure: `The diagnosis did not finish: ${(resolution?.failure ?? 'no reason was given').replace(/\.+$/, '')}.`,
        action,
        note: 'Press again to start a new diagnosis. Nothing was changed.',
      };
    }
    return {
      ...base,
      category: state === 'partly' ? { label: 'Urgent', tone: 'danger' } : null,
      body: narrow
        ? 'The runner reads the failure and the workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix.'
        : "The runner reads this run's failure and the full workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix.",
      action,
      note: narrow
        ? 'Any staff member can start this. The runner never pushes to main or deploys.'
        : 'Any staff member can start this. The runner never pushes to main, deploys, or changes production settings, secrets or data.',
    };
  }
  const reading = narrow ? 'Reading only. No branch, commit or settings change.' : 'Reading only. The diagnosis makes no branch, commit or settings change.';
  const stop = { kind: 'stop' as const, label: STOP_RUN };
  if (state === 'queued') {
    return {
      ...base,
      category: { label: 'Queued', tone: 'queued' },
      feed: [{ at: resolution!.requestedAt, text: 'Waiting for a runner' }],
      action: stop,
      note: reading,
    };
  }
  if (state === 'diagnosing') {
    const { runner } = resolution!;
    return {
      ...base,
      category: { label: 'Diagnosing', tone: 'live' },
      feed: runner ? [{ at: runner.startedAt, text: `Runner ${runner.id} started the diagnosis` }] : [],
      action: stop,
      note: reading,
    };
  }
  const done = resolution!;
  if (state === 'plan-ready') {
    return {
      ...base,
      category: { label: 'Code fix', tone: 'accent' },
      body: done.summary,
      plan: done.plan,
      files: done.expectedFiles,
      action: { kind: 'approve', label: APPROVE_FIX },
      note: diagnosed(
        narrow
          ? `Approve fix opens Deploy fix: ${sha} at Building. Nothing deploys.`
          : `Approve fix opens the milestone Deploy fix: ${sha} at Building. The runner fixes it on a branch and opens a pull request. Nothing deploys.`,
      ),
    };
  }
  if (state === 'fix-open') {
    const fix = done.fix!;
    return {
      ...base,
      category: { label: 'Deploy fix open', tone: 'accent' },
      body: 'The plan was approved. The runner is fixing it on a branch.',
      fix: { id: fix.id, name: fix.name, line: fixLine(fix) },
      note: narrow
        ? 'Once the fix merges, the Portal redeploys by itself if main holds nothing new except the fix.'
        : 'Once the fix merges, the Portal redeploys by itself if main holds nothing new except the fix. Otherwise press Deploy to main.',
    };
  }
  if (state === 'transient') {
    return {
      ...base,
      category: { label: 'Transient', tone: 'warning' },
      body: done.summary,
      next: {
        label: 'NEXT',
        text: narrow ? `Press Retry. It deploys Convex and Vercel again from ${sha}.` : `Press Retry. It deploys Convex and Vercel again from ${sha}. No runner is needed.`,
      },
      action: { kind: 'retry', label: TROUBLESHOOT_RETRY },
      note: diagnosed('Nothing was changed.'),
    };
  }
  const steps = done.manualSteps.length > 0 ? done.manualSteps.map((step, index) => `${index + 1}. ${step}`).join('\n') : done.nextAction;
  return {
    ...base,
    category: { label: 'Needs Peter', tone: 'warning' },
    body: done.summary,
    next: steps ? { label: 'STEPS FOR PETER', text: steps } : null,
    note: diagnosed('Ask on Peter opened'),
  };
}

/**
 * Fixture resolutions for `?deploy=`, each on the Partly deployed run. The
 * words match the Figma frames. `diagnosed` and `needs-peter` are the same
 * state, and `fix-pr` is Deploy fix open.
 */
export const RESOLUTION_FIXTURE_STATES = [
  'resolve-queued',
  'resolving',
  'plan-ready',
  'diagnosed',
  'needs-peter',
  'diagnosed-transient',
  'fix-pr',
  'resolve-failed',
] as const;
export type ResolutionFixtureState = (typeof RESOLUTION_FIXTURE_STATES)[number];

export function isResolutionFixture(state: string): state is ResolutionFixtureState {
  return (RESOLUTION_FIXTURE_STATES as readonly string[]).includes(state);
}

export function resolutionFixture(state: ResolutionFixtureState): DeployResolutionView {
  const requestedAt = Date.UTC(2026, 11, 14, 20, 42);
  const base: DeployResolutionView = {
    status: 'done',
    requestedAt,
    runner: { id: 'peteroqs-laptop-prod', startedAt: requestedAt },
    tookMs: 108_000,
    category: null,
    summary: null,
    nextAction: null,
    plan: null,
    expectedFiles: [],
    manualSteps: [],
    approvedAt: null,
    failure: null,
    fix: null,
  };
  if (state === 'resolve-queued') return { ...base, status: 'queued', runner: null, tookMs: null };
  if (state === 'resolving') return { ...base, status: 'running', tookMs: null };
  if (state === 'resolve-failed') return { ...base, status: 'failed', failure: 'the runner went offline' };
  if (state === 'diagnosed-transient') {
    return {
      ...base,
      tookMs: 72_000,
      category: 'transient',
      summary: 'Vercel returned 503 while uploading the build. Nothing in the code or the workflow is wrong.',
      nextAction: 'Press Retry.',
    };
  }
  const plan = {
    category: 'code_fix' as const,
    summary:
      'The build now writes to apps/portal/out, but vercel.json still points Vercel at apps/portal/.next. Vercel finds no output and stops, so Retry would fail the same way.',
    nextAction: 'Approve the fix.',
    plan: 'Point vercel.json at the folder the build writes, and stop the build step early when that folder is missing.',
    expectedFiles: ['vercel.json', 'apps/portal/next.config.ts', '.github/workflows/portal-deploy.yml'],
  };
  if (state === 'plan-ready') return { ...base, ...plan };
  if (state === 'fix-pr') {
    return {
      ...base,
      ...plan,
      approvedAt: requestedAt + 180_000,
      fix: { id: 'fixture-fix', name: 'Deploy fix: 37c0fcf', status: 'Building', pr: 275, merged: false },
    };
  }
  return {
    ...base,
    category: 'operator',
    summary:
      'The Vercel token the workflow uses has expired, so the deploy cannot reach Vercel. The runner cannot change secrets, so Peter replaces it by hand.',
    nextAction: 'Replace the Vercel token, then press Retry.',
    manualSteps: [
      'In Vercel, Account settings, Tokens, create a token for the Warehaus team.',
      'In GitHub, Settings, Secrets and variables, Actions, set VERCEL_TOKEN to it.',
      'Press Retry.',
    ],
  };
}
