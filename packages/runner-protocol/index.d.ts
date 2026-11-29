export declare const RUNNER_PATHS: Readonly<{
  claim: '/agent/claim';
  events: '/agent/events';
  tasks: '/agent/tasks';
  complete: '/agent/complete';
  release: '/agent/release';
  build: '/agent/build';
  ping: '/agent/ping';
  unpair: '/agent/unpair';
}>;
export declare const RUNNER_APP_RELEASE_PATH: '/agent/app-release';
export declare const RUNNER_PAIR_QUERY: 'runnerPair';
export declare function runnerPairUrl(portalOrigin: string, code: string): string;
export declare const RUNNER_PAIR_PATHS: Readonly<{
  start: '/agent/pair/start';
  poll: '/agent/pair/poll';
}>;
export declare const RUNNER_PROTOCOL_VERSION: number;
export declare const RUNNER_PROTOCOL_MIN: number;
export declare const STOP_RUN_PROTOCOL: number;
export declare const DESIGN_CHECK_PROTOCOL: number;
export declare const RUNNER_PROTOCOL_HEADER: 'x-runner-protocol';
export declare const RUN_KINDS: readonly ['planning', 'task', 'build', 'design_check'];
export type RunKind = (typeof RUN_KINDS)[number];
export declare const DESIGN_CHECK_KIND: 'design_check';
export declare function isRunKind(value: unknown): value is RunKind;
export type DesignCheckFrame = {
  id: '1440-dark' | '1440-light' | '390-dark' | '390-light';
  width: 1440 | 390;
  theme: 'dark' | 'light';
  label: string;
};
export declare const DESIGN_CHECK_FRAMES: readonly DesignCheckFrame[];
export declare const PLAN_TASKS_MIN: 3;
export declare const PLAN_TASKS_MAX: 10;
export declare const COMPLETE_STATUSES: readonly ['done', 'blocked', 'failed'];
export type CompleteStatus = (typeof COMPLETE_STATUSES)[number];
export declare const BLOCKED_CAUSES: readonly ['needs_input', 'failed', 'stalled'];
export type BlockedCause = (typeof BLOCKED_CAUSES)[number];
export declare const RUN_CAUSES: readonly ['needs_input', 'failed'];
export type RunCause = (typeof RUN_CAUSES)[number];
export declare const FAILURE_OUTPUT_BYTES: 4096;
export declare function outputTail(text: unknown, maxBytes?: number): string;
export declare function stopRequests(reply: unknown): string[];
export declare const MILESTONE_BRANCH: RegExp;
export declare function isMilestoneBranch(value: unknown): value is string;

export type RunnerClient = {
  post(path: string, body: unknown): Promise<Record<string, unknown>>;
  claim(input: { mode: string; repos: string[]; paused?: boolean; slots?: number; held?: string[] }): Promise<Record<string, unknown>>;
  ping(input?: { paused?: boolean; held?: string[] }): Promise<Record<string, unknown>>;
  appRelease(): Promise<Record<string, unknown>>;
  unpair(): Promise<Record<string, unknown>>;
  event(input: { runId: string; type: string; summary: string }): Promise<Record<string, unknown>>;
  writeTasks(input: { runId: string; tasks: Array<{ title: string; detail?: string }> }): Promise<Record<string, unknown>>;
  completeTask(input: {
    runId: string;
    status: CompleteStatus;
    commitSha?: string;
    reason?: string;
    prUrl?: string;
    /** Figma frame links from a finished design task. */
    figmaFrameUrls?: string[];
    cause?: RunCause;
    output?: string;
  }): Promise<Record<string, unknown>>;
  failPlanning(input: { runId: string; reason: string }): Promise<Record<string, unknown>>;
  /** Ends a design check that could not run. No result is recorded. */
  failDesignCheck(input: { runId: string; reason: string }): Promise<Record<string, unknown>>;
  release(input: { runId: string; reason?: string; until?: number }): Promise<Record<string, unknown>>;
  reportBuild(body: Record<string, unknown>): Promise<Record<string, unknown>>;
};

export declare function runnerClient(input: {
  url: string;
  token: string;
  runnerId: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): RunnerClient;
