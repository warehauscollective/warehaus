import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GhostButton, OutlineButton, PrimaryButton, buttonLoadingState } from './primitives';

Object.assign(globalThis, { React });

const buttons = [
  ['PrimaryButton', PrimaryButton],
  ['OutlineButton', OutlineButton],
  ['GhostButton', GhostButton],
] as const;

function render(Button: (typeof buttons)[number][1], props: { loading?: boolean; disabled?: boolean }) {
  return renderToStaticMarkup(createElement(Button as React.FC<typeof props & { children?: React.ReactNode }>, props, 'Save'));
}

function buttonTag(html: string): string {
  return html.match(/<button[^>]*>/)?.[0] ?? '';
}

describe('button loading prop', () => {
  for (const [name, Button] of buttons) {
    it(`${name}: loading disables the button and sets aria-busy`, () => {
      const tag = buttonTag(render(Button, { loading: true }));
      assert.match(tag, /\sdisabled=""/);
      assert.match(tag, /aria-busy="true"/);
    });

    it(`${name}: loading shows the spinner beside the label`, () => {
      // One hidden width sizer always holds a spinner; the visible label adds a second while loading.
      assert.equal(render(Button, { loading: true }).match(/animate-spin/g)?.length, 2);
      assert.equal(render(Button, { loading: false }).match(/animate-spin/g)?.length, 1);
    });

    it(`${name}: not loading stays enabled with no aria-busy`, () => {
      const tag = buttonTag(render(Button, { loading: false }));
      assert.doesNotMatch(tag, /\sdisabled=/);
      assert.doesNotMatch(tag, /aria-busy/);
    });

    it(`${name}: disabled without loading has no aria-busy`, () => {
      const tag = buttonTag(render(Button, { disabled: true }));
      assert.match(tag, /\sdisabled=""/);
      assert.doesNotMatch(tag, /aria-busy/);
    });

    it(`${name}: without the loading prop renders the plain label`, () => {
      const html = render(Button, {});
      assert.doesNotMatch(html, /animate-spin/);
      assert.equal(html.match(/Save/g)?.length, 1);
    });
  }

  it('buttonLoadingState: loading or disabled makes the control inactive', () => {
    assert.deepEqual(buttonLoadingState({ loading: true }), { disabled: true, ariaBusy: true });
    assert.deepEqual(buttonLoadingState({ disabled: true }), { disabled: true, ariaBusy: undefined });
    assert.deepEqual(buttonLoadingState({}), { disabled: false, ariaBusy: undefined });
  });
});
