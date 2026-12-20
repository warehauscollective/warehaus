import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';
import { ConvexProvider, ConvexReactClient } from 'convex/react';

Object.assign(globalThis, { React });
const { GetTheApps, GetTheAppsView, appsPreviewRelease, appsPreviewState, macReleaseLine } = await import('./GetTheApps');

const render = (props: Parameters<typeof GetTheAppsView>[0]) => renderToStaticMarkup(createElement(GetTheAppsView, props));

describe('Get the apps', () => {
  it('shows a skeleton while loading, with no copy that claims a state', () => {
    const html = render({ release: undefined });
    assert.match(html, /data-state="loading"/);
    assert.match(html, /data-testid="mac-app-loading"/);
    assert.equal(html.includes('No release yet'), false);
    assert.equal(html.includes('mac-app-download"'), false);
  });

  it('shows No release yet with Download disabled and no link', () => {
    const html = render({ release: null });
    assert.match(html, />Mac app</);
    assert.match(html, />No release yet</);
    assert.match(html, />Apple silicon, macOS 14 or later</);
    assert.match(html, /<button[^>]*data-testid="mac-app-download"[^>]*disabled=""[^>]*>Download</);
    assert.equal(html.includes('href='), false);
  });

  it('shows the release and links Download to the Portal path, never the file', () => {
    const release = { version: '1.4', publishedAt: Date.UTC(2026, 11, 8, 17), url: 'https://files.example/app.zip' };
    const html = render({ release });
    assert.match(html, />Version 1\.4 · Released Dec 8, 2026</);
    assert.match(html, />Apple silicon, macOS 14 or later</);
    const link = html.match(/<a[^>]*data-testid="mac-app-download"[^>]*>Download</)?.[0] ?? '';
    assert.match(link, /href="\/api\/apps\/mac"/);
    assert.equal(html.includes('files.example'), false);
    // Without this rule `.ds-scope a` paints the label the same color as the button.
    assert.match(html, /\.ds-scope a\.mac-app-download \{ color: var\(--accent-fg\); \}/);
  });

  it('dates the release on the New York day', () => {
    assert.equal(macReleaseLine({ version: '1.5', publishedAt: Date.UTC(2026, 11, 9, 3) }), 'Version 1.5 · Released Dec 8, 2026');
  });

  it('does not call a failed read No release yet', () => {
    const html = render({ release: undefined, failed: true });
    assert.match(html, /data-testid="mac-app-error"/);
    assert.equal(html.includes('No release yet'), false);
  });

  it('reads ?apps= on a fixture preview, and live by default', () => {
    assert.equal(appsPreviewState('no-release'), 'no-release');
    assert.equal(appsPreviewState('loading'), 'loading');
    assert.equal(appsPreviewState(null), 'live');
    assert.equal(appsPreviewRelease('no-release'), null);
    assert.equal(appsPreviewRelease('loading'), undefined);

    const client = new ConvexReactClient('https://example.convex.cloud');
    const html = renderToStaticMarkup(
      createElement(ConvexProvider, { client }, createElement(GetTheApps, { live: false, preview: true })),
    );
    assert.match(html, /Version 1\.4 · Released Dec 8, 2026/);
  });
});
