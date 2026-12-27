import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AGENT_CONTEXT_KINDS,
  AGENT_CONTEXT_RULES,
  MORE_HINT,
  SECTION_ORDER,
  SHORT_BRIEF_MAX,
  buildAgentContext,
  buildFullAgentContext,
  designSystemText,
  designSystemView,
  fitLines,
  namesTerm,
  orderDecisions,
  orderTerms,
  projectBriefText,
  renderAgentContext,
  type AgentContextInput,
  type AgentContextKind,
} from './agentContext';
import type { SourceLink } from './sourceLinks';

const links: SourceLink[] = [
  { id: 'a', url: 'https://docs.example.com/spec', kind: 'doc', name: 'Spec' },
  { id: 'b', url: 'https://www.figma.com/design/KEY1/DS', kind: 'figma', name: 'DS', designSystem: true },
];

function input(kind: AgentContextKind, over: Partial<AgentContextInput> = {}): AgentContextInput {
  return {
    kind,
    project: { name: 'Portal', sourceLinks: links },
    projectContext: {
      brief: [
        { key: 'goal', label: 'Goal', body: 'Run the studio.' },
        { key: 'audience', label: 'Who it is for', body: 'Staff.' },
        { key: 'outOfScope', label: 'Out of scope', body: '' },
        { key: 'doneWhen', label: 'Done when', body: '' },
      ],
      terms: [
        { term: 'Runner job', definition: 'One piece of work.' },
        { term: 'Agent context', definition: 'What a prompt is told.' },
      ],
      decisions: [
        { number: 1, title: 'First', body: 'old' },
        { number: 2, title: 'Second', body: '' },
      ],
    },
    milestone: { name: 'Agent context', objective: 'One module.', goals: ['Budgets'], brief: 'Settled.' },
    sources: [
      { url: 'https://docs.example.com/spec', kind: 'doc', name: 'Spec', main: true },
      { url: 'https://www.figma.com/design/KEY1/DS', kind: 'figma', name: 'DS' },
    ],
    resources: [{ title: 'Notes', url: 'https://example.com/n' }, { title: 'No link', url: null }],
    task: { title: 'Build it', detail: 'Use the runner job queue.' },
    protocol: 'PROTOCOL TEXT',
    ...over,
  };
}

const keys = (kind: AgentContextKind, over?: Partial<AgentContextInput>) =>
  buildAgentContext(input(kind, over)).sections.map((s) => s.key);

describe('agent context matrix (ADR-0016)', () => {
  it('has a rule for every kind with the agreed budgets', () => {
    assert.deepEqual(
      AGENT_CONTEXT_KINDS.map((k) => AGENT_CONTEXT_RULES[k].budget),
      [16_000, 6_000, 6_000, 6_000, 6_000, 6_000, 40_000],
    );
  });

  it('planning gets everything but the protocol', () => {
    assert.deepEqual(keys('planning'), [
      'projectBrief', 'glossary', 'decisions', 'milestone', 'sources', 'designSystem', 'resources', 'task',
    ]);
  });

  it('only a design task gets the protocol, first', () => {
    assert.equal(keys('designTask')[0], 'protocol');
    for (const kind of AGENT_CONTEXT_KINDS.filter((k) => k !== 'designTask')) {
      assert.ok(!keys(kind).includes('protocol'), kind);
    }
  });

  it('build task: short brief, glossary, no decisions, no design-system link', () => {
    const ctx = buildAgentContext(input('buildTask'));
    assert.deepEqual(ctx.sections.map((s) => s.key), ['projectBrief', 'glossary', 'milestone', 'sources', 'resources', 'task']);
    assert.equal(ctx.sections[0].text, 'Goal: Run the studio.');
  });

  it('design check: milestone and design-system link only', () => {
    assert.deepEqual(keys('designCheck', { task: null }), ['milestone', 'designSystem']);
  });

  it('cursor build gets the design-system link only on a visual milestone', () => {
    assert.ok(!keys('cursorBuild').includes('designSystem'));
    const visual = input('cursorBuild');
    visual.milestone = { ...visual.milestone!, visual: true };
    assert.ok(buildAgentContext(visual).sections.some((s) => s.key === 'designSystem'));
  });

  it('assist gets the full brief, glossary and the form text in place of the milestone', () => {
    const ctx = buildAgentContext(input('assist', { formText: 'Draft objective', task: null }));
    assert.deepEqual(ctx.sections.map((s) => s.key), ['projectBrief', 'glossary', 'milestone']);
    assert.equal(ctx.sections[2].text, 'Draft objective');
    assert.match(ctx.sections[0].text, /Who it is for: Staff\./);
  });

  it('sections always follow the fixed order', () => {
    for (const kind of AGENT_CONTEXT_KINDS) {
      const got = keys(kind, { formText: 'f' });
      const positions = got.map((k) => SECTION_ORDER.indexOf(k));
      assert.deepEqual(positions, [...positions].sort((a, b) => a - b), kind);
    }
  });

  it('resources are title and link only', () => {
    const resources = buildAgentContext(input('planning')).sections.find((s) => s.key === 'resources')!;
    assert.equal(resources.text, '- Notes: https://example.com/n\n- No link');
  });
});

describe('budgets and trimming', () => {
  it('stays inside the budget and keeps named terms first', () => {
    const terms = Array.from({ length: 400 }, (_, i) => ({ term: `Term ${String(i).padStart(3, '0')}`, definition: 'x'.repeat(40) }));
    terms.push({ term: 'Zebra', definition: 'named in the task' });
    const ctx = buildAgentContext(input('buildTask', {
      projectContext: { ...input('buildTask').projectContext!, terms },
      task: { title: 'Fix the zebra', detail: null },
    }));
    assert.ok(ctx.chars <= 6_000, String(ctx.chars));
    const glossary = ctx.sections.find((s) => s.key === 'glossary')!;
    assert.ok(glossary.text.startsWith('- Zebra:'));
    assert.ok(glossary.omitted && glossary.omitted > 0);
    assert.ok(glossary.text.endsWith(`${glossary.omitted} more: ${MORE_HINT}`));
  });

  it('keeps the newest decisions', () => {
    const decisions = Array.from({ length: 500 }, (_, i) => ({ number: i + 1, title: `D${i + 1}`, body: 'y'.repeat(60) }));
    const ctx = buildAgentContext(input('planning', { projectContext: { ...input('planning').projectContext!, decisions } }));
    assert.ok(ctx.chars <= 16_000);
    const text = ctx.sections.find((s) => s.key === 'decisions')!.text;
    assert.ok(text.startsWith('- 500. D500'));
    assert.match(text, /more: call get_project_context$/);
  });

  it('cuts an oversized fixed section as a last resort', () => {
    const ctx = buildAgentContext(input('grilling', {
      milestone: { name: 'M', objective: 'o', goals: [], brief: 'b'.repeat(100_000) },
    }));
    assert.ok(ctx.chars <= 40_000, String(ctx.chars));
    assert.equal(ctx.sections.find((s) => s.key === 'milestone')!.cut, true);
  });

  it('does not count the protocol against the budget', () => {
    const ctx = buildAgentContext(input('designTask', { protocol: 'p'.repeat(9_500) }));
    assert.equal(ctx.sections[0].text.length, 9_500);
    assert.ok(ctx.chars <= 6_000);
  });
});

describe('helpers', () => {
  it('namesTerm matches whole words, ignoring case', () => {
    assert.ok(namesTerm('the Runner Job queue', 'runner job'));
    assert.ok(!namesTerm('runnerjobs', 'runner job'));
    assert.ok(namesTerm('uses C++ today', 'C++'));
  });

  it('orderTerms puts named terms first, each group alphabetical', () => {
    const got = orderTerms([{ term: 'b' }, { term: 'Zed' }, { term: 'a' }, { term: 'Yak' }], 'yak and zed');
    assert.deepEqual(got.map((t) => t.term), ['Yak', 'Zed', 'a', 'b']);
  });

  it('orderDecisions is newest first', () => {
    assert.deepEqual(orderDecisions([{ number: 1 }, { number: 3 }, { number: 2 }]).map((d) => d.number), [3, 2, 1]);
  });

  it('fitLines keeps whole lines and says how many were left out', () => {
    assert.deepEqual(fitLines(['aa', 'bb'], 10), { text: 'aa\nbb', omitted: 0 });
    const fit = fitLines(['a'.repeat(10), 'b'.repeat(20), 'c'.repeat(20)], 50);
    assert.equal(fit.omitted, 2);
    assert.ok(fit.text.length <= 50);
  });

  it('short brief is the first set field, capped', () => {
    const text = projectBriefText([{ label: 'Goal', body: '' }, { label: 'Who', body: 'z'.repeat(5_000) }], 'short');
    assert.ok(text.startsWith('Who: '));
    assert.equal(text.length, SHORT_BRIEF_MAX);
  });

  it('design-system file: the marked link, else the Figma sources', () => {
    assert.equal(designSystemText(links, []), 'DS: https://www.figma.com/design/KEY1/DS');
    const unmarked = links.map(({ designSystem: _d, ...rest }) => rest);
    const text = designSystemText(unmarked, [{ url: 'https://www.figma.com/design/K/F', kind: 'figma', name: 'F' }]);
    assert.match(text, /No design-system file is marked/);
    assert.match(text, /- F: https:\/\/www\.figma\.com\/design\/K\/F/);
  });

  it('renders markdown sections', () => {
    assert.equal(
      renderAgentContext({ sections: [{ key: 'task', title: 'Task', text: 'Do it' }] }),
      '## Task\n\nDo it',
    );
  });
});

describe('designSystemView', () => {
  const sources = [
    { kind: 'doc', name: 'Spec', url: 'https://docs.example.com/spec' },
    { kind: 'figma', name: 'DS', url: 'https://www.figma.com/design/KEY1/DS' },
  ];

  it('gives the marked link and the same text as the prompt section', () => {
    const view = designSystemView(links, sources);
    assert.deepEqual(view.marked, { name: 'DS', url: 'https://www.figma.com/design/KEY1/DS' });
    assert.equal(view.text, designSystemText(links, sources as never));
  });

  it('lists the Figma sources when none is marked', () => {
    const view = designSystemView([links[0], { ...links[1], designSystem: undefined }], sources);
    assert.equal(view.marked, null);
    assert.deepEqual(view.figma, [{ name: 'DS', url: 'https://www.figma.com/design/KEY1/DS' }]);
    assert.match(view.text, /No design-system file is marked/);
  });
});

describe('buildFullAgentContext', () => {
  const base = input('planning');
  const full = buildFullAgentContext({
    project: base.project!,
    projectContext: {
      ...base.projectContext!,
      terms: Array.from({ length: 400 }, (_, i) => ({ term: `Term ${String(i).padStart(3, '0')}`, definition: 'x'.repeat(80) })),
    },
    sources: [{ kind: 'figma', name: 'DS', url: 'https://www.figma.com/design/KEY1/DS', main: true }],
  });

  it('keeps every project section untrimmed, in the fixed order, with no milestone, task or protocol', () => {
    const keys = full.sections.map((s) => s.key);
    assert.deepEqual(keys, SECTION_ORDER.filter((key) => keys.includes(key)));
    for (const key of ['milestone', 'task', 'protocol', 'resources'] as const) assert.equal(keys.includes(key), false);
    const glossary = full.sections.find((s) => s.key === 'glossary')!;
    assert.equal(glossary.text.split('\n').length, 400);
    assert.equal(glossary.text.includes(MORE_HINT), false);
    assert.ok(full.sections.every((s) => !s.cut && !s.omitted));
  });

  it('carries the design-system view', () => {
    assert.equal(full.designSystem.marked?.url, 'https://www.figma.com/design/KEY1/DS');
    assert.equal(full.sections.find((s) => s.key === 'designSystem')?.text, full.designSystem.text);
  });
});
