export declare const BRIDGE_VERSION: 1;
export declare const SHELL_CAPABILITIES: readonly ShellCapability[];
export declare const ALERT_KINDS: readonly AlertKind[];
export declare const ALERT_CAUSES: readonly AlertCause[];
export declare const PORTAL_LINK_SCHEME: 'warehaus:';
export declare const RUNNER_ID: RegExp;
export declare const MAX_ALERTS: number;
export declare const RUNNER_ACTIONS: readonly RunnerAction[];
export declare const RUNNER_ACTION_OUTCOMES: {
  readonly updateNow: readonly UpdateNowOutcome[];
  readonly restartRunner: readonly RestartRunnerOutcome[];
};
export declare const RUNNER_REASON_MAX: number;
export declare const RUNNER_VERSION_MAX: number;
export declare const SHELL_HANDLER_NAME: 'warehaus';
export declare const SHELL_EVENT: 'warehaus:shell';

/** `runnerControl`: the shell takes `updateNow` and `restartRunner` from a staff page. */
export type ShellCapability = 'badge' | 'notify' | 'openExternal' | 'runnerControl';
export type AlertKind = 'ask' | 'readyToShip';
/** The Blocked cause of the task a blocked Ask is about. */
export type AlertCause = 'needs_input' | 'failed' | 'stalled';

/** A warehaus:// link. The Portal resolves it to a page; the shell never parses it. */
export type PortalLink = string;

export type ShellHello = {
  type: 'shell.hello';
  bridgeVersion: 1;
  platform: 'macos';
  appVersion: string;
  capabilities: ShellCapability[];
  /** The runner this app supervises, when it has one. Lets a page tell whether the runner it shows is this Mac's. */
  runnerId?: string;
};

export type Navigate = { type: 'navigate'; url: PortalLink };

export type AttentionAlert = {
  id: string;
  kind: AlertKind;
  title: string;
  url: PortalLink;
  createdAt: number;
  /** Only on an `ask` alert for a Blocked task that carries a cause. */
  cause?: AlertCause;
};

export type Attention = { type: 'attention'; count: number; alerts: AttentionAlert[] };

export type OpenExternal = { type: 'openExternal'; url: string };

/**
 * A newer web Portal is live. `commit` is the deployed commit. The shell
 * reloads on the next focus or when idle, never while `typing` or `modalOpen`.
 */
export type WebUpdateReady = { type: 'webUpdateReady'; commit: string; typing: boolean; modalOpen: boolean };

export type RunnerAction = 'updateNow' | 'restartRunner';
export type UpdateNowOutcome = 'upToDate' | 'updating' | 'failed' | 'refused';
export type RestartRunnerOutcome = 'restarted' | 'failed' | 'refused';

/** Check for a new Mac app now and install it at the next safe moment (no run in progress). Staff pages only. */
export type UpdateNow = { type: 'updateNow' };
/** The supervisor stops the runner and starts it again. Staff pages only. */
export type RestartRunner = { type: 'restartRunner' };

/** The shell's answer to `updateNow` or `restartRunner`. */
export type RunnerActionResult =
  | { type: 'runnerActionResult'; action: 'updateNow'; outcome: 'upToDate' }
  /** `version` is the incoming version when the shell knows it. */
  | { type: 'runnerActionResult'; action: 'updateNow'; outcome: 'updating'; version?: string }
  | { type: 'runnerActionResult'; action: 'restartRunner'; outcome: 'restarted' }
  | { type: 'runnerActionResult'; action: RunnerAction; outcome: 'failed' | 'refused'; reason: string };

export type ShellMessage = ShellHello | Navigate | RunnerActionResult;
export type PageMessage = Attention | OpenExternal | WebUpdateReady | UpdateNow | RestartRunner;

export type Decoded<T> = { ok: true; message: T } | { ok: false; reason: string };

export declare function decodeShellMessage(value: unknown): Decoded<ShellMessage>;
export declare function decodePageMessage(value: unknown): Decoded<PageMessage>;
