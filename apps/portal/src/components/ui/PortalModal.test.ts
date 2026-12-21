import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { readRoadmapSource } from '../projects/roadmapSource';

Object.assign(globalThis, { React });
const { PortalModal, openingFocus, PANEL_VARIANTS, scrimMotion, ghostExit } = await import('./PortalModal');
const { MODAL_RISE_PX, SCRIM_BLUR_FROM, SCRIM_BLUR_TO, SCRIM_BLUR_VAR } = await import('../../lib/design/motion');
const PinnedModal = PortalModal as (
  props: Omit<ComponentProps<typeof PortalModal>, 'children'>,
) => ReactElement;

describe('opening focus', () => {
  it('opens on Cancel, then a field, then the first button', () => {
    const base = { panel: 'panel', focusPanel: false };
    assert.equal(openingFocus({ ...base, cancel: 'cancel', field: 'field', button: 'close' }), 'cancel');
    assert.equal(openingFocus({ ...base, field: 'field', button: 'close' }), 'field');
    assert.equal(openingFocus({ ...base, button: 'close' }), 'close');
    assert.equal(openingFocus({ ...base }), null);
  });

  it('with focusPanel, a dialog with no field opens on the panel, so Close has no ring', () => {
    const base = { panel: 'panel', focusPanel: true };
    assert.equal(openingFocus({ ...base, button: 'close' }), 'panel');
    assert.equal(openingFocus({ ...base, field: 'field', button: 'close' }), 'field');
    const render = (focusPanel: boolean) =>
      renderToStaticMarkup(createElement(PinnedModal, { label: 'Runner status', header: 'default', onClose: () => undefined, focusPanel }, createElement('p', null, 'Body')));
    const dialog = (markup: string) => markup.match(/<div[^>]*role="dialog"[^>]*>/)?.[0] ?? '';
    assert.match(dialog(render(true)), /tabindex="-1"/);
    assert.match(dialog(render(true)), /outline:none/);
    assert.equal(dialog(render(false)).includes('tabindex'), false);
  });
});

describe('pinned modal footer', () => {
  it('keeps the footer outside the scroll region', () => {
    const html = renderToStaticMarkup(
      createElement(
        PinnedModal,
        {
          label: 'New milestone',
          onClose: () => undefined,
          footer: createElement('button', { type: 'submit' }, 'Create milestone'),
        },
        createElement('p', null, 'Describe the outcome'),
      ),
    );
    const bodyAt = html.indexOf('data-portal-modal-body');
    const footerAt = html.indexOf('data-testid="portal-modal-footer"');
    assert.ok(bodyAt > -1, 'scroll body');
    assert.ok(footerAt > bodyAt, 'footer follows the scroll body');
    const between = html.slice(html.indexOf('>', bodyAt) + 1, footerAt);
    assert.match(between, /Describe the outcome/);
    assert.equal(between.includes('Create milestone'), false);
    assert.match(html.slice(footerAt), /Create milestone/);
    assert.match(html, /calc\(100dvh - 24px - 82px - env\(safe-area-inset-bottom, 0px\)\)/);
    assert.match(html, /24px 24px calc\(82px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  });

  it('puts New milestone actions in the pinned footer', () => {
    const roadmap = readRoadmapSource();
    const create = roadmap.slice(roadmap.indexOf('function CreateMilestone'), roadmap.indexOf('function milestoneFieldErrors'));
    const form = create.slice(create.indexOf('<form'), create.indexOf('</form>'));
    assert.match(create, /data-testid="portal-modal-footer"|footer=\{/);
    assert.match(create, /form="milestone-create"/);
    assert.match(create, /Create milestone/);
    assert.equal(form.includes('Create milestone'), false);
    assert.equal(form.includes('>Cancel<'), false);
    const edit = roadmap.slice(roadmap.indexOf('function EditDialog'), roadmap.indexOf('function CreateMilestone'));
    const editForm = edit.slice(edit.indexOf('<form'), edit.indexOf('</form>'));
    assert.match(edit, /form="milestone-edit-form"/);
    assert.equal(editForm.includes('Save milestone'), false);
  });
});

describe('modal motion', () => {
  const render = (props: Partial<ComponentProps<typeof PortalModal>>) =>
    renderToStaticMarkup(createElement(PinnedModal, { label: 'Motion', onClose: () => undefined, ...props }, createElement('p', null, 'Body')));
  const scrimTag = (markup: string) => markup.match(/<div[^>]*data-portal-scrim[^>]*>/)?.[0] ?? '';
  const dialogTag = (markup: string) => markup.match(/<div[^>]*role="dialog"[^>]*>/)?.[0] ?? '';

  it('fades the scrim in at a low blur and rises a center dialog from below', () => {
    const html = render({});
    assert.match(scrimTag(html), /opacity:0/);
    assert.match(scrimTag(html), new RegExp(`${SCRIM_BLUR_VAR}:${SCRIM_BLUR_FROM}`));
    assert.match(dialogTag(html), /opacity:0/);
    assert.match(dialogTag(html), new RegExp(`translateY\\(${MODAL_RISE_PX}px\\)`));
    assert.equal(dialogTag(html).includes('scale('), false);
    // Search (top-aligned) rises the same way.
    assert.match(dialogTag(render({ align: 'start' })), new RegExp(`translateY\\(${MODAL_RISE_PX}px\\)`));
  });

  it('rises the panel from 24px with opacity, and drops it back on exit', () => {
    const { initial, animate, exit } = PANEL_VARIANTS.center as Record<string, Record<string, unknown>>;
    assert.equal(MODAL_RISE_PX, 24);
    assert.deepEqual({ y: initial.y, opacity: initial.opacity }, { y: 24, opacity: 0 });
    assert.deepEqual({ y: animate.y, opacity: animate.opacity }, { y: 0, opacity: 1 });
    assert.equal((animate.transition as { type?: string }).type, 'spring');
    assert.deepEqual({ y: exit.y, opacity: exit.opacity }, { y: 24, opacity: 0 });
    assert.equal((PANEL_VARIANTS.bottom.initial as { y: string }).y, '100%');
    assert.deepEqual(PANEL_VARIANTS.reduced.initial, { opacity: 0 });
  });

  it('runs the scrim blur from low to the token on open and back down on exit', () => {
    const { initial, animate, exit } = scrimMotion('center') as Record<string, Record<string, unknown>>;
    assert.equal(SCRIM_BLUR_TO, 'var(--scrim-blur)');
    assert.deepEqual([initial.opacity, initial[SCRIM_BLUR_VAR]], [0, SCRIM_BLUR_FROM]);
    assert.deepEqual([animate.opacity, animate[SCRIM_BLUR_VAR]], [1, SCRIM_BLUR_TO]);
    assert.deepEqual([exit.opacity, exit[SCRIM_BLUR_VAR]], [0, SCRIM_BLUR_FROM]);
    assert.ok(Number.parseFloat(SCRIM_BLUR_FROM) < 40, 'starts well under the 40px token');
    // Reduced motion: opacity only.
    for (const step of Object.values(scrimMotion('reduced') as Record<string, Record<string, unknown>>)) {
      assert.equal(SCRIM_BLUR_VAR in step, false);
    }
  });

  it('plays the reversed blur and the panel exit on the ghost of an unmounted dialog', () => {
    const exit = ghostExit('center');
    assert.deepEqual(exit.scrim.target, { opacity: 0, [SCRIM_BLUR_VAR]: SCRIM_BLUR_FROM });
    assert.deepEqual(exit.panel.target, { opacity: 0, y: 24 });
    assert.deepEqual(ghostExit('bottom').panel.target, { y: '100%' });
    assert.deepEqual(ghostExit('reduced').scrim.target, { opacity: 0 });
  });

  it('drives the CSS blur from the live variable, and a stack swap keeps the scrim still', () => {
    const css = readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');
    const rule = css.slice(css.indexOf('.ds-scope.portal-modal-scrim'), css.indexOf('.ds-scope .portal-modal-panel'));
    assert.match(rule, /backdrop-filter:\s*blur\(var\(--scrim-blur-live, var\(--scrim-blur\)\)\)/);
    assert.match(rule, /prefers-reduced-motion: reduce[\s\S]*backdrop-filter:\s*none/);
    const source = readFileSync(new URL('./PortalModal.tsx', import.meta.url), 'utf8');
    assert.match(source, /initial=\{swap \? scrimShown : scrimGone\}/);
    assert.match(source, /exit=\{\{ \.\.\.scrimExit\.target, transition: swap \? INSTANT/);
  });

  it('slides a phone bottom sheet up from below and a top sheet down from above', () => {
    assert.match(dialogTag(render({ narrow: true, sheet: 'bottom' })), /translateY\(100%\)/);
    assert.match(dialogTag(render({ narrow: true, sheet: 'top' })), /translateY\(-100%\)/);
  });

  it('keeps a hidden modal mounted with no shell', () => {
    const html = render({ hidden: true });
    assert.equal(html.includes('role="dialog"'), false);
    assert.match(html, /display:none/);
    assert.match(html, /Body/);
  });
});
