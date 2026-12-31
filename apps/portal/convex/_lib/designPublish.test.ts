/**
 * The publish step (ADR-0018): Design system tasks first, a stop while a
 * library change waits on Peter, Published, then Screens tasks.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Doc } from '../_generated/dataModel';
import { claimNext, completeTask } from '../agent';
import { approveDesign, listForProject, markDesignPublished, requestDesignChanges } from '../milestones';
import {
  DESIGN_APPROVAL_NEEDS_PUBLISH,
  DESIGN_APPROVAL_NEEDS_SCREENS,
  ONLY_PETER_PUBLISHES,
  PUBLISH_NEEDS_DONE,
  PUBLISH_NOTHING,
  publishStopShows,
} from './designApproval';
import { designGate, PUBLISH_ASK_PREFIX, type GateRow } from './designGate';
import {
  affectsLine,
  designPublishAfter,
  figmaLinkNamesAfter,
  figmaLinkViews,
  libraryReport,
  PARTS_UNKNOWN_LINE,
  publishSummary,
  type LibraryPart,
} from './designPublish';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { proposedTasksDecision } from './milestoneBot';
import type { MilestoneRoadmapView } from './milestones';
import { classifyClaimable, type ClaimRow } from './milestoneTaskSet';
import { PORTAL_MILESTONE_TASK_SOURCE } from './milestoneTasks';
import { seedMilestoneWorld } from './seedRows.testkit';

const RUNNER = 'peter-mac';
const REPO = 'warehauscollective/warehaus';
const SYSTEM_FILE = 'https://www.figma.com/design/SYS/Design-System';
const APP_FILE = 'https://www.figma.com/design/APP/Studio-App';
const INPUTS = `${SYSTEM_FILE}?node-id=1-2`;
const PROJECTS = `${APP_FILE}?node-id=3-4`;

const rejectsWith = (text: string) => (err: Error) => String((err as { data?: unknown }).data ?? err.message).includes(text);
const part = (fields: Partial<LibraryPart> = {}): LibraryPart => ({
  name: 'SearchField',
  layer: 'Primitives',
  change: 'changed',
  note: 'clear button',
  affects: [],
  ...fields,
});
const design = (step: string | null, done = false, name = 'Design it'): GateRow => ({
  kind: 'design',
  name,
  designStep: step,
  status: done ? 'Done' : 'To Do',
  isDone: done,
});
const buildRow: GateRow = { status: 'To Do', isDone: false };

describe('library report', () => {
  it('reads the changed parts and drops what is not one', () => {
    assert.equal(libraryReport(undefined), null);
    assert.equal(libraryReport({ parts: [] }), null);
    assert.deepEqual(libraryReport({ changed: false, parts: [part()] }), { changed: false, parts: [] });
    const report = libraryReport({
      changed: true,
      parts: [
        { name: ' ListRow ', layer: 'Patterns', change: 'breaking', note: 'subtitle\nrenamed', affects: ['Projects list', 'Projects list', 3] },
        { name: 'Chip', layer: 'Primitives', change: 'changed', affects: ['ignored'] },
        { name: '', change: 'new' },
        { name: 'X', change: 'renamed' },
      ],
    });
    assert.deepEqual(report?.parts, [
      { name: 'ListRow', layer: 'Patterns', change: 'breaking', note: 'subtitle renamed', affects: ['Projects list'] },
      { name: 'Chip', layer: 'Primitives', change: 'changed', note: '', affects: [] },
    ]);
  });

  it('opens the stop only for a changed library, and with parts unknown for an older runner', () => {
    const base = { stored: null, links: [INPUTS], at: 5 };
    const changed = { changed: true, parts: [part()] };
    assert.deepEqual(designPublishAfter({ ...base, step: 'system', report: changed }), { parts: [part()], links: [INPUTS], requestedAt: 5 });
    assert.equal(designPublishAfter({ ...base, step: 'system', report: { changed: false, parts: [] } }), null);
    assert.deepEqual(designPublishAfter({ ...base, step: 'system', report: null })?.parts, []);
    assert.equal(designPublishAfter({ ...base, step: 'setup', report: null }), null);
    for (const step of ['screens', null] as const) assert.equal(designPublishAfter({ ...base, step, report: changed }), null);
  });

  it('adds parts up until Peter publishes, then starts again', () => {
    const stored = { parts: [part({ change: 'new', note: 'new component' }), part({ name: 'Row', change: 'breaking', affects: ['A'] })], links: [INPUTS], requestedAt: 1 };
    const report = { changed: true, parts: [part({ name: 'searchfield' }), part({ name: 'Row', note: 'gap' }), part({ name: 'Tab' })] };
    const next = designPublishAfter({ stored, step: 'system', report, links: [], at: 9 });
    assert.deepEqual(next?.parts.map((p) => [p.name, p.change, p.note, p.affects]), [
      ['searchfield', 'new', 'new component', []],
      ['Row', 'breaking', 'clear button', ['A']],
      ['Tab', 'changed', 'clear button', []],
    ]);
    const again = designPublishAfter({ stored: { ...stored, publishedAt: 3 }, step: 'system', report, links: [], at: 9 });
    assert.deepEqual([again?.parts.length, again?.links, again?.publishedAt], [3, [], undefined]);
  });

  it('says what changed in one line', () => {
    assert.equal(publishSummary({ parts: [] }), PARTS_UNKNOWN_LINE);
    assert.equal(publishSummary({ parts: [part()] }), '1 part changed.');
    assert.equal(
      publishSummary({ parts: [part(), part({ name: 'B' }), part({ name: 'C', change: 'breaking', affects: ['X', 'Y'] })] }),
      '3 parts changed. 1 breaking change affects 2 screens.',
    );
    assert.equal(affectsLine([]), null);
    assert.equal(affectsLine(['Projects list', 'Milestone overview']), 'Affects Projects list and Milestone overview.');
  });
});

describe('design steps in the gate', () => {
  const claimable = (rows: GateRow[], milestone: Parameters<typeof classifyClaimable>[1] = {}) =>
    classifyClaimable(
      rows.map((row, index): ClaimRow => ({ ...row, id: String(index), milestoneId: 'm', source: PORTAL_MILESTONE_TASK_SOURCE, milestoneOrder: index }) as ClaimRow),
      milestone,
    ).nextClaimable?.id ?? null;

  it('runs Design system, then waits for Published, then Screens', () => {
    const rows = (system: boolean, screens: boolean) => [design('screens', screens), design('system', system), buildRow];
    // The Screens task is first in the list and still waits.
    assert.equal(claimable(rows(false, false)), '1');
    assert.equal(claimable(rows(true, false), { designPublish: {} }), null);
    assert.equal(claimable(rows(true, false), { designPublish: { publishedAt: 1 } }), '0');
    assert.equal(claimable(rows(true, false)), '0');
    assert.equal(designGate(rows(true, false), null, null, {}).phase, 'publish');
    assert.equal(designGate(rows(false, false), null, null, {}).phase, 'designs');
    assert.equal(designGate(rows(true, true), null, null, { publishedAt: 1 }).phase, 'design-approval');
  });

  it('treats a design task with no step as Screens beside a Design system task, and as before without one', () => {
    assert.equal(claimable([design(null), design('system')]), '1');
    assert.equal(claimable([design(null), design(null)]), '0');
    assert.equal(designGate([design(null, true), buildRow], null).stepped, false);
  });

  it('shows the stop to staff only, once no Design system task is open', () => {
    const gate = { publishPending: true, openSystem: 0, openSetup: 0, setupLocked: false };
    assert.equal(publishStopShows({ staff: true, status: 'Building', gate }), true);
    assert.equal(publishStopShows({ staff: true, status: 'Ready to Ship', gate }), true);
    assert.equal(publishStopShows({ staff: false, status: 'Building', gate }), false);
    assert.equal(publishStopShows({ staff: true, status: 'Shipped', gate }), false);
    assert.equal(publishStopShows({ staff: true, status: 'Building', gate: { ...gate, openSystem: 1 } }), false);
    assert.equal(publishStopShows({ staff: true, status: 'Building' }), false);
  });

  it('takes a step on a proposed design task only', () => {
    const tasks = (step: unknown, kind = 'design') => proposedTasksDecision(['A', 'B', { title: 'C', kind, step }]);
    const ok = tasks('system');
    assert.equal(ok.ok && ok.tasks[2]?.step, 'system');
    assert.equal(tasks('library').ok, false);
    assert.equal(tasks('screens', 'build').ok, false);
  });
});

describe('section links by file', () => {
  const sourceLinks = [
    { id: 'a', url: SYSTEM_FILE, kind: 'figma' as const, name: 'Portal Design System', designSystem: true as const },
    { id: 'b', url: APP_FILE, kind: 'figma' as const, name: 'Studio App', slot: 'app' as const },
  ];
  const names = [
    { url: INPUTS, name: '01 · Inputs', page: 'Primitives', file: 'system' as const },
    { url: PROJECTS, name: '02 · Projects', page: 'Projects', file: 'screens' as const },
  ];

  it('keeps names only for links the milestone keeps, and skips a no-op', () => {
    const next = figmaLinkNamesAfter(undefined, [{ url: INPUTS, name: '01 · Inputs' }, { url: PROJECTS, name: 'x' }, { url: 'nope' }], [INPUTS], 'system');
    assert.deepEqual(next, [{ url: INPUTS, name: '01 · Inputs', file: 'system' }]);
    assert.equal(figmaLinkNamesAfter(next ?? [], [], [INPUTS], 'system'), null);
  });

  it('lists the App file first, and only the library while it waits to be published', () => {
    const input = { urls: [INPUTS, PROJECTS, 'https://www.figma.com/design/OLD/X?node-id=5-6'], names, sourceLinks };
    assert.deepEqual(figmaLinkViews(input).map((view) => [view.label, view.detail, view.file]), [
      ['02 · Projects', 'Studio App', 'screens'],
      ['01 · Inputs', 'Portal Design System · Primitives', 'system'],
      ['Section 5:6', null, null],
    ]);
    const waiting = figmaLinkViews({ ...input, publish: { parts: [], links: [INPUTS], requestedAt: 1 } });
    assert.deepEqual(waiting.map((view) => view.url), [INPUTS]);
  });

  it('names the file a link is in when the project has several', () => {
    const site = 'https://www.figma.com/design/SITE1/Site';
    const several = [...sourceLinks, { id: 'c', url: site, kind: 'figma' as const, name: 'Marketing site', slot: 'website' as const }];
    const [view] = figmaLinkViews({ urls: [`${site}?node-id=1-2`], names: undefined, sourceLinks: several });
    assert.deepEqual([view?.file, view?.detail], ['screens', 'Marketing site']);
  });

  it('uses the task step when one file does both jobs', () => {
    const one = [sourceLinks[0]!, { ...sourceLinks[0]!, id: 'one', slot: 'app' as const, designSystem: undefined }];
    const url = `${SYSTEM_FILE}?node-id=9-9`;
    assert.equal(figmaLinkViews({ urls: [url], names: [{ url, file: 'screens' }], sourceLinks: one })[0]?.file, 'screens');
    assert.equal(figmaLinkViews({ urls: [url], names: undefined, sourceLinks: one })[0]?.file, null);
  });
});

describe('the publish stop, end to end', () => {
  type Claimed = { kind: string; runId: string; task?: { id: string; step: string | null }; context?: { sections: Array<{ key?: string; text: string }> } } | null;

  function world(t: MemoryCtx, options: { screens?: boolean; build?: boolean } = {}) {
    const seeded = seedMilestoneWorld(t, { status: 'Building', branch: 'milestone/two-file' }, { agentRepo: REPO });
    let order = 0;
    const task = (name: string, fields: Record<string, unknown> = {}) =>
      seeded.task({ name, source: PORTAL_MILESTONE_TASK_SOURCE, notionPageId: `${PORTAL_MILESTONE_TASK_SOURCE}:${name}`, milestoneOrder: order++, ...fields });
    const systemId = task('Design the search field', { kind: 'design', designStep: 'system' });
    const screensId = options.screens === false ? null : task('Design the projects list', { kind: 'design', designStep: 'screens' });
    const buildId = options.build === false ? null : task('Build the projects list');
    return { ...seeded, systemId, screensId, buildId };
  }
  const claim = (t: MemoryCtx) => t.call<Claimed>(claimNext, { runnerId: RUNNER, repos: [REPO] });
  const finish = (t: MemoryCtx, runId: string, fields: Record<string, unknown> = {}) =>
    t.call(completeTask, { runnerId: RUNNER, runId, status: 'done', ...fields });
  const LIBRARY = { changed: true, parts: [part({ change: 'breaking', affects: ['Projects list'] })] };
  const openDesignAsks = (t: MemoryCtx) => t.rows('milestoneNotes').filter((note) => note.open === true && note.reason === 'design');
  const milestoneRow = (t: MemoryCtx, id: string) => t.row(id) as Doc<'milestones'>;

  it('stops on a changed library, asks Peter, and starts Screens after Published', async () => {
    const t = memoryCtx();
    const { milestoneId, projectId, systemId, screensId } = world(t);
    const first = await claim(t);
    assert.deepEqual([first?.task?.id, first?.task?.step], [systemId, 'system']);
    assert.match(JSON.stringify(first?.context), /This task: Design system step/);
    await finish(t, first!.runId, { figmaFrameUrls: [INPUTS], figmaLinks: [{ url: INPUTS, name: '01 · Inputs', page: 'Primitives' }], library: LIBRARY });

    assert.equal((await claim(t))?.kind, 'none');
    const asks = openDesignAsks(t);
    assert.equal(asks.length, 1);
    assert.ok(String(asks[0]?.body).startsWith(PUBLISH_ASK_PREFIX));
    const [tile] = await t.call<MilestoneRoadmapView[]>(listForProject, { projectId }, { as: 'staff' });
    assert.equal(tile?.designGate?.phase, 'publish');
    assert.equal(tile?.figmaLinks?.[0]?.label, '01 · Inputs');
    await assert.rejects(t.call(approveDesign, { milestoneId }, { as: 'peter' }), rejectsWith(DESIGN_APPROVAL_NEEDS_PUBLISH));
    await assert.rejects(t.call(markDesignPublished, { milestoneId }, { as: 'staff' }), rejectsWith(ONLY_PETER_PUBLISHES));

    await t.call(markDesignPublished, { milestoneId }, { as: 'peter' });
    assert.ok(milestoneRow(t, milestoneId).designPublish?.publishedAt);
    assert.equal(openDesignAsks(t).length, 0);
    const again = await t.call<{ already: boolean }>(markDesignPublished, { milestoneId }, { as: 'peter' });
    assert.equal(again.already, true);
    await assert.rejects(t.call(approveDesign, { milestoneId }, { as: 'peter' }), rejectsWith(DESIGN_APPROVAL_NEEDS_SCREENS));

    const second = await claim(t);
    assert.deepEqual([second?.task?.id, second?.task?.step], [screensId, 'screens']);
    await finish(t, second!.runId, { figmaFrameUrls: [PROJECTS] });
    assert.ok(String(openDesignAsks(t)[0]?.body).startsWith('Approve designs:'));
    await t.call(approveDesign, { milestoneId }, { as: 'peter' });
    assert.ok(milestoneRow(t, milestoneId).designApprovedAt);
  });

  it('does not stop when the library did not change', async () => {
    const t = memoryCtx();
    const { milestoneId, screensId } = world(t);
    const first = await claim(t);
    await finish(t, first!.runId, { figmaFrameUrls: [], library: { changed: false, parts: [] } });
    assert.equal(milestoneRow(t, milestoneId).designPublish, undefined);
    assert.equal((await claim(t))?.task?.id, screensId);
    await assert.rejects(t.call(markDesignPublished, { milestoneId }, { as: 'peter' }), rejectsWith(PUBLISH_NOTHING));
  });

  it('sends requested changes back to the Design system step and keeps the stop', async () => {
    const t = memoryCtx();
    const { milestoneId, systemId } = world(t);
    const first = await claim(t);
    await finish(t, first!.runId, { figmaFrameUrls: [INPUTS], library: LIBRARY });
    const result = await t.call<{ taskIds: string[] }>(requestDesignChanges, { milestoneId, notes: 'Smaller icon', taskIds: [systemId] }, { as: 'peter' });
    assert.equal((t.row(result.taskIds[0]!) as Doc<'tasks'>).designStep, 'system');
    assert.equal(openDesignAsks(t).length, 0);
    await assert.rejects(t.call(markDesignPublished, { milestoneId }, { as: 'peter' }), rejectsWith(PUBLISH_NEEDS_DONE));
    const next = await claim(t);
    assert.equal(next?.task?.id, result.taskIds[0]);
    // The second run touched nothing new: the first change still waits.
    await finish(t, next!.runId, { library: { changed: false, parts: [] } });
    assert.equal(openDesignAsks(t).length, 1);
  });

  it('keeps the publish Ask when a library-only milestone reaches Ready to Ship', async () => {
    const t = memoryCtx();
    const { milestoneId } = world(t, { screens: false, build: false });
    const first = await claim(t);
    await finish(t, first!.runId, { figmaFrameUrls: [INPUTS], library: LIBRARY });
    assert.equal(milestoneRow(t, milestoneId).status, 'Ready to Ship');
    assert.equal(openDesignAsks(t).length, 1);
    await t.call(markDesignPublished, { milestoneId }, { as: 'peter' });
    assert.equal(openDesignAsks(t).length, 0);
  });

  it('takes Published on a new design system as its approval', async () => {
    const t = memoryCtx();
    const { milestoneId, task } = world(t);
    task({
      name: 'Set up design system',
      kind: 'design',
      milestoneOrder: -1,
      source: PORTAL_MILESTONE_TASK_SOURCE,
      notionPageId: `${PORTAL_MILESTONE_TASK_SOURCE}:setup`,
    });
    const setup = await claim(t);
    assert.equal(setup?.task?.step, 'setup');
    await finish(t, setup!.runId, { figmaFrameUrls: [SYSTEM_FILE], library: { changed: true, parts: [] } });
    assert.ok(String(openDesignAsks(t)[0]?.body).startsWith(PUBLISH_ASK_PREFIX));
    await t.call(markDesignPublished, { milestoneId }, { as: 'peter' });
    assert.ok(milestoneRow(t, milestoneId).designSystemApprovedAt);
    assert.equal((await claim(t))?.task?.step, 'system');
  });
});
