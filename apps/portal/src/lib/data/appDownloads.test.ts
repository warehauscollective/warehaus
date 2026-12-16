import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PortalAuthError } from '@convex/_lib/identity';
import { safeRedirectPath } from '@convex/_lib/safeRedirect';
import { MAC_APP_DOWNLOAD_PATH, appDownloadAnswer, appDownloadRefusal, type AppDownloadLookup } from './appDownloads';

const answer = (lookup: AppDownloadLookup) => appDownloadAnswer(lookup, MAC_APP_DOWNLOAD_PATH);

describe('the latest Mac app link', () => {
  it('sends someone signed out to sign-in, with a way back to the download', () => {
    const { status, headers } = answer({ state: 'signed-out' });
    assert.equal(status, 302);
    const login = new URL(headers.Location ?? '', 'https://portal.test');
    assert.equal(login.pathname, '/login');
    // The sign-in page follows `next` only when safeRedirectPath keeps it.
    assert.equal(safeRedirectPath(login.searchParams.get('next')), MAC_APP_DOWNLOAD_PATH);
  });

  it('answers a client with a bare Not found', () => {
    const { status, headers, body } = answer({ state: 'not-staff' });
    assert.equal(status, 404);
    assert.equal(body, 'Not found');
    assert.equal(headers.Location, undefined);
  });

  it('tells staff when there is no release yet', () => {
    const { status, headers, body } = answer({ state: 'staff', release: null });
    assert.equal(status, 404);
    assert.equal(body, 'No release yet');
    assert.equal(headers.Location, undefined);
  });

  it('redirects staff to the newest release', () => {
    const { status, headers, body } = answer({ state: 'staff', release: { url: 'https://storage.test/new' } });
    assert.equal(status, 302);
    assert.equal(headers.Location, 'https://storage.test/new');
    assert.equal(body, null);
  });

  it('does not call an outage Not found', () => {
    assert.equal(answer({ state: 'unavailable' }).status, 503);
  });

  it('is never cached, whatever the answer', () => {
    const lookups: AppDownloadLookup[] = [
      { state: 'signed-out' },
      { state: 'not-staff' },
      { state: 'unavailable' },
      { state: 'staff', release: null },
      { state: 'staff', release: { url: 'https://storage.test/new' } },
    ];
    for (const lookup of lookups) assert.equal(answer(lookup).headers['Cache-Control'], 'no-store', lookup.state);
  });

  it('reads the refusals adminQuery throws', () => {
    assert.deepEqual(appDownloadRefusal(new PortalAuthError('Not authenticated', 'UNAUTHENTICATED').data), { state: 'signed-out' });
    assert.deepEqual(appDownloadRefusal(new PortalAuthError('Staff role required', 'FORBIDDEN').data), { state: 'not-staff' });
  });
});
