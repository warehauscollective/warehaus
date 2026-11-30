/**
 * Staff override of the Product Design Lead check (decision 0021). Through
 * the real handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_PROTOCOL } from '@warehaus/runner-protocol';
import { claimNext, reportDesignCheck } from '../agent';
import { advance, overrideDesignCheck, requestChanges } from '../milestones';
import {
  DESIGN_CHECK_ALREADY_FAILED,
  DESIGN_CHECK_ALREADY_PASSED,
  DESIGN_CHECK_OVERRIDE_NEEDS_REASON,
  DESIGN_CHECK_OVERRIDE_NOT_VISUAL,
  DESIGN_CHECK_OVERRIDE_REASON_MAX,
  DESIGN_CHECK_OVERRIDE_REASON_TOO_LONG,
  DESIGN_CHECK_OVERRIDE_WRONG_STATUS,
  overrideDecision,
} from './designCheckOverride';
import { DESIGN_CHECK_NOT_WANTED } from './designCheckRun';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { sha256Hex } from './tokenCrypto';

const RUNNER = 'peteroqs-laptop-prod';
const REPO = 'warehauscollective/warehaus';
const SOURCE_TASK = 'portal-milestone';
const SCREEN = 'milestone-overview';
const REASON = 'Checked by hand against Figma, the runner was offline';

type Row = Record<string, unknown> & { _id: string };
type Kind = 'design' | 'build';
type Done = {
  ok: true;
  result: string;
  designCheck: string;
  milestoneStatus: string;
  iteration: number;
  taskId: string | null;
  overriddenAt: number;
};

const rowOf = (t: MemoryCtx, id: string) => t.row(id) as Row;
const rejectsWith = (text: string) => (err: Error) => String((err as { data?: unknown }).data ?? err.message).includes(text);
const openAsks = (t: MemoryCtx) => (t.rows('milestoneNotes') as Row[]).filter((note) => note.open === true);
const approvalAsks = (t: MemoryCtx) => openAsks(t).filter((ask) => ask.reason === 'approval');
const events = (t: MemoryCtx) => (t.rows('agentEvents') as Row[]).map((row) => row.summary);
const overrideRows = (t: MemoryCtx) =>
  (t.rows('activity') as Row[]).filter((row) => row.type === 'milestone.design_check_overridden');
const claim = (t: MemoryCtx) =>
  t.call<{ kind: string; runId?: string }>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true, designChecks: true });

async function world() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  t.seed('agentRunners', {
    runnerId: RUNNER,
    windowStart: 0,
    count: 0,
    tokenHash: await sha256Hex('runner-secret-for-tests'),
    registeredAt: 1,
    protocolVersion: DESIGN_CHECK_PROTOCOL,
  });
  let n = 0;
  /** A milestone with one done task per kind. A `design` kind makes it visual. */
  const milestone = (fields: Record<string, unknown> = {}, kinds: Kind[] = ['design', 'build']) => {
    n += 1;
    const milestoneId = seedMilestone(t, orgId, projectId, {
      name: `Review card ${n}`,
      status: 'Ready to Ship',
      statusChangedAt: 1_000,
      branch: `milestone/review-card-${n}`,
      iteration: 2,
      ...fields,
    });
    kinds.forEach((kind, index) =>
      seedTask(t, orgId, projectId, {
        milestoneId,
        name: `${kind} task ${index + 1}`,
        source: SOURCE_TASK,
        notionPageId: `${SOURCE_TASK}:${n}:${index}`,
        origin: 'manual',
        milestoneOrder: index,
        status: 'Done',
        isDone: true,
        ...(kind === 'design' ? { kind: 'design' } : {}),
      }),
    );
    return milestoneId;
  };
  return { t, milestone };
}

function report(result: 'pass' | 'fail') {
  return {
    result,
    commit: 'abc1234',
    screens: [{ screen: SCREEN }],
    findings:
      result === 'fail'
        ? [
            { frame: '1440-dark', screen: SCREEN, text: 'Focus ring is missing on the Approve button' },
            { frame: '390-light', screen: SCREEN, text: 'Sheet corner radius is 12, Figma has 18' },
          ]
        : [],
    screenshots: DESIGN_CHECK_FRAMES.map((frame) => ({ screen: SCREEN, frame: frame.id })),
  };
}

const override = (t: MemoryCtx, milestoneId: string, result: 'pass' | 'fail', reason = REASON, as: 'staff' | 'peter' | 'client' = 'staff') =>
  t.call<Done>(overrideDesignCheck, { milestoneId, result, reason }, { as });

describe('the override rule', () => {
  const base = { status: 'Ready to Ship', visual: true, designCheck: 'pending', result: 'pass' as const, reason: ' Looked   at it ' };

  it('tidies the reason and says what the override does', () => {
    assert.deepEqual(overrideDecision(base), { ok: true, action: 'pass', reason: 'Looked at it', was: 'pending' });
    assert.deepEqual(overrideDecision({ ...base, designCheck: undefined, result: 'fail' }), {
      ok: true,
      action: 'fail',
      reason: 'Looked at it',
      was: 'pending',
    });
    assert.deepEqual(overrideDecision({ ...base, designCheck: 'pass', result: 'fail' }), {
      ok: true,
      action: 'fail',
      reason: 'Looked at it',
      was: 'pass',
    });
    assert.deepEqual(overrideDecision({ ...base, status: 'Building', designCheck: 'fixes' }), {
      ok: true,
      action: 'reopen',
      reason: 'Looked at it',
      was: 'fixes',
    });
  });

  it('needs a reason, a visual milestone, and a check to override', () => {
    const refused = (input: Parameters<typeof overrideDecision>[0]) => {
      const decided = overrideDecision(input);
      return decided.ok ? null : decided.reason;
    };
    assert.equal(refused({ ...base, reason: '  ' }), DESIGN_CHECK_OVERRIDE_NEEDS_REASON);
    assert.equal(
      refused({ ...base, reason: 'x'.repeat(DESIGN_CHECK_OVERRIDE_REASON_MAX + 1) }),
      DESIGN_CHECK_OVERRIDE_REASON_TOO_LONG,
    );
    assert.equal(refused({ ...base, visual: false }), DESIGN_CHECK_OVERRIDE_NOT_VISUAL);
    assert.equal(refused({ ...base, designCheck: 'pass' }), DESIGN_CHECK_ALREADY_PASSED);
    assert.equal(refused({ ...base, designCheck: 'fixes', result: 'fail' }), DESIGN_CHECK_ALREADY_FAILED);
    assert.equal(refused({ ...base, status: 'Building', designCheck: 'fixes', result: 'fail' }), DESIGN_CHECK_ALREADY_FAILED);
    for (const status of ['Idea', 'Planning', 'Awaiting Go', 'Building', 'Shipped', 'Parked']) {
      assert.equal(refused({ ...base, status }), DESIGN_CHECK_OVERRIDE_WRONG_STATUS);
    }
    assert.notEqual(refused({ ...base, archivedAt: 5 }), null);
  });
});

describe('marking a check passed by hand', () => {
  it('opens the approval Ask and logs who, why and when', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    assert.deepEqual(approvalAsks(t), []);
    const done = await override(t, milestoneId, 'pass', `  ${REASON}  `);
    assert.equal(done.result, 'pass');
    assert.equal(done.designCheck, 'pass');
    assert.equal(done.milestoneStatus, 'Ready to Ship');
    assert.equal(done.iteration, 2);
    assert.equal(done.taskId, null);

    const row = rowOf(t, milestoneId);
    assert.equal(row.designCheck, 'pass');
    assert.equal(row.status, 'Ready to Ship');
    const kept = row.designCheckOverride as Record<string, unknown>;
    assert.equal(kept.result, 'pass');
    assert.equal(kept.reason, REASON);
    assert.equal(kept.name, 'Maya Chen');
    assert.equal(kept.was, 'pending');
    assert.equal(kept.at, done.overriddenAt);
    assert.equal((t.row(String(kept.contactId)) as Row).name, 'Maya Chen');

    const asks = approvalAsks(t);
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.addedBy, 'maya@warehaus.test');

    const [activity] = overrideRows(t);
    assert.equal(overrideRows(t).length, 1);
    assert.equal(activity?.milestoneId, milestoneId);
    assert.equal(activity?.timestamp, done.overriddenAt);
    assert.match(String(activity?.summary), new RegExp(`^Maya Chen passed the design check by hand · ${REASON} · .+ ET$`));
    assert.equal(events(t).at(-1), 'Design check marked as pass by Maya Chen');
    // The check has its result: no runner is handed it.
    assert.equal((await claim(t)).kind, 'none');
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('wins over a check still running, whose result is then not recorded', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    await override(t, milestoneId, 'pass');
    const late = await t.call<{ ok: boolean; recorded?: boolean }>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('fail') });
    assert.equal(late.recorded, false);
    assert.equal(rowOf(t, runId).blockedReason, DESIGN_CHECK_NOT_WANTED);
    const row = rowOf(t, milestoneId);
    assert.equal(row.designCheck, 'pass');
    assert.equal(row.status, 'Ready to Ship');
    assert.equal((row.designCheckOverride as Record<string, unknown>).result, 'pass');
    assert.equal(approvalAsks(t).length, 1);
  });

  it('brings a failed check back to Ready to Ship, keeps the runner result and leaves its tasks', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    await t.call(reportDesignCheck, { runnerId: RUNNER, runId, report: report('fail') });
    assert.equal(rowOf(t, milestoneId).status, 'Building');
    assert.equal(rowOf(t, milestoneId).iteration, 3);

    const done = await override(t, milestoneId, 'pass', 'Both findings are in Figma, not the build');
    assert.equal(done.milestoneStatus, 'Ready to Ship');
    assert.equal(done.iteration, 3);
    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Ready to Ship');
    assert.equal(row.designCheck, 'pass');
    assert.equal((row.designCheckOverride as Record<string, unknown>).was, 'fixes');

    // The runner's result stays on the record.
    const [check] = t.rows('designChecks') as Row[];
    assert.equal(check?.result, 'fail');
    assert.equal((check?.findings as unknown[]).length, 2);
    // The two iteration tasks the fail added are still open, and the Ask says so.
    const added = (t.rows('tasks') as Row[]).filter((task) => task.round === 3);
    assert.deepEqual(added.map((task) => task.status), ['To Do', 'To Do']);
    const asks = approvalAsks(t);
    assert.equal(asks.length, 1);
    assert.match(String(asks[0]?.body), /Iteration 3 is Ready to Ship/);
    assert.match(String(asks[0]?.body), /2 tasks are still open/);
    assert.equal(overrideRows(t).length, 1);
    assert.equal((await claim(t)).kind, 'none');
  });

  it('is refused when the check already passed', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ designCheck: 'pass' });
    await assert.rejects(() => override(t, milestoneId, 'pass'), rejectsWith(DESIGN_CHECK_ALREADY_PASSED));
    assert.deepEqual(overrideRows(t), []);
  });
});

describe('marking a check failed by hand', () => {
  it('adds one iteration task with the reason and goes back to Building', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const done = await override(t, milestoneId, 'fail', 'The sheet covers the header at 390');
    assert.equal(done.result, 'fail');
    assert.equal(done.designCheck, 'fixes');
    assert.equal(done.milestoneStatus, 'Building');
    assert.equal(done.iteration, 3);

    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Building');
    assert.equal(row.designCheck, 'fixes');
    assert.equal(row.iteration, 3);
    assert.equal((row.designCheckOverride as Record<string, unknown>).result, 'fail');

    const task = rowOf(t, String(done.taskId));
    assert.equal(task.name, 'Iteration 3: The sheet covers the header at 390');
    assert.equal(task.status, 'To Do');
    assert.equal(task.stage, 'Building');
    assert.equal(task.origin, 'review');
    assert.equal(task.round, 3);
    assert.equal(task.kind, 'build');
    assert.equal(task.parentTaskId, undefined);
    assert.equal(task.milestoneOrder, 2);
    assert.match(String(task.description), /^Maya Chen failed the Product Design Lead check on iteration 2 by hand\./);
    assert.match(String(task.description), /Reason: The sheet covers the header at 390/);

    assert.deepEqual(approvalAsks(t), []);
    const [activity] = overrideRows(t);
    assert.match(String(activity?.summary), /^Maya Chen failed the design check by hand · The sheet covers the header at 390 · /);
    assert.ok(events(t).includes('Design check marked as fail by Maya Chen'));
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('takes back a pass and closes the approval Ask', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    await t.call(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(approvalAsks(t).length, 1);
    await override(t, milestoneId, 'fail', 'Light mode contrast is wrong', 'peter');
    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Building');
    assert.equal(row.designCheck, 'fixes');
    assert.equal((row.designCheckOverride as Record<string, unknown>).was, 'pass');
    assert.equal((row.designCheckOverride as Record<string, unknown>).name, 'Peter');
    assert.deepEqual(approvalAsks(t), []);
    // The runner's pass stays on the record.
    assert.equal((t.rows('designChecks') as Row[])[0]?.result, 'pass');
  });

  it('is refused on a check that already failed', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    await override(t, milestoneId, 'fail');
    await assert.rejects(() => override(t, milestoneId, 'fail'), rejectsWith(DESIGN_CHECK_ALREADY_FAILED));
    assert.equal(overrideRows(t).length, 1);
    assert.equal(rowOf(t, milestoneId).iteration, 3);
  });
});

describe('what an override does not outlive', () => {
  it('is cleared when the next iteration gets its own check', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    await override(t, milestoneId, 'fail');
    assert.ok(rowOf(t, milestoneId).designCheckOverride);
    await t.call(advance, { milestoneId, expectedStatus: 'Building' }, { as: 'staff' });
    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Ready to Ship');
    assert.equal(row.designCheck, 'pending');
    assert.equal(row.designCheckOverride, undefined);
    // The Activity row is the lasting record.
    assert.equal(overrideRows(t).length, 1);
    assert.equal((await claim(t)).kind, 'design_check');
  });

  it('is cleared by Request changes', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ previewUrl: 'https://preview.test' });
    await override(t, milestoneId, 'pass');
    await t.call(requestChanges, { milestoneId, iteration: 2, notes: 'Tighten the header' }, { as: 'peter' });
    const row = rowOf(t, milestoneId);
    assert.equal(row.designCheck, 'pending');
    assert.equal(row.designCheckOverride, undefined);
  });
});

describe('who and where', () => {
  it('is for staff only', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    await assert.rejects(() => override(t, milestoneId, 'pass', REASON, 'client'));
    await assert.rejects(() => t.call(overrideDesignCheck, { milestoneId, result: 'pass', reason: REASON }));
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assert.deepEqual(overrideRows(t), []);
  });

  it('needs a reason, and writes nothing without one', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    await assert.rejects(() => override(t, milestoneId, 'pass', '   '), rejectsWith(DESIGN_CHECK_OVERRIDE_NEEDS_REASON));
    assert.equal(rowOf(t, milestoneId).designCheckOverride, undefined);
    assert.deepEqual(approvalAsks(t), []);
  });

  it('is refused on a milestone with no design task, or one not under review', async () => {
    const { t, milestone } = await world();
    const plain = milestone({}, ['build']);
    await assert.rejects(() => override(t, plain, 'pass'), rejectsWith(DESIGN_CHECK_OVERRIDE_NOT_VISUAL));
    const building = milestone({ status: 'Building' });
    await assert.rejects(() => override(t, building, 'pass'), rejectsWith(DESIGN_CHECK_OVERRIDE_WRONG_STATUS));
    assert.equal(rowOf(t, building).status, 'Building');
    assert.deepEqual(overrideRows(t), []);
  });
});
