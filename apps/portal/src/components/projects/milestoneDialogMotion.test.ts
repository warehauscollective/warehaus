import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

Object.assign(globalThis, { React });
const { MilestoneDialog, StageConfirmSheet } = await import('./milestoneChrome');
const { MODAL_RISE_PX, SCRIM_BLUR_FROM, SCRIM_BLUR_VAR } = await import('../../lib/design/motion');

const Dialog = MilestoneDialog as (props: Omit<ComponentProps<typeof MilestoneDialog>, 'children'> & { children?: unknown }) => ReactElement;
const scrimTag = (markup: string) => markup.match(/<div[^>]*data-portal-scrim[^>]*>/)?.[0] ?? '';
const dialogTag = (markup: string) => markup.match(/<div[^>]*role="dialog"[^>]*>/)?.[0] ?? '';
const render = (props: Partial<ComponentProps<typeof MilestoneDialog>>) =>
  renderToStaticMarkup(createElement(Dialog, { title: 'Approve', onClose: () => undefined, testId: 'milestone-review-dialog', ...props }, createElement('p', null, 'Body')));

describe('milestone dialog motion', () => {
  it('fades the scrim in at a low blur and rises the dialog like PortalModal', () => {
    for (const phone of [false, undefined]) {
      const html = render({ phone });
      assert.match(scrimTag(html), /portal-modal-scrim/);
      assert.match(scrimTag(html), /opacity:0/);
      assert.match(scrimTag(html), new RegExp(`${SCRIM_BLUR_VAR}:${SCRIM_BLUR_FROM}`));
      assert.match(dialogTag(html), /data-testid="milestone-review-dialog"/);
      assert.match(dialogTag(html), /data-modal-panel/);
      assert.match(dialogTag(html), /opacity:0/);
      assert.match(dialogTag(html), new RegExp(`translateY\\(${MODAL_RISE_PX}px\\)`));
    }
  });

  it('slides the phone sheet up from the bottom edge', () => {
    const html = render({ phone: true });
    assert.match(scrimTag(html), new RegExp(`${SCRIM_BLUR_VAR}:${SCRIM_BLUR_FROM}`));
    assert.match(dialogTag(html), /translateY\(100%\)/);
  });

  it('uses the shared variants and plays the shared exit when it unmounts', () => {
    const chrome = readFileSync(new URL('./milestoneChrome.tsx', import.meta.url), 'utf8');
    const dialog = chrome.slice(chrome.indexOf('export function MilestoneDialog'), chrome.indexOf('export function MissingMilestoneApi'));
    assert.match(dialog, /variants=\{scrimMotion\(panelMotion\)\}/);
    assert.match(dialog, /variants=\{PANEL_VARIANTS\[panelMotion\]\}/);
    assert.match(dialog, /useUnmountExit\(overlayRef, panelMotion, \(\) => contained\)/);
    // Focus trap and Escape stay with the dialog.
    assert.match(dialog, /isolateOutsideDialog/);
    assert.match(dialog, /event\.key === 'Escape'/);
  });

  it('slides the standalone stage confirm up, and leaves it still inside a PortalModal sheet', () => {
    const own = renderToStaticMarkup(createElement(StageConfirmSheet, { stage: 'Building', onCancel: () => undefined, onConfirm: () => undefined }));
    const ownTag = own.match(/<div[^>]*data-testid="stage-confirm-sheet"[^>]*>/)?.[0] ?? '';
    assert.match(ownTag, /data-modal-panel/);
    assert.match(ownTag, /translateY\(100%\)/);
    const nested = renderToStaticMarkup(createElement(StageConfirmSheet, { stage: 'Building', onCancel: () => undefined, onConfirm: () => undefined, hideGrabber: true }));
    const nestedTag = nested.match(/<div[^>]*data-testid="stage-confirm-sheet"[^>]*>/)?.[0] ?? '';
    assert.equal(nestedTag.includes('translateY'), false);
    assert.equal(nestedTag.includes('data-modal-panel'), false);
  });
});
