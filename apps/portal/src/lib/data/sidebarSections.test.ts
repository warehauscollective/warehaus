import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPortalSidebarSections } from './sidebarSections';

describe('account sidebar sections', () => {
  it('ends with Get the apps then Integrations for staff, after API tokens', () => {
    const sections = getPortalSidebarSections('account', 'team');
    assert.deepEqual(sections.slice(-3), [
      { key: 'tokens', label: 'API tokens' },
      { key: 'apps', label: 'Get the apps' },
      { key: 'integrations', label: 'Integrations' },
    ]);
  });

  it('never shows Get the apps or Integrations to a client', () => {
    assert.deepEqual(
      getPortalSidebarSections('account', 'client').map((section) => section.key),
      ['clients', 'profile', 'notifications'],
    );
  });
});
