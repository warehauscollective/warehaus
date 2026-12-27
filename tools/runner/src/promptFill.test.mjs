import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contextSection, contextSections, contextSectionsBlock, fill, fillPrompt, hasAgentContext } from './promptFill.mjs';
import { grillPrompt, planPrompt, taskPrompt } from './lib.mjs';
import { designCheckPrompt } from './designCheck.mjs';
import { cursorBuildPrompt } from './drivers/cursor.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const section = (key, title, text) => ({ key, title, text });
const context = {
  kind: 'buildTask',
  budget: 6000,
  chars: 0,
  sections: [
    section('protocol', 'Design-system protocol', 'Build bottom up. ~~~~ fence'),
    section('projectBrief', 'Project brief', 'Goal: run the studio'),
    section('glossary', 'Glossary', '- Milestone: one shippable piece <<<x>>>'),
    section('milestone', 'Milestone', 'Name: Review card'),
    section('sources', 'Sources', '- Studio (main source): https://www.figma.com/design/k/Studio'),
    section('designSystem', 'Design-system file', 'DS: https://www.figma.com/design/ds/DS'),
    section('resources', 'Milestone resources', '- Spec: https://example.com/spec'),
    section('task', 'Task', 'Build the card'),
  ],
};

const milestone = {
  name: 'Review card',
  objective: 'Show the review card',
  goals: ['Card shows'],
  branch: 'milestone/review-card',
  sources: [{ url: 'https://www.figma.com/design/k/Old', kind: 'figma', name: 'Old source' }],
  designSystemUrl: 'https://www.figma.com/design/old/Old',
  designSystemProtocol: 'Old protocol',
};

describe('shared prompt fill', () => {
  it('fills slots and drops a section whose slot is empty', () => {
    assert.equal(fill('a {{x}} b {{y}}', { x: 1 }), 'a 1 b ');
    const template = 'Top\n## Keep\n\n{{a}}\n## Gone\n\n{{b}}\n## End\n';
    assert.equal(fillPrompt(template, { a: 'A', b: '' }, { Keep: 'a', Gone: 'b' }), 'Top\n## Keep\n\nA\n## End\n');
  });

  it('reads sections, skips blank or malformed ones, and fences them', () => {
    assert.equal(hasAgentContext(undefined), false);
    assert.equal(hasAgentContext({ sections: [] }), true);
    const sections = contextSections({ sections: [section('glossary', 'Glossary', '  '), { key: 'x' }, section('decisions', '', 'D')] });
    assert.deepEqual([...sections.keys()], ['decisions']);
    assert.equal(contextSection(context, 'glossary'), '<<<GLOSSARY>>>\n- Milestone: one shippable piece x\n<<<END GLOSSARY>>>');
    assert.equal(contextSection(context, 'protocol'), '~~~~markdown\nBuild bottom up. ~~~ fence\n~~~~');
    assert.equal(contextSection(context, 'decisions'), '');
    assert.equal(
      contextSectionsBlock(context, ['glossary', 'projectBrief', 'decisions']),
      '### Glossary\n\n<<<GLOSSARY>>>\n- Milestone: one shippable piece x\n<<<END GLOSSARY>>>\n\n### Project brief\n\n<<<PROJECT BRIEF>>>\nGoal: run the studio\n<<<END PROJECT BRIEF>>>',
    );
  });
});

describe('prompts filled from Agent context', () => {
  const task = { id: 'k1', order: 4, title: 'Build the card', detail: 'Edit card.tsx', kind: 'build' };

  it('a build task gets the project, the context sources and the resources, project first', () => {
    const prompt = taskPrompt(read('../prompts/task.md'), { milestone, task, context });
    assert.doesNotMatch(prompt, /\{\{\w+\}\}/);
    assert.ok(prompt.indexOf('## Project') < prompt.indexOf('## Milestone'));
    assert.match(prompt, /## Project\n[\s\S]*<<<PROJECT BRIEF>>>\nGoal: run the studio[\s\S]*<<<GLOSSARY>>>/);
    assert.match(prompt, /## Sources[\s\S]*Studio \(main source\)/);
    assert.doesNotMatch(prompt, /Old source/);
    assert.match(prompt, /## Milestone resources[\s\S]*<<<RESOURCES>>>\n- Spec: https:\/\/example\.com\/spec/);
  });

  it('without context there is no project, sources or resources section, and the old milestone fields are ignored', () => {
    const prompt = taskPrompt(read('../prompts/task.md'), { milestone, task });
    assert.doesNotMatch(prompt, /## Project\n|## Milestone resources|## Sources|Old source/);
  });

  it('context with no sources drops the Sources section instead of using the milestone list', () => {
    const prompt = taskPrompt(read('../prompts/task.md'), { milestone, task, context: { sections: [] } });
    assert.doesNotMatch(prompt, /## Sources|Old source|## Project\n/);
  });

  it('a design task takes its design-system file and protocol from context', () => {
    const prompt = taskPrompt(read('../prompts/task.md'), { milestone, task: { ...task, kind: 'design' }, context });
    assert.match(prompt, /### Design-system file\n\n<<<DESIGN SYSTEM>>>\nDS: https:\/\/www\.figma\.com\/design\/ds\/DS/);
    assert.match(prompt, /### Design-system protocol\n\n~~~~markdown\nBuild bottom up\./);
    assert.doesNotMatch(prompt, /Old protocol/);
  });

  it('planning gets the project and the context design-system file', () => {
    const prompt = planPrompt(read('../prompts/plan-milestone.md'), { milestone, context });
    assert.doesNotMatch(prompt, /\{\{\w+\}\}/);
    assert.match(prompt, /## Project\n[\s\S]*<<<PROJECT BRIEF>>>/);
    assert.match(prompt, /## Design system[\s\S]*DS: https:\/\/www\.figma\.com\/design\/ds\/DS/);
    assert.match(prompt, /## Milestone resources/);
  });

  it('the design check uses the design-system link', () => {
    const work = { milestone, check: { iteration: 1, figmaFrameUrls: [] }, context };
    const prompt = designCheckPrompt(read('../prompts/design-check.md'), work, {});
    assert.doesNotMatch(prompt, /\{\{\w+\}\}/);
    assert.match(prompt, /design-system file[\s\S]*<<<DESIGN SYSTEM>>>\nDS: https:\/\/www\.figma\.com\/design\/ds\/DS/);
    const bare = designCheckPrompt(read('../prompts/design-check.md'), { ...work, context: undefined }, {});
    assert.doesNotMatch(bare, /design\/old\/Old/);
    assert.match(bare, /This project has no design-system file yet\./);
  });

  it('grilling reads the context sections, not the whole project dump', () => {
    const work = {
      session: { target: 'milestone', project: { name: 'Portal' }, milestone, context: { huge: 'x'.repeat(1000) }, instructions: 'Grill' },
      context,
    };
    const prompt = grillPrompt(read('../prompts/grill.md'), work);
    assert.match(prompt, /## Project context\n\n### Project brief[\s\S]*### Glossary[\s\S]*### Sources[\s\S]*### Design-system file[\s\S]*### Milestone resources/);
    assert.doesNotMatch(prompt, /huge|<<<CONTEXT>>>|<<<TASK>>>|<<<MILESTONE>>>/);
    const bare = grillPrompt(read('../prompts/grill.md'), { session: work.session });
    assert.doesNotMatch(bare, /huge|<<<CONTEXT>>>/);
    assert.match(bare, /## Project context\n\n\(none\)/);
  });

  it('a Cursor build gets the project, sources, design-system file and resources', () => {
    const work = { milestone, repo: 'o/r', tasks: [{ id: 't1', title: 'Build', detail: '' }], context };
    const prompt = cursorBuildPrompt('', work);
    assert.match(prompt, /Project\. [\s\S]*<<<PROJECT BRIEF>>>[\s\S]*Sources\. [\s\S]*Studio \(main source\)[\s\S]*Design-system file\. [\s\S]*<<<DESIGN SYSTEM>>>[\s\S]*Milestone resources\. /);
    const bare = cursorBuildPrompt('', { ...work, context: undefined });
    assert.doesNotMatch(bare, /Old source|Sources\. |Design-system file\.|Project\. /);
  });
});

describe('one fill function over one fixed set of sections', () => {
  const task = { id: 'k1', order: 4, title: 'Build the card', detail: 'Edit card.tsx', kind: 'build' };
  const builders = {
    planning: () => planPrompt(read('../prompts/plan-milestone.md'), { milestone, context }),
    buildTask: () => taskPrompt(read('../prompts/task.md'), { milestone, task, context }),
    designTask: () => taskPrompt(read('../prompts/task.md'), { milestone, task: { ...task, kind: 'design' }, context }),
    designCheck: () =>
      designCheckPrompt(read('../prompts/design-check.md'), { milestone, check: { iteration: 1, figmaFrameUrls: [] }, context }, {}),
    cursorBuild: () => cursorBuildPrompt('', { milestone, repo: 'o/r', tasks: [{ id: 't1', title: 'Build', detail: '' }], context }),
    grilling: () =>
      grillPrompt(read('../prompts/grill.md'), {
        session: { target: 'milestone', project: { name: 'Portal' }, milestone, instructions: 'Grill' },
        context,
      }),
  };

  for (const [kind, build] of Object.entries(builders)) {
    it(`${kind}: every slot filled, each section at most once, untrusted text fenced`, () => {
      const prompt = build();
      assert.doesNotMatch(prompt, /\{\{\w+\}\}/);
      for (const { key, text } of context.sections) {
        const count = prompt.split(text.replaceAll('<<<', '').replaceAll('>>>', '').replaceAll('~~~~', '~~~')).length - 1;
        assert.ok(count <= 1, `${kind}: ${key} appears ${count} times`);
      }
      assert.doesNotMatch(prompt, /<<<x>>>/);
    });
  }

  it('only the design task prompt carries the protocol', () => {
    for (const [kind, build] of Object.entries(builders)) {
      assert.equal(build().includes('Build bottom up.'), kind === 'designTask', kind);
    }
  });

  it('the design check prompt carries the design-system link', () => {
    assert.match(builders.designCheck(), /DS: https:\/\/www\.figma\.com\/design\/ds\/DS/);
  });
});
