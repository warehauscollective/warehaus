import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { get, setProjectDesignSystemUrl } from '../projectContext';
import { memoryCtx } from './memoryCtx.testkit';
import { DESIGN_SYSTEM_URL_ERROR, parseDesignSystemUrl } from './projectContext';
import { seedProject } from './seedRows.testkit';

const FILE = 'https://www.figma.com/design/AbC123xyz/Portal-Design-System?node-id=1-2';

function world() {
  const t = memoryCtx();
  t.actor('staff');
  t.actor('client');
  const orgId = t.rows('clients').find((row) => row.slug === 'warehaus')?._id as string;
  const projectId = seedProject(t, orgId, { name: 'Portal' });
  return { t, projectId };
}

type SetResult = { designSystemUrl: string | null; changed: boolean };

describe('design-system link rules', () => {
  it('accepts only an https figma.com design link, and empty to clear', () => {
    assert.deepEqual(parseDesignSystemUrl(`  ${FILE} `), { ok: true, url: FILE });
    assert.deepEqual(parseDesignSystemUrl('https://figma.com/design/AbC123'), { ok: true, url: 'https://figma.com/design/AbC123' });
    assert.deepEqual(parseDesignSystemUrl('   '), { ok: true, url: null });
    for (const bad of [
      'http://www.figma.com/design/AbC123',
      'https://www.figma.com/file/AbC123/Old',
      'https://www.figma.com/board/AbC123/Jam',
      'https://figma.com.evil.test/design/AbC123',
      'https://evil.test/www.figma.com/design/AbC123',
      'https://user:pw@www.figma.com/design/AbC123',
      'https://www.figma.com/design/',
      'not a url',
      `https://www.figma.com/design/${'a'.repeat(600)}`,
    ]) {
      assert.deepEqual(parseDesignSystemUrl(bad), { ok: false, error: DESIGN_SYSTEM_URL_ERROR }, bad);
    }
  });
});

describe('setProjectDesignSystemUrl', () => {
  it('stores the link, shows it in the context read, and clears it with an empty value', async () => {
    const { t, projectId } = world();
    const set = await t.call<SetResult>(setProjectDesignSystemUrl, { projectId, url: FILE }, { as: 'staff' });
    assert.deepEqual(set, { designSystemUrl: FILE, changed: true });
    assert.equal(t.row(projectId)?.designSystemUrl, FILE);
    const view = await t.call<{ designSystemUrl: string | null }>(get, { projectId }, { as: 'staff' });
    assert.equal(view.designSystemUrl, FILE);

    const cleared = await t.call<SetResult>(setProjectDesignSystemUrl, { projectId, url: '' }, { as: 'staff' });
    assert.deepEqual(cleared, { designSystemUrl: null, changed: true });
    assert.equal('designSystemUrl' in (t.row(projectId) ?? {}), false);
    const after = await t.call<{ designSystemUrl: string | null }>(get, { projectId }, { as: 'staff' });
    assert.equal(after.designSystemUrl, null);
  });

  it('skips the write when the value is unchanged', async () => {
    const { t, projectId } = world();
    await t.call(setProjectDesignSystemUrl, { projectId, url: FILE }, { as: 'staff' });
    const before = JSON.stringify(t.row(projectId));
    const patches: string[] = [];
    const patch = t.db.patch.bind(t.db);
    t.db.patch = async (id: string, fields: Record<string, never>) => {
      patches.push(id);
      return patch(id, fields);
    };
    const again = await t.call<SetResult>(setProjectDesignSystemUrl, { projectId, url: ` ${FILE}` }, { as: 'staff' });
    assert.deepEqual(again, { designSystemUrl: FILE, changed: false });
    const bare = seedProject(t, t.row(projectId)?.orgId as string, { name: 'No link yet' });
    const empty = await t.call<SetResult>(setProjectDesignSystemUrl, { projectId: bare, url: '' }, { as: 'staff' });
    assert.deepEqual(empty, { designSystemUrl: null, changed: false });
    assert.deepEqual(patches, []);
    assert.equal(JSON.stringify(t.row(projectId)), before);
  });

  it('rejects a link that is not a Figma design link and writes nothing', async () => {
    const { t, projectId } = world();
    await assert.rejects(
      t.call(setProjectDesignSystemUrl, { projectId, url: 'https://www.figma.com/file/AbC/Old' }, { as: 'staff' }),
      (error: unknown) => String((error as { data?: unknown }).data ?? (error as Error).message).includes(DESIGN_SYSTEM_URL_ERROR),
    );
    assert.equal(t.row(projectId)?.designSystemUrl, undefined);
  });

  it('is staff only', async () => {
    const { t, projectId } = world();
    await assert.rejects(t.call(setProjectDesignSystemUrl, { projectId, url: FILE }, { as: 'client' }));
    await assert.rejects(t.call(setProjectDesignSystemUrl, { projectId, url: FILE }));
    assert.equal(t.row(projectId)?.designSystemUrl, undefined);
  });
});
