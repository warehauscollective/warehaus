import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ConvexError } from 'convex/values';
import type { PortalIdentity, PortalRole } from './identity';
import {
  BRIEF_MAX_CHARS,
  DONE_WHEN_TOO_SHORT_MESSAGE,
  EMPTY_BRIEF_MESSAGE,
  MILESTONE_ASSIST_MODEL,
  MISSING_KEY_MESSAGE,
  MODEL_FAILED_MESSAGE,
  anthropicReplyText,
  anthropicRequestBody,
  authorizeMilestoneAssist,
  doneWhenPrompt,
  glossaryFromRows,
  improveBriefPrompt,
  parseDoneWhen,
  parseImprovedBrief,
  requireAnthropicKey,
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

  it('request body uses Sonnet 5.5 and the prompt', () => {
    const prompt = improveBriefPrompt(input);
    const body = anthropicRequestBody(prompt, 500);
    assert.equal(body.model, MILESTONE_ASSIST_MODEL);
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.equal(body.system, prompt.system);
    assert.deepEqual(body.messages, [{ role: 'user', content: prompt.user }]);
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

describe('anthropicReplyText', () => {
  it('joins text blocks', () => {
    assert.equal(
      anthropicReplyText({ content: [{ type: 'text', text: 'a' }, { type: 'thinking' }, { type: 'text', text: 'b' }] }),
      'ab',
    );
  });

  it('refuses a reply with no text', () => {
    assert.equal(convexMessage(() => anthropicReplyText({ content: [] })), MODEL_FAILED_MESSAGE);
    assert.equal(convexMessage(() => anthropicReplyText(null)), MODEL_FAILED_MESSAGE);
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

describe('requireAnthropicKey', () => {
  it('throws a user-facing error when the key is missing', () => {
    assert.equal(convexMessage(() => requireAnthropicKey(undefined)), MISSING_KEY_MESSAGE);
    assert.equal(convexMessage(() => requireAnthropicKey(' ')), MISSING_KEY_MESSAGE);
  });

  it('returns the key', () => {
    assert.equal(requireAnthropicKey('k'), 'k');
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

describe('milestoneAssist action source', () => {
  const source = readFileSync(new URL('../milestoneAssist.ts', import.meta.url), 'utf8');

  it('authorizes before reading the glossary and reads terms through the index', () => {
    const auth = source.indexOf('authorizeMilestoneAssist(identity)');
    const read = source.indexOf('readGlossaryTerms(ctx, args.projectId, GLOSSARY_TERM_LIMIT)');
    assert.ok(auth > 0 && read > auth);
    assert.doesNotMatch(source, /'projectContextEntries'|'decision'/);
    const store = readFileSync(new URL('./projectContextStore.ts', import.meta.url), 'utf8');
    const fn = store.slice(store.indexOf('export async function readGlossaryTerms'));
    assert.match(fn.slice(0, fn.indexOf('\n}')), /byKind\(ctx, projectId, 'term'\)\.take\(limit\)/);
  });

  it('writes nothing and keeps the key on the server', () => {
    assert.doesNotMatch(source, /ctx\.db\.(insert|patch|replace|delete)|runMutation/);
    assert.match(source, /process\.env\.ANTHROPIC_API_KEY/);
  });
});
