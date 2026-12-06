import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixtureResourcesPage } from './resourcesPage';

describe('resources page fixture adapter', () => {
  it('gives staff every fixture resource, drafts included', () => {
    const page = fixtureResourcesPage(true);
    assert.deepEqual(page.rows.map((row) => row.id), ['r-notes', 'r-file', 'r-draft-recap']);
    assert.equal(page.loading, false);
    assert.equal(page.error, null);
  });

  it('gives a client only what they may open, without staff fields', () => {
    const page = fixtureResourcesPage(false);
    assert.deepEqual(page.rows.map((row) => row.id), ['r-notes']);
    assert.equal('notionPageId' in page.rows[0]!, false);
  });

  it('counts and names linked tasks the way the viewer sees them', () => {
    const staff = fixtureResourcesPage(true);
    const client = fixtureResourcesPage(false);
    const notes = staff.rows.find((row) => row.id === 'r-notes')!;
    assert.ok((staff.attachmentCount(notes) ?? 0) >= (client.attachmentCount(notes) ?? 0));
    assert.equal(staff.tasksFor('r-notes').loading, false);
    assert.match(staff.attachmentCopy(notes), /\S/);
  });
});

describe('Portal resource editing seam', () => {
  it('tells Portal resources from Notion rows', async () => {
    const { isPortalResourceRow } = await import('./resourcesPage');
    assert.equal(isPortalResourceRow({ notionPageId: 'portal-resource:abc' }), true);
    assert.equal(isPortalResourceRow({ notionPageId: 'notion-1', origin: 'portal' }), true);
    assert.equal(isPortalResourceRow({ notionPageId: 'notion-1', origin: 'notion' }), false);
    assert.equal(isPortalResourceRow({ notionPageId: undefined }), false);
  });

  it('lists each client once, by name, from rows with an org and a name', async () => {
    const { resourceClientOptions } = await import('./resourcesPage');
    assert.deepEqual(
      resourceClientOptions([
        { orgId: 'b', clientName: 'Zed Co' },
        { orgId: 'a', clientName: 'Acme' },
        { orgId: 'a', clientName: 'Acme' },
        { orgId: 'c', clientName: null },
        { orgId: null, clientName: 'Orphan' },
      ]),
      [
        { id: 'a', name: 'Acme' },
        { id: 'b', name: 'Zed Co' },
      ],
    );
  });

  it('fixture preview opens the editor but writes nothing', async () => {
    const staff = fixtureResourcesPage(true);
    assert.equal(staff.editing.live, false);
    assert.ok(staff.editing.clientOptions.length > 0);
    assert.equal('create' in staff.editing, false);
    assert.equal(fixtureResourcesPage(false).editing.clientOptions.length, 0);
    assert.equal(staff.portalDetail.data, null);
  });

  it('Add resource opens the New resource form with staff project choices, never a client', () => {
    const staff = fixtureResourcesPage(true);
    assert.equal(staff.newResource.fixtures, true);
    assert.ok(staff.newResource.projectOptions.length > 0);
    assert.equal(fixtureResourcesPage(false).newResource.projectOptions.length, 0);
  });

  it('lists projects for the picker, leaving out rows hidden by sync', async () => {
    const { resourceProjectOptions } = await import('./resourcesPage');
    assert.deepEqual(
      resourceProjectOptions([
        { id: 'p2', name: 'Site', clientName: 'Zed Co' },
        { id: 'p1', name: 'App', clientName: 'Acme' },
        { id: 'p1', name: 'App', clientName: 'Acme' },
        { id: 'p3', name: 'Old', clientName: 'Acme', syncHidden: true },
        { id: null, name: 'No id', clientName: 'Acme' },
      ]),
      [
        { id: 'p1', name: 'Acme · App' },
        { id: 'p2', name: 'Zed Co · Site' },
      ],
    );
    assert.deepEqual(resourceProjectOptions([{ id: 'p1', name: 'App', clientName: 'Acme' }]), [{ id: 'p1', name: 'App' }]);
  });

  it('a new Portal resource counts under All, Files & links and Drafts, not recaps', async () => {
    const { resourceListStats, resourceMatchesFilter } = await import('./resourceList');
    const portal = { type: null, publishToWarehaus: false, portal: true };
    assert.equal(resourceMatchesFilter(portal, 'all'), true);
    assert.equal(resourceMatchesFilter(portal, 'files-links'), true);
    assert.equal(resourceMatchesFilter(portal, 'draft-recap'), true);
    const stats = resourceListStats([portal], true);
    assert.equal(stats.files, 1);
    assert.equal(stats.drafts, 1);
    assert.equal(stats.meetings, 0);
  });

  it('a published Portal resource leaves Drafts', async () => {
    const { resourceListStats, resourceMatchesFilter } = await import('./resourceList');
    const portal = { type: null, publishToWarehaus: true, portal: true };
    assert.equal(resourceMatchesFilter(portal, 'draft-recap'), false);
    assert.equal(resourceListStats([portal], true).drafts, 0);
  });

  it('clients never count or open a Portal draft', async () => {
    const { resourceListStats } = await import('./resourceList');
    const { clientMayOpenResource } = await import('./resourcesPage');
    assert.equal(resourceListStats([{ type: null, publishToWarehaus: false, portal: true }], false).drafts, 0);
    const draft = { id: 'r1', name: 'Brand handoff', notionPageId: 'portal-resource:x', publishToWarehaus: false };
    assert.equal(clientMayOpenResource(draft as never), false);
    assert.equal(clientMayOpenResource({ ...draft, publishToWarehaus: true } as never), true);
  });
});
