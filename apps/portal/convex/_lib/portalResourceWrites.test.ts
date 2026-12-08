import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gcOrphanedUploadBlobs } from '../clientUploads';
import { forClient as searchForClient } from '../search';
import { listForClient } from '../sharedResources';
import {
  addFile,
  addLink,
  create,
  generateUploadUrl,
  getForClient,
  getForStaff,
  removeAttachment,
  reorderAttachments,
  setPublished,
  update,
} from '../portalResources';
import { memoryCtx } from './memoryCtx.testkit';
import { PORTAL_RESOURCE_ATTACHMENT_MAX, PORTAL_RESOURCE_FILE_MAX_BYTES, sanitizeResourceBody } from './portalResources';

const BODY = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
});

function world() {
  const t = memoryCtx();
  t.actor('staff');
  t.actor('client');
  const orgId = t.rows('clients').find((row) => row.slug === 'northwind')?._id as string;
  const notionId = t.seed('sharedResources', {
    orgId,
    notionPageId: 'notion-res-1',
    title: 'Synced',
    publishToWarehaus: true,
    archive: false,
    lastSyncedAt: 1,
  });
  return { t, orgId, notionId };
}

async function makeResource(t: ReturnType<typeof memoryCtx>, orgId: string) {
  const { id } = await t.call<{ id: string }>(create, { orgId, title: '  Brand   kit ', body: BODY }, { as: 'staff' });
  return id;
}

async function uploadFile(t: ReturnType<typeof memoryCtx>, resourceId: string, size = 1200) {
  const { intentId } = await t.call<{ intentId: string }>(
    generateUploadUrl,
    { resourceId, byteSize: size },
    { as: 'staff' },
  );
  const storageId = t.storeFile({ size, contentType: 'application/pdf' });
  return { intentId, storageId };
}

describe('portalResources staff writes', () => {
  it('creates a draft Portal resource with sanitized content and no Notion outbox write', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    const row = t.row(id);
    assert.equal(row?.origin, 'portal');
    assert.equal(row?.title, 'Brand kit');
    assert.equal(row?.publishToWarehaus, false);
    assert.match(String(row?.notionPageId), /^portal-resource:/);
    assert.equal(row?.body, BODY);
    assert.equal(t.rows('notionOutbox').length, 0);
  });

  it('saves a link as the first attachment and names a blank title after its host', async () => {
    const { t, orgId } = world();
    t.reads.reset();
    const { id } = await t.call<{ id: string }>(
      create,
      { orgId, title: '  ', url: 'https://www.figma.test/file' },
      { as: 'staff' },
    );
    assert.equal(t.row(id)?.title, 'figma.test');
    assert.equal(t.row(id)?.origin, 'portal');
    const links = t.rows('resourceAttachments').filter((row) => row.resourceId === id);
    assert.equal(links.length, 1);
    assert.equal(links[0]?.kind, 'link');
    assert.equal(links[0]?.url, 'https://www.figma.test/file');
    assert.equal(links[0]?.sortOrder, 0);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);

    // Files follow on the same resource, after the link.
    const { intentId, storageId } = await uploadFile(t, id);
    const file = await t.call<{ id: string }>(
      addFile,
      { resourceId: id, intentId, storageId, filename: 'guide.pdf', mimeType: 'application/pdf', byteSize: 1200 },
      { as: 'staff' },
    );
    assert.equal(t.row(file.id)?.sortOrder, 1);
    assert.equal(t.rows('notionOutbox').length, 0);
  });

  it('a files-only resource takes the file name the form sends as its title', async () => {
    const { t, orgId } = world();
    const { id } = await t.call<{ id: string }>(create, { orgId, title: 'guide.pdf' }, { as: 'staff' });
    assert.equal(t.row(id)?.title, 'guide.pdf');
    assert.equal(t.rows('resourceAttachments').filter((row) => row.resourceId === id).length, 0);
  });

  it('create reads the client from the project when no orgId is sent, and refuses a mismatch or neither', async () => {
    const { t, orgId } = world();
    const projectId = t.seed('projects', {
      orgId,
      notionPageId: 'notion-proj-1',
      lastSyncedAt: 1,
      name: 'Site',
      status: 'Active',
      type: [],
      archive: false,
      publishToWarehaus: true,
    });
    const { id } = await t.call<{ id: string }>(create, { projectId, title: 'Moodboard.png' }, { as: 'staff' });
    assert.equal(t.row(id)?.orgId, orgId);
    assert.equal(t.row(id)?.projectId, projectId);
    const otherOrg = t.seed('clients', {
      notionPageId: 'org-other',
      lastSyncedAt: 0,
      companyName: 'Other',
      slug: 'other',
      status: 'Active',
      portalAccess: 'Enabled',
    });
    await assert.rejects(t.call(create, { orgId: otherOrg, projectId, title: 'X' }, { as: 'staff' }), /Project is not in this client/);
    await assert.rejects(t.call(create, { title: 'X' }, { as: 'staff' }), /Client not found/);
  });

  it('create refuses an invalid link, and a blank title with no link', async () => {
    const { t, orgId } = world();
    await assert.rejects(
      t.call(create, { orgId, title: 'X', url: 'javascript:alert(1)' }, { as: 'staff' }),
      /http:\/\/ or https:\/\//,
    );
    await assert.rejects(t.call(create, { orgId, title: '  ' }, { as: 'staff' }), /Title is required/);
    assert.equal(t.rows('sharedResources').filter((row) => row.origin === 'portal').length, 0);
  });

  it('refuses clients and signed-out callers', async () => {
    const { t, orgId } = world();
    await assert.rejects(t.call(create, { orgId, title: 'X' }, { as: 'client' }), /Staff role required/);
    await assert.rejects(t.call(create, { orgId, title: 'X' }));
    assert.equal(t.rows('sharedResources').length, 1);
  });

  it('update skips no-op writes and edits title and body', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    const before = t.row(id);
    const same = await t.call<{ changed: boolean }>(update, { resourceId: id, title: 'Brand kit', body: BODY }, { as: 'staff' });
    assert.equal(same.changed, false);
    assert.deepEqual(t.row(id), before);

    const edited = await t.call<{ changed: boolean }>(update, { resourceId: id, title: 'Logos' }, { as: 'staff' });
    assert.equal(edited.changed, true);
    assert.equal(t.row(id)?.title, 'Logos');
    await assert.rejects(t.call(update, { resourceId: id, title: '   ' }, { as: 'staff' }), /Title is required/);
  });

  it('refuses every edit on a Notion-synced resource', async () => {
    const { t, notionId } = world();
    const readOnly = /read-only in the Portal/;
    await assert.rejects(t.call(update, { resourceId: notionId, title: 'New' }, { as: 'staff' }), readOnly);
    await assert.rejects(t.call(setPublished, { resourceId: notionId, published: false }, { as: 'staff' }), readOnly);
    await assert.rejects(t.call(addLink, { resourceId: notionId, url: 'https://x.test' }, { as: 'staff' }), readOnly);
    await assert.rejects(t.call(generateUploadUrl, { resourceId: notionId, byteSize: 10 }, { as: 'staff' }), readOnly);
    await assert.rejects(t.call(reorderAttachments, { resourceId: notionId, attachmentIds: [] }, { as: 'staff' }), readOnly);
    assert.equal(t.row(notionId)?.title, 'Synced');
    assert.equal(t.row(notionId)?.publishToWarehaus, true);
  });

  it('publishes and unpublishes, skipping a repeat', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    assert.equal((await t.call<{ changed: boolean }>(setPublished, { resourceId: id, published: true }, { as: 'staff' })).changed, true);
    assert.equal(t.row(id)?.publishToWarehaus, true);
    assert.equal((await t.call<{ changed: boolean }>(setPublished, { resourceId: id, published: true }, { as: 'staff' })).changed, false);
    assert.equal(t.rows('activity').filter((row) => row.name === 'Resource published').length, 1);
    await t.call(setPublished, { resourceId: id, published: false }, { as: 'staff' });
    assert.equal(t.row(id)?.publishToWarehaus, false);
  });

  it('adds links (http/https only), files through an upload intent, reorders and removes', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    await assert.rejects(
      t.call(addLink, { resourceId: id, url: 'javascript:alert(1)' }, { as: 'staff' }),
      /http:\/\/ or https:\/\//,
    );
    const link = await t.call<{ id: string }>(addLink, { resourceId: id, url: 'https://figma.test/file', title: 'Figma' }, { as: 'staff' });

    const { intentId, storageId } = await uploadFile(t, id);
    const file = await t.call<{ id: string }>(
      addFile,
      { resourceId: id, intentId, storageId, filename: 'guide.pdf', mimeType: 'application/pdf', byteSize: 1200 },
      { as: 'staff' },
    );
    assert.equal(t.row(file.id)?.byteSize, 1200);
    assert.equal(t.row(file.id)?.sortOrder, 1);
    assert.equal(t.row(intentId)?.consumedAt != null, true);

    // The intent is single use.
    await assert.rejects(
      t.call(addFile, { resourceId: id, intentId, storageId, filename: 'again.pdf', byteSize: 1200 }, { as: 'staff' }),
      /already used/,
    );

    const swapped = await t.call<{ changed: boolean }>(reorderAttachments, { resourceId: id, attachmentIds: [file.id, link.id] }, { as: 'staff' });
    assert.equal(swapped.changed, true);
    assert.equal(t.row(file.id)?.sortOrder, 0);
    assert.equal(t.row(link.id)?.sortOrder, 1);
    const again = await t.call<{ changed: boolean }>(reorderAttachments, { resourceId: id, attachmentIds: [file.id, link.id] }, { as: 'staff' });
    assert.equal(again.changed, false);
    await assert.rejects(
      t.call(reorderAttachments, { resourceId: id, attachmentIds: [file.id] }, { as: 'staff' }),
      /every file and link/,
    );

    await t.call(removeAttachment, { attachmentId: file.id }, { as: 'staff' });
    assert.equal(t.row(file.id), null);
    assert.deepEqual(t.storage.deleted, [storageId]);
    assert.equal(t.rows('notionOutbox').length, 0);
  });

  it('enforces the size cap at mint and against the stored size', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    await assert.rejects(
      t.call(generateUploadUrl, { resourceId: id, byteSize: PORTAL_RESOURCE_FILE_MAX_BYTES + 1 }, { as: 'staff' }),
      /MB or smaller/,
    );
    const { intentId } = await t.call<{ intentId: string }>(generateUploadUrl, { resourceId: id, byteSize: 10 }, { as: 'staff' });
    const big = t.storeFile({ size: PORTAL_RESOURCE_FILE_MAX_BYTES + 1, contentType: 'application/pdf' });
    await assert.rejects(
      t.call(addFile, { resourceId: id, intentId, storageId: big, filename: 'big.pdf', byteSize: PORTAL_RESOURCE_FILE_MAX_BYTES + 1 }, { as: 'staff' }),
      /File size must be/,
    );
    assert.equal(t.rows('resourceAttachments').length, 0);
  });

  it('refuses an intent minted for another resource', async () => {
    const { t, orgId } = world();
    const a = await makeResource(t, orgId);
    const b = await makeResource(t, orgId);
    const { intentId, storageId } = await uploadFile(t, a);
    await assert.rejects(
      t.call(addFile, { resourceId: b, intentId, storageId, filename: 'x.pdf', byteSize: 1200 }, { as: 'staff' }),
      /another resource/,
    );
  });

  it('caps attachments per resource with a bounded read', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    for (let i = 0; i < PORTAL_RESOURCE_ATTACHMENT_MAX; i += 1) {
      t.seed('resourceAttachments', { orgId, resourceId: id, kind: 'link', url: `https://x.test/${i}`, sortOrder: i, createdAt: 1, updatedAt: 1 });
    }
    t.reads.reset();
    await assert.rejects(t.call(addLink, { resourceId: id, url: 'https://x.test/over' }, { as: 'staff' }), /up to 50/);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('the orphan sweeper keeps files attached to a Portal resource', async () => {
    const { t, orgId } = world();
    const id = await makeResource(t, orgId);
    const { intentId, storageId } = await uploadFile(t, id);
    await t.call(addFile, { resourceId: id, intentId, storageId, filename: 'keep.pdf', byteSize: 1200 }, { as: 'staff' });
    // Drop the intent, as the sweeper does a day later.
    await t.db.delete(intentId as never);
    const orphan = t.storeFile({ size: 5 });
    const realNow = Date.now;
    Date.now = () => realNow() + 2 * 24 * 60 * 60 * 1000;
    try {
      await t.call(gcOrphanedUploadBlobs, {});
    } finally {
      Date.now = realNow;
    }
    assert.deepEqual(t.storage.deleted, [orphan]);
  });
});

describe('portalResources reads', () => {
  async function published() {
    const w = world();
    const id = await makeResource(w.t, w.orgId);
    await w.t.call(addLink, { resourceId: id, url: 'https://figma.test/a' }, { as: 'staff' });
    const { intentId, storageId } = await uploadFile(w.t, id);
    await w.t.call(addFile, { resourceId: id, intentId, storageId, filename: 'guide.pdf', byteSize: 1200 }, { as: 'staff' });
    return { ...w, id, storageId };
  }

  it('clients never see a draft', async () => {
    const { t, id } = await published();
    await assert.rejects(t.call(getForClient, { resourceId: id }, { as: 'client' }), /Resource not found/);
  });

  it('clients see a published resource with content, file URLs and links, in order, with bounded reads', async () => {
    const { t, id, storageId } = await published();
    await t.call(setPublished, { resourceId: id, published: true }, { as: 'staff' });
    t.reads.reset();
    const view = await t.call<{
      title: string;
      body: string;
      attachments: { kind: string; url: string; title: string }[];
    }>(getForClient, { resourceId: id }, { as: 'client' });
    assert.equal(view.title, 'Brand kit');
    assert.equal(view.body, BODY);
    assert.deepEqual(view.attachments.map((a) => a.kind), ['link', 'file']);
    assert.equal(view.attachments[1].url, `https://storage.test/${storageId}`);
    assert.equal(view.attachments[1].title, 'guide.pdf');
    assert.equal(JSON.stringify(view).includes('storageId'), false);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('client lists and search leave out a draft until staff publish it, and drop it again on unpublish', async () => {
    const { t, id } = await published();
    const listed = async () =>
      (await t.call<{ id: string }[]>(listForClient, {}, { as: 'client' })).map((row) => String(row.id));
    const found = async () =>
      (await t.call<{ resources: { id: string }[] }>(searchForClient, { q: 'Brand' }, { as: 'client' })).resources.map(
        (hit) => String(hit.id),
      );
    assert.equal((await listed()).includes(id), false);
    assert.equal((await found()).includes(id), false);
    await t.call(setPublished, { resourceId: id, published: true }, { as: 'staff' });
    assert.equal((await listed()).includes(id), true);
    assert.equal((await found()).includes(id), true);
    await t.call(setPublished, { resourceId: id, published: false }, { as: 'staff' });
    assert.equal((await listed()).includes(id), false);
    assert.equal((await found()).includes(id), false);
  });

  it('the client query refuses Notion rows and staff-only callers get the staff view', async () => {
    const { t, notionId, id } = await published();
    await assert.rejects(t.call(getForClient, { resourceId: notionId }, { as: 'client' }), /Resource not found/);
    const staff = await t.call<{ editable: boolean; attachments: unknown[] }>(getForStaff, { resourceId: id }, { as: 'staff' });
    assert.equal(staff.editable, true);
    assert.equal(staff.attachments.length, 2);
    const synced = await t.call<{ editable: boolean; origin: string }>(getForStaff, { resourceId: notionId }, { as: 'staff' });
    assert.equal(synced.editable, false);
    assert.equal(synced.origin, 'notion');
    await assert.rejects(t.call(getForStaff, { resourceId: id }, { as: 'client' }), /Staff role required/);
  });
});

describe('sanitizeResourceBody', () => {
  it('drops unknown nodes, attributes and unsafe link hrefs', () => {
    const dirty = JSON.stringify({
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { onclick: 'x' }, content: [
          { type: 'text', text: 'safe', marks: [{ type: 'link', attrs: { href: 'https://ok.test', target: '_blank' } }] },
          { type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'bold' }] },
        ] },
        { type: 'iframe', attrs: { src: 'https://evil.test' } },
        { type: 'heading', attrs: { level: 9 }, content: [{ type: 'text', text: 'H' }] },
      ],
    });
    assert.deepEqual(JSON.parse(sanitizeResourceBody(dirty)), {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [
          { type: 'text', text: 'safe', marks: [{ type: 'link', attrs: { href: 'https://ok.test' } }] },
          { type: 'text', text: 'bad', marks: [{ type: 'bold' }] },
        ] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H' }] },
      ],
    });
  });

  it('refuses input that is not a doc', () => {
    assert.throws(() => sanitizeResourceBody('<p>hi</p>'), /not valid/);
    assert.throws(() => sanitizeResourceBody('{"type":"paragraph"}'), /not valid/);
  });
});
