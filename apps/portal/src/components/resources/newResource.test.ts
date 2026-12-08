import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  addNewResourceFiles,
  afterResourceCreated,
  mergeCreatedChoices,
  newResourceExternalId,
  newResourceFieldErrors,
  pendingCreated,
  submitNewResource,
  type NewResourceDeps,
  type NewResourceFile,
} from './newResource';
import { PORTAL_RESOURCE_ATTACHMENT_MAX, PORTAL_RESOURCE_FILE_MAX_BYTES } from '@convex/_lib/portalResources';

Object.assign(globalThis, { React });
const { AttachResourcesModal } = await import('../projects/MilestoneForms');
const { NewResourceFormView } = await import('./NewResourceForm');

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

function fakeFile(name: string, size: number, type = ''): File {
  return { name, size, type } as File;
}

function keys() {
  let n = 0;
  return () => `k${n++}`;
}

function fakeDeps(calls: string[], options: { failUpload?: string } = {}): NewResourceDeps {
  return {
    createInNotion: async (args) => {
      calls.push(`createInNotion:${args.title}:${args.url}`);
      return { ok: true, resourceId: 'r-notion', title: args.title };
    },
    create: async (args) => {
      calls.push(`create:${args.projectId}:${args.orgId ?? '-'}:${args.title}:${args.url ?? '-'}`);
      return { id: 'r-portal' };
    },
    generateUploadUrl: async (args) => {
      calls.push(`generateUploadUrl:${args.resourceId}:${args.byteSize}`);
      return { uploadUrl: `https://upload/${args.byteSize}`, intentId: `i-${args.byteSize}` };
    },
    upload: async (uploadUrl, file, onProgress) => {
      calls.push(`upload:${file.name}`);
      if (options.failUpload === file.name) throw new Error('Upload failed. Try again.');
      onProgress(1);
      return `s-${file.name}`;
    },
    addFile: async (args) => {
      calls.push(`addFile:${args.resourceId}:${args.intentId}:${args.storageId}:${args.filename}`);
    },
    setPublished: async (args) => {
      calls.push(`setPublished:${args.resourceId}:${args.published}`);
    },
  };
}

const baseInput = {
  projectId: 'p-site',
  orgId: 'o-north',
  title: 'Moodboard.png',
  url: '',
  description: '',
  visible: false,
  externalId: 'wh_res_test',
  createdId: null,
};

describe('New resource form: files', () => {
  it('labels drop the * on Title and URL and show the hints and the drop zone copy', () => {
    const html = renderToStaticMarkup(
      createElement(NewResourceFormView, {
        project: { kind: 'fixed', id: 'p-site', name: 'Warehaus Portal' },
        fixtures: true,
        deps: fakeDeps([]),
        onClose: () => undefined,
        onCreated: () => undefined,
      }),
    );
    assert.equal(/>Title \*</.test(html), false);
    assert.equal(/>URL \*</.test(html), false);
    assert.match(html, /Optional\. Leave it blank to use the first file name or the link’s site\./);
    assert.match(html, /Add a link, a file or both\. One of them is enough\./);
    assert.match(html, /Drop files or images here, or/);
    assert.match(html, /data-testid="new-resource-browse"[^>]*>Browse</);
    assert.match(html, /Any file type · up to 25 MB each/);
  });

  for (const state of ['empty', 'drag-over', 'files', 'uploading', 'error'] as const) {
    it(`renders the ${state} fixture state`, () => {
      const html = renderToStaticMarkup(
        createElement(NewResourceFormView, {
          project: { kind: 'picker', options: [{ id: 'p-site', name: 'Warehaus Portal', orgId: 'o-north' }] },
          fixtures: true,
          fixtureState: state,
          deps: fakeDeps([]),
          onClose: () => undefined,
          onCreated: () => undefined,
        }),
      );
      assert.match(html, /data-testid="new-resource-drop"/);
      if (state === 'drag-over') assert.match(html, /Drop to upload/);
      if (state === 'files') {
        assert.match(html, /Moodboard\.png/);
        assert.match(html, /data-testid="resource-attachment-thumb"/);
        assert.match(html, /PDF · 2\.4 MB/);
      }
      if (state === 'uploading') {
        assert.match(html, /Uploading · 11\.2 of 18 MB/);
        assert.match(html, /62%/);
        assert.match(html, /Creating…/);
      }
      if (state === 'error') {
        assert.match(html, /Files must be 25 MB or smaller/);
        assert.match(html, /Add a link or a file/);
        assert.equal(html.includes('new-resource-file-retry'), false);
      }
    });
  }

  it('refuses a file over the cap, and an empty file, before upload', () => {
    const { files, limitError } = addNewResourceFiles(
      [],
      [fakeFile('raw.mov', PORTAL_RESOURCE_FILE_MAX_BYTES + 1), fakeFile('empty.txt', 0), fakeFile('ok.pdf', 1024)],
      false,
      keys(),
    );
    assert.equal(limitError, null);
    assert.deepEqual(
      files.map((item) => [item.file.name, item.status, item.blocked, item.error]),
      [
        ['raw.mov', 'error', true, 'Files must be 25 MB or smaller'],
        ['empty.txt', 'error', true, 'This file is empty'],
        ['ok.pdf', 'waiting', false, null],
      ],
    );
    // A refused file does not count toward "a link or a file".
    assert.deepEqual(newResourceFieldErrors('', '', 0).errors, { source: 'Add a link or a file' });
  });

  it('stops at the attachment limit, counting the link', () => {
    const many = Array.from({ length: PORTAL_RESOURCE_ATTACHMENT_MAX }, (_, i) => fakeFile(`f${i}.png`, 10, 'image/png'));
    const { files, limitError } = addNewResourceFiles([], many, true, keys());
    assert.equal(files.length, PORTAL_RESOURCE_ATTACHMENT_MAX - 1);
    assert.equal(limitError, 'A resource can hold up to 50 files and links');
  });

  it('with no files, writes to Notion as before', async () => {
    const calls: string[] = [];
    const result = await submitNewResource(
      { ...baseInput, title: 'example.com', url: 'https://www.example.com/a', files: [] },
      fakeDeps(calls),
      { onResourceCreated: () => undefined, onFile: () => undefined },
    );
    assert.deepEqual(calls, ['createInNotion:example.com:https://www.example.com/a']);
    assert.deepEqual(result, { ok: true, resource: { id: 'r-notion', title: 'example.com' } });
  });

  it('with files, creates a Portal resource, then sends each file through the upload intent and addFile', async () => {
    const calls: string[] = [];
    const { files } = addNewResourceFiles(
      [],
      [fakeFile('Moodboard.png', 2048, 'image/png'), fakeFile('big.mov', PORTAL_RESOURCE_FILE_MAX_BYTES + 1), fakeFile('Plan.pdf', 4096)],
      false,
      keys(),
    );
    let createdId: string | null = null;
    const result = await submitNewResource({ ...baseInput, visible: true, files }, fakeDeps(calls), {
      onResourceCreated: (id) => {
        createdId = id;
      },
      onFile: () => undefined,
    });
    assert.equal(createdId, 'r-portal');
    assert.deepEqual(calls, [
      'create:p-site:o-north:Moodboard.png:-',
      'generateUploadUrl:r-portal:2048',
      'upload:Moodboard.png',
      'addFile:r-portal:i-2048:s-Moodboard.png:Moodboard.png',
      'generateUploadUrl:r-portal:4096',
      'upload:Plan.pdf',
      'addFile:r-portal:i-4096:s-Plan.pdf:Plan.pdf',
      'setPublished:r-portal:true',
    ]);
    assert.deepEqual(result, { ok: true, resource: { id: 'r-portal', title: 'Moodboard.png' } });
  });

  it('a failed upload keeps the form open, and a retry sends only that file to the same resource', async () => {
    const calls: string[] = [];
    let files: NewResourceFile[] = addNewResourceFiles([], [fakeFile('a.png', 10, 'image/png'), fakeFile('b.pdf', 20)], true, keys()).files;
    const onFile = (key: string, change: Partial<NewResourceFile>) => {
      files = files.map((item) => (item.key === key ? { ...item, ...change } : item));
    };
    let createdId: string | null = null;
    const first = await submitNewResource(
      { ...baseInput, url: 'https://example.com', files },
      fakeDeps(calls, { failUpload: 'b.pdf' }),
      { onResourceCreated: (id) => (createdId = id), onFile },
    );
    assert.deepEqual(first, { ok: false, error: null });
    assert.deepEqual(files.map((item) => item.status), ['done', 'error']);
    assert.equal(files[1]!.error, 'Upload failed. Try again.');
    assert.equal(calls[0], 'create:p-site:o-north:Moodboard.png:https://example.com');

    calls.length = 0;
    const second = await submitNewResource({ ...baseInput, files, createdId }, fakeDeps(calls), {
      onResourceCreated: () => assert.fail('no second resource'),
      onFile,
    });
    assert.deepEqual(calls, ['generateUploadUrl:r-portal:20', 'upload:b.pdf', 'addFile:r-portal:i-20:s-b.pdf:b.pdf']);
    assert.equal(second.ok, true);
  });
});
