import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterResourceCreated, mergeCreatedChoices, newResourceExternalId, newResourceFieldErrors, pendingCreated } from './newResource';

Object.assign(globalThis, { React });
const { AttachResourcesModal } = await import('../projects/MilestoneForms');

const project = { id: 'p-site', name: 'Warehaus Portal' };

function attach(choices: { id: string; title: string }[], resourceIds: string[] = [], freshIds: string[] = []): string {
  return renderToStaticMarkup(
    createElement(AttachResourcesModal, {
      choices,
      freshIds,
      resourceIds,
      phone: false,
      project,
      fixtures: true,
      onChange: () => undefined,
      onCreated: () => undefined,
      onClose: () => undefined,
    }),
  );
}

describe('Attach resources: New resource', () => {
  it('an empty list shows New resource as the main action, not "No resources to attach."', () => {
    const html = attach([]);
    assert.match(html, /data-testid="milestone-attach-empty"/);
    assert.match(html, /data-testid="milestone-new-resource"[^>]*>[\s\S]*?New resource/);
    assert.match(html, /Add a link to this project\. It is attached when you save the milestone\./);
    assert.equal(html.includes('No resources to attach.'), false);
  });

  it('a list ends with the New resource row', () => {
    const html = attach([{ id: 'r-brand', title: 'Brand guidelines' }]);
    assert.match(html, /Brand guidelines/);
    assert.match(html, /data-testid="milestone-new-resource"/);
    assert.match(html, /Add a link/);
    assert.ok(html.indexOf('Brand guidelines') < html.indexOf('milestone-new-resource'));
  });

  it('a created resource comes back selected, with the New tag', () => {
    let state = { created: [] as { id: string; title: string }[], resourceIds: ['r-brand'] };
    state = afterResourceCreated(state, { id: 'r-launch', title: 'Launch checklist' });
    assert.deepEqual(state.resourceIds, ['r-brand', 'r-launch']);
    const choices = mergeCreatedChoices([{ id: 'r-brand', title: 'Brand guidelines' }], state.created);
    assert.deepEqual(choices.map((choice) => choice.id), ['r-brand', 'r-launch']);
    const html = attach(choices, state.resourceIds, ['r-launch']);
    const row = html.slice(html.indexOf('Launch checklist'));
    assert.match(row.slice(0, 400), /data-testid="milestone-resource-new"[^>]*>New</);
    assert.match(row.slice(0, 600), /Selected/);
    // Created twice (a retry): one row, one id.
    const again = afterResourceCreated(state, { id: 'r-launch', title: 'Launch checklist' });
    assert.deepEqual(again.resourceIds, ['r-brand', 'r-launch']);
    assert.equal(again.created.length, 1);
  });

  it('drops the local copy once the live query returns the same id', () => {
    const created = [{ id: 'r-launch', title: 'Launch checklist' }];
    assert.equal(pendingCreated([], created).length, 1);
    const live = [{ id: 'r-launch', title: 'Launch checklist' }];
    assert.equal(pendingCreated(live, created).length, 0);
    assert.deepEqual(mergeCreatedChoices(live, created).map((choice) => choice.id), ['r-launch']);
  });

  it('cancelling the milestone leaves the resource in Resources: the forms never delete or archive one', () => {
    const forms = readFileSync(new URL('../projects/MilestoneForms.tsx', import.meta.url), 'utf8');
    const form = readFileSync(new URL('./NewResourceForm.tsx', import.meta.url), 'utf8');
    for (const source of [forms, form]) {
      assert.equal(/sharedResources\.(remove|delete|archive)|resources?\.(remove|delete|archive)|resourceCreate\.(remove|delete)/.test(source), false);
    }
  });
});

describe('New resource form checks', () => {
  it('uses the Figma validation copy', () => {
    assert.deepEqual(newResourceFieldErrors('', 'launch checklist').errors, { url: 'Add a valid URL' });
    assert.deepEqual(newResourceFieldErrors('Launch checklist', 'https://example.com/launch'), {
      errors: {},
      title: 'Launch checklist',
    });
    assert.deepEqual(newResourceFieldErrors('Launch checklist', 'ftp://example.com').errors, { url: 'Add a valid URL' });
  });

  it('names a blank title after the link host', () => {
    assert.deepEqual(newResourceFieldErrors('  ', 'https://www.example.com/launch'), { errors: {}, title: 'example.com' });
  });

  it('names a blank title after the first file', () => {
    assert.deepEqual(newResourceFieldErrors('', '', 1, 'Launch plan.pdf'), { errors: {}, title: 'Launch plan.pdf' });
  });

  it('needs a link or a file', () => {
    assert.deepEqual(newResourceFieldErrors('Launch checklist', '').errors, { source: 'Add a link or a file' });
  });

  it('checks a link that is filled in, even with files', () => {
    assert.deepEqual(newResourceFieldErrors('', 'launch checklist', 2, 'a.png').errors, { url: 'Add a valid URL' });
  });

  it('builds a wh_res_ External ID', () => {
    assert.match(newResourceExternalId(), /^wh_res_[a-z0-9]+$/);
  });
});
