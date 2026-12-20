import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPortalSidebarSections } from './sidebarSections';

describe('account sidebar sections', () => {
  it('ends with Get the apps for staff, after API tokens', () => {
    const sections = getPortalSidebarSections('account', 'team');
    assert.deepEqual(sections.slice(-2), [
      { key: 'tokens', label: 'API tokens' },
      { key: 'apps', label: 'Get the apps' },
    ]);
  });

  it('never shows Get the apps to a client', () => {
    assert.deepEqual(
      getPortalSidebarSections('account', 'client').map((section) => section.key),
      ['clients', 'profile', 'notifications'],
    );
  });
});
