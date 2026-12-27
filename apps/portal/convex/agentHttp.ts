/**
 * Runner HTTP routes. The runner on a staff Mac calls these with its secret
 * as the bearer token and its id in `X-Runner-Id`. Only a registered runner
 * is let in: its secret is checked against the stored hash (ADR-0005).
 *
 *   POST /agent/claim     next planning job, design check (protocol 6), task, or Cursor build
 *   POST /agent/events    one short line for the run feed
 *   POST /agent/tasks     the task list from a planning run
 *   POST /agent/complete  end a task run, a planning run that failed, a design check (its result, or that it could not run),
 *                         a grilling turn that could not finish (`kind: 'grilling'`), or the diagnosis of a
 *                         failed deploy (`kind: 'deploy_resolve'`: category, summary and nextAction, or a reason)
 *   POST /agent/grill-round  a grilling turn's result: the next round of questions, or done with its summary, with any saves
 *   POST /agent/design-check/screenshot  one screenshot of a running design check, as the raw PNG (protocol 6)
 *   POST /agent/release   hand a task, planning, design check or grilling run back untouched (Claude hit its usage limit)
 *   POST /agent/build     progress from the one Cursor agent on a milestone
 *   POST /agent/ping      the runner saying it is alive, with the runs it holds (protocol 4). Hands out nothing.
 *                         Its answer, and a claim's, names held runs staff stopped (protocol 5)
 *                         Both answers also list merged milestone branches the runner still has to remove (`cleanup`)
 *   POST /agent/branch-cleanup  the runner's word on one of those: cleaned, or kept with why
 *   POST /agent/local-preview   protocol 8: one milestone's local preview state (starting, live, stopped, failed, none),
 *                         its port and reason, sent only when it changes. Claim and ping answers list the
 *                         `previews` the runner hosts
 *   POST /agent/app-release  the latest runner app build, for the app to update itself between runs
 *   POST /agent/unpair    a registered runner revoking itself (Remove this runner in the Mac app)
 *   POST /agent/assist-claim   the oldest queued milestone form assist job for a project the runner serves, or none.
 *                              Polled apart from /agent/claim, so assist never waits behind a build. A paused runner gets none
 *   POST /agent/assist-result  an assist job's answer: `text` from Claude Code, or `error` when it could not answer
 *   POST /agent/report    protocol 11 (ADR-0015 decision 9): any job's result, as its jobId and attempt from the
 *                         claim and an `outcome` its kind's handler maps (see _lib/jobReport.ts). A report for an
 *                         older attempt is answered `ignored` and writes nothing. Protocol 10 runners keep the
 *                         per-kind routes above for one release.
 *
 * Pairing takes no runner token:
 *
 *   POST /agent/pair/start  the CLI sends hashes of its secret and poll key, gets a code
 *   POST /agent/pair/poll   the CLI asks whether staff confirmed the code. A read only
 *
 * Each call is rate limited per runner. Claim and complete are idempotent on
 * the run: a retry returns the same run or the stored outcome.
 */

import {
  DEPLOY_RESOLVE_KIND,
  DESIGN_CHECK_FRAMES,
  DESIGN_CHECK_KIND,
  DESIGN_CHECK_SCREEN,
  DESIGN_CHECK_SCREENSHOT_MAX_BYTES,
  DESIGN_CHECK_SCREENSHOT_PATH,
  GRILLING_KIND,
  LOCAL_PREVIEW_PROTOCOL,
  RUNNER_APP_RELEASE_PATH,
  RUNNER_PAIR_PATHS,
  RUNNER_PATHS,
  RUNNER_PROTOCOL_HEADER,
  USAGE_LIMITS_PROTOCOL,
  appUpdatePhase,
  usageLimitsReport,
} from '@warehaus/runner-protocol';
import { internal } from './_generated/api';
import { httpAction, type ActionCtx } from './_generated/server';
import { heldRunIds, RUNNER_ID_INVALID, RUNNER_ID_PATTERN, RUNNER_UNAUTHORIZED, runnerRepos, runnerSlots } from './_lib/agentRun';
import {
  PAIRING_BAD_REQUEST,
  pairingCodeFrom,
  RUNNER_PAUSED,
  runnerOutOfDate,
  runnerProtocolVersion,
  RUNNER_OUT_OF_DATE,
} from './_lib/runnerRegistry';
import { sha256Hex } from './_lib/tokenCrypto';
import { SIGN_OF_LIFE_PROTOCOL } from './_lib/buildRun';
import { runnerTakesDesignChecks } from './_lib/designCheckRun';
import { DESIGN_CHECK_SCREENSHOT_INVALID } from './_lib/designCheckStore';
import { REPORT_JOB_INVALID, REPORT_OLD_ATTEMPT, REPORT_OUTCOME_INVALID, jobReportRoute, reportJob } from './_lib/jobReport';

export const AGENT_ROUTES = [
  '/agent/claim',
  '/agent/events',
  '/agent/tasks',
  '/agent/complete',
  '/agent/release',
  '/agent/build',
  '/agent/ping',
  '/agent/unpair',
  DESIGN_CHECK_SCREENSHOT_PATH,
  RUNNER_PATHS.branchCleanup,
  RUNNER_PATHS.grillRound,
  RUNNER_PATHS.assistClaim,
  RUNNER_PATHS.assistResult,
  RUNNER_PATHS.localPreview,
  RUNNER_PATHS.runnerSetup,
  RUNNER_PATHS.report,
  RUNNER_APP_RELEASE_PATH,
] as const;
export const AGENT_PAIR_ROUTES = [RUNNER_PAIR_PATHS.start, RUNNER_PAIR_PATHS.poll] as const;

const BODY_LIMIT = 60_000;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function field(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

async function readBody(request: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const raw = await request.text();
  if (raw.length > BODY_LIMIT) return { ok: false, response: json({ error: 'Request is too large' }, 400) };
  if (!raw.trim()) return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: json({ error: 'Request body must be a JSON object' }, 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: json({ error: 'Request body must be a JSON object' }, 400) };
  }
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * One screenshot of a running design check. Checked before it is stored: a
 * known screen name and frame, a PNG, and no larger than the runner's own
 * limit. The file is deleted again when the run does not take it.
 */
async function designCheckScreenshot(ctx: ActionCtx, request: Request, runnerId: string): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const runId = (query.get('runId') ?? '').trim();
  const screen = query.get('screen') ?? '';
  const frame = query.get('frame') ?? '';
  if (!runId || !DESIGN_CHECK_SCREEN.test(screen) || !DESIGN_CHECK_FRAMES.some((known) => known.id === frame)) {
    return json({ error: DESIGN_CHECK_SCREENSHOT_INVALID }, 400);
  }
  if (Number(request.headers.get('content-length') ?? 0) > DESIGN_CHECK_SCREENSHOT_MAX_BYTES) {
    return json({ error: 'The screenshot is too large' }, 413);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > DESIGN_CHECK_SCREENSHOT_MAX_BYTES) return json({ error: 'The screenshot is too large' }, 413);
  if (!PNG_MAGIC.every((byte, index) => bytes[index] === byte)) return json({ error: 'A screenshot is a PNG' }, 400);
  const storageId = await ctx.storage.store(new Blob([bytes], { type: 'image/png' }));
  const result = await ctx.runMutation(internal.agent.saveDesignCheckScreenshot, { runnerId, runId, screen, frame, storageId });
  if (!result.ok) {
    await ctx.storage.delete(storageId);
    return json({ error: result.error }, result.status);
  }
  return json({ ok: true, storageId }, 200);
}

/** `1.4` or `1.4.2` from the ping body, or null for anything else. */
export function runnerAppVersion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const version = value.trim();
  return /^\d{1,3}\.\d{1,3}(?:\.\d{1,4})?$/.test(version) ? version : null;
}

export const agentHttp = httpAction(async (ctx, request) => {
  const runnerId = (request.headers.get('x-runner-id') ?? '').trim().toLowerCase();
  if (!RUNNER_ID_PATTERN.test(runnerId)) return json({ error: RUNNER_ID_INVALID }, 400);
  const bearer = /^Bearer\s+(\S+)\s*$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!bearer) return json({ error: RUNNER_UNAUTHORIZED }, 401);
  const protocolVersion = runnerProtocolVersion(request.headers.get(RUNNER_PROTOCOL_HEADER));

  const path = new URL(request.url).pathname;
  // A screenshot is the raw PNG, not JSON: its body is read after the runner is let in.
  const read = path === DESIGN_CHECK_SCREENSHOT_PATH ? { ok: true as const, body: {} } : await readBody(request);
  if (!read.ok) return read.response;
  const body: Record<string, unknown> = read.body;

  // The runner app sends `paused` on every call; an older runner sends nothing.
  const paused = typeof body.paused === 'boolean' ? body.paused : undefined;
  // Protocol 4: claims and pings list the runs the runner holds, and each gets a sign of life.
  const signsOfLife = protocolVersion >= SIGN_OF_LIFE_PROTOCOL;
  const held = signsOfLife && Array.isArray(body.held) ? heldRunIds(body.held) : [];
  // The Mac app version, on a ping only. An app from before automatic updates sends none.
  const appVersion = path === RUNNER_PATHS.ping ? runnerAppVersion(body.appVersion) : null;
  // A ping says whether the runner takes assist jobs; asking for one says it does. Stored only when it changes.
  // Where the Mac app's self-update stands, on a ping only, cleaned. Stored only when it changes.
  const appUpdate = path === RUNNER_PATHS.ping ? appUpdatePhase(body.appUpdate) : null;
  // Protocol 9: the plan limits used on the runner's Mac, on a ping only, cleaned. Stored at most once every 5 minutes, only when changed.
  const usage = path === RUNNER_PATHS.ping && protocolVersion >= USAGE_LIMITS_PROTOCOL ? usageLimitsReport(body.usage) : null;
  const assist = path === RUNNER_PATHS.assistClaim ? true : path === RUNNER_PATHS.ping && typeof body.assist === 'boolean' ? body.assist : undefined;
  // Protocol 8: claim and ping answers list the local previews this runner hosts.
  // A claim reads them after it is made, so a preview the claim starts is in the same answer.
  const localPreviews = protocolVersion >= LOCAL_PREVIEW_PROTOCOL;
  const wantsPreviews = localPreviews && path === RUNNER_PATHS.ping;
  const alive = await ctx.runMutation(internal.agent.touchRunner, {
    runnerId,
    tokenHash: await sha256Hex(bearer),
    protocolVersion,
    ...(paused !== undefined ? { paused } : {}),
    ...(held.length ? { alive: held } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(appUpdate ? { appUpdate } : {}),
    ...(usage ? { usage } : {}),
    ...(assist !== undefined ? { assist } : {}),
    ...(wantsPreviews ? { previews: true } : {}),
  });
  if (!alive.ok) return json({ error: alive.error }, alive.status);

  // The touch above is the whole heartbeat: at most one write a minute.
  // Protocol 5: runs staff stopped that this runner still holds. It ends each one and reports nothing further.
  const stop = 'stop' in alive && alive.stop?.length ? { stop: alive.stop } : {};
  // Merged milestone branches this runner still has to remove from its Mac.
  const cleanup = 'cleanup' in alive && alive.cleanup?.length ? { cleanup: alive.cleanup } : {};
  const previews = 'previews' in alive && alive.previews ? { previews: alive.previews } : {};
  if (path === '/agent/ping') return json({ ok: true, ...stop, ...cleanup, ...previews }, 200);
  if (path === RUNNER_PATHS.localPreview) {
    const result = await ctx.runMutation(internal.agent.localPreviewReport, {
      runnerId,
      milestoneId: field(body, 'milestoneId'),
      state: body.state ?? null,
      ...(body.port !== undefined ? { port: body.port } : {}),
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === RUNNER_PATHS.runnerSetup) {
    const result = await ctx.runMutation(internal.agent.runnerSetupReport, { runnerId, runId: field(body, 'runId'), body });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === RUNNER_PATHS.branchCleanup) {
    const result = await ctx.runMutation(internal.agent.branchCleanup, {
      runnerId,
      milestoneId: field(body, 'milestoneId'),
      status: field(body, 'status'),
      ...(body.removed === true ? { removed: true } : {}),
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/unpair') {
    // Only a registered runner, proven by its own secret, removes itself. A RUNNER_TOKENS runner has nothing to revoke.
    if (!alive.registered) return json({ error: RUNNER_UNAUTHORIZED }, 401);
    const result = await ctx.runMutation(internal.runners.unpairRunner, { runnerId });
    return result.ok ? json(result, 200) : json({ error: result.error }, 404);
  }
  if (path === RUNNER_APP_RELEASE_PATH) {
    const release = await ctx.runQuery(internal.runnerApp.latestForRunner, {});
    return json(release ?? { ok: true, release: null }, 200);
  }
  if (path === RUNNER_PATHS.assistClaim) {
    if (paused === true) return json({ ok: true, job: null }, 200);
    const result = await ctx.runMutation(internal.milestoneAssist.claimForRunner, {
      runnerId,
      repos: runnerRepos(body.repos),
      anyRepo: true,
    });
    return json(result, 200);
  }
  if (path === RUNNER_PATHS.assistResult) {
    const result = await ctx.runMutation(internal.milestoneAssist.resultFromRunner, {
      runnerId,
      jobId: field(body, 'jobId'),
      ...(body.text !== undefined ? { text: body.text } : {}),
      ...(body.error !== undefined ? { error: body.error } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/claim') {
    // A registered runner below the minimum protocol gets no work until it is updated.
    if (runnerOutOfDate(protocolVersion)) return json({ error: RUNNER_OUT_OF_DATE }, 426);
    // A paused runner app takes no new work. It still finishes the run it holds.
    if (paused === true) return json({ ok: true, resumed: false, kind: 'none', reason: RUNNER_PAUSED }, 200);
    const result = await ctx.runMutation(internal.agent.claimNext, {
      // Protocol 8: the runner hosts the local preview of a Building milestone it works.
      ...(localPreviews ? { localPreviews: true } : {}),
      runnerId,
      mode: field(body, 'mode') || undefined,
      // The project setting picks the agent. A tool on the request is ignored.
      repos: runnerRepos(body.repos),
      anyRepo: true,
      // Parallel runs (protocol 3). A runner that sends neither works one run at a time.
      ...(typeof body.slots === 'number' ? { slots: runnerSlots(body.slots) } : {}),
      ...(Array.isArray(body.held) ? { held: heldRunIds(body.held) } : {}),
      ...(signsOfLife ? { signsOfLife: true } : {}),
      // Protocol 6: a design check is a new kind of answer. An older runner would not know what to do with it.
      ...(runnerTakesDesignChecks(protocolVersion) ? { designChecks: true } : {}),
      // A grilling turn is a new kind of answer too. Only a runner that asks for it is handed one.
      ...(body.grilling === true ? { grilling: true } : {}),
      ...(body.deployResolve === true ? { deployResolve: true } : {}),
      ...(typeof body.assist === 'boolean' ? { assist: body.assist } : {}),
      // Protocol 11 (ADR-0015): the claim reads the runner job queue, and the runner may name the agents it drives.
      protocolVersion,
      ...(Array.isArray(body.agents) ? { agents: body.agents.filter((agent): agent is string => typeof agent === 'string').slice(0, 4) } : {}),
    });
    const hosted = localPreviews ? { previews: await ctx.runQuery(internal.agent.hostedLocalPreviews, { runnerId }) } : {};
    return json({ ...result, ...stop, ...cleanup, ...hosted }, 200);
  }
  if (path === '/agent/events') {
    const result = await ctx.runMutation(internal.agent.recordEvent, {
      runnerId,
      runId: field(body, 'runId'),
      type: field(body, 'type') || undefined,
      summary: body.summary ?? '',
      ...(body.payload !== undefined ? { payload: body.payload } : {}),
      key: field(body, 'key') || undefined,
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/tasks') {
    const result = await ctx.runMutation(internal.agent.writePlannedTasks, {
      runnerId,
      runId: field(body, 'runId'),
      tasks: body.tasks ?? null,
      ...(body.agent !== undefined ? { agent: body.agent } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === DESIGN_CHECK_SCREENSHOT_PATH) return designCheckScreenshot(ctx, request, runnerId);
  if (path === RUNNER_PATHS.grillRound) {
    const result = await ctx.runMutation(internal.agent.reportGrillRound, {
      runnerId,
      runId: field(body, 'runId'),
      // Checked and cut down by readGrillReport before anything is written.
      ...(body.questions !== undefined ? { questions: body.questions } : {}),
      ...(body.done !== undefined ? { done: body.done } : {}),
      ...(body.summary !== undefined ? { summary: body.summary } : {}),
      ...(body.saves !== undefined ? { saves: body.saves } : {}),
      ...(body.agent !== undefined ? { agent: body.agent } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/complete') {
    if (body.kind === 'planning') {
      const result = await ctx.runMutation(internal.agent.failPlanning, {
        runnerId,
        runId: field(body, 'runId'),
        ...(body.reason !== undefined ? { reason: body.reason } : {}),
        ...(body.agent !== undefined ? { agent: body.agent } : {}),
      });
      return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
    }
    if (body.kind === GRILLING_KIND) {
      const result = await ctx.runMutation(internal.agent.failGrilling, {
        runnerId,
        runId: field(body, 'runId'),
        ...(body.reason !== undefined ? { reason: body.reason } : {}),
        ...(body.agent !== undefined ? { agent: body.agent } : {}),
      });
      return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
    }
    if (body.kind === DEPLOY_RESOLVE_KIND) {
      const result = await ctx.runMutation(internal.agent.reportDeployResolve, {
        runnerId,
        runId: field(body, 'runId'),
        // With a category it is the diagnosis, checked by deployDiagnosis. Without one, why there is none.
        ...(body.category !== undefined
          ? {
              diagnosis: {
                category: body.category,
                summary: body.summary,
                nextAction: body.nextAction,
                ...(body.plan !== undefined ? { plan: body.plan } : {}),
                ...(body.expectedFiles !== undefined ? { expectedFiles: body.expectedFiles } : {}),
                ...(body.manualSteps !== undefined ? { manualSteps: body.manualSteps } : {}),
              },
            }
          : body.reason !== undefined
            ? { reason: body.reason }
            : {}),
        ...(body.agent !== undefined ? { agent: body.agent } : {}),
      });
      return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
    }
    if (body.kind === DESIGN_CHECK_KIND && body.result !== undefined) {
      // The check ran: pass or fail, with its screens, findings and screenshots.
      const result = await ctx.runMutation(internal.agent.reportDesignCheck, {
        runnerId,
        runId: field(body, 'runId'),
        // Checked and cut down to the report's own fields by designCheckReport.
        report: body,
        // Protocol 7: the model, effort and usage of the check. Written as the run closes.
        ...(body.agent !== undefined ? { agent: body.agent } : {}),
      });
      return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
    }
    if (body.kind === DESIGN_CHECK_KIND) {
      const result = await ctx.runMutation(internal.agent.failDesignCheck, {
        runnerId,
        runId: field(body, 'runId'),
        ...(body.reason !== undefined ? { reason: body.reason } : {}),
        ...(body.agent !== undefined ? { agent: body.agent } : {}),
      });
      return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
    }
    const result = await ctx.runMutation(internal.agent.completeTask, {
      runnerId,
      runId: field(body, 'runId'),
      status: body.status ?? '',
      ...(body.commitSha !== undefined ? { commitSha: body.commitSha } : {}),
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
      ...(body.prUrl !== undefined ? { prUrl: body.prUrl } : {}),
      ...(body.figmaFrameUrls !== undefined ? { figmaFrameUrls: body.figmaFrameUrls } : {}),
      ...(body.cause !== undefined ? { cause: body.cause } : {}),
      ...(body.output !== undefined ? { output: body.output } : {}),
      ...(body.agent !== undefined ? { agent: body.agent } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/release') {
    const result = await ctx.runMutation(internal.agent.releaseRun, {
      runnerId,
      runId: field(body, 'runId'),
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
      ...(body.agent !== undefined ? { agent: body.agent } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === '/agent/build') {
    const result = await ctx.runMutation(internal.agent.reportBuild, {
      runnerId,
      runId: field(body, 'runId'),
      status: field(body, 'status'),
      ...(body.agentId !== undefined ? { agentId: field(body, 'agentId') } : {}),
      ...(body.agentUrl !== undefined ? { agentUrl: field(body, 'agentUrl') } : {}),
      ...(body.tasks !== undefined ? { tasks: body.tasks } : {}),
      ...(body.prUrl !== undefined ? { prUrl: body.prUrl } : {}),
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });
    return result.ok ? json(result, 200) : json({ error: result.error }, result.status);
  }
  if (path === RUNNER_PATHS.report) return jobReport(ctx, runnerId, body);
  return json({ error: 'Not found' }, 404);
});

/**
 * The one report route (ADR-0015 decision 9). The job's kind picks the
 * handler, which checks the runner and the attempt in the same transaction
 * as its writes. A report for an older attempt is answered `ignored`.
 */
async function jobReport(ctx: ActionCtx, runnerId: string, body: Record<string, unknown>): Promise<Response> {
  const job = reportJob(body);
  if (!job) return json({ error: REPORT_JOB_INVALID }, 400);
  const target = await ctx.runQuery(internal.agent.reportJobKind, { jobId: job.jobId });
  if (!target.ok) return json({ error: target.error }, target.status);
  const route = jobReportRoute(target.kind, body.outcome, body.agent);
  if (!route) return json({ error: REPORT_OUTCOME_INVALID }, 400);
  const base = { runnerId, runId: job.jobId, attempt: job.attempt };
  // Each handler takes its own fields: they are cut down and checked there, as on the per-kind routes.
  const f = route.fields as Record<string, never>;
  let result: { ok: true } | { ok: false; status: number; error: string };
  switch (route.handler) {
    case 'completeTask':
      result = await ctx.runMutation(internal.agent.completeTask, { ...base, status: '', ...f });
      break;
    case 'reportBuild':
      result = await ctx.runMutation(internal.agent.reportBuild, { ...base, status: '', ...f });
      break;
    case 'writePlannedTasks':
      result = await ctx.runMutation(internal.agent.writePlannedTasks, { ...base, tasks: null, ...f });
      break;
    case 'failPlanning':
      result = await ctx.runMutation(internal.agent.failPlanning, { ...base, ...f });
      break;
    case 'reportDesignCheck':
      result = await ctx.runMutation(internal.agent.reportDesignCheck, { ...base, report: null, ...f });
      break;
    case 'failDesignCheck':
      result = await ctx.runMutation(internal.agent.failDesignCheck, { ...base, ...f });
      break;
    case 'reportGrillRound':
      result = await ctx.runMutation(internal.agent.reportGrillRound, { ...base, ...f });
      break;
    case 'failGrilling':
      result = await ctx.runMutation(internal.agent.failGrilling, { ...base, ...f });
      break;
    case 'reportDeployResolve':
      result = await ctx.runMutation(internal.agent.reportDeployResolve, { ...base, ...f });
      break;
    case 'releaseRun':
      result = await ctx.runMutation(internal.agent.releaseRun, { ...base, ...f });
      break;
    case 'assistReport':
      result = await ctx.runMutation(internal.milestoneAssist.assistReport, { ...base, ...f });
      break;
  }
  if (result.ok) return json(result, 200);
  if (result.error === REPORT_OLD_ATTEMPT) return json({ ok: true, ignored: true }, 200);
  return json({ error: result.error }, result.status);
}

/** Random bytes for a pairing code. Mutations have no real randomness, so the code is made here. */
function newCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return pairingCodeFrom(bytes);
}

/**
 * Pairing routes for `npm run runner -- setup`. No runner token: the CLI has
 * none yet. Start sends only hashes; poll is a read, so waiting writes nothing.
 */
export const agentPairHttp = httpAction(async (ctx, request) => {
  const read = await readBody(request);
  if (!read.ok) return read.response;
  const body = read.body;
  const path = new URL(request.url).pathname;
  if (path === RUNNER_PAIR_PATHS.start) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await ctx.runMutation(internal.runners.startPairing, {
        code: newCode(),
        proposedRunnerId: field(body, 'proposedRunnerId'),
        tokenHash: field(body, 'tokenHash'),
        pollKeyHash: field(body, 'pollKeyHash'),
      });
      if (result.ok) return json(result, 200);
      if (result.error !== 'retry') return json({ error: result.error }, result.status);
    }
    return json({ error: 'Could not make a pairing code. Try again.' }, 503);
  }
  if (path === RUNNER_PAIR_PATHS.poll) {
    const code = field(body, 'code');
    const pollKey = field(body, 'pollKey');
    if (!code || pollKey.length < 32) return json({ error: PAIRING_BAD_REQUEST }, 400);
    const result = await ctx.runQuery(internal.runners.pairingStatus, { code, pollKeyHash: await sha256Hex(pollKey) });
    return json(result, 200);
  }
  return json({ error: 'Not found' }, 404);
});
