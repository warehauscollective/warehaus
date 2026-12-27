import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { figmaFrameLabel, firstFigmaLink, localPreviewHint, localPreviewView, tileLinkChangeDecision } from './tileLinks';
import { LOCAL_PREVIEW_LEGACY_NOTE } from './localPreview';

describe('tile links', () => {
  it('stores a localhost preview and skips the same value', () => {
    const first = tileLinkChangeDecision({
      field: 'localPreview',
      from: null,
      to: 'http://localhost:3200/home',
    });
    assert.deepEqual(first, { ok: true, wrote: true, url: 'http://localhost:3200/home' });
    assert.deepEqual(
      tileLinkChangeDecision({ field: 'localPreview', from: 'http://localhost:3200/home', to: 'http://localhost:3200/home' }),
      { ok: true, wrote: false },
    );
    assert.deepEqual(
      tileLinkChangeDecision({ field: 'localPreview', from: 'http://127.0.0.1:3200/', to: '   ' }),
      { ok: true, wrote: true, url: null },
    );
    assert.deepEqual(tileLinkChangeDecision({ field: 'localPreview', from: null, to: '' }), { ok: true, wrote: false });
  });

  it('rejects review hosts, https localhost, and production', () => {
    for (const url of [
      'https://localhost:3200',
      'http://preview.vercel.app',
      'https://warehaus-git-main.vercel.app',
      'https://unique-turtle-383.convex.cloud',
      'http://example.com',
      'not a url',
    ]) {
      const decision = tileLinkChangeDecision({ field: 'localPreview', from: null, to: url });
      assert.equal(decision.ok, false, url);
    }
  });

  it('stores a figma.com link and rejects anything else', () => {
    const stored = tileLinkChangeDecision({
      field: 'figma',
      from: null,
      to: 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Portal',
    });
    assert.equal(stored.ok, true);
    if (stored.ok && stored.wrote) assert.match(stored.url ?? '', /^https:\/\/www\.figma\.com\/design\//);
    assert.equal(tileLinkChangeDecision({ field: 'figma', from: null, to: 'https://figma.com/file/abc' }).ok, true);
    for (const url of ['https://www.figma.com', 'http://www.figma.com/design/abc', 'https://evil.com/figma']) {
      assert.equal(tileLinkChangeDecision({ field: 'figma', from: null, to: url }).ok, false, url);
    }
  });

  it('prints the host or says the preview is not running', () => {
    assert.equal(localPreviewHint('http://localhost:3200/path'), 'localhost:3200');
    assert.equal(localPreviewHint(null), 'preview not running');
    assert.equal(localPreviewHint(''), 'preview not running');
  });

  it('labels a stored Figma link by its section node id, or its place in the list', () => {
    assert.equal(figmaFrameLabel('https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1352-49584', 0), 'Section 1352:49584');
    assert.equal(figmaFrameLabel('https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689:31057', 3), 'Section 689:31057');
    assert.equal(figmaFrameLabel('https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio', 1), 'Section 2');
    assert.equal(figmaFrameLabel('not a url', 4), 'Section 5');
  });

  it('picks the hand-set Figma link first, then the first stored section link', () => {
    const handSet = 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Portal';
    const stored = [
      'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1352-10004',
      'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1352-49584',
    ];
    assert.equal(firstFigmaLink(handSet), handSet);
    assert.equal(firstFigmaLink(null, stored), stored[0]);
    assert.equal(firstFigmaLink(handSet, stored), handSet);
    assert.equal(firstFigmaLink(null, []), null);
    assert.equal(firstFigmaLink(undefined, undefined), null);
    assert.equal(firstFigmaLink('  ', stored), stored[0]);
  });
});

describe('local preview view', () => {
  const branch = 'milestone/local-preview';
  const command = 'npm run preview:pr -- milestone/local-preview';
  const hostNote = 'Runs on studio-mini. The link opens only on that Mac.';

  it('is dimmed outside Building and Ready to Ship, whatever the state', () => {
    for (const status of ['Idea', 'Planning', 'Awaiting Go', 'Shipped', 'Parked']) {
      for (const state of [null, 'starting', 'live', 'stopped', 'failed', 'none']) {
        const view = localPreviewView({ status, state, url: 'http://localhost:3101/', host: 'studio-mini', branch, source: 'runner' });
        assert.deepEqual(view, { mode: 'dimmed', href: null, hostNote: null, command: null, reason: null }, `${status} ${state}`);
      }
      assert.equal(localPreviewView({ status, url: 'http://localhost:3200/', source: 'staff' }).mode, 'dimmed');
    }
  });

  for (const status of ['Building', 'Ready to Ship']) {
    it(`${status}: starting is not clickable`, () => {
      assert.deepEqual(localPreviewView({ status, state: 'starting', host: 'studio-mini', branch }), {
        mode: 'starting',
        href: null,
        hostNote,
        command: null,
        reason: null,
      });
    });

    it(`${status}: live opens the runner's port link and names the Mac`, () => {
      assert.deepEqual(localPreviewView({ status, state: 'live', url: 'http://localhost:3101/', host: 'studio-mini', branch, source: 'runner' }), {
        mode: 'live',
        href: 'http://localhost:3101/',
        hostNote,
        command: null,
        reason: null,
      });
    });

    it(`${status}: stopped and failed show the reason and the command`, () => {
      for (const state of ['stopped', 'failed'] as const) {
        assert.deepEqual(localPreviewView({ status, state, reason: 'Oldest preview stopped', host: 'studio-mini', branch, url: 'http://localhost:3100/' }), {
          mode: state,
          href: null,
          hostNote,
          command,
          reason: 'Oldest preview stopped',
        });
      }
    });

    it(`${status}: None shows no local preview, with the reason, never Failed`, () => {
      assert.deepEqual(localPreviewView({ status, state: 'none', reason: 'The Runner setup is missing', host: 'studio-mini', branch, url: 'http://localhost:3101/', source: 'runner' }), {
        mode: 'none',
        href: null,
        hostNote,
        command: null,
        reason: 'The Runner setup is missing',
      });
    });

    it(`${status}: no state falls back to the default link and the command`, () => {
      assert.deepEqual(localPreviewView({ status, branch }), {
        mode: 'legacy',
        href: 'http://localhost:3100/',
        hostNote: null,
        command,
        reason: LOCAL_PREVIEW_LEGACY_NOTE,
      });
    });

    it(`${status}: an older runner is legacy even with a state`, () => {
      const view = localPreviewView({ status, state: 'starting', branch, runnerProtocol: 7, url: 'http://localhost:3100/' });
      assert.equal(view.mode, 'legacy');
      assert.equal(view.href, 'http://localhost:3100/');
      assert.equal(localPreviewView({ status, state: 'starting', branch, runnerProtocol: 8 }).mode, 'starting');
    });

    it(`${status}: a link staff typed opens as it is`, () => {
      assert.deepEqual(localPreviewView({ status, state: 'failed', reason: 'x', url: 'http://localhost:3200/', source: 'staff', host: 'studio-mini' }), {
        mode: 'manual',
        href: 'http://localhost:3200/',
        hostNote: null,
        command: null,
        reason: null,
      });
    });
  }
});
