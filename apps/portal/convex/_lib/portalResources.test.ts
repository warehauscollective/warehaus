import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clearAncestorHides, hideClientChildren, hideSyncedPage, hideUnseen } from '../sync/hide';
import { upsertSharedResource } from '../sync/upsert';
import { memoryCtx } from './memoryCtx.testkit';
import { isPortalResource, portalResourcePageId, PORTAL_RESOURCE_PAGE_PREFIX } from './portalResources';

function world() {
  const t = memoryCtx();
  t.actor('staff');
  t.actor('client');
  const orgId = t.rows('clients').find((row) => row.slug === 'northwind')?._id as string;
  const portalId = t.seed('sharedResources', {
    orgId,
    notionPageId: portalResourcePageId('abc'),
    origin: 'portal',
    title: 'Brand kit',
    body: '{"type":"doc","content":[]}',
    publishToWarehaus: true,
    archive: false,
    lastSyncedAt: 1,
  });
  const notionId = t.seed('sharedResources', {
    orgId,
    notionPageId: 'notion-res-1',
    title: 'Synced',
    publishToWarehaus: true,
    archive: false,
    lastSyncedAt: 1,
  });
  return { t, orgId, portalId, notionId };
}

describe('isPortalResource', () => {
  it('reads origin or the synthetic page id', () => {
    assert.equal(isPortalResource({ origin: 'portal' }), true);
    assert.equal(isPortalResource({ notionPageId: `${PORTAL_RESOURCE_PAGE_PREFIX}x` }), true);
    assert.equal(isPortalResource({ notionPageId: 'notion-res-1' }), false);
    assert.equal(isPortalResource(null), false);
  });
});

describe('Notion pull leaves Portal resources alone', () => {
  it('upsert does not overwrite or create a Portal resource', async () => {
    const { t, orgId, portalId } = world();
    await t.call(upsertSharedResource, {
      notionPageId: portalResourcePageId('abc'),
      orgId,
      title: 'Overwritten',
      publishToWarehaus: false,
      archive: true,
    });
    const row = t.row(portalId);
    assert.equal(row?.title, 'Brand kit');
    assert.equal(row?.archive, false);

    await t.call(upsertSharedResource, {
      notionPageId: portalResourcePageId('new'),
      orgId,
      title: 'Spoofed',
      publishToWarehaus: true,
      archive: false,
    });
    assert.equal(t.rows('sharedResources').length, 2);
  });

  it('a full pull hides unseen Notion rows but not Portal resources', async () => {
    const { t, portalId, notionId } = world();
    await t.call(hideUnseen, { table: 'sharedResources', seenNotionPageIds: [] });
    assert.equal(t.row(portalId)?.syncHiddenAt, undefined);
    assert.equal(t.row(notionId)?.syncHiddenReason, 'trashed');
  });

  it('hideSyncedPage and client cascades skip Portal resources', async () => {
    const { t, orgId, portalId, notionId } = world();
    await t.call(hideSyncedPage, {
      table: 'sharedResources',
      notionPageId: portalResourcePageId('abc'),
      reason: 'trashed',
      detail: 'test',
    });
    assert.equal(t.row(portalId)?.syncHiddenAt, undefined);

    await t.call(hideClientChildren, { orgId });
    assert.equal(t.row(portalId)?.syncHiddenAt, undefined);
    assert.equal(t.row(notionId)?.syncHiddenReason, 'ancestor');

    await t.call(clearAncestorHides, { orgId });
    assert.equal(t.row(notionId)?.syncHiddenReason, undefined);
  });
});
