import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createInNotion, insertPortalResource, prepare } from '../resourceCreate';
import { enqueue } from '../sync/outbox';
import { upsertSharedResource } from '../sync/upsert';
import { memoryCtx, type MemoryCtx, type Respond } from './memoryCtx.testkit';
import { seedOrg, seedProject } from './seedRows.testkit';

const CLIENT_PAGE = '5165ca6e-352e-45af-8918-98779fd76e61';
const PROJECT_PAGE = '2a8b1c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const NOTION_PAGE = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';

type Result = { ok: boolean; resourceId?: string; title?: string; error?: string; status?: number };

/**
 * prepare, the outbox enqueue, the Portal insert and the upsert really run.
 * The Notion worker answers with a created page and marks the outbox row
 * done, as `processOne` does after a create.
 */
function respondFor(t: MemoryCtx): Respond {
  return async (run) => {
    if (run.name === 'resourceCreate:prepare') return t.call(prepare, run.args);
    if (run.name === 'resourceCreate:insertPortalResource') return t.call(insertPortalResource, run.args);
    if (run.name === 'sync/outbox:enqueue') return t.call(enqueue, run.args);
    if (run.name === 'sync/upsert:upsertSharedResource') return t.call(upsertSharedResource, run.args);
    if (run.name === 'sync/outboxWork:processOne') {
      const { id } = run.args as { id: string };
      await t.db.patch(id, {
        status: 'done',
        notionPageId: NOTION_PAGE,
        resultJson: JSON.stringify({ notionPageId: NOTION_PAGE, reused: false }),
      });
      return { ok: true, notionPageId: NOTION_PAGE, reused: false };
    }
    throw new Error(`unexpected ${run.kind} ${run.name}`);
  };
}

/** A client and a project, both with real Notion pages. */
function world(project: Record<string, unknown> = {}, client: Record<string, unknown> = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { notionPageId: CLIENT_PAGE, slug: 'harbor', ...client });
  const projectId = seedProject(t, orgId, { notionPageId: PROJECT_PAGE, ...project });
  return { t, orgId, projectId };
}

const input = (projectId: string, overrides: Record<string, unknown> = {}) => ({
  projectId,
  title: '  Brand guidelines ',
  url: 'https://example.com/brand',
  description: 'Latest version',
  visibleToClient: false,
  externalId: 'wh_res_brand1',
  ...overrides,
});

describe('resource create', () => {
  const previous = process.env.NOTION_WRITEBACK_ENABLED;
  beforeEach(() => {
    process.env.NOTION_WRITEBACK_ENABLED = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.NOTION_WRITEBACK_ENABLED;
    else process.env.NOTION_WRITEBACK_ENABLED = previous;
  });

  it('staff creates a resource: a resource-create outbox row is queued and the page is copied in', async () => {
    const { t, orgId, projectId } = world();
    t.reads.reset();
    const created = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: respondFor(t) });
    assert.equal(created.ok, true, created.error ?? '');
    assert.equal(created.title, 'Brand guidelines');

    const [row] = t.rows('notionOutbox');
    assert.equal(row?.kind, 'resource-create');
    assert.equal(row?.database, 'sharedResources');
    assert.equal(row?.idempotencyKey, 'resource-create:wh_res_brand1');
    assert.equal(row?.actor, 'staff');
    const { properties } = JSON.parse(row?.payload as string) as { properties: Record<string, unknown> };
    assert.deepEqual(properties, {
      Name: 'Brand guidelines',
      URL: 'https://example.com/brand',
      Description: 'Latest version',
      Type: 'Link',
      Project: [PROJECT_PAGE],
      Client: [CLIENT_PAGE],
      'Publish to Warehaus': false,
      Source: 'portal',
      'External ID': 'wh_res_brand1',
    });

    const resource = t.row(created.resourceId as string);
    assert.equal(resource?.orgId, orgId);
    assert.equal(resource?.projectId, projectId);
    assert.equal(resource?.notionPageId, NOTION_PAGE);
    assert.equal(resource?.url, 'https://example.com/brand');
    assert.equal(resource?.type, 'Link');
    assert.equal(resource?.publishToWarehaus, false);
    assert.equal(resource?.origin, undefined);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('refuses a client caller and writes nothing', async () => {
    const { t, projectId } = world();
    const denied = await t.call<Result>(createInNotion, input(projectId), { as: 'client', respond: respondFor(t) });
    assert.deepEqual(denied, { ok: false, error: 'Staff role required' });
    assert.deepEqual(t.rows('notionOutbox'), []);
    assert.deepEqual(t.rows('sharedResources'), []);
    assert.deepEqual(t.runs.map((run) => run.name), ['resourceCreate:prepare']);
  });

  it('refuses a signed-out caller before any read', async () => {
    const { t, projectId } = world();
    const denied = await t.call<Result>(createInNotion, input(projectId), { respond: respondFor(t) });
    assert.deepEqual(denied, { ok: false, error: 'Not authenticated' });
    assert.deepEqual(t.runs, []);
  });

  for (const url of ['ftp://example.com/file', 'javascript:alert(1)', 'example.com']) {
    it(`refuses the URL ${url}`, async () => {
      const { t, projectId } = world();
      const denied = await t.call<Result>(createInNotion, input(projectId, { url }), {
        as: 'staff',
        respond: respondFor(t),
      });
      assert.equal(denied.ok, false);
      assert.match(denied.error ?? '', /http/);
      assert.deepEqual(t.rows('notionOutbox'), []);
      assert.deepEqual(t.rows('sharedResources'), []);
    });
  }

  it('names a blank title after the link host', async () => {
    const { t, projectId } = world();
    const created = await t.call<Result>(
      createInNotion,
      input(projectId, { title: '   ', url: 'https://www.example.com/brand' }),
      { as: 'staff', respond: respondFor(t) },
    );
    assert.equal(created.ok, true, created.error ?? '');
    assert.equal(created.title, 'example.com');
    const { properties } = JSON.parse(t.rows('notionOutbox')[0]?.payload as string) as {
      properties: Record<string, unknown>;
    };
    assert.equal(properties.Name, 'example.com');
    assert.equal(t.rows('sharedResources')[0]?.title, 'example.com');
  });

  it('refuses a resource with no link (files go through portalResources.create)', async () => {
    const { t, projectId } = world();
    for (const url of [undefined, '   ']) {
      const denied = await t.call<Result>(createInNotion, input(projectId, { title: '', url }), {
        as: 'staff',
        respond: respondFor(t),
      });
      assert.deepEqual(denied, { ok: false, error: 'Add a link or a file' });
    }
    assert.deepEqual(t.rows('notionOutbox'), []);
    assert.deepEqual(t.rows('sharedResources'), []);
  });

  it('a retry with the same External ID returns the same resource', async () => {
    const { t, projectId } = world();
    const first = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: respondFor(t) });
    const second = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: respondFor(t) });
    assert.equal(first.ok, true, first.error ?? '');
    assert.equal(second.ok, true, second.error ?? '');
    assert.equal(second.resourceId, first.resourceId);
    assert.equal(t.rows('notionOutbox').length, 1);
    assert.equal(t.rows('sharedResources').length, 1);
    assert.equal(t.runs.filter((run) => run.name === 'sync/outboxWork:processOne').length, 1);
  });

  it('a retry while the first write is still in flight is refused as busy', async () => {
    const { t, projectId } = world();
    const busy: Respond = (run) => {
      if (run.name === 'sync/outboxWork:processOne') return { ok: false, error: 'Notion is slow' };
      return respondFor(t)(run);
    };
    await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: busy });
    const second = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: busy });
    assert.equal(second.ok, false);
    assert.equal(second.status, 409);
    assert.equal(t.rows('sharedResources').length, 0);
  });

  it('Publish to Warehaus is off unless Visible to client is on', async () => {
    const hidden = world();
    await hidden.t.call<Result>(createInNotion, input(hidden.projectId), { as: 'staff', respond: respondFor(hidden.t) });
    const hiddenPayload = JSON.parse(hidden.t.rows('notionOutbox')[0]?.payload as string);
    assert.equal(hiddenPayload.properties['Publish to Warehaus'], false);
    assert.equal(hidden.t.rows('sharedResources')[0]?.publishToWarehaus, false);

    const shown = world();
    await shown.t.call<Result>(createInNotion, input(shown.projectId, { visibleToClient: true }), {
      as: 'staff',
      respond: respondFor(shown.t),
    });
    const shownPayload = JSON.parse(shown.t.rows('notionOutbox')[0]?.payload as string);
    assert.equal(shownPayload.properties['Publish to Warehaus'], true);
    assert.equal(shown.t.rows('sharedResources')[0]?.publishToWarehaus, true);
  });

  for (const [label, project, client] of [
    ['the project has no Notion page', { notionPageId: 'portal-project:wh_prj_runner' }, {}],
    ['the client has no Notion page', {}, { notionPageId: 'seed-warehaus-org' }],
  ] as const) {
    it(`falls back to one Portal-only row with no outbox row when ${label}`, async () => {
      const { t, orgId, projectId } = world(project, client);
      t.reads.reset();
      const created = await t.call<Result>(createInNotion, input(projectId, { visibleToClient: true }), {
        as: 'staff',
        respond: respondFor(t),
      });
      assert.equal(created.ok, true, created.error ?? '');
      assert.deepEqual(t.rows('notionOutbox'), []);
      const rows = t.rows('sharedResources');
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?._id, created.resourceId);
      assert.equal(rows[0]?.origin, 'portal');
      assert.equal(rows[0]?.orgId, orgId);
      assert.equal(rows[0]?.projectId, projectId);
      assert.equal(rows[0]?.url, 'https://example.com/brand');
      assert.equal(rows[0]?.publishToWarehaus, true);
      assert.match(rows[0]?.notionPageId as string, /^portal-resource:/);
      assert.equal(t.runs.some((run) => run.name === 'sync/outbox:enqueue'), false);
      assert.deepEqual(t.reads.unbounded(), []);
      assert.deepEqual(t.reads.unindexed(), []);

      const again = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: respondFor(t) });
      assert.equal(again.resourceId, created.resourceId);
      assert.equal(t.rows('sharedResources').length, 1);
    });
  }

  it('falls back to a Portal-only row when write-back is off', async () => {
    process.env.NOTION_WRITEBACK_ENABLED = 'false';
    const { t, projectId } = world();
    const created = await t.call<Result>(createInNotion, input(projectId), { as: 'staff', respond: respondFor(t) });
    assert.equal(created.ok, true, created.error ?? '');
    assert.deepEqual(t.rows('notionOutbox'), []);
    assert.equal(t.rows('sharedResources')[0]?.origin, 'portal');
  });
});

describe('resource-create enqueue checks', () => {
  const previous = process.env.NOTION_WRITEBACK_ENABLED;
  beforeEach(() => {
    process.env.NOTION_WRITEBACK_ENABLED = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.NOTION_WRITEBACK_ENABLED;
    else process.env.NOTION_WRITEBACK_ENABLED = previous;
  });

  const properties = {
    Name: 'Brand guidelines',
    URL: 'https://example.com/brand',
    Type: 'Link',
    Project: [PROJECT_PAGE],
    Client: [CLIENT_PAGE],
    'Publish to Warehaus': false,
    Source: 'portal',
    'External ID': 'wh_res_brand1',
  };
  const enqueueWith = (t: MemoryCtx, orgId: string, props: Record<string, unknown>, database = 'sharedResources') =>
    t.call<{ ok: boolean; error?: string }>(enqueue, {
      idempotencyKey: `resource-create:${String(props['External ID'] ?? 'x')}`,
      kind: 'resource-create',
      orgId,
      database,
      payload: JSON.stringify({ properties: props }),
      actor: 'staff',
      schedule: false,
    });

  it('accepts the create payload', async () => {
    const { t, orgId } = world();
    assert.equal((await enqueueWith(t, orgId, properties)).ok, true);
  });

  it('refuses another database', async () => {
    const { t, orgId } = world();
    const result = await enqueueWith(t, orgId, properties, 'projects');
    assert.deepEqual(result, { ok: false, error: 'Resource create only writes the Shared Resources database' });
  });

  it('refuses a property outside resource create', async () => {
    const { t, orgId } = world();
    const result = await enqueueWith(t, orgId, { ...properties, File: 'x' });
    assert.equal(result.ok, false);
  });

  for (const name of ['Name', 'URL', 'Project', 'Client', 'Source'] as const) {
    it(`requires ${name}`, async () => {
      const { t, orgId } = world();
      const rest: Record<string, unknown> = { ...properties };
      delete rest[name];
      const result = await enqueueWith(t, orgId, rest);
      assert.equal(result.ok, false);
      assert.deepEqual(t.rows('notionOutbox'), []);
    });
  }
});
