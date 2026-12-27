/**
 * Automatic local previews (milestone Local Preview, runner protocol 8).
 *
 * The runner that builds a milestone hosts its local preview on its own Mac.
 * The Portal stores only what changed: the state (Starting, Live, Stopped,
 * Failed, None), the reason, the runner and its port. There are no timed writes.
 * A link staff typed by hand (`localPreviewSource: 'staff'`) is never
 * overwritten. Every function here is pure; the stores call them and write
 * only a non-null patch.
 */

export const LOCAL_PREVIEW_STATES = ['starting', 'live', 'stopped', 'failed', 'none'] as const;
export type LocalPreviewState = (typeof LOCAL_PREVIEW_STATES)[number];
export type LocalPreviewSource = 'runner' | 'staff';

/** The statuses whose preview runs. Every other status stops it. */
export const LOCAL_PREVIEW_STATUSES = ['Building', 'Ready to Ship'] as const;
/** The first port a runner hands out. Each preview gets its own, from here up. */
export const LOCAL_PREVIEW_PORT_MIN = 3100;
export const LOCAL_PREVIEW_PORT_MAX = 65535;
/** Longest reason stored from a runner report. */
export const LOCAL_PREVIEW_REASON_MAX = 300;
/** Most previews one runner is told to host, per state read. The runner hosts at most 2. */
export const LOCAL_PREVIEW_HOST_SCAN = 10;

export const LOCAL_PREVIEW_NOT_YOURS = 'This runner does not host the local preview of that milestone.';
export const LOCAL_PREVIEW_BAD_REPORT = 'A local preview report needs a state (starting, live, stopped, failed or none) and, when live, a port from 3100 up.';
export const LOCAL_PREVIEW_NOT_RUNNING_STATUS = 'The local preview runs only while the milestone is Building or Ready to Ship.';

export const LOCAL_PREVIEW_STOP_REASONS = {
  Shipped: 'Milestone moved to Shipped',
  Parked: 'Milestone moved to Parked',
  Planning: 'Milestone moved back to Planning',
  'Awaiting Go': 'Milestone moved back to Awaiting Go',
  Idea: 'Milestone moved back to Idea',
} as const;
export const LOCAL_PREVIEW_PAUSED_REASON = 'Runner paused';
export const LOCAL_PREVIEW_REMOVED_REASON = 'Runner removed';
/**
 * None (runner setup per project): the repository has no local preview. Its
 * Setup recipe says noPreview, or its Runner setup is missing or incomplete.
 * The tile shows this text, never Failed. The runner keeps the milestone in
 * its `previews` list and checks the setup again, so a setup filled in later
 * starts the preview with no rerun.
 */
export const LOCAL_PREVIEW_NONE_TEXT = 'No local preview for this project';
/** The runner's reason when the Setup recipe turns the preview off (tools/runner/src/preview.mjs PREVIEW_REASONS.noPreview). */
export const LOCAL_PREVIEW_RECIPE_OFF_REASON = 'The Setup recipe says this project has no local preview';
export const LOCAL_PREVIEW_LEGACY_NOTE = 'The runner needs updating to start the preview by itself.';

export function localPreviewRuns(status: string | null | undefined): boolean {
  return (LOCAL_PREVIEW_STATUSES as readonly string[]).includes(status ?? '');
}

export function isLocalPreviewState(value: unknown): value is LocalPreviewState {
  return typeof value === 'string' && (LOCAL_PREVIEW_STATES as readonly string[]).includes(value);
}

/** Starting or Live: the preview starts or runs. */
export function localPreviewActive(state: string | null | undefined): boolean {
  return state === 'starting' || state === 'live';
}

/** The states a runner keeps in its `previews` list: Starting, Live, and None (waiting on the Runner setup). */
export const LOCAL_PREVIEW_LISTED_STATES = ['starting', 'live', 'none'] as const;

export function localPreviewListed(state: string | null | undefined): boolean {
  return (LOCAL_PREVIEW_LISTED_STATES as readonly string[]).includes(state ?? '');
}

/**
 * A None preview waits on its Runner setup (missing or incomplete): the setup
 * Ask names what to fill in. False when the Setup recipe turns the preview off.
 */
export function localPreviewSetupNeeded(reason: string | null | undefined): boolean {
  return (reason?.trim() || '') !== LOCAL_PREVIEW_RECIPE_OFF_REASON;
}

export function localPreviewUrlFor(port: number): string {
  return `http://localhost:${port}/`;
}

/** The local preview fields of a milestone row that these decisions read. */
export type LocalPreviewRow = {
  status: string;
  localPreviewUrl?: string;
  localPreviewState?: LocalPreviewState;
  localPreviewReason?: string;
  localPreviewRunnerId?: string;
  localPreviewHost?: string;
  localPreviewPort?: number;
  localPreviewSource?: LocalPreviewSource;
  localPreviewRestartAt?: number;
};

export type LocalPreviewPatch = {
  localPreviewUrl?: string;
  localPreviewState?: LocalPreviewState;
  localPreviewReason?: string;
  localPreviewRunnerId?: string;
  localPreviewHost?: string;
  localPreviewPort?: number;
  localPreviewSource?: LocalPreviewSource;
  localPreviewRestartAt?: number;
};

/**
 * A task claim on a Building milestone. A protocol 8 runner becomes the host
 * and the preview goes to Starting, unless it already starts or runs there,
 * or waits there on its Runner setup (None: the runner checks it again itself).
 * An older runner gets the default link, only when no link is stored.
 * Null means nothing to write.
 */
export function localPreviewClaimPatch(
  row: LocalPreviewRow,
  input: { runnerId: string; host?: string | null; automatic: boolean; defaultUrl: string },
): LocalPreviewPatch | null {
  if (row.status !== 'Building') return null;
  if (!input.automatic) {
    return row.localPreviewUrl ? null : { localPreviewUrl: input.defaultUrl };
  }
  if (row.localPreviewRunnerId === input.runnerId && localPreviewListed(row.localPreviewState)) return null;
  return {
    localPreviewRunnerId: input.runnerId,
    localPreviewHost: input.host?.trim() || input.runnerId,
    localPreviewState: 'starting',
    localPreviewReason: undefined,
  };
}

/**
 * The preview stops: the milestone left Building and Ready to Ship, or its
 * runner was paused or removed. Only a Starting, Live or None preview is
 * written, so the runner drops it from `previews` and the runner's indexed
 * scan stays small. The host and the link stay.
 */
export function localPreviewStopPatch(row: LocalPreviewRow, reason: string): LocalPreviewPatch | null {
  if (!localPreviewListed(row.localPreviewState)) return null;
  return { localPreviewState: 'stopped', localPreviewReason: reason };
}

/** The stop reason for a move to this status, or null when the preview keeps running. */
export function localPreviewStopReason(to: string): string | null {
  if (localPreviewRuns(to)) return null;
  return (LOCAL_PREVIEW_STOP_REASONS as Record<string, string>)[to] ?? `Milestone moved to ${to}`;
}

export type LocalPreviewReport = { state: LocalPreviewState; port: number | null; reason: string | null };

/** Tidies a runner's report. Null when it is not one. */
export function readLocalPreviewReport(input: { state: unknown; port?: unknown; reason?: unknown }): LocalPreviewReport | null {
  if (!isLocalPreviewState(input.state)) return null;
  let port: number | null = null;
  if (input.port != null) {
    if (typeof input.port !== 'number' || !Number.isInteger(input.port)) return null;
    if (input.port < LOCAL_PREVIEW_PORT_MIN || input.port > LOCAL_PREVIEW_PORT_MAX) return null;
    port = input.port;
  }
  if (input.state === 'live' && port == null) return null;
  const reason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().replace(/\s+/g, ' ').slice(0, LOCAL_PREVIEW_REASON_MAX)
      : null;
  return { state: input.state, port, reason };
}

export type LocalPreviewReportDecision =
  | { ok: true; patch: LocalPreviewPatch | null }
  | { ok: false; status: 400 | 403 | 409; error: string };

/**
 * A runner's report on one milestone's preview. Only the runner that hosts it
 * is heard. Writes only when the state, port or reason changed. The link
 * follows the port unless staff typed it by hand. Once the milestone left
 * Building and Ready to Ship, only Stopped or Failed is taken. None carries
 * no port and never moves the link.
 */
export function localPreviewReportDecision(
  row: LocalPreviewRow,
  runnerId: string,
  report: LocalPreviewReport,
): LocalPreviewReportDecision {
  if (!row.localPreviewRunnerId || row.localPreviewRunnerId !== runnerId) {
    return { ok: false, status: 403, error: LOCAL_PREVIEW_NOT_YOURS };
  }
  if (!localPreviewRuns(row.status) && localPreviewListed(report.state)) {
    return { ok: false, status: 409, error: LOCAL_PREVIEW_NOT_RUNNING_STATUS };
  }
  const port = report.state === 'none' ? null : (report.port ?? row.localPreviewPort ?? null);
  const reason = report.reason ?? undefined;
  const patch: LocalPreviewPatch = {};
  if (row.localPreviewState !== report.state) patch.localPreviewState = report.state;
  if (row.localPreviewReason !== reason) patch.localPreviewReason = reason;
  if (port != null && row.localPreviewPort !== port) patch.localPreviewPort = port;
  if (port != null && row.localPreviewSource !== 'staff') {
    const url = localPreviewUrlFor(port);
    if (row.localPreviewUrl !== url) patch.localPreviewUrl = url;
    if (row.localPreviewSource !== 'runner') patch.localPreviewSource = 'runner';
  }
  // A cleared link comes back on the next report; otherwise an unchanged report writes nothing.
  return { ok: true, patch: Object.keys(patch).length ? patch : null };
}

export const LOCAL_PREVIEW_START_AGAIN_REFUSED = 'Start again works only while the milestone is Building or Ready to Ship.';
export const LOCAL_PREVIEW_NO_HOST = 'No runner hosts this preview yet. It starts when a runner next works the milestone.';

/** Staff press Start again on a Stopped or Failed preview. None waits on its setup: the runner checks it again by itself. */
export function localPreviewStartAgainDecision(
  row: LocalPreviewRow,
  now: number,
): { ok: true; patch: LocalPreviewPatch | null } | { ok: false; reason: string } {
  if (!localPreviewRuns(row.status)) return { ok: false, reason: LOCAL_PREVIEW_START_AGAIN_REFUSED };
  if (!row.localPreviewRunnerId) return { ok: false, reason: LOCAL_PREVIEW_NO_HOST };
  if (localPreviewListed(row.localPreviewState)) return { ok: true, patch: null };
  return { ok: true, patch: { localPreviewState: 'starting', localPreviewReason: undefined, localPreviewRestartAt: now } };
}

/**
 * A staff link edit. Writing a link marks it as typed by hand, so the runner
 * never replaces it. Clearing it hands the link back to the runner.
 */
export function localPreviewStaffLinkPatch(url: string | null): LocalPreviewPatch & { localPreviewUrl: string | undefined } {
  return url
    ? { localPreviewUrl: url, localPreviewSource: 'staff' }
    : { localPreviewUrl: undefined, localPreviewSource: undefined };
}

/** One preview a runner should host, in a protocol 8 claim or ping answer. */
export type HostedPreview = {
  milestoneId: string;
  branch: string | null;
  state: LocalPreviewState;
  port: number | null;
  /** Set when staff pressed Start again: the runner restarts a preview it started before this time. */
  restartAt: number | null;
};

export function hostedPreview(row: LocalPreviewRow & { _id: string; branch?: string }): HostedPreview | null {
  if (!localPreviewRuns(row.status) || !localPreviewListed(row.localPreviewState)) return null;
  return {
    milestoneId: row._id,
    branch: row.branch ?? null,
    state: row.localPreviewState as LocalPreviewState,
    port: row.localPreviewPort ?? null,
    restartAt: row.localPreviewRestartAt ?? null,
  };
}
