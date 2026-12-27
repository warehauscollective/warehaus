import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ConvexError } from 'convex/values';
import type { PortalIdentity, PortalRole } from './identity';
import {
  BRIEF_MAX_CHARS,
  DONE_WHEN_TOO_SHORT_MESSAGE,
  EMPTY_BRIEF_MESSAGE,
  ASSIST_TIMED_OUT_MESSAGE,
  ASSIST_TIMEOUT_MS,
  MODEL_FAILED_MESSAGE,
  NO_RUNNER_READY,
  RUNNER_NEEDS_UPDATE,
  assistPrompt,
  assistJobStatus,
  assistReadiness,
  assistReadinessMessage,
  authorizeMilestoneAssist,
  parseAssistResult,
  doneWhenPrompt,
  glossaryFromRows,
  improveBriefPrompt,
  parseDoneWhen,
  parseImprovedBrief,
  requireBrief,
  stripListMarker,
} from './milestoneAssist';

function identity(role: PortalRole): PortalIdentity {
  return {
    authUserId: 'user_1',
    contactId: 'contact_1',
    orgId: 'org_1',
    orgSlug: 'acme',
    role,
    portalAccess: 'Enabled',
    name: 'Test',
    email: 'test@example.com',
  };
}

function convexMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof ConvexError, 'expected a ConvexError');
    return String(err.data);
  }
  assert.fail('expected a throw');
}

const input = {
  name: 'Create Milestone Auto generate Text',
  brief: 'Staff tap the AI icon to improve the brief.',
  glossary: [
    { term: 'Ask', definition: 'A milestone note that waits on one staff member.' },
    { term: 'Done when', definition: '' },
  ],
};

describe('milestone assist prompts', () => {
  for (const [label, build] of [
    ['improve brief', improveBriefPrompt],
    ['done when', doneWhenPrompt],
  ] as const) {
    it(`${label}: includes the brief, the name and the glossary terms`, () => {
      const prompt = build(input);
      assert.match(prompt.user, /<brief>\nStaff tap the AI icon to improve the brief\.\n<\/brief>/);
      assert.match(prompt.user, /<milestone_name>\nCreate Milestone Auto generate Text\n<\/milestone_name>/);
      assert.match(prompt.user, /- Ask: A milestone note that waits on one staff member\./);
      assert.match(prompt.user, /- Done when\n/);
    });

    it(`${label}: carries no decisions`, () => {
      const prompt = build(input);
      assert.doesNotMatch(`${prompt.system}\n${prompt.user}`, /decision/i);
    });
  }

  it('improve brief forbids added scope', () => {
    assert.match(improveBriefPrompt(input).system, /Add no scope/);
  });

  it('done when asks for 3 to 5 checkable lines with no implementation detail', () => {
    const { system } = doneWhenPrompt(input);
    assert.match(system, /3 to 5 short lines/);
    assert.match(system, /check/);
    assert.match(system, /No implementation detail/);
  });

  it('an empty glossary still renders the block', () => {
    assert.match(improveBriefPrompt({ ...input, glossary: [] }).user, /<glossary>\n\(none\)\n<\/glossary>/);
  });

  it('assistPrompt picks the prompt by kind', () => {
    assert.deepEqual(assistPrompt('improve_brief', input), improveBriefPrompt(input));
    assert.deepEqual(assistPrompt('done_when', input), doneWhenPrompt(input));
  });
});

describe('glossaryFromRows', () => {
  it('maps title and body, drops blank terms', () => {
    assert.deepEqual(
      glossaryFromRows([
        { title: ' Ask ', body: ' A note. ' },
        { title: '  ', body: 'orphan' },
      ]),
      [{ term: 'Ask', definition: 'A note.' }],
    );
  });

  it('caps at 100 terms', () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ title: `t${i}`, body: '' }));
    assert.equal(glossaryFromRows(rows).length, 100);
  });
});

describe('parseDoneWhen', () => {
  it('strips bullets and numbering', () => {
    const text = ['- One', '* Two', '1. Three', '2) Four', '• Five'].join('\n');
    assert.equal(parseDoneWhen(text), 'One\nTwo\nThree\nFour\nFive');
  });

  it('strips checkboxes, bold and headings, drops blank lines', () => {
    const text = '## Done when\n\n- [ ] **Staff see the icon**\n\n[x] Clients do not\n\n- Brief is unchanged on failure\n';
    assert.equal(parseDoneWhen(text), 'Staff see the icon\nClients do not\nBrief is unchanged on failure');
  });

  it('clamps to 5 lines', () => {
    const text = Array.from({ length: 8 }, (_, i) => `${i + 1}. Line ${i + 1}`).join('\n');
    assert.equal(parseDoneWhen(text).split('\n').length, 5);
    assert.equal(parseDoneWhen(text), 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5');
  });

  it('refuses fewer than 3 lines', () => {
    assert.equal(convexMessage(() => parseDoneWhen('- Only one\n- Two')), DONE_WHEN_TOO_SHORT_MESSAGE);
  });

  it('unwraps a code fence', () => {
    assert.equal(parseDoneWhen('```\nA\nB\nC\n```'), 'A\nB\nC');
  });

  it('keeps a line that starts with a number but is not numbered', () => {
    assert.equal(stripListMarker('3 to 5 lines appear'), '3 to 5 lines appear');
  });
});

describe('parseImprovedBrief', () => {
  it('trims, unwraps quotes and collapses extra blank lines', () => {
    assert.equal(parseImprovedBrief('"First.\n\n\n\nSecond."'), 'First.\n\nSecond.');
  });

  it('refuses an empty reply', () => {
    assert.equal(convexMessage(() => parseImprovedBrief('   ')), MODEL_FAILED_MESSAGE);
  });
});

describe('requireBrief', () => {
  it('rejects an empty or blank brief', () => {
    assert.equal(convexMessage(() => requireBrief('')), EMPTY_BRIEF_MESSAGE);
    assert.equal(convexMessage(() => requireBrief('  \n ')), EMPTY_BRIEF_MESSAGE);
  });

  it('rejects an overlong brief', () => {
    assert.throws(() => requireBrief('x'.repeat(BRIEF_MAX_CHARS + 1)), ConvexError);
  });

  it('returns the trimmed brief', () => {
    assert.equal(requireBrief('  Do the thing.  '), 'Do the thing.');
  });
});

describe('assistReadiness', () => {
  const now = 10 * 60_000;
  const fresh = { lastSeenAt: now - 60_000 };

  it('no runner when none is registered, seen lately, or unpaused', () => {
    assert.equal(assistReadiness([], now), 'no_runner');
    assert.equal(assistReadiness([{ lastSeenAt: now - 3 * 60_000, assist: true }], now), 'no_runner');
    assert.equal(assistReadiness([{ lastSeenAt: null, assist: true }], now), 'no_runner');
    assert.equal(assistReadiness([{ ...fresh, pausedAt: now - 1, assist: true }], now), 'no_runner');
  });

  it('needs update when a ready runner did not say it takes assist jobs', () => {
    assert.equal(assistReadiness([fresh, { ...fresh, assist: false }], now), 'needs_update');
  });

  it('ready when any ready runner takes assist jobs from the queue', () => {
    assert.equal(assistReadiness([fresh, { ...fresh, assist: true, protocolVersion: 11 }], now), 'ready');
    // A paused runner that takes assist does not make an unpaused old one ready.
    assert.equal(assistReadiness([fresh, { ...fresh, assist: true, protocolVersion: 11, pausedAt: 1 }], now), 'needs_update');
  });

  it('needs update when the runner takes assist but still claims by scanning (protocol 10)', () => {
    assert.equal(assistReadiness([{ ...fresh, assist: true, protocolVersion: 10 }], now), 'needs_update');
    assert.equal(assistReadiness([{ ...fresh, assist: true }], now), 'needs_update');
  });
});

describe('assistJobStatus', () => {
  it('maps the queue row to the form status', () => {
    assert.equal(assistJobStatus({ status: 'queued' }), 'queued');
    assert.equal(assistJobStatus({ status: 'running' }), 'running');
    assert.equal(assistJobStatus({ status: 'succeeded' }), 'done');
    assert.equal(assistJobStatus({ status: 'failed' }), 'failed');
    assert.equal(assistJobStatus({ status: 'cancelled' }), 'cancelled');
    assert.equal(assistJobStatus({ status: 'cancelled', assist: { expired: true } }), 'expired');
  });
});

describe('assist messages', () => {
  it('uses the exact wording', () => {
    assert.equal(NO_RUNNER_READY, 'No runner is ready. Try again when a runner is online.');
    assert.equal(RUNNER_NEEDS_UPDATE, 'The runner needs updating to use AI assist');
    assert.equal(assistReadinessMessage('no_runner'), NO_RUNNER_READY);
    assert.equal(assistReadinessMessage('needs_update'), RUNNER_NEEDS_UPDATE);
    assert.equal(assistReadinessMessage('ready'), null);
  });

  it('stops a job after 2 minutes with a try-again error', () => {
    assert.equal(ASSIST_TIMEOUT_MS, 120_000);
    assert.match(ASSIST_TIMED_OUT_MESSAGE, /Try again\.$/);
  });
});

describe('parseAssistResult', () => {
  it('parses by kind', () => {
    assert.deepEqual(parseAssistResult('improve_brief', '"Short brief."'), { ok: true, result: 'Short brief.' });
    assert.deepEqual(parseAssistResult('done_when', '- a\n- b\n- c'), { ok: true, result: 'a\nb\nc' });
  });

  it('returns the user-facing error instead of throwing', () => {
    assert.deepEqual(parseAssistResult('done_when', 'one line'), { ok: false, error: DONE_WHEN_TOO_SHORT_MESSAGE });
    assert.deepEqual(parseAssistResult('improve_brief', '  '), { ok: false, error: MODEL_FAILED_MESSAGE });
  });
});

describe('authorizeMilestoneAssist', () => {
  it('allows staff', () => {
    assert.doesNotThrow(() => authorizeMilestoneAssist(identity('Warehaus Staff')));
  });

  it('refuses clients', () => {
    assert.equal(convexMessage(() => authorizeMilestoneAssist(identity('Client Admin'))), 'Staff role required');
    assert.equal(convexMessage(() => authorizeMilestoneAssist(identity('Client Member'))), 'Staff role required');
  });
});

describe('milestoneAssist source', () => {
  const source = readFileSync(new URL('../milestoneAssist.ts', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('./milestoneAssist.ts', import.meta.url), 'utf8');

  it('authorizes before reading the glossary and reads terms through the index', () => {
    const auth = source.indexOf('authorizeMilestoneAssist(identity)');
    const read = source.indexOf('readGlossaryTerms(ctx, args.projectId, GLOSSARY_TERM_LIMIT)');
    assert.ok(auth > 0 && read > auth);
    assert.doesNotMatch(source, /'projectContextEntries'|'decision'/);
    const store = readFileSync(new URL('./projectContextStore.ts', import.meta.url), 'utf8');
    const fn = store.slice(store.indexOf('export async function readGlossaryTerms'));
    assert.match(fn.slice(0, fn.indexOf('\n}')), /byKind\(ctx, projectId, 'term'\)\.take\(limit\)/);
  });

  it('checks a runner is ready before inserting a job', () => {
    const check = source.indexOf('if (notReady) throw new ConvexError(notReady)');
    const insert = source.indexOf("ctx.db.insert('agentRuns'");
    assert.ok(check > 0 && insert > check);
    assert.match(source, /runAfter\(ASSIST_TIMEOUT_MS, internal\.milestoneAssist\.expire/);
  });

  it('uses no API key and never writes the milestone', () => {
    for (const text of [source, lib]) {
      assert.doesNotMatch(text, /ANTHROPIC_API_KEY|api\.anthropic\.com|x-api-key|fetch\(/);
    }
    assert.doesNotMatch(source, /'milestones'/);
  });
});
