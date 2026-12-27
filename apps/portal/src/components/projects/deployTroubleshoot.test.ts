/** The Troubleshoot & fix panel on the project page and the Deploy fix back-link on the milestone page. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deployChipCopy, deployFixture, deployPanelCopy, type DeployFixtureState } from '@convex/_lib/deploy';
import { resolutionFixture } from '@convex/_lib/deployClaude';
import { deployFixLinkLine } from '@convex/_lib/milestones';
import { DeployFixBackLink } from './DeployFixBackLink';
import { DeployCounter, DeployTroubleshootPanel } from './DeployToMain';

Object.assign(globalThis, { React });

const panel = (state: DeployFixtureState, narrow = false) =>
  renderToStaticMarkup(
    createElement(DeployTroubleshootPanel, {
      panel: deployPanelCopy(deployFixture(state), narrow)!,
      narrow,
      busy: false,
      pending: null,
      onAction: () => undefined,
      onOpenMilestone: () => undefined,
    }),
  );

const STATES = ['failed', 'partly', 'resolve-queued', 'resolving', 'plan-ready', 'diagnosed-transient', 'needs-peter', 'fix-pr', 'resolve-failed'] as const;

describe('the Troubleshoot & fix panel', () => {
  it('renders every state at 1440 and 390, for Peter and other staff, with the cause and the run link', () => {
    for (const state of STATES) {
      for (const narrow of [false, true]) {
        for (const shown of [state, `${state}-staff`] as const) {
          const html = panel(shown, narrow);
          assert.match(html, /data-testid="deploy-panel-cause"/);
          assert.match(html, /data-testid="deploy-panel-run-link"[^>]*>View GitHub run/);
          assert.doesNotMatch(html, /TROUBLESHOOT &amp; FIX/);
        }
      }
    }
  });

  it('shows each state its button for any staff member', () => {
    assert.match(panel('partly-staff'), /data-testid="deploy-resolve"/);
    assert.match(panel('partly'), /data-testid="deploy-panel-urgent"[^>]*>Urgent · Ask on Peter opened/);
    assert.match(panel('resolving-staff'), /data-testid="deploy-stop-run"/);
    assert.match(panel('plan-ready-staff'), /data-testid="deploy-approve-fix"/);
    assert.match(panel('diagnosed-transient-staff'), /data-testid="deploy-troubleshoot-retry"/);
    assert.doesNotMatch(panel('needs-peter'), /data-testid="deploy-(resolve|approve-fix|stop-run|troubleshoot-retry)"/);
    assert.match(panel('fix-pr'), />Deploy fix: 37c0fcf</);
  });

  it('gives a failed Mac app release the same card, with Approve fix and then the open Deploy fix', () => {
    const mac = (state: Parameters<typeof resolutionFixture>[0] | null, narrow = false) =>
      renderToStaticMarkup(
        createElement(DeployTroubleshootPanel, {
          panel: deployPanelCopy({ ...deployFixture('failed-mac-web-done')!, isPeter: false, resolution: state ? resolutionFixture(state) : null }, narrow)!,
          narrow,
          busy: false,
          pending: null,
          onAction: () => undefined,
          onOpenMilestone: () => undefined,
        }),
      );
    for (const narrow of [false, true]) {
      assert.match(mac(null, narrow), /data-testid="deploy-resolve"/);
      assert.match(mac(null, narrow), /data-testid="deploy-panel-run"[^>]*>37c0fcf · Notarize failed/);
      assert.match(mac('plan-ready', narrow), /data-testid="deploy-approve-fix"/);
      assert.match(mac('fix-pr', narrow), />Deploy fix: 37c0fcf</);
      assert.doesNotMatch(mac('diagnosed-transient', narrow), /data-testid="deploy-troubleshoot-retry"/);
    }
  });

  it('gives the counter its dot or the Building indicator', () => {
    const counter = (state: DeployFixtureState) => renderToStaticMarkup(createElement(DeployCounter, { copy: deployChipCopy(deployFixture(state))! }));
    assert.match(counter('plan-ready'), /background:var\(--accent\)/);
    assert.match(counter('needs-peter'), /background:var\(--warning\)/);
    assert.match(counter('partly'), /background:var\(--danger\)/);
    assert.match(counter('resolving'), /Diagnosing/);
    assert.doesNotMatch(counter('resolving'), /width:6px/);
  });
});

describe('the Deploy fix back-link', () => {
  it('names the failed deploy and links back to it', () => {
    const at = Date.UTC(2026, 11, 14, 20);
    assert.equal(deployFixLinkLine({ sha: 'a41e0c2', partly: true, at }), 'Fixes the failed deploy of a41e0c2 · Partly deployed · Dec 14');
    assert.equal(deployFixLinkLine({ sha: 'a41e0c2', partly: false, at }), 'Fixes the failed deploy of a41e0c2 · Failed · Dec 14');
    const html = renderToStaticMarkup(createElement(DeployFixBackLink, { line: 'x', label: 'View the failed deploy', narrow: true, onOpen: () => undefined }));
    assert.match(html, /data-testid="milestone-deploy-fix-link"[^>]*>View the failed deploy/);
  });
});
