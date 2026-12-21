/**
 * Runner health for the staff chip on the project page. Pure. No Convex
 * imports. Nothing here returns a runner token: only runner ids.
 *
 * ADR-0005: online means a runner serving the project's repository was seen
 * in the last 10 minutes. The modal names the runner by its id and, when no
 * runner is online, points to the runner app on the Mac. Staff never see a
 * terminal command: set-up, updates and removal all happen in the app.
 */
import { USAGE_LIMITS_PROTOCOL } from '@warehaus/runner-protocol';

/** A runner seen inside this window reads as Ready. After it, Offline. */
export const RUNNER_READY_WITHIN_MS = 10 * 60_000;

export type RunnerHealthRunner = {
  id: string;
  lastSeenAt: number | null;
  /** Registered from the Portal. Every runner is, since the `RUNNER_TOKENS` fallback was removed. */
  registered?: boolean;
  protocolVersion?: number | null;
  /** Paused from the runner app on its Mac: it takes no new work. */
  paused?: boolean;
  /** The Mac app version from its last ping. Null for an app from before automatic updates. */
  appVersion?: string | null;
  /**
   * Where the Mac app's self-update stands, from its last ping that said
   * (`appUpdatePhase` in packages/runner-protocol). Absent until the Portal stores it.
   */
  appUpdate?: RunnerAppUpdate | null;
  /**
   * The plan limits used by the Claude and Cursor accounts signed in on the
   * runner's Mac (protocol 9, ADR-0012). Null until a protocol 9 runner reports.
   */
  usageLimits?: RunnerUsageLimits | null;
  /** When the Portal stored `usageLimits`. Null until then. */
  usageReportedAt?: number | null;
};

/** One plan limit: percent used (0-100) and when it resets, epoch ms or null. */
export type RunnerUsageLimit = { window: 'five_hour' | 'seven_day'; usedPercent: number; resetsAt: number | null };
/** One tool's usage: its limits, or unavailable with why. Never an estimate. */
export type RunnerUsageTool = { limits: RunnerUsageLimit[] } | { unavailable: true; reason?: string };
/** The usage a runner reported, per tool. */
export type RunnerUsageLimits = { claude: RunnerUsageTool; cursor: RunnerUsageTool };

/** The Portal stores a runner's usage at most once in this window. */
export const RUNNER_USAGE_WRITE_MS = 5 * 60_000;

function sameUsageTool(a: RunnerUsageTool, b: RunnerUsageTool): boolean {
  if ('limits' in a && 'limits' in b) {
    return (
      a.limits.length === b.limits.length &&
      a.limits.every((limit, index) => {
        const other = b.limits[index];
        return limit.window === other.window && limit.usedPercent === other.usedPercent && limit.resetsAt === other.resetsAt;
      })
    );
  }
  if ('unavailable' in a && 'unavailable' in b) return (a.reason ?? null) === (b.reason ?? null);
  return false;
}

/** Whether two usage reports say the same thing. */
export function sameRunnerUsage(a: RunnerUsageLimits, b: RunnerUsageLimits): boolean {
  return sameUsageTool(a.claude, b.claude) && sameUsageTool(a.cursor, b.cursor);
}

/**
 * The `agentRunners` patch for a usage report from a ping, or null. Written
 * only when the stored report is missing or RUNNER_USAGE_WRITE_MS old or more,
 * and only when the report differs from the stored one. A ping with no report
 * (a runner below protocol 9) never touches the stored fields.
 */
export function runnerUsagePatch(
  stored: { usageLimits?: RunnerUsageLimits | null; usageReportedAt?: number | null } | null | undefined,
  usage: RunnerUsageLimits | null | undefined,
  now: number,
): { usageLimits: RunnerUsageLimits; usageReportedAt: number } | null {
  if (!usage) return null;
  const reportedAt = stored?.usageReportedAt;
  if (reportedAt != null && now - reportedAt < RUNNER_USAGE_WRITE_MS) return null;
  if (stored?.usageLimits && sameRunnerUsage(stored.usageLimits, usage)) return null;
  return { usageLimits: usage, usageReportedAt: now };
}

/** A usage report older than this, or a runner offline, mutes the bar. */
export const RUNNER_USAGE_STALE_MS = 15 * 60_000;

export const RUNNER_USAGE_HEADING = 'USAGE';
export const RUNNER_USAGE_NONE = 'Usage not available';
export const RUNNER_USAGE_UPDATE = 'Update the runner to see usage';
export const RUNNER_USAGE_DETAILS = 'Runner details';

const USAGE_TOOLS = [
  { key: 'claude', name: 'Claude' },
  { key: 'cursor', name: 'Cursor' },
] as const;

/** Reset windows the bar may show, shortest first. Claude's 5-hour session is left out (ADR-0012). */
const USAGE_BAR_WINDOWS: readonly { window: RunnerUsageLimit['window']; label: string }[] = [{ window: 'seven_day', label: 'weekly' }];

/** One runner's usage bar in the Runner chip's hover (ADR-0012). Never an estimate. */
export type RunnerUsageBar = {
  /** The runner id. Shown only when the project has more than one runner. */
  name: string;
  /** `Claude · weekly`. Null unless state is ok. */
  label: string | null;
  /** 0 to 100, as the tool printed it. Null unless state is ok. */
  usedPercent: number | null;
  /** Epoch ms, or null when the tool printed no reset time. */
  resetsAt: number | null;
  /** Tools with no figure for the bar: `Cursor`. */
  notAvailable: string[];
  /** Runner offline, or the report older than RUNNER_USAGE_STALE_MS. */
  muted: boolean;
  /** ok: a bar. none: no figures at all. update: the runner is below USAGE_LIMITS_PROTOCOL. */
  state: 'ok' | 'none' | 'update';
  /** When the figures were last confirmed, for `as of`. Null with no report. */
  asOf: number | null;
};

/**
 * One bar per runner, for the staff-only usage popover on the Runner chip.
 * The bar shows the limit with the shortest reset window across Claude and
 * Cursor, Claude's 5-hour session left out; on the same window the higher
 * percent shows (Peter's design approval, 2026-12-20, ADR-0012). A tool with
 * no figure is listed in `notAvailable`; nothing is ever estimated.
 *
 * `usageReportedAt` is when the figures last changed: an identical report is
 * never rewritten. A runner on protocol 9 or later sends its report on every
 * ping, so its last ping confirms the stored figures too, and `asOf` is the
 * later of the two.
 */
export function runnerUsageBars(view: RunnerHealthView, now: number): RunnerUsageBar[] {
  return view.runners.map((runner) => {
    const offline = runner.lastSeenAt == null || now - runner.lastSeenAt >= RUNNER_READY_WITHIN_MS;
    const base = { name: runner.id, label: null, usedPercent: null, resetsAt: null };
    if ((runner.protocolVersion ?? 0) < USAGE_LIMITS_PROTOCOL) {
      return { ...base, notAvailable: [], muted: offline, state: 'update' as const, asOf: null };
    }
    const usage = runner.usageLimits;
    const reportedAt = usage ? (runner.usageReportedAt ?? null) : null;
    const asOf = reportedAt == null ? null : Math.max(reportedAt, runner.lastSeenAt ?? reportedAt);
    const muted = offline || asOf == null || now - asOf > RUNNER_USAGE_STALE_MS;
    let best: { tool: string; window: string; limit: RunnerUsageLimit; rank: number } | null = null;
    const notAvailable: string[] = [];
    for (const tool of USAGE_TOOLS) {
      const report = usage?.[tool.key];
      const limits = report && 'limits' in report ? report.limits : [];
      let found = false;
      for (const [rank, { window, label }] of USAGE_BAR_WINDOWS.entries()) {
        for (const limit of limits) {
          if (limit.window !== window) continue;
          found = true;
          if (!best || rank < best.rank || (rank === best.rank && limit.usedPercent > best.limit.usedPercent)) {
            best = { tool: tool.name, window: label, limit, rank };
          }
        }
      }
      if (!found) notAvailable.push(tool.name);
    }
    if (!best) return { ...base, notAvailable, muted, state: 'none' as const, asOf };
    return {
      name: runner.id,
      label: `${best.tool} · ${best.window}`,
      usedPercent: Math.min(100, Math.max(0, best.limit.usedPercent)),
      resetsAt: best.limit.resetsAt,
      notAvailable,
      muted,
      state: 'ok' as const,
      asOf,
    };
  });
}

/** `Cursor: not available`. */
export function usageNotAvailableLine(tool: string): string {
  return `${tool}: not available`;
}

/** `62%`. */
export function usagePercentLabel(usedPercent: number): string {
  return `${Math.round(usedPercent)}%`;
}

/**
 * `Resets Thu 9:00 AM` inside the next week, `Resets Jan 1` after it. Null
 * with no reset time. `timeZone` is the viewer's unless given (tests).
 */
export function usageResetLabel(resetsAt: number | null, now: number, timeZone?: string): string | null {
  if (resetsAt == null) return null;
  const date = new Date(resetsAt);
  if (resetsAt - now < 7 * 24 * 60 * 60_000) {
    const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
    const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(date).replace(/\u202f/g, ' ');
    return `Resets ${day} ${time}`;
  }
  return `Resets ${new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(date)}`;
}

/** The Mac app's self-update phase. `version` on downloading, ready and installing; `reason` on failed. */
export type RunnerAppUpdate = {
  phase: 'up-to-date' | 'downloading' | 'ready' | 'installing' | 'failed' | 'not-writable';
  version?: string;
  reason?: string;
};
export type RunnerHealthMilestone = { milestoneId: string; milestoneName: string };

/** What the staff query returns for one project. */
export type RunnerHealthView = {
  repoSet: boolean;
  /** The project's repository, `owner/name`, when set. */
  repo: string | null;
  /** True on the production deployment, where the runner needs `--production`. */
  production: boolean;
  runnerAllowed: boolean;
  runners: RunnerHealthRunner[];
  /** The milestone a runner is on right now, for this project. */
  working: RunnerHealthMilestone | null;
  /** A milestone on this project in Building, if any. */
  building: RunnerHealthMilestone | null;
  /** Runners registered on this deployment, whatever the project. */
  registeredCount?: number;
  /** The lowest runner protocol the Portal takes claims from. */
  protocolMin?: number;
  /** The latest Mac app release, for the version on the chip. Null before the first one. */
  latestRelease?: { version: string; publishedAt: number } | null;
};

export const RUNNER_HEALTH_STATES = ['ready', 'working', 'paused', 'offline', 'offline-building', 'no-repo', 'no-runner'] as const;
export type RunnerHealthState = (typeof RUNNER_HEALTH_STATES)[number];

/** The allowed runner seen most recently. One never seen sorts last. */
export function latestRunner(runners: readonly RunnerHealthRunner[]): RunnerHealthRunner | null {
  let best: RunnerHealthRunner | null = null;
  for (const runner of runners) {
    if (!best || (runner.lastSeenAt ?? -1) > (best.lastSeenAt ?? -1)) best = runner;
  }
  return best;
}

export function runnerHealthState(view: RunnerHealthView, now: number): RunnerHealthState {
  if (!view.repoSet) return 'no-repo';
  if (!view.runnerAllowed || view.runners.length === 0) return 'no-runner';
  if (view.working) return 'working';
  const fresh = view.runners.filter((runner) => runner.lastSeenAt != null && now - runner.lastSeenAt < RUNNER_READY_WITHIN_MS);
  // One runner taking work is enough for Ready. Paused only when every runner seen is paused.
  if (fresh.some((runner) => !runner.paused)) return 'ready';
  if (fresh.length > 0) return 'paused';
  return view.building ? 'offline-building' : 'offline';
}

/** `20s ago`, `5m ago`, `2h ago`, `3d ago`. A time ahead of the clock reads as now. */
export function agoLabel(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * The spelled-out form on the runner list, Revoke and Out of date frames:
 * `20 sec ago`, `4 min ago`, `2 hours ago`, `3 days ago`.
 */
export function agoLabelLong(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return `${seconds} sec ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export const RUNNER_MODAL_TITLE = 'Runner status';
export const RUNNER_ADD_REPO = 'Add repo';
export const RUNNER_SET_UP = 'Set up runner';
export const RUNNER_SETUP_TITLE = 'No runner set up';
export const RUNNER_SETUP_HELPER =
  'Download the app and open it. It asks you to sign in to GitHub and Claude Code, then sends you back here to confirm this Mac. No terminal needed.';
export const RUNNER_APP_FIELD = 'RUNNER APP FOR MAC';
export const RUNNER_APP_REQUIREMENTS = 'Apple silicon · macOS 14 or later';
export const RUNNER_DOWNLOAD = 'Download runner app';
export const RUNNER_NO_RELEASE = 'The runner app has no release on this deployment yet. It is published with the next production deploy that changes the runner.';
export const RUNNER_CONFIRM_HELPER = 'Only confirm a code you can see in the runner app on your Mac. Codes expire after 10 minutes.';
export const RUNNER_KEEP_RUNNING = 'Starts at login from the runner app';
export const RUNNER_PAIRED_HELPER = 'The runner app starts at login and restarts the runner if it stops. Pause it or remove it from the menu bar on the Mac.';
/** What staff do on the Mac when no runner is online. */
export const RUNNER_ON_THE_MAC = 'Open Warehaus Portal from Applications';
export const RUNNER_LIST_HELPER = 'Revoking a runner stops it taking work at once. Any run in progress goes back to the queue.';
export const RUNNER_PAUSED_HELPER =
  'Paused from the runner app on this Mac. A run in progress finishes; no new work starts until someone resumes it there.';
export const RUNNER_SERVES = 'Every project with a repository this Mac can reach';

/** The revoke helper. On the last runner it says what waits. */
export function runnerRevokeHelper(lastRunner: boolean, production: boolean): string {
  const base = 'It stops taking work at once, and any run in progress goes back to the queue.';
  if (!lastRunner) return base;
  const where = production ? 'production' : 'shared dev';
  return `${base} This is the last ${where} runner, so ${where} milestones wait until another is paired.`;
}

export type RunnerOutOfDate = { runner: string; lastSeen: string; version: string; update: string; helper: string };

/** The latest runner, when it speaks an older protocol than the Portal takes. */
export function runnerOutOfDateCopy(view: RunnerHealthView, now: number): RunnerOutOfDate | null {
  const runner = latestRunner(view.runners);
  const min = view.protocolMin;
  if (!runner?.registered || min == null || runner.protocolVersion == null || runner.protocolVersion >= min) return null;
  return {
    runner: runner.id,
    lastSeen: runner.lastSeenAt != null ? agoLabelLong(runner.lastSeenAt, now) : RUNNER_NOT_SEEN,
    version: `Protocol ${runner.protocolVersion} · the Portal needs ${min}`,
    update: 'The runner app updates itself between runs',
    helper:
      'The Portal refuses claims from this runner until it updates. The app installs the update after any run in progress. If it stays out of date, choose Check for update in its menu.',
  };
}
export const RUNNER_NOT_SEEN = 'not seen yet';
export const RUNNER_EMPTY = '—';

const LABEL: Record<RunnerHealthState, { full: string; compact: string }> = {
  ready: { full: 'Runner ready', compact: 'Ready' },
  working: { full: 'Runner working', compact: 'Working' },
  paused: { full: 'Runner paused', compact: 'Paused' },
  offline: { full: 'Runner offline', compact: 'Offline' },
  'offline-building': { full: 'Runner offline', compact: 'Offline' },
  'no-repo': { full: 'Runner not set up', compact: 'Not set up' },
  'no-runner': { full: 'Runner not set up', compact: 'Not set up' },
};

export type RunnerDot = 'ready' | 'warning' | 'offline' | 'unset';

/** A runner is Updating for this long after a release, then Behind (Mac App Updates brief). */
export const RUNNER_UPDATING_MS = 60 * 60_000;

export const RUNNER_VERSION_STATES = ['up-to-date', 'updating', 'behind'] as const;
export type RunnerVersionState = (typeof RUNNER_VERSION_STATES)[number];

export const RUNNER_DOWNLOAD_MAC_APP = 'Download the Mac app';
export const RUNNER_BEFORE_AUTO_UPDATES =
  'This Mac app is from before automatic updates, so it cannot update itself. Download the Mac app once: it replaces the old app and keeps the runner paired. Every later update is automatic.';

/** `1.4` or `1.4.2` as numbers, or null. */
function versionParts(value: string | null | undefined): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,4}))?$/.exec(value?.trim() ?? '');
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

/** Sort compare for Mac app versions. A missing or unreadable version sorts first. */
export function compareAppVersions(a: string | null | undefined, b: string | null | undefined): number {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left || !right) return (left ? 1 : 0) - (right ? 1 : 0);
  return left[0]! - right[0]! || left[1]! - right[1]! || left[2]! - right[2]!;
}

/**
 * One runner against the latest release: up to date when it runs that
 * version or a later one; Updating for up to an hour after the release;
 * then Behind. An app that sends no version counts as the oldest.
 */
export function runnerVersionState(
  appVersion: string | null | undefined,
  latest: { version: string; publishedAt: number },
  now: number,
): RunnerVersionState {
  if (appVersion && compareAppVersions(appVersion, latest.version) >= 0) return 'up-to-date';
  return now - latest.publishedAt < RUNNER_UPDATING_MS ? 'updating' : 'behind';
}

const VERSION_RANK: Record<RunnerVersionState, number> = { 'up-to-date': 0, updating: 1, behind: 2 };
const VERSION_WORD: Record<RunnerVersionState, string> = { 'up-to-date': 'up to date', updating: 'updating', behind: 'behind' };

export type RunnerVersionCopy = {
  state: RunnerVersionState;
  /** The runner the chip names: the one furthest behind, or the latest seen when all are up to date. */
  runner: string;
  /** Its version, or — when its app sends none. */
  onMac: string;
  latest: string;
  label: string;
  compactLabel: string;
  meta: string;
  /** The VERSION field in the modal. */
  field: string;
  /** Behind only: why, and what to do. */
  helper: string | null;
  /** Its last-seen time, for the Behind body. Null when never seen. */
  lastSeenAt: number | null;
};

/**
 * The version states on the runner chip (docs/design/runner-version-chip.md).
 * With several runners the chip shows the worst case: Behind if any runner is
 * behind, else Updating, else Up to date, naming the runner furthest behind.
 * Null before the first release or with no runner.
 */
export function runnerVersionCopy(view: RunnerHealthView, now: number): RunnerVersionCopy | null {
  const latest = view.latestRelease;
  if (!latest || view.runners.length === 0) return null;
  const rated = view.runners.map((runner) => ({ runner, state: runnerVersionState(runner.appVersion, latest, now) }));
  const worst = rated.reduce((a, b) => (VERSION_RANK[b.state] > VERSION_RANK[a.state] ? b : a)).state;
  const pick =
    worst === 'up-to-date'
      ? latestRunner(view.runners)!
      : rated
          .filter((one) => one.state === worst)
          .map((one) => one.runner)
          .reduce((a, b) => (compareAppVersions(b.appVersion, a.appVersion) < 0 ? b : a));
  const onMac = pick.appVersion ?? RUNNER_EMPTY;
  const base = { state: worst, runner: pick.id, onMac, latest: latest.version, lastSeenAt: pick.lastSeenAt };
  if (worst === 'up-to-date') {
    const version = pick.appVersion ?? latest.version;
    return {
      ...base,
      label: 'Runner ready',
      compactLabel: `Ready · ${version}`,
      meta: `Version ${version} · up to date`,
      field: `Mac app ${version} · up to date`,
      helper: null,
    };
  }
  if (worst === 'updating') {
    return {
      ...base,
      label: 'Updating',
      compactLabel: 'Updating',
      meta: `Version ${onMac} → ${latest.version} · within the hour`,
      field: `Mac app ${onMac} → ${latest.version} · updating`,
      helper: null,
    };
  }
  return {
    ...base,
    label: 'Behind',
    compactLabel: 'Behind',
    meta: `${onMac} on ${pick.id} · latest ${latest.version}`,
    field: `Mac app ${onMac} on this Mac · latest ${latest.version}`,
    // An app that sends no version is from before automatic updates and needs the one manual download.
    helper: pick.appVersion ? runnerBehindHelper(pick.id, pick.appUpdate) : RUNNER_BEFORE_AUTO_UPDATES,
  };
}

/**
 * Why a Behind runner that updates itself has not, from the update phase its
 * last ping reported. With no phase, or up to date (its last check found
 * nothing newer), it was asleep or offline and updates at its next check.
 */
export function runnerBehindHelper(runner: string, update: RunnerAppUpdate | null | undefined): string {
  switch (update?.phase) {
    case 'downloading':
      return `${runner} is downloading ${update.version ?? 'the update'} now.`;
    case 'ready':
      return `${runner} downloaded ${update.version ?? 'the update'} but has not installed it: it is waiting for the runner to stop between runs.`;
    case 'installing':
      return `${runner} is installing ${update.version ?? 'the update'} now. The runner restarts on its own.`;
    case 'failed':
      return `${runner} tried to update and could not${update.reason ? `: ${update.reason}` : ''}.`;
    case 'not-writable':
      return `${runner} cannot update itself where the Mac app is. Move Warehaus Portal to Applications, or download the Mac app again.`;
    default:
      return `${runner} updates itself at its next check, within 15 minutes of coming online.`;
  }
}

/** The second line of one runner in the Runners list: "Version 1.4 · up to date · seen 4 min ago". */
export function runnerVersionRowLine(runner: RunnerHealthRunner, latest: RunnerHealthView['latestRelease'], now: number): string | null {
  if (!latest) return null;
  const state = runnerVersionState(runner.appVersion, latest, now);
  const seen = runner.lastSeenAt != null ? agoLabelLong(runner.lastSeenAt, now) : RUNNER_NOT_SEEN;
  return `Version ${runner.appVersion ?? RUNNER_EMPTY} · ${VERSION_WORD[state]} · seen ${seen}`;
}

export type RunnerHealthCopy = {
  state: RunnerHealthState;
  dot: RunnerDot;
  /** Amber outline, label and helper: offline while a milestone is Building. */
  warning: boolean;
  label: string;
  compactLabel: string;
  /** Text after the label on the 1440 chip. On `no-repo` it is the Add repo link. */
  meta: string;
  runner: string;
  /** Only while no runner is online: what to do on the Mac. Never a terminal command. */
  onTheMac: string | null;
  lastSeen: string;
  milestone: string;
  helper: string;
  /** The Mac app version states, on Ready only. Null otherwise or before the first release. */
  version: RunnerVersionCopy | null;
};

/** Every string the chip and the modal show for one state. */
export function runnerHealthCopy(view: RunnerHealthView, now: number): RunnerHealthCopy {
  const state = runnerHealthState(view, now);
  const base = {
    state,
    warning: state === 'offline-building',
    label: LABEL[state].full,
    compactLabel: LABEL[state].compact,
    version: null,
  };
  if (state === 'no-repo') {
    return {
      ...base,
      dot: 'unset',
      meta: RUNNER_ADD_REPO,
      runner: RUNNER_EMPTY,
      onTheMac: null,
      lastSeen: RUNNER_EMPTY,
      milestone: RUNNER_EMPTY,
      helper: 'This project has no GitHub repo. Add a repo before the runner can start an agent.',
    };
  }
  if (state === 'no-runner') {
    return {
      ...base,
      dot: 'unset',
      meta: RUNNER_SET_UP,
      runner: RUNNER_EMPTY,
      onTheMac: null,
      lastSeen: RUNNER_EMPTY,
      milestone: RUNNER_EMPTY,
      helper: RUNNER_SETUP_HELPER,
    };
  }
  const runner = latestRunner(view.runners);
  const name = runner?.id ?? RUNNER_EMPTY;
  const seen = runner?.lastSeenAt != null ? agoLabel(runner.lastSeenAt, now) : null;
  const fields = { runner: name, lastSeen: seen ?? RUNNER_EMPTY, onTheMac: null };
  if (state === 'working') {
    const milestone = view.working?.milestoneName ?? RUNNER_EMPTY;
    return { ...base, ...fields, dot: 'warning', meta: milestone, milestone, helper: 'The runner is working on this milestone.' };
  }
  if (state === 'paused') {
    const paused = latestRunner(view.runners.filter((one) => one.paused)) ?? runner;
    const pausedSeen = paused?.lastSeenAt != null ? agoLabel(paused.lastSeenAt, now) : RUNNER_EMPTY;
    return {
      ...base,
      ...fields,
      runner: paused?.id ?? name,
      lastSeen: pausedSeen,
      dot: 'warning',
      meta: `${paused?.id ?? name} · seen ${pausedSeen}`,
      milestone: RUNNER_EMPTY,
      helper: RUNNER_PAUSED_HELPER,
    };
  }
  if (state === 'ready') {
    const ready: RunnerHealthCopy = {
      ...base,
      ...fields,
      dot: 'ready',
      meta: `${name} · seen ${seen}`,
      milestone: RUNNER_EMPTY,
      helper: 'The runner will start an agent when a milestone moves to Building.',
    };
    // The version states replace Ready when the runner is ready.
    const version = runnerVersionCopy(view, now);
    if (!version) return ready;
    const behind = version.state === 'behind';
    return {
      ...ready,
      version,
      label: version.label,
      compactLabel: version.compactLabel,
      meta: version.meta,
      dot: behind ? 'warning' : 'ready',
      warning: behind,
    };
  }
  if (state === 'offline-building') {
    const milestone = view.building?.milestoneName ?? RUNNER_EMPTY;
    return {
      ...base,
      ...fields,
      dot: 'warning',
      onTheMac: RUNNER_ON_THE_MAC,
      meta: milestone,
      milestone,
      helper: `${milestone} is Building and waiting for the runner. Open Warehaus Portal on the Mac to pick the milestone up.`,
    };
  }
  return {
    ...base,
    ...fields,
    dot: 'offline',
    onTheMac: RUNNER_ON_THE_MAC,
    meta: seen ? `last seen ${seen}` : RUNNER_NOT_SEEN,
    milestone: RUNNER_EMPTY,
    helper:
      "No runner serving this repository has been seen in the last 10 minutes. The runner app starts at login, so check the Mac is on and open Warehaus Portal if it was quit. Moving a milestone to Building won't start an agent until one is running.",
  };
}

/** How often an idle runner says it is alive, so a healthy one stays inside the Ready window. */
export const RUNNER_HEARTBEAT_MS = 75_000;
