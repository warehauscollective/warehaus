import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { figmaFrameLabel, firstFigmaLink, localPreviewHint, tileLinkChangeDecision } from './tileLinks';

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
