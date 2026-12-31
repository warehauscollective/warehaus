import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  runnerSources,
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NAME_REQUIRED,
  SOURCE_LINK_NAME_TOO_LONG,
  SOURCE_LINK_NOTE_MAX,
  SOURCE_LINK_NOT_FOUND,
  SOURCE_LINK_ORDER_MISMATCH,
  SOURCE_LINK_URL_INVALID,
  DESIGN_SYSTEM_REQUIRED,
  SLOT_NOT_FIGMA,
  addSourceLink,
  builtFileLinks,
  defaultBuiltLink,
  designSystemLink,
  figmaFileKey,
  isFigmaUrl,
  linkSlot,
  mergeSeed,
  moveSourceLink,
  normalizeSourceLink,
  otherSourceLinks,
  removeSourceLink,
  reorderSourceLinks,
  sameSourceLinks,
  seedFromNotion,
  setLinkSlot,
  updateSourceLink,
  type SourceLink,
} from './sourceLinks';
import { add, remove, reorder, setSlot, update } from '../projectSourceLinks';
import { upsertProject } from '../sync/upsert';
import { PortalAuthError } from './identity';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedOrg, seedProject } from './seedRows.testkit';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const FIGMA = 'https://www.figma.com/design/abc/File';
const DOCS = 'https://docs.example.com/spec';

const link = (id: string, fields: Partial<SourceLink> = {}): SourceLink => ({
  id,
  url: `https://example.com/${id}`,
  kind: 'other',
  name: id,
  ...fields,
});

describe('normalizeSourceLink', () => {
  it('trims the fields and keeps an http(s) URL', () => {
    const result = normalizeSourceLink({ url: `  ${FIGMA}  `, kind: 'figma', name: '  Main file ', note: '  Screens  ' });
    assert.deepEqual(result, { ok: true, link: { url: FIGMA, kind: 'figma', name: 'Main file', note: 'Screens' } });
  });

  it('refuses a URL that is not http or https', () => {
    for (const url of ['', '   ', 'figma.com/design/x', 'ftp://example.com/a', 'javascript:alert(1)', 'mailto:a@b.co']) {
      assert.deepEqual(normalizeSourceLink({ url, kind: 'other', name: 'X' }), { ok: false, error: SOURCE_LINK_URL_INVALID });
    }
    assert.equal(normalizeSourceLink({ url: 'http://example.com', kind: 'other', name: 'X' }).ok, true);
  });

  it('requires a name of at most 120 characters', () => {
    assert.deepEqual(normalizeSourceLink({ url: FIGMA, kind: 'figma', name: '  ' }), { ok: false, error: SOURCE_LINK_NAME_REQUIRED });
    assert.deepEqual(normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'a'.repeat(121) }), {
      ok: false,
      error: SOURCE_LINK_NAME_TOO_LONG,
    });
    assert.equal(normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'a'.repeat(120) }).ok, true);
  });

  it('makes the note one line of at most 200 characters and drops an empty one', () => {
    const multi = normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'F', note: 'Dashboard\nand\r\n  projects' });
    assert.equal(multi.ok && multi.link.note, 'Dashboard and projects');
    const long = normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'F', note: 'x'.repeat(500) });
    assert.equal(long.ok && long.link.note?.length, SOURCE_LINK_NOTE_MAX);
    const empty = normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'F', note: ' \n ' });
    assert.equal(empty.ok && 'note' in empty.link, false);
    const none = normalizeSourceLink({ url: FIGMA, kind: 'figma', name: 'F', note: null });
    assert.equal(none.ok && 'note' in none.link, false);
  });
});

describe('seedFromNotion', () => {
  it('names the Figma link Figma and the Docs URL Docs', () => {
    const seeded = seedFromNotion(FIGMA, DOCS);
    assert.deepEqual(
      seeded.map(({ url, kind, name }) => ({ url, kind, name })),
      [
        { url: FIGMA, kind: 'figma', name: 'Figma' },
        { url: DOCS, kind: 'doc', name: 'Docs' },
      ],
    );
    assert.equal(new Set(seeded.map((l) => l.id)).size, 2);
  });

  it('skips empty and invalid values', () => {
    assert.deepEqual(seedFromNotion(undefined, null), []);
    assert.deepEqual(seedFromNotion('', 'not a url'), []);
    assert.deepEqual(seedFromNotion('  ', DOCS).map((l) => l.kind), ['doc']);
  });

  it('keeps links already in the list and skips a URL it holds', () => {
    const existing = [link('a', { url: FIGMA })];
    const merged = mergeSeed(existing, seedFromNotion(FIGMA, DOCS));
    assert.deepEqual(merged.map((l) => l.url), [FIGMA, DOCS]);
    assert.equal(merged[0], existing[0]);
  });

  it('never seeds past the limit', () => {
    const full = Array.from({ length: SOURCE_LINK_LIMIT }, (_, i) => link(`l${i}`));
    assert.equal(mergeSeed(full, seedFromNotion(FIGMA, DOCS)).length, SOURCE_LINK_LIMIT);
  });
});

describe('reorder and move', () => {
  const list = [link('a'), link('b'), link('c')];

  it('reorders by the full id list', () => {
    assert.deepEqual(reorderSourceLinks(list, ['c', 'a', 'b'])?.map((l) => l.id), ['c', 'a', 'b']);
  });

  it('refuses a list that is not the same set', () => {
    assert.equal(reorderSourceLinks(list, ['a', 'b']), null);
    assert.equal(reorderSourceLinks(list, ['a', 'b', 'b']), null);
    assert.equal(reorderSourceLinks(list, ['a', 'b', 'x']), null);
    assert.equal(reorderSourceLinks(list, ['a', 'b', 'c', 'd']), null);
  });

  it('moves one link and clamps the index', () => {
    assert.deepEqual(moveSourceLink(list, 'c', 0)?.map((l) => l.id), ['c', 'a', 'b']);
    assert.deepEqual(moveSourceLink(list, 'a', 99)?.map((l) => l.id), ['b', 'c', 'a']);
    assert.deepEqual(moveSourceLink(list, 'b', -3)?.map((l) => l.id), ['b', 'a', 'c']);
    assert.equal(moveSourceLink(list, 'x', 0), null);
  });

  it('compares lists by value and order', () => {
    assert.equal(sameSourceLinks(list, list.map((l) => ({ ...l }))), true);
    assert.equal(sameSourceLinks(list, [list[1], list[0], list[2]]), false);
    assert.equal(sameSourceLinks([link('a')], [link('a', { note: 'n' })]), false);
  });
});

type Saved = { ok: true; wrote: boolean; sourceLinks: SourceLink[]; id?: string };

function project(t: MemoryCtx, fields: Record<string, unknown> = {}) {
  const orgId = seedOrg(t);
  return seedProject(t, orgId, fields);
}

const links = (t: MemoryCtx, projectId: string) => (t.row(projectId)?.sourceLinks ?? []) as SourceLink[];

describe('file slots', () => {
  const figma = (id: string, fields: Partial<SourceLink> = {}) => link(id, { url: `${FIGMA}-${id}`, kind: 'figma', ...fields });
  const saved = (result: ReturnType<typeof setLinkSlot>): SourceLink[] => {
    assert.ok(result.ok, result.ok ? '' : result.error);
    return result.links;
  };

  it('holds one Design system file and moves the old one out of the slot', () => {
    const next = saved(setLinkSlot([figma('a', { designSystem: true }), figma('b', { slot: 'app' })], 'b', 'designSystem'));
    assert.deepEqual(next.map(linkSlot), [null, 'designSystem']);
    assert.equal('designSystem' in next[0], false);
    assert.equal('slot' in next[1], false);
  });

  it('holds several files of one kind, listed App, Website, Marketing', () => {
    const list = [figma('m1', { slot: 'marketing' }), figma('w', { slot: 'website' }), figma('m2', { slot: 'marketing' }), figma('a', { slot: 'app' }), link('doc')];
    assert.deepEqual(builtFileLinks(list).map((l) => l.id), ['a', 'w', 'm1', 'm2']);
    assert.deepEqual(otherSourceLinks(list).map((l) => l.id), ['doc']);
  });

  it('defaults to the App file, or the only file, or none', () => {
    const app = figma('a', { slot: 'app' });
    const site = figma('w', { slot: 'website' });
    const ads = figma('m', { slot: 'marketing' });
    assert.equal(defaultBuiltLink([site, app])?.id, 'a');
    assert.equal(defaultBuiltLink([site])?.id, 'w');
    assert.equal(defaultBuiltLink([site, ads]), null);
    assert.equal(defaultBuiltLink(undefined), null);
  });

  it('never empties the Design system slot', () => {
    const list = [figma('a', { designSystem: true })];
    const refused = { ok: false, error: DESIGN_SYSTEM_REQUIRED };
    assert.deepEqual(removeSourceLink(list, 'a'), refused);
    assert.deepEqual(setLinkSlot(list, 'a', null), refused);
    assert.deepEqual(setLinkSlot(list, 'a', 'app'), refused);
  });

  it('takes only links to Figma', () => {
    const refused = { ok: false, error: SLOT_NOT_FIGMA };
    assert.deepEqual(setLinkSlot([link('a')], 'a', 'app'), refused);
    assert.deepEqual(addSourceLink([], link('a', { kind: 'figma' }), 'website'), refused);
    assert.deepEqual(setLinkSlot([figma('a')], 'x', 'app'), { ok: false, error: SOURCE_LINK_NOT_FOUND });
    assert.equal(linkSlot(link('a', { designSystem: true })), null);
    assert.equal(isFigmaUrl(FIGMA), true);
    for (const url of ['', 'https://evilfigma.com/design/a', 'https://figma.com.evil.test/design/a']) assert.equal(isFigmaUrl(url), false);
  });

  it('keeps the slot through an edit, and refuses an edit away from Figma', () => {
    const list = [figma('a', { slot: 'website' })];
    assert.equal(linkSlot(saved(updateSourceLink(list, figma('a', { name: 'Renamed' })))[0]), 'website');
    assert.deepEqual(updateSourceLink(list, link('a', { kind: 'doc' })), { ok: false, error: SLOT_NOT_FIGMA });
  });

  it('counts a slot as a change', () => {
    assert.equal(sameSourceLinks([figma('a')], [figma('a', { designSystem: true })]), false);
    assert.equal(sameSourceLinks([figma('a', { slot: 'app' })], [figma('a', { slot: 'website' })]), false);
    assert.equal(sameSourceLinks([figma('a', { slot: 'app' })], [figma('a', { slot: 'app' })]), true);
  });
});

describe('project source link mutations', () => {
  it('adds, updates, removes and reorders on one read of the project', async () => {
    const t = memoryCtx();
    const projectId = project(t);
    const first = await t.call<Saved>(add, { projectId, url: FIGMA, kind: 'figma', name: ' Main ', note: 'All\nscreens' }, { as: 'staff' });
    assert.equal(first.wrote, true);
    assert.deepEqual(links(t, projectId), [{ id: first.id, url: FIGMA, kind: 'figma', name: 'Main', note: 'All screens' }]);
    const second = await t.call<Saved>(add, { projectId, url: DOCS, kind: 'doc', name: 'Spec' }, { as: 'staff' });

    await t.call(update, { projectId, id: first.id!, url: FIGMA, kind: 'figma', name: 'Main file', note: null }, { as: 'staff' });
    assert.deepEqual(links(t, projectId)[0], { id: first.id, url: FIGMA, kind: 'figma', name: 'Main file' });

    await t.call(reorder, { projectId, ids: [second.id!, first.id!] }, { as: 'staff' });
    assert.deepEqual(links(t, projectId).map((l) => l.id), [second.id, first.id]);

    await t.call(remove, { projectId, id: second.id! }, { as: 'staff' });
    assert.deepEqual(links(t, projectId).map((l) => l.id), [first.id]);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('refuses an invalid link and leaves the list', async () => {
    const t = memoryCtx();
    const projectId = project(t);
    await assert.rejects(t.call(add, { projectId, url: 'ftp://x', kind: 'other', name: 'X' }, { as: 'staff' }), {
      message: SOURCE_LINK_URL_INVALID,
    });
    await assert.rejects(t.call(add, { projectId, url: FIGMA, kind: 'figma', name: '' }, { as: 'staff' }), {
      message: SOURCE_LINK_NAME_REQUIRED,
    });
    await assert.rejects(t.call(update, { projectId, id: 'missing', url: FIGMA, kind: 'figma', name: 'F' }, { as: 'staff' }), {
      message: SOURCE_LINK_NOT_FOUND,
    });
    assert.equal(t.row(projectId)?.sourceLinks, undefined);
  });

  it('refuses a 21st link', async () => {
    const t = memoryCtx();
    const full = Array.from({ length: SOURCE_LINK_LIMIT }, (_, i) => link(`l${i}`));
    const projectId = project(t, { sourceLinks: full });
    await assert.rejects(t.call(add, { projectId, url: FIGMA, kind: 'figma', name: 'F' }, { as: 'staff' }), {
      message: SOURCE_LINK_LIMIT_REACHED,
    });
    assert.equal(links(t, projectId).length, SOURCE_LINK_LIMIT);
  });

  it('refuses a reorder that is not the same set', async () => {
    const t = memoryCtx();
    const projectId = project(t, { sourceLinks: [link('a'), link('b')] });
    await assert.rejects(t.call(reorder, { projectId, ids: ['a'] }, { as: 'staff' }), { message: SOURCE_LINK_ORDER_MISMATCH });
    await assert.rejects(t.call(reorder, { projectId, ids: ['a', 'x'] }, { as: 'staff' }), { message: SOURCE_LINK_ORDER_MISMATCH });
    assert.deepEqual(links(t, projectId).map((l) => l.id), ['a', 'b']);
  });

  it('skips the patch when nothing changes', async () => {
    const t = memoryCtx();
    const a = link('a', { url: FIGMA, kind: 'figma', name: 'Main', note: 'Screens' });
    const projectId = project(t, { sourceLinks: [a, link('b')] });
    const same = await t.call<Saved>(update, { projectId, id: 'a', url: ` ${FIGMA} `, kind: 'figma', name: 'Main ', note: 'Screens' }, { as: 'staff' });
    assert.equal(same.wrote, false);
    assert.equal((await t.call<Saved>(reorder, { projectId, ids: ['a', 'b'] }, { as: 'staff' })).wrote, false);
    assert.equal((await t.call<Saved>(remove, { projectId, id: 'missing' }, { as: 'staff' })).wrote, false);
  });

  it('adds a file to a slot, moves the Design system slot, and skips no-op writes', async () => {
    const t = memoryCtx();
    const projectId = project(t, { sourceLinks: [link('a', { url: FIGMA, kind: 'figma' }), link('doc')] });
    const slots = () => links(t, projectId).map(linkSlot);
    assert.equal((await t.call<Saved>(setSlot, { projectId, id: 'a', slot: 'designSystem' }, { as: 'staff' })).wrote, true);
    assert.equal((await t.call<Saved>(setSlot, { projectId, id: 'a', slot: 'designSystem' }, { as: 'staff' })).wrote, false);
    const app = await t.call<Saved>(add, { projectId, url: `${FIGMA}2`, kind: 'figma', name: 'App', slot: 'app' }, { as: 'staff' });
    await t.call(add, { projectId, url: `${FIGMA}3`, kind: 'figma', name: 'App 2', slot: 'app' }, { as: 'staff' });
    assert.deepEqual(slots(), ['designSystem', null, 'app', 'app']);
    await t.call(setSlot, { projectId, id: app.id!, slot: 'designSystem' }, { as: 'staff' });
    assert.deepEqual(slots(), [null, null, 'designSystem', 'app']);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('refuses to remove the Design system file and to fill a slot with a doc', async () => {
    const t = memoryCtx();
    const projectId = project(t, { sourceLinks: [link('a', { url: FIGMA, kind: 'figma', designSystem: true }), link('doc')] });
    await assert.rejects(t.call(remove, { projectId, id: 'a' }, { as: 'staff' }), { message: DESIGN_SYSTEM_REQUIRED });
    await assert.rejects(t.call(setSlot, { projectId, id: 'doc', slot: 'app' }, { as: 'staff' }), { message: SLOT_NOT_FIGMA });
    await assert.rejects(t.call(add, { projectId, url: DOCS, kind: 'figma', name: 'X', slot: 'app' }, { as: 'staff' }), { message: SLOT_NOT_FIGMA });
    await t.call(update, { projectId, id: 'a', url: `${FIGMA}9`, kind: 'figma', name: 'New system' }, { as: 'staff' });
    assert.deepEqual(links(t, projectId)[0], { id: 'a', url: `${FIGMA}9`, kind: 'figma', name: 'New system', designSystem: true });
  });

  it('refuses a client and a signed-out caller', async () => {
    const t = memoryCtx();
    const projectId = project(t, { sourceLinks: [link('a'), link('b')] });
    for (const as of ['client', undefined] as const) {
      await assert.rejects(t.call(add, { projectId, url: FIGMA, kind: 'figma', name: 'F' }, { as }), PortalAuthError);
      await assert.rejects(t.call(update, { projectId, id: 'a', url: FIGMA, kind: 'figma', name: 'F' }, { as }), PortalAuthError);
      await assert.rejects(t.call(remove, { projectId, id: 'a' }, { as }), PortalAuthError);
      await assert.rejects(t.call(reorder, { projectId, ids: ['b', 'a'] }, { as }), PortalAuthError);
      await assert.rejects(t.call(setSlot, { projectId, id: 'a', slot: null }, { as }), PortalAuthError);
    }
    assert.deepEqual(links(t, projectId).map((l) => l.id), ['a', 'b']);
  });
});

describe('Notion seed on project upsert', () => {
  const pulled = (orgId: string, fields: Record<string, unknown> = {}) => ({
    notionPageId: 'page-seeded',
    orgId,
    name: 'Seeded',
    status: 'Active',
    type: [],
    archive: false,
    publishToWarehaus: true,
    figmaLink: FIGMA,
    docsUrl: DOCS,
    ...fields,
  });

  it('copies the Figma Link and Docs URL once and never again', async () => {
    const t = memoryCtx();
    const orgId = seedOrg(t);
    const projectId = await t.call<string>(upsertProject, pulled(orgId));
    assert.deepEqual(
      links(t, projectId).map(({ kind, name, url }) => ({ kind, name, url })),
      [
        { kind: 'figma', name: 'Figma', url: FIGMA },
        { kind: 'doc', name: 'Docs', url: DOCS },
      ],
    );
    const seededAt = t.row(projectId)?.sourceLinksSeededAt;
    assert.equal(typeof seededAt, 'number');

    // Staff remove the Docs link; a later pull with new Notion values leaves the list.
    await t.call(remove, { projectId, id: links(t, projectId)[1].id }, { as: 'staff' });
    await t.call(upsertProject, pulled(orgId, { figmaLink: 'https://www.figma.com/design/new/Other', docsUrl: DOCS }));
    assert.deepEqual(links(t, projectId).map((l) => l.url), [FIGMA]);
    assert.equal(t.row(projectId)?.sourceLinksSeededAt, seededAt);
  });

  it('keeps links already on an unseeded project and marks a project with no links seeded', async () => {
    const t = memoryCtx();
    const orgId = seedOrg(t);
    const projectId = seedProject(t, orgId, { notionPageId: 'page-seeded', sourceLinks: [link('kept')] });
    await t.call(upsertProject, pulled(orgId));
    assert.deepEqual(links(t, projectId).map((l) => l.name), ['kept', 'Figma', 'Docs']);

    const bare = await t.call<string>(upsertProject, pulled(orgId, { notionPageId: 'page-bare', figmaLink: undefined, docsUrl: 'nope' }));
    assert.deepEqual(t.row(bare)?.sourceLinks, []);
    assert.equal(typeof t.row(bare)?.sourceLinksSeededAt, 'number');
  });

  it('nothing on the Notion pull or push paths names sourceLinks', () => {
    for (const path of ['../sync/pull.ts', '../sync/outbox.ts', '../sync/outboxWork.ts', '../sync/projectCreateWrite.ts', '../sync/notionApi.ts']) {
      assert.doesNotMatch(read(path), /sourceLinks/, path);
    }
  });
});

describe('runnerSources', () => {
  const studio = { id: 's1', url: 'https://www.figma.com/design/k/Studio', kind: 'figma' as const, name: 'Studio', note: 'Screens' };
  const spec = { id: 's2', url: 'https://docs.example.com/spec', kind: 'doc' as const, name: 'Spec' };

  it('lists the project links in order, the first as main, then the milestone Figma link', () => {
    assert.deepEqual(runnerSources([studio, spec], ' https://www.figma.com/design/k/m?node-id=1-2 '), [
      { url: studio.url, kind: 'figma', name: 'Studio', note: 'Screens', main: true },
      { url: spec.url, kind: 'doc', name: 'Spec' },
      { url: 'https://www.figma.com/design/k/m?node-id=1-2', kind: 'figma', name: 'Milestone Figma' },
    ]);
  });

  it('makes the App file the main source wherever it sits in the list', () => {
    const list = [spec, { ...studio, designSystem: true as const }, { ...studio, id: 's3', url: 'https://www.figma.com/design/a/App', name: 'App', slot: 'app' as const }];
    assert.deepEqual(runnerSources(list, null).filter((source) => source.main).map((source) => source.name), ['App']);
  });

  it('skips the milestone Figma link when the list holds it, or it is empty or invalid', () => {
    assert.deepEqual(runnerSources([studio], studio.url).length, 1);
    assert.deepEqual(runnerSources([studio], '').length, 1);
    assert.deepEqual(runnerSources([studio], 'not a url').length, 1);
    assert.deepEqual(runnerSources(undefined, null), []);
  });

  it('gives a milestone Figma link alone when the project has no links', () => {
    assert.deepEqual(runnerSources([], 'https://www.figma.com/design/k/m'), [
      { url: 'https://www.figma.com/design/k/m', kind: 'figma', name: 'Milestone Figma' },
    ]);
  });
});

describe('figmaFileKey', () => {
  it('reads the file key of a Figma link', () => {
    assert.equal(figmaFileKey('https://www.figma.com/design/E9GF/Name?node-id=0-1'), 'E9GF');
    assert.equal(figmaFileKey('https://figma.com/file/AbC1/Old'), 'AbC1');
    assert.equal(figmaFileKey('https://www.figma.com/proto/K2'), 'K2');
    assert.equal(figmaFileKey('https://www.figma.com/design/Main/branch/Br4/Name'), 'Br4');
  });

  it('is null for anything else', () => {
    for (const url of ['', 'not a url', 'https://example.com/design/abc', 'https://www.figma.com/files/team', 'https://evilfigma.com/design/abc']) {
      assert.equal(figmaFileKey(url), null);
    }
  });
});
