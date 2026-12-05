import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createForToken, createInNotion, insertPortalProject, prepare, prepareForToken } from '../projectCreate';
import { enqueue } from '../sync/outbox';
import { hideUnseen } from '../sync/hide';
import { memoryCtx, type MemoryCtx, type Respond } from './memoryCtx.testkit';
import { seedContact, seedOrg } from './seedRows.testkit';

const NOTION_CLIENT_PAGE = '5165ca6e-352e-45af-8918-98779fd76e61';

/** prepare, the outbox enqueue and the Portal insert really run. The Notion worker answers with a created page. */
function respondFor(t: MemoryCtx): Respond {
  return (run) => {
    if (run.name === 'projectCreate:prepare') return t.call(prepare, run.args);
    if (run.name === 'projectCreate:prepareForToken') return t.call(prepareForToken, run.args);
    if (run.name === 'projectCreate:insertPortalProject') return t.call(insertPortalProject, run.args);
    if (run.name === 'sync/outbox:enqueue') return t.call(enqueue, run.args);
    if (run.name === 'sync/outboxWork:processOne') {
      return { ok: true, notionPageId: 'page-new', projectId: 'proj-new', reused: false };
    }
    throw new Error(`unexpected ${run.kind} ${run.name}`);
  };
}

/** The Warehaus Internal staff org as convex/seed.ts makes it, with a staff contact on it. */
function staffWorld() {
  const t = memoryCtx();
  const staffOrgId = seedOrg(t, {
    slug: 'warehaus-internal',
    companyName: 'Warehaus Internal',
    notionPageId: 'seed-warehaus-org',
  });
  const authUserId = 'auth-internal-staff';
  seedContact(t, staffOrgId, { role: 'Warehaus Staff', authUserId, name: 'Maya Chen', email: 'maya@warehaus.test' });
  return { t, staffOrgId, as: { authUserId } };
}

describe('staff project create under any client', () => {
  const previous = process.env.NOTION_WRITEBACK_ENABLED;
  beforeEach(() => {
    process.env.NOTION_WRITEBACK_ENABLED = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.NOTION_WRITEBACK_ENABLED;
    else process.env.NOTION_WRITEBACK_ENABLED = previous;
  });

  it('a client with a Notion page keeps the Notion outbox path', async () => {
    const { t, as } = staffWorld();
    const orgId = seedOrg(t, { notionPageId: NOTION_CLIENT_PAGE, slug: 'harbor' });
    const created = await t.call(createInNotion, { orgId, name: 'Harbor', externalId: 'wh_prj_harbor' }, { as, respond: respondFor(t) });
    assert.deepEqual(created, { ok: true, projectId: 'proj-new', notionPageId: 'page-new', reused: false });
    assert.equal(t.rows('notionOutbox')[0]?.kind, 'project-create');
    assert.equal(t.runs.some((run) => run.name === 'projectCreate:insertPortalProject'), false);
  });

  it('the staff org has no Notion page: prepare no longer refuses it', async () => {
    const { t, staffOrgId, as } = staffWorld();
    const prepared = await t.call<{ ok: boolean; properties?: unknown; error?: string }>(prepare, {
      authUserId: as.authUserId,
      orgId: staffOrgId,
      name: 'Runner',
      externalId: 'wh_prj_runner',
      publish: true,
    });
    assert.equal(prepared.ok, true, prepared.error ?? "");
    assert.equal(prepared.properties, null);
  });

  it('creates a Portal-owned project under the Warehaus Internal staff org', async () => {
    const { t, staffOrgId, as } = staffWorld();
    t.reads.reset();
    const created = await t.call<{ ok: boolean; projectId?: string; error?: string }>(
      createInNotion,
      { orgId: staffOrgId, name: '  Runner  ', externalId: 'wh_prj_runner' },
      { as, respond: respondFor(t) },
    );
    assert.equal(created.ok, true, created.error ?? "");
    const project = t.row(created.projectId as string);
    assert.equal(project?.orgId, staffOrgId);
    assert.equal(project?.name, 'Runner');
    assert.equal(project?.source, 'portal');
    assert.equal(project?.externalId, 'wh_prj_runner');
    assert.equal(project?.notionPageId, 'portal-project:wh_prj_runner');
    assert.equal(project?.status, 'Inbox');
    assert.equal(project?.publishToWarehaus, true);
    assert.deepEqual(t.rows('notionOutbox'), []);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('creates a Portal-owned project under a client made in the Portal', async () => {
    const { t, as } = staffWorld();
    const orgId = seedOrg(t, { slug: 'north-wind', companyName: 'North Wind', notionPageId: 'portal-client:wh_cli_north-wind', source: 'portal' });
    t.reads.reset();
    const created = await t.call<{ ok: boolean; projectId?: string; reused?: boolean; error?: string }>(
      createInNotion,
      { orgId, name: 'Site', externalId: 'wh_prj_site' },
      { as, respond: respondFor(t) },
    );
    assert.equal(created.ok, true, created.error ?? "");
    assert.equal(created.reused, false);
    assert.equal(t.row(created.projectId as string)?.orgId, orgId);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);

    // A retry with the same External ID returns the same row.
    const again = await t.call<{ ok: boolean; projectId?: string; reused?: boolean }>(
      createInNotion,
      { orgId, name: 'Site', externalId: 'wh_prj_site' },
      { as, respond: respondFor(t) },
    );
    assert.equal(again.projectId, created.projectId);
    assert.equal(again.reused, true);
    assert.equal(t.rows('projects').length, 1);
  });

  it('write-back off creates a Portal-owned project even for a Notion client', async () => {
    process.env.NOTION_WRITEBACK_ENABLED = 'false';
    const { t, as } = staffWorld();
    const orgId = seedOrg(t, { notionPageId: NOTION_CLIENT_PAGE, slug: 'harbor' });
    const created = await t.call<{ ok: boolean; projectId?: string }>(
      createInNotion,
      { orgId, name: 'Harbor', externalId: 'wh_prj_harbor' },
      { as, respond: respondFor(t) },
    );
    assert.equal(created.ok, true);
    assert.equal(t.row(created.projectId as string)?.notionPageId, 'portal-project:wh_prj_harbor');
    assert.deepEqual(t.rows('notionOutbox'), []);
  });

  it('a staff API token can create under the staff org too', async () => {
    const { t, staffOrgId } = staffWorld();
    const created = await t.call<{ ok: boolean; projectId?: string }>(
      createForToken,
      { orgId: staffOrgId, name: 'Ops', externalId: 'wh_prj_ops' },
      { respond: respondFor(t) },
    );
    assert.equal(created.ok, true);
    assert.equal(t.row(created.projectId as string)?.publishToWarehaus, false);
  });

  it('still checks the name and External ID for a Portal-owned project', async () => {
    const { t, staffOrgId, as } = staffWorld();
    const refused = await t.call(createInNotion, { orgId: staffOrgId, name: ' ', externalId: 'nope' }, { as, respond: respondFor(t) });
    assert.deepEqual(refused, { ok: false, error: 'Name is required External ID must start with wh_prj_' });
    assert.deepEqual(t.rows('projects'), []);
  });

  it('refuses a non-staff caller and writes nothing', async () => {
    const { t, staffOrgId } = staffWorld();
    const denied = await t.call(
      createInNotion,
      { orgId: staffOrgId, name: 'Runner', externalId: 'wh_prj_runner' },
      { as: 'client', respond: respondFor(t) },
    );
    assert.deepEqual(denied, { ok: false, error: 'Staff role required' });
    assert.deepEqual(t.rows('projects'), []);
    assert.deepEqual(t.runs.map((run) => run.name), ['projectCreate:prepare']);
  });

  it('refuses an External ID that already belongs to another client', async () => {
    const { t, staffOrgId } = staffWorld();
    const otherId = seedOrg(t, { slug: 'other', notionPageId: 'portal-client:other' });
    await t.call(insertPortalProject, { orgId: otherId, name: 'A', externalId: 'wh_prj_a', publish: true });
    const clash = await t.call(insertPortalProject, { orgId: staffOrgId, name: 'A', externalId: 'wh_prj_a', publish: true });
    assert.deepEqual(clash, { ok: false, error: 'That External ID belongs to another client' });
    assert.equal(t.rows('projects').length, 1);
  });

  it('a full Notion pull does not hide a Portal-owned project', async () => {
    const { t, staffOrgId } = staffWorld();
    const created = await t.call<{ projectId: string }>(insertPortalProject, {
      orgId: staffOrgId,
      name: 'Runner',
      externalId: 'wh_prj_runner',
      publish: true,
    });
    await t.call(hideUnseen, { table: 'projects', seenNotionPageIds: [] });
    assert.equal(t.row(created.projectId)?.syncHiddenAt, undefined);
  });
});
