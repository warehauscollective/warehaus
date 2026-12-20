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

export type DeployClaudeTone = 'live' | 'queued' | 'muted' | 'fg' | 'danger';

export type DeployClaudeCopy = {
  state: 'offer' | 'queued' | 'resolving' | 'diagnosed' | 'diagnosed-transient' | 'fix-pr';
  /** The pill on the right of the header. Null on the offer. */
  category: { label: string; tone: DeployClaudeTone } | null;
  /** What has happened so far, oldest first. */
  feed: Array<{ at: number; text: string }>;
  body: string | null;
  /** Why the last diagnosis ended without a result. */
  failure: string | null;
  /** The Resolve with Claude button. Peter only. */
  button: string | null;
  next: string | null;
  fix: { id: string; name: string; line: string } | null;
  note: string;
};

export const RESOLVE_WITH_CLAUDE = 'Resolve with Claude';
export const OPEN_FIX_MILESTONE = 'Open fix milestone';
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
  const empty = { category: null, feed: [], body: null, failure: null, button: null, next: null, fix: null, note: READS_ONLY };
  if (!resolution || resolution.status === 'failed') {
    if (!isPeter) return null;
    return {
      ...empty,
      state: 'offer',
      body: narrow
        ? 'Not sure why? Claude reads the job log and what changed since production, then says what to do.'
        : "Not sure why it failed? Claude reads the failed job's log and what changed in the workflow and deploy code since production, then tells you what to do.",
      failure: resolution ? `The last diagnosis did not finish: ${resolution.failure ?? 'no reason was given'}` : null,
      button: RESOLVE_WITH_CLAUDE,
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
      next: fix ? null : resolution.nextAction,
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
    next: resolution.nextAction,
    note,
  };
}

/** Fixture resolutions for `?deploy=`. The words match the Figma frames. */
export const RESOLUTION_FIXTURE_STATES = ['resolve-queued', 'resolving', 'diagnosed', 'diagnosed-transient', 'fix-pr', 'resolve-failed'] as const;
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
  if (state === 'resolve-failed') return { ...base, status: 'failed', failure: 'The diagnosis did not return a result' };
  if (state === 'diagnosed-transient') {
    return {
      ...base,
      tookMs: 72_000,
      category: 'transient',
      summary: 'Vercel timed out while uploading the build. Nothing in the workflow or deploy code changed since production, and the same commit built on the branch preview.',
      nextAction: 'Press Retry. It runs again from 37c0fcf, and Convex stays as deployed.',
    };
  }
  if (state === 'fix-pr') {
    return {
      ...base,
      category: 'code_fix',
      summary: 'The notarize step asks for release 1.5.0, but the Portal stores releases as 1.5. Retry would fail the same way, so the code needs a fix.',
      nextAction: 'Review and ship the pull request, then press Deploy to main.',
      fix: { id: 'fixture-fix', name: 'Fix the Mac release version lookup', status: 'Building', pr: 268, merged: false },
    };
  }
  return {
    ...base,
    category: 'operator',
    summary: 'Production Convex is one deploy behind main. The notarize step in 37c0fcf reads a release record that production does not have yet. Nothing is wrong with the code.',
    nextAction: '1. Deploy to main with Also release the Mac app unticked, so only Web deploys.\n2. Back here, press Retry Mac release.',
  };
}
