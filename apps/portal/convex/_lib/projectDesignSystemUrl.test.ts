import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { get } from '../projectContext';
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

describe('designSystemUrl in the context read', () => {
  const figma = (id: string, url: string, mark = false) => ({
    id,
    url,
    kind: 'figma' as const,
    name: id,
    ...(mark ? { designSystem: true as const } : {}),
  });

  it('is the URL of the source link marked as the design system file', async () => {
    const { t, projectId } = world();
    await t.db.patch(projectId, {
      sourceLinks: [figma('studio', 'https://www.figma.com/design/Old/Studio'), figma('system', FILE, true)],
    });
    const view = await t.call<{ designSystemUrl: string | null }>(get, { projectId }, { as: 'staff' });
    assert.equal(view.designSystemUrl, FILE);
  });

  it('is null when no link is marked, and ignores the old project field', async () => {
    const { t, projectId } = world();
    await t.db.patch(projectId, {
      designSystemUrl: FILE,
      sourceLinks: [figma('system', FILE)],
    });
    const view = await t.call<{ designSystemUrl: string | null }>(get, { projectId }, { as: 'staff' });
    assert.equal(view.designSystemUrl, null);
  });

  it('has no separate setter any more', async () => {
    const api = await import('../projectContext');
    assert.equal('setProjectDesignSystemUrl' in api, false);
  });
});
