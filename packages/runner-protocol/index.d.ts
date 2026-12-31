export declare const RUNNER_PATHS: Readonly<{
  claim: '/agent/claim';
  events: '/agent/events';
  tasks: '/agent/tasks';
  complete: '/agent/complete';
  release: '/agent/release';
  build: '/agent/build';
  ping: '/agent/ping';
  unpair: '/agent/unpair';
  branchCleanup: '/agent/branch-cleanup';
  grillRound: '/agent/grill-round';
  localPreview: '/agent/local-preview';
  runnerSetup: '/agent/runner-setup';
  report: '/agent/report';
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
export declare const RUN_USAGE_PROTOCOL: number;
export declare const GRILLING_PROTOCOL: number;
export declare const LOCAL_PREVIEW_PROTOCOL: number;
export declare const USAGE_LIMITS_PROTOCOL: number;
export declare const RUNNER_SETUP_PROTOCOL: number;
export declare const JOB_QUEUE_PROTOCOL: number;
export declare const RUNNER_SETUP_STATUSES: readonly ['ready', 'missing', 'refused'];
export declare const RUNNER_SETUP_PROBLEMS: readonly ['recipe', 'secrets', 'refused'];
export declare const RUNNER_SETUP_DESIGN_CHECKS: readonly ['local', 'url', 'branch-preview', 'none'];
export declare const SETUP_RECIPE_PATH: '.warehaus/runner.json';
export declare const RUNNER_SETUP_ERROR_MAX: number;
export declare const RUNNER_SETUP_PATH_MAX: number;
export declare const RUNNER_SETUP_KEYS_MAX: number;
export type RunnerSetupDesignCheck = (typeof RUNNER_SETUP_DESIGN_CHECKS)[number];
/** The setup check for one claimed run's repository (protocol 10). Key names only, never values. */
export type RunnerSetupReport =
  | { runId: string; repo: string; status: 'ready'; preview: boolean; designCheck: RunnerSetupDesignCheck; secretsPath?: string }
  | {
      runId: string;
      repo: string;
      status: 'missing' | 'refused';
      problem: 'recipe' | 'secrets' | 'refused';
      error?: string;
      missing?: string[];
      secretsPath?: string;
    };
export declare function runnerSetupReport(input: unknown): { ok: true; report: RunnerSetupReport } | { ok: false; error: string };
export declare function setupCheckFrom(read: unknown, context?: { runId?: string; repo?: string; secretsPath?: string }): Record<string, unknown>;
export declare const USAGE_TOOLS: readonly ['claude', 'cursor'];
export declare const USAGE_WINDOWS: readonly ['five_hour', 'seven_day'];
export declare const USAGE_REASON_MAX: number;
export type UsageTool = (typeof USAGE_TOOLS)[number];
export type UsageWindow = (typeof USAGE_WINDOWS)[number];
/** One plan limit: percent used (0-100) and when it resets, epoch ms or null. */
export type UsageLimit = { window: UsageWindow; usedPercent: number; resetsAt: number | null };
/** One tool's usage: its limits, or unavailable with why. */
export type UsageToolReport = { limits: UsageLimit[] } | { unavailable: true; reason?: string };
/** The usage a runner reports on a ping (protocol 9). */
export type UsageLimitsReport = { claude: UsageToolReport; cursor: UsageToolReport };
export declare function usageLimitsReport(value: unknown): UsageLimitsReport | null;
export declare const RUN_USAGE_COUNTS: readonly [
  'inputTokens',
  'outputTokens',
  'cacheReadInputTokens',
  'cacheCreationInputTokens',
  'costUsd',
  'durationMs',
  'numTurns',
];
/** Model, tokens, cost and time of one Claude run, as Claude reported them. */
export type RunUsage = {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  costUsd?: number;
  durationMs?: number;
  numTurns?: number;
};
/** What a run reports about its agent (protocol 7). */
export type RunAgent = { model?: string; effort?: string; usage?: RunUsage };
export declare function runAgent(input: unknown): RunAgent | null;
export declare const RUNNER_PROTOCOL_HEADER: 'x-runner-protocol';
export declare const RUN_KINDS: readonly ['planning', 'task', 'build', 'design_check', 'grilling', 'deploy_resolve'];
export type RunKind = (typeof RUN_KINDS)[number];
export declare const DESIGN_CHECK_KIND: 'design_check';
export declare const GRILLING_KIND: 'grilling';
export declare const DEPLOY_RESOLVE_KIND: 'deploy_resolve';
/** Milestone form AI assist from a protocol 11 claim. Not a run kind: no slot, no checkout. */
export declare const ASSIST_KIND: 'assist';
/**
 * Where a run's result goes: the run id, and the queue job and attempt when a
 * protocol 11 claim named them. Spread it into a client result method.
 */
export type JobRef = { runId: string; jobId?: string; attempt?: number };
export declare function jobRef(work: { runId: string; jobId?: unknown; attempt?: unknown }): JobRef;
/** A report outcome for an assist job from runAssist's `{ text }` or `{ error }`. */
export type AssistOutcome = { status: 'answered'; text: string } | { status: 'failed'; error: string };
export declare function assistOutcome(result: { text?: unknown; error?: unknown } | null | undefined): AssistOutcome;
export declare const DEPLOY_DIAGNOSIS_CATEGORIES: readonly ['transient', 'operator', 'code_fix'];
export type DeployDiagnosisCategory = (typeof DEPLOY_DIAGNOSIS_CATEGORIES)[number];
export declare const DEPLOY_DIAGNOSIS_SUMMARY_MAX: number;
export declare const DEPLOY_DIAGNOSIS_ACTION_MAX: number;
export declare const DEPLOY_DIAGNOSIS_PLAN_MAX: number;
export declare const DEPLOY_DIAGNOSIS_FILES_MAX: number;
export declare const DEPLOY_DIAGNOSIS_FILE_MAX: number;
export declare const DEPLOY_DIAGNOSIS_STEPS_MAX: number;
export declare const DEPLOY_DIAGNOSIS_STEP_MAX: number;
/** Why a deploy failed and what Peter does next. */
export type DeployDiagnosis = {
  category: DeployDiagnosisCategory;
  summary: string;
  nextAction: string;
  /** On a `code_fix`: what the fix changes, line breaks kept. */
  plan?: string;
  /** On a `code_fix`: repository-relative paths it expects to change. */
  expectedFiles?: string[];
  /** On an `operator`: the steps Peter takes by hand, unnumbered. */
  manualSteps?: string[];
};
export declare function deployDiagnosis(input: unknown): { ok: true; diagnosis: DeployDiagnosis } | { ok: false; error: string };
/** One question in a grilling round. `recommended` is worded so that yes accepts it. */
export type GrillQuestion = { id: string; title: string; question: string; choices?: string[]; recommended: string };
/** What a grilling turn saves: the brief on a milestone, or brief fields, terms and decisions on a project. */
export type GrillSaves = {
  brief?: string | { goal?: string; audience?: string; outOfScope?: string; doneWhen?: string };
  terms?: Array<{ term: string; definition: string }>;
  decisions?: Array<{ title: string; body?: string }>;
};
export declare function isRunKind(value: unknown): value is RunKind;
export type DesignCheckFrame = {
  id: '1440-dark' | '1440-light' | '390-dark' | '390-light';
  width: 1440 | 390;
  theme: 'dark' | 'light';
  label: string;
};
export declare const DESIGN_CHECK_FRAMES: readonly DesignCheckFrame[];
export declare const DESIGN_CHECK_RESULTS: readonly ['pass', 'fail'];
export type DesignCheckResult = (typeof DESIGN_CHECK_RESULTS)[number];
export declare const DESIGN_CHECK_MAX_SCREENS: 6;
export declare const DESIGN_CHECK_MAX_FINDINGS: 20;
export declare const DESIGN_CHECK_FINDING_MAX: 200;
export declare const DESIGN_CHECK_TASK_NUMBER_MAX: 999;
export declare const DESIGN_CHECK_SCREEN: RegExp;
export declare const DESIGN_CHECK_SCREENSHOT_MAX_BYTES: number;
export declare const DESIGN_CHECK_SCREENSHOT_PATH: '/agent/design-check/screenshot';
export type DesignCheckScreen = { screen: string; path?: string; figma?: string };
/** `task` is the number of the milestone task the finding revises, when the check could tell. */
export type DesignCheckFinding = { frame: DesignCheckFrame['id']; screen: string; text: string; task?: number };
export type DesignCheckScreenshot = { screen: string; frame: DesignCheckFrame['id']; storageId?: string };
export type DesignCheckReport = {
  result: DesignCheckResult;
  commit?: string;
  screens: DesignCheckScreen[];
  findings: DesignCheckFinding[];
  screenshots: DesignCheckScreenshot[];
};
/** Checks and tidies a design check report. The runner calls it before sending, the Portal before storing. */
export declare function designCheckReport(input: unknown): { ok: true; report: DesignCheckReport } | { ok: false; error: string };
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
export type BranchCleanupRequest = { milestoneId: string; repo: string; branch: string; mergedAt: number };
export declare function cleanupRequests(reply: unknown): BranchCleanupRequest[];
export declare const MILESTONE_BRANCH: RegExp;
export declare const APP_UPDATE_PHASES: readonly ['up-to-date', 'downloading', 'ready', 'installing', 'failed', 'not-writable'];
export type AppUpdatePhaseName = (typeof APP_UPDATE_PHASES)[number];
/** Where the Mac app's self-update stands. `version` on downloading, ready and installing; `reason` on failed. */
export type AppUpdatePhase = { phase: AppUpdatePhaseName; version?: string; reason?: string };
export declare const APP_UPDATE_REASON_MAX: number;
export declare function appUpdatePhase(value: unknown): AppUpdatePhase | null;
export declare function isMilestoneBranch(value: unknown): value is string;

export type RunnerClient = {
  post(path: string, body: unknown): Promise<Record<string, unknown>>;
  claim(input: {
    mode: string;
    repos: string[];
    paused?: boolean;
    slots?: number;
    held?: string[];
    /** This runner can work a grilling turn. Without it none is handed out. */
    grilling?: boolean;
    /** This runner can diagnose a failed deploy. Without it none is handed out. */
    deployResolve?: boolean;
    /** This runner takes milestone form assist jobs. Absent means "not saying". */
    assist?: boolean;
  }): Promise<Record<string, unknown>>;
  ping(input?: { paused?: boolean; held?: string[]; appVersion?: string; appUpdate?: AppUpdatePhase | null; assist?: boolean; usage?: unknown }): Promise<Record<string, unknown>>;
  appRelease(): Promise<Record<string, unknown>>;
  unpair(): Promise<Record<string, unknown>>;
  /** Protocol 10: the setup check for a claimed run's repository. Throws when it is not well formed. */
  runnerSetup(input: unknown): Promise<Record<string, unknown>>;
  event(input: { runId: string; type: string; summary: string }): Promise<Record<string, unknown>>;
  /** Protocol 11: one result for any job, with the job id and attempt the claim named. */
  report(input: { jobId: string; attempt: number; outcome: { status: string } & Record<string, unknown>; agent?: RunAgent }): Promise<Record<string, unknown>>;
  writeTasks(input: JobRef & { tasks: Array<{ title: string; detail?: string; kind?: 'design' | 'build'; step?: 'system' | 'screens' }>; agent?: RunAgent }): Promise<Record<string, unknown>>;
  completeTask(input: JobRef & {
    status: CompleteStatus;
    commitSha?: string;
    reason?: string;
    prUrl?: string;
    /** Figma frame links from a finished design task. */
    figmaFrameUrls?: string[];
    /** The same links with the section and page names from the design task's done note. */
    figmaLinks?: Array<{ url: string; name?: string; page?: string }>;
    /** What a Design system task did to the library. */
    library?: { changed: boolean; parts: Array<{ name: string; layer: string; change: 'new' | 'changed' | 'breaking'; note: string; affects?: string[] }> };
    cause?: RunCause;
    output?: string;
    agent?: RunAgent;
  }): Promise<Record<string, unknown>>;
  failPlanning(input: JobRef & { reason: string; agent?: RunAgent }): Promise<Record<string, unknown>>;
  /** Ends a design check that could not run. No result is recorded. */
  failDesignCheck(input: JobRef & { reason: string; agent?: RunAgent }): Promise<Record<string, unknown>>;
  /** Sends one screenshot of a design check as the raw PNG. The answer carries its `storageId`. */
  uploadDesignCheckScreenshot(input: {
    runId: string;
    screen: string;
    frame: DesignCheckFrame['id'];
    bytes: Uint8Array;
  }): Promise<Record<string, unknown>>;
  /** Ends a design check that ran, with its result. Throws when the report is not well formed. */
  reportDesignCheck(input: JobRef & { agent?: RunAgent } & DesignCheckReport): Promise<Record<string, unknown>>;
  /** A grilling turn's result: the next round of questions, or done with the summary. Saves can come with either. */
  reportGrillRound(
    input:
      | (JobRef & { questions: GrillQuestion[]; done?: false; saves?: GrillSaves; agent?: RunAgent })
      | (JobRef & { done: true; summary: string; saves?: GrillSaves; agent?: RunAgent }),
  ): Promise<Record<string, unknown>>;
  /** Ends a grilling turn that could not finish. The session is failed with the reason. */
  failGrilling(input: JobRef & { reason: string; agent?: RunAgent }): Promise<Record<string, unknown>>;
  /** Ends a deploy diagnosis with its result. Throws when it is not well formed. */
  reportDeployDiagnosis(input: JobRef & { agent?: RunAgent } & DeployDiagnosis): Promise<Record<string, unknown>>;
  /** Ends a deploy diagnosis that could not be made. */
  failDeployResolve(input: JobRef & { reason: string; agent?: RunAgent }): Promise<Record<string, unknown>>;
  release(input: JobRef & { reason?: string; until?: number; agent?: RunAgent }): Promise<Record<string, unknown>>;
  /** A Cursor build step. On the report route the step's `status` is the outcome's. */
  reportBuild(body: JobRef & { status: string } & Record<string, unknown>): Promise<Record<string, unknown>>;
  branchCleanup(input: { milestoneId: string; status: 'cleaned' | 'kept'; removed?: boolean; reason?: string }): Promise<Record<string, unknown>>;
};

export declare function runnerClient(input: {
  url: string;
  token: string;
  runnerId: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): RunnerClient;

export declare const CURSOR_KEY_MISSING: 'No Cursor key on';
export declare const CURSOR_KEY_REJECTED: 'Cursor rejected the key on';
/** The blocked reason for a Cursor build this Mac's key stopped. Names the runner, never the key. */
export declare function cursorKeyBlockReason(problem: 'missing' | 'rejected', runnerId: string): string;
/** True for a reason from `cursorKeyBlockReason`. */
export declare function isCursorKeyBlock(reason: unknown): boolean;
