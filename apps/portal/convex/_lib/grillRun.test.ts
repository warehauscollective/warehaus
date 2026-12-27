/**
 * Grilling turns on the runner: a queued grilling session is handed to a
 * runner that asks for grilling, the runner reports a round of questions or
 * done with its summary, and staff answer in between. Through the real
 * handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { claimNext, failGrilling, releaseRun, releaseStuckRuns, reportGrillRound } from '../agent';
import { answer, cancel, finish, forTarget, nextRound, start, transcriptForTarget } from '../grillSessions';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import { GRILL_MILESTONE_SAVES, GRILL_NOT_A_GRILL, GRILL_QUESTIONS_INVALID, readGrillReport } from './grillRun';
import { SESSION_FINISHING, SESSION_NOT_RUNNING } from './grillSession';
import { GRILLING_INSTRUCTIONS } from './grillingInstructions';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject } from './seedRows.testkit';

const RUNNER = 'peteroqs-laptop-prod';
const REPO = 'warehauscollective/warehaus';

type Row = Record<string, unknown> & { _id: string };
type Session = {
  id: string;
  target: string;
  project: { id: string; name: string; repo: string | null };
  milestone: { id: string; name: string; objective: string; goals: string[]; brief: string | null } | null;
  round: number;
  history: string;
  finish: boolean;
  instructions: string;
};
type Claim = { ok: boolean; kind: string; resumed: boolean; runId?: string; driver?: string; session?: Session; context?: { kind: string } };
type Outcome = { ok: boolean; duplicate?: boolean; status?: number | string; error?: string; saved?: Record<string, unknown> };

const rowOf = (t: MemoryCtx, id: string) => t.row(id) as Row;
const events = (t: MemoryCtx) => (t.rows('agentEvents') as Row[]).map((row) => String(row.summary));
const claim = (t: MemoryCtx, extra: Record<string, unknown> = {}) =>
  t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true, designChecks: true, grilling: true, ...extra });
const report = (t: MemoryCtx, runId: string, body: Record<string, unknown>) =>
  t.call<Outcome>(reportGrillRound, { runnerId: RUNNER, runId, ...body });

const question = (id: string) => ({ id, title: `Title ${id}`, question: `Question ${id}?`, recommended: `Answer ${id}` });

function world() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Better grilling',
    status: 'Planning',
    objective: 'Grill in the app',
    goals: ['Answer questions in a modal'],
  });
  return { t, orgId, projectId, milestoneId };
}

async function startOn(t: MemoryCtx, target: { milestoneId: string } | { projectId: string }) {
  const started = await t.call<{ sessionId: string }>(start, target, { as: 'staff' });
  return started.sessionId;
}

describe('a claim records whether the runner can grill', () => {
  it('stores the grilling flag on the runner row, and clears it for a runner that stops sending it', async () => {
    const { t } = world();
    const runnerRow = t.seed('agentRunners', { runnerId: RUNNER, windowStart: 0, count: 0, lastSeenAt: Date.now(), protocolVersion: 7 });
    // An older runner app on the same protocol sends no grilling flag: nothing is written.
    await claim(t, { grilling: undefined });
    assert.equal(rowOf(t, runnerRow).grilling, undefined);
    await claim(t);
    assert.equal(rowOf(t, runnerRow).grilling, true);
    await claim(t, { grilling: undefined });
    assert.equal(rowOf(t, runnerRow).grilling, false);
  });

  it('leaves a runner with no row alone', async () => {
    const { t } = world();
    await claim(t);
    assert.equal(t.rows('agentRunners').length, 0);
  });
});

describe('claiming a grilling turn', () => {
  it('hands a queued milestone session to a runner that asks for grilling, with everything the turn needs', async () => {
    const { t, milestoneId, projectId } = world();
    const sessionId = await startOn(t, { milestoneId });
    t.reads.reset();
    const work = await claim(t);
    assert.equal(work.kind, 'grilling');
    assert.equal(work.driver, 'claude_code');
    assert.equal(work.resumed, false);
    const run = rowOf(t, work.runId!);
    assert.equal(run.kind, 'grilling');
    assert.equal(run.tool, 'claude_code');
    assert.equal(run.milestoneId, milestoneId);
    assert.equal(run.grillSessionId, sessionId);
    const session = rowOf(t, sessionId);
    assert.equal(session.status, 'running');
    assert.equal(session.runId, work.runId);
    const payload = work.session!;
    assert.equal(payload.id, sessionId);
    assert.equal(payload.target, 'milestone');
    assert.equal(payload.milestone?.name, 'Better grilling');
    assert.equal(payload.milestone?.objective, 'Grill in the app');
    assert.deepEqual(payload.milestone?.goals, ['Answer questions in a modal']);
    assert.equal(payload.project.id, projectId);
    assert.equal(payload.project.repo, REPO);
    // The project context rides only in the claim's Agent context (ADR-0016).
    assert.equal('context' in payload, false);
    assert.equal(work.context?.kind, 'grilling');
    assert.equal(payload.round, 1);
    assert.equal(payload.history, 'No rounds yet.');
    assert.equal(payload.instructions, GRILLING_INSTRUCTIONS);
    assert.ok(events(t).some((line) => line.startsWith('Grilling turn started · round 1')));
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('hands an older runner, which does not ask for grilling, nothing', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t, { grilling: undefined });
    assert.equal(work.kind, 'none');
    assert.equal(rowOf(t, sessionId).status, 'queued');
    // Only the queued job (ADR-0015) is there: no run started.
    assert.deepEqual(
      t.rows('agentRuns').map((row) => [row.kind, row.status, row.grillSessionId]),
      [['grilling', 'queued', sessionId]],
    );
  });

  it('hands nothing to a runner that does not serve the project', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t, { repos: ['someone/else'] });
    assert.equal(work.kind, 'none');
    assert.equal(rowOf(t, sessionId).status, 'queued');
  });

  it('hands a project session with no milestone, and writes no feed line', async () => {
    const { t, projectId } = world();
    const sessionId = await startOn(t, { projectId });
    const work = await claim(t);
    assert.equal(work.kind, 'grilling');
    assert.equal(work.session?.target, 'project');
    assert.equal(work.session?.milestone, null);
    assert.equal(rowOf(t, work.runId!).milestoneId, undefined);
    assert.equal(rowOf(t, sessionId).status, 'running');
    assert.deepEqual(events(t), []);
  });

  it('resumes a lost grilling run with the same payload', async () => {
    const { t, milestoneId } = world();
    await startOn(t, { milestoneId });
    const work = await claim(t);
    // The runner restarted and holds nothing: the open run comes back to it.
    const again = await claim(t, { held: [] });
    assert.equal(again.kind, 'grilling');
    assert.equal(again.resumed, true);
    assert.equal(again.runId, work.runId);
    assert.equal(t.rows('agentRuns').length, 1);
  });
});

describe('a grilling session through its rounds', () => {
  it('takes a round, waits for answers, is claimed again with the history, and finishes with saves', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const first = await claim(t);
    const round = await report(t, first.runId!, { questions: [question('q1'), question('q2')], saves: { brief: 'Draft brief' } });
    assert.equal(round.ok, true);
    assert.equal(round.status, 'awaiting_answers');
    let session = rowOf(t, sessionId);
    assert.equal(session.status, 'awaiting_answers');
    assert.equal(session.runId, undefined);
    assert.equal((session.rounds as unknown[]).length, 1);
    assert.equal(rowOf(t, first.runId!).status, 'succeeded');
    assert.equal((rowOf(t, milestoneId).grill as { brief: string }).brief, 'Draft brief');

    // Nothing to claim while staff answer.
    assert.equal((await claim(t)).kind, 'none');

    await t.call(
      answer,
      {
        sessionId,
        answers: [
          { id: 'q1', answer: '', acceptedRecommended: true },
          { id: 'q2', answer: 'Staff only', acceptedRecommended: false },
        ],
      },
      { as: 'staff' },
    );
    // Sent answers wait for staff: no new round until Next round or Finish grilling.
    assert.equal(rowOf(t, sessionId).status, 'answered');
    assert.equal((await claim(t)).kind, 'none');
    assert.deepEqual(await t.call(nextRound, { sessionId }, { as: 'staff' }), { ok: true, wrote: true });
    assert.equal(rowOf(t, sessionId).status, 'queued');
    // Pressing it twice writes once.
    assert.deepEqual(await t.call(nextRound, { sessionId }, { as: 'staff' }), { ok: true, wrote: false });

    const second = await claim(t);
    assert.equal(second.session?.finish, false);
    assert.equal(second.kind, 'grilling');
    assert.notEqual(second.runId, first.runId);
    assert.equal(second.session?.round, 2);
    assert.match(second.session!.history, /Answer \(accepted recommended\): Answer q1/);
    assert.match(second.session!.history, /Answer: Staff only/);
    assert.equal(second.session?.milestone?.brief, 'Draft brief');

    const done = await report(t, second.runId!, { done: true, summary: 'Settled: staff only.', saves: { brief: 'Final brief' } });
    assert.equal(done.ok, true);
    assert.equal(done.status, 'done');
    session = rowOf(t, sessionId);
    assert.equal(session.status, 'done');
    assert.equal(session.summary, 'Settled: staff only.');
    assert.equal((rowOf(t, milestoneId).grill as { brief: string }).brief, 'Final brief');
    assert.ok(events(t).includes('Grilling done · summary saved'));

    // A retried report writes nothing.
    const retry = await report(t, second.runId!, { done: true, summary: 'Settled: staff only.' });
    assert.equal(retry.duplicate, true);
  });

  it('finishes on Finish grilling: the turn is told to finish and a round of questions is refused', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const first = await claim(t);
    await report(t, first.runId!, { questions: [question('q1')] });
    await t.call(answer, { sessionId, answers: [{ id: 'q1', answer: 'Yes', acceptedRecommended: false }] }, { as: 'staff' });
    assert.deepEqual(await t.call(finish, { sessionId }, { as: 'staff' }), { ok: true, wrote: true });
    let session = rowOf(t, sessionId);
    assert.equal(session.status, 'queued');
    assert.equal(session.finishRequested, true);
    assert.deepEqual(await t.call(finish, { sessionId }, { as: 'staff' }), { ok: true, wrote: false });
    // The modal reads finishRequested to show the session as finishing.
    const read = await t.call<{ status: string; finishRequested?: boolean }>(forTarget, { milestoneId }, { as: 'staff' });
    assert.equal(read.status, 'queued');
    assert.equal(read.finishRequested, true);

    const last = await claim(t);
    assert.equal(last.kind, 'grilling');
    assert.equal(last.session?.finish, true);
    const refused = await report(t, last.runId!, { questions: [question('q2')] });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, SESSION_FINISHING);

    const done = await report(t, last.runId!, { done: true, summary: 'Settled in one round.', saves: { brief: 'Final brief' } });
    assert.equal(done.status, 'done');
    session = rowOf(t, sessionId);
    assert.equal(session.status, 'done');
    assert.equal(session.summary, 'Settled in one round.');
    assert.equal((rowOf(t, milestoneId).grill as { brief: string }).brief, 'Final brief');
  });

  it('lists every session for the transcript, newest first, in one bounded indexed read', async () => {
    const { t, milestoneId } = world();
    const firstId = await startOn(t, { milestoneId });
    await t.call(cancel, { sessionId: firstId }, { as: 'staff' });
    const secondId = await startOn(t, { milestoneId });
    t.reads.reset();
    const sessions = await t.call<Array<{ _id: string; runnerId: null; wait: null }>>(transcriptForTarget, { milestoneId }, { as: 'staff' });
    assert.deepEqual(
      sessions.map((row) => row._id),
      [secondId, firstId],
    );
    assert.equal(sessions[0]!.runnerId, null);
    assert.equal(sessions[0]!.wait, null);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    await assert.rejects(t.call(transcriptForTarget, { milestoneId }, { as: 'client' }));
  });

  it('saves project brief fields, terms and decisions through the project context', async () => {
    const { t, projectId } = world();
    const sessionId = await startOn(t, { projectId });
    const work = await claim(t);
    const saves = {
      brief: { goal: 'Grill in the app', audience: 'Warehaus staff' },
      terms: [{ term: 'Grilling session', definition: 'Rounds of questions staff answer in the Portal.' }],
      decisions: [{ title: 'The runner writes the questions', body: 'The Portal never calls a model.' }],
    };
    const done = await report(t, work.runId!, { done: true, summary: 'Context saved.', saves });
    assert.equal(done.ok, true);
    assert.deepEqual(done.saved, { brief: true, terms: 1, decisions: 1 });
    assert.equal(rowOf(t, sessionId).status, 'done');
    const entries = t.rows('projectContextEntries') as Row[];
    assert.deepEqual(entries.map((row) => [row.kind, row.key, row.source]).sort(), [
      ['brief', 'audience', 'claude'],
      ['brief', 'goal', 'claude'],
      ['decision', '0001', 'claude'],
      ['term', 'grilling session', 'claude'],
    ]);
    assert.equal(entries.every((row) => row.projectId === projectId), true);
  });

  it('refuses a bad report and writes nothing', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t);
    const notList = await report(t, work.runId!, { questions: 'Who is it for?' });
    assert.deepEqual([notList.ok, notList.status, notList.error], [false, 400, GRILL_QUESTIONS_INVALID]);
    const wrongSaves = await report(t, work.runId!, { questions: [question('q1')], saves: { terms: [] } });
    assert.equal(wrongSaves.error, GRILL_MILESTONE_SAVES);
    const empty = await report(t, work.runId!, { questions: [] });
    assert.equal(empty.ok, false);
    assert.equal(rowOf(t, sessionId).status, 'running');
    assert.equal(rowOf(t, work.runId!).status, 'running');
    assert.equal(rowOf(t, milestoneId).grill && (rowOf(t, milestoneId).grill as { brief: string }).brief, '');
  });

  it('closes the run when staff cancelled the session during the turn', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t);
    await t.call(cancel, { sessionId }, { as: 'staff' });
    const late = await report(t, work.runId!, { questions: [question('q1')] });
    assert.deepEqual([late.ok, late.status, late.error], [false, 409, SESSION_NOT_RUNNING]);
    assert.equal(rowOf(t, sessionId).status, 'cancelled');
    assert.equal(rowOf(t, work.runId!).status, 'cancelled');
  });

  it('refuses a grilling report on a run that is not a grilling run', async () => {
    const { t, milestoneId } = world();
    const runId = t.seed('agentRuns', {
      orgId: rowOf(t, milestoneId).orgId,
      milestoneId,
      kind: 'planning',
      runnerId: RUNNER,
      tool: 'claude_code',
      mode: 'headless',
      status: 'running',
      startedAt: 1,
    });
    const refused = await report(t, runId, { questions: [question('q1')] });
    assert.equal(refused.error, GRILL_NOT_A_GRILL);
    const fail = await t.call<Outcome>(failGrilling, { runnerId: RUNNER, runId, reason: 'x' });
    assert.equal(fail.error, GRILL_NOT_A_GRILL);
  });
});

describe('a grilling turn that does not finish', () => {
  it('fails the session with the reason, credentials masked', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t);
    const failed = await t.call<Outcome>(failGrilling, {
      runnerId: RUNNER,
      runId: work.runId!,
      reason: 'Claude said no: Authorization: Bearer abcdefghijklmnop1234',
    });
    assert.equal(failed.ok, true);
    const session = rowOf(t, sessionId);
    assert.equal(session.status, 'failed');
    assert.equal(session.runId, undefined);
    assert.match(String(session.reason), /\[redacted\]/);
    assert.doesNotMatch(String(session.reason), /abcdefghijklmnop1234/);
    assert.equal(rowOf(t, work.runId!).status, 'failed');
    assert.ok(events(t).some((line) => line.startsWith('Grilling turn stopped')));
    const again = await t.call<Outcome>(failGrilling, { runnerId: RUNNER, runId: work.runId!, reason: 'x' });
    assert.equal(again.duplicate, true);
  });

  it('puts the session back in the queue when the run is handed back', async () => {
    const { t, milestoneId } = world();
    const sessionId = await startOn(t, { milestoneId });
    const work = await claim(t);
    const released = await t.call<Outcome>(releaseRun, { runnerId: RUNNER, runId: work.runId!, reason: 'Claude usage limit' });
    assert.equal(released.ok, true);
    assert.equal(rowOf(t, sessionId).status, 'queued');
    assert.equal(rowOf(t, sessionId).runId, undefined);
    assert.deepEqual([rowOf(t, work.runId!).status, rowOf(t, work.runId!).attempt], ['queued', 1]);
    const next = await claim(t);
    assert.equal(next.kind, 'grilling');
    assert.equal(next.runId, work.runId);
  });

  it('puts the session back in the queue when the stuck sweep closes its run, with no Ask', async () => {
    const { t, projectId } = world();
    const sessionId = await startOn(t, { projectId });
    const work = await claim(t);
    await t.db.patch(work.runId as never, { aliveAt: Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 1_000 });
    await t.call(releaseStuckRuns, {});
    assert.deepEqual([rowOf(t, work.runId!).status, rowOf(t, work.runId!).attempt], ['queued', 2]);
    assert.equal(rowOf(t, sessionId).status, 'queued');
    assert.deepEqual(
      t.rows('milestoneNotes').filter((note) => note.open === true),
      [],
    );
    // A second stall fails the session, so no claim takes it again.
    const again = await claim(t);
    assert.equal(again.runId, work.runId);
    await t.db.patch(again.runId as never, { aliveAt: Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 1_000 });
    await t.call(releaseStuckRuns, {});
    assert.equal(rowOf(t, work.runId!).status, 'cancelled');
    assert.equal(rowOf(t, sessionId).status, 'failed');
  });
});

describe('reading a grilling report', () => {
  it('reads questions, or done with a summary, and masks credentials', () => {
    const round = readGrillReport('milestone', { questions: [{ ...question('q1'), choices: ['A', 'B'] }] });
    assert.equal(round.ok && round.report.kind, 'round');
    const done = readGrillReport('project', { done: true, summary: 'token ghp_abcdefghijklmnopqrstuvwx' });
    assert.ok(done.ok && done.report.kind === 'done' && done.report.summary.includes('[redacted]'));
    assert.equal(readGrillReport('milestone', {}).ok, false);
    assert.equal(readGrillReport('milestone', { done: true }).ok, false);
  });

  it('holds project saves to the context limits', () => {
    assert.equal(readGrillReport('project', { done: true, summary: 's', saves: { brief: 'text' } }).ok, false);
    assert.equal(readGrillReport('project', { done: true, summary: 's', saves: { brief: { colour: 'red' } } }).ok, false);
    assert.equal(readGrillReport('project', { done: true, summary: 's', saves: { brief: { goal: 'x'.repeat(1201) } } }).ok, false);
    assert.equal(readGrillReport('project', { done: true, summary: 's', saves: { terms: [{ term: '', definition: 'd' }] } }).ok, false);
    assert.equal(readGrillReport('project', { done: true, summary: 's', saves: { decisions: [{ title: 't'.repeat(201) }] } }).ok, false);
    assert.equal(readGrillReport('milestone', { done: true, summary: 's', saves: { brief: 'x'.repeat(8 * 1024 + 1) } }).ok, false);
  });
});
