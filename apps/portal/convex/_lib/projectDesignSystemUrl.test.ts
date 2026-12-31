import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { get } from '../projectContext';
import { clearLegacyDesignSystemUrl, setSlot } from '../projectSourceLinks';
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

/**
 * Deploy fix for 64ab4ba: Convex refused the schema push because a production
 * project still held designSystemUrl. The field stays optional until a
 * cleanup has cleared it everywhere (ADR-0016, decision 5).
 */
describe('legacy projects.designSystemUrl', () => {
  const figma = (id: string, url: string, mark = false) => ({
    id,
    url,
    kind: 'figma' as const,
    name: id,
    ...(mark ? { designSystem: true as const } : {}),
  });

  it('is still declared optional on projects, so the deploy does not fail before the cleanup runs', () => {
    const source = readFileSync(new URL('../schema.ts', import.meta.url), 'utf8');
    const projects = source.slice(source.indexOf('projects: defineTable('), source.indexOf("index('by_orgId'"));
    assert.match(projects, /designSystemUrl: v\.optional\(v\.string\(\)\)/);
  });

  it('is accepted by the schema on an existing project', async () => {
    const { t, projectId } = world();
    // memoryCtx checks every write against the table validator.
    await t.db.patch(projectId, { designSystemUrl: FILE });
    assert.equal(t.row(projectId)?.designSystemUrl, FILE);
  });

  it('cleanup marks the matching Figma link, unsets the field, and leaves other projects untouched', async () => {
    const { t, projectId } = world();
    const orgId = t.row(projectId)?.orgId as string;
    const other = seedProject(t, orgId, { name: 'Other' });
    await t.db.patch(projectId, {
      designSystemUrl: FILE,
      sourceLinks: [figma('studio', 'https://www.figma.com/design/Old/Studio'), figma('system', FILE)],
    });
    await t.db.patch(other, { sourceLinks: [figma('x', FILE)] });
    const otherBefore = t.row(other);

    const result = await t.call<{ cleared: number; isDone: boolean }>(clearLegacyDesignSystemUrl, {});
    assert.deepEqual(result, { cleared: 1, isDone: true });
    const after = t.row(projectId);
    assert.equal('designSystemUrl' in (after ?? {}), false);
    const links = after?.sourceLinks as { id: string; designSystem?: true }[];
    assert.equal(links.find((link) => link.id === 'system')?.designSystem, true);
    assert.equal(links.find((link) => link.id === 'studio')?.designSystem, undefined);
    assert.deepEqual(t.row(other), otherBefore);
    assert.deepEqual(t.reads.unbounded(), []);
  });

  it('cleanup keeps an existing mark and still unsets the field', async () => {
    const { t, projectId } = world();
    await t.db.patch(projectId, {
      designSystemUrl: FILE,
      sourceLinks: [figma('studio', 'https://www.figma.com/design/Old/Studio', true), figma('system', FILE)],
    });
    await t.call(clearLegacyDesignSystemUrl, {});
    const after = t.row(projectId);
    assert.equal('designSystemUrl' in (after ?? {}), false);
    const links = after?.sourceLinks as { id: string; designSystem?: true }[];
    assert.equal(links.find((link) => link.id === 'studio')?.designSystem, true);
    assert.equal(links.find((link) => link.id === 'system')?.designSystem, undefined);
  });

  it('a source-link save unsets the field', async () => {
    const { t, projectId } = world();
    await t.db.patch(projectId, { designSystemUrl: FILE, sourceLinks: [figma('system', FILE)] });
    await t.call(setSlot, { projectId, id: 'system', slot: 'designSystem' }, { as: 'staff' });
    assert.equal('designSystemUrl' in (t.row(projectId) ?? {}), false);
  });
});
