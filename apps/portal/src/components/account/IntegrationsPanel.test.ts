import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';
import { ConvexProvider, ConvexReactClient } from 'convex/react';

Object.assign(globalThis, { React });
const { IntegrationsPanel, IntegrationsView, INTEGRATIONS_COPY, MOGBOT_GET_URL } = await import('./IntegrationsPanel');

const client = new ConvexReactClient('https://example.convex.cloud');

function renderPanel(staff: boolean) {
  return renderToStaticMarkup(
    createElement(ConvexProvider, { client }, createElement(IntegrationsPanel, { staff, live: false })),
  );
}

const renderView = (mogbot: boolean) => renderToStaticMarkup(createElement(IntegrationsView, { mogbot }));

describe('Integrations panel', () => {
  it('renders the section with the Mogbot row for staff', () => {
    const html = renderPanel(true);
    assert.match(html, /data-testid="account-integrations"/);
    assert.match(html, />Integrations</);
    assert.match(html, />Staff only</);
    assert.match(html, /data-testid="integration-row-mogbot"/);
    assert.ok(html.includes(INTEGRATIONS_COPY.body));
    assert.ok(html.includes(INTEGRATIONS_COPY.mogbotBody));
  });

  it('renders nothing for a client', () => {
    assert.equal(renderPanel(false), '');
  });

  it('shows Add and no Added tag when Mogbot is not connected', () => {
    const html = renderView(false);
    assert.match(html, /data-testid="integration-mogbot-toggle"[^>]*>Add</);
    assert.match(html, /data-state="not-added"/);
    assert.equal(html.includes('integration-mogbot-added'), false);
    assert.equal(html.includes('>Remove<'), false);
  });

  it('shows Remove and the Added tag when Mogbot is connected', () => {
    const html = renderView(true);
    assert.match(html, /data-testid="integration-mogbot-toggle"[^>]*>Remove</);
    assert.match(html, /data-state="added"/);
    assert.match(html, /data-testid="integration-mogbot-added"[^>]*>ADDED</);
  });

  it('notes that Mogbot must be installed and links to get it, as a normal link on the web', () => {
    const html = renderView(false);
    assert.ok(html.includes(INTEGRATIONS_COPY.installNote));
    assert.equal(MOGBOT_GET_URL, 'https://github.com/native-io-team/mogbot');
    assert.match(html, /href="https:\/\/github.com\/native-io-team\/mogbot"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Get Mogbot ↗</);
  });
});
