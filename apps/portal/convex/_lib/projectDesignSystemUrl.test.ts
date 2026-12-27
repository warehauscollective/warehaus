import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { get } from '../projectContext';
import { memoryCtx } from './memoryCtx.testkit';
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

  it('is null when no link is marked', async () => {
    const { t, projectId } = world();
    await t.db.patch(projectId, { sourceLinks: [figma('system', FILE)] });
    const view = await t.call<{ designSystemUrl: string | null }>(get, { projectId }, { as: 'staff' });
    assert.equal(view.designSystemUrl, null);
  });

  it('has no separate setter any more', async () => {
    const api = await import('../projectContext');
    assert.equal('setProjectDesignSystemUrl' in api, false);
  });
});
