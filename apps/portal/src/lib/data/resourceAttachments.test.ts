import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PORTAL_RESOURCE_ATTACHMENT_MAX, PORTAL_RESOURCE_FILE_MAX_BYTES } from '@convex/_lib/portalResources';
import {
  attachmentFileError,
  attachmentLabel,
  attachmentRoomLeft,
  cleanLinkTitle,
  fileTypeLabel,
  formatByteSize,
  linkHost,
  moveAttachment,
  normalizeAttachmentUrl,
  orderedAttachments,
} from './resourceAttachments';

describe('resource attachment rules', () => {
  it('refuses empty and oversized files before uploading', () => {
    assert.equal(attachmentFileError({ size: 0 }), 'This file is empty');
    assert.equal(attachmentFileError({ size: PORTAL_RESOURCE_FILE_MAX_BYTES }), null);
    assert.match(attachmentFileError({ size: PORTAL_RESOURCE_FILE_MAX_BYTES + 1 }) ?? '', /25 MB or smaller/);
  });

  it('counts room left under the attachment cap', () => {
    assert.equal(attachmentRoomLeft(0, 0), PORTAL_RESOURCE_ATTACHMENT_MAX);
    assert.equal(attachmentRoomLeft(PORTAL_RESOURCE_ATTACHMENT_MAX - 2, 1), 1);
    assert.equal(attachmentRoomLeft(PORTAL_RESOURCE_ATTACHMENT_MAX, 3), 0);
  });

  it('normalizes links to http(s) and refuses everything else', () => {
    assert.equal(normalizeAttachmentUrl(' https://figma.com/file/abc '), 'https://figma.com/file/abc');
    assert.equal(normalizeAttachmentUrl('example.com/brief'), 'https://example.com/brief');
    assert.equal(normalizeAttachmentUrl('http://localhost:3000'), 'http://localhost:3000');
    assert.equal(normalizeAttachmentUrl('javascript:alert(1)'), null);
    assert.equal(normalizeAttachmentUrl('mailto:hi@example.com'), null);
    assert.equal(normalizeAttachmentUrl('ftp://example.com'), null);
    assert.equal(normalizeAttachmentUrl('not a url'), null);
    assert.equal(normalizeAttachmentUrl('word'), null);
    assert.equal(normalizeAttachmentUrl(''), null);
  });

  it('cleans link titles', () => {
    assert.equal(cleanLinkTitle('  Brand   board '), 'Brand board');
    assert.equal(cleanLinkTitle('   '), undefined);
  });

  it('formats sizes, types and hosts for rows', () => {
    assert.equal(formatByteSize(512), '512 B');
    assert.equal(formatByteSize(2048), '2 KB');
    assert.equal(formatByteSize(2.4 * 1024 * 1024), '2.4 MB');
    assert.equal(formatByteSize(null), null);
    assert.equal(fileTypeLabel('Guidelines.pdf', 'application/pdf'), 'PDF');
    assert.equal(fileTypeLabel('noext', 'image/svg+xml'), 'SVG');
    assert.equal(fileTypeLabel(null, null), 'File');
    assert.equal(linkHost('https://www.figma.com/file/x'), 'figma.com');
    assert.equal(linkHost('bad'), null);
  });

  it('labels rows by title, then filename or host', () => {
    assert.equal(attachmentLabel({ kind: 'file', title: null, filename: 'a.pdf', url: null }), 'a.pdf');
    assert.equal(attachmentLabel({ kind: 'link', title: null, filename: null, url: 'https://www.notion.so/x' }), 'notion.so');
    assert.equal(attachmentLabel({ kind: 'link', title: 'Brief', filename: null, url: 'https://x.com' }), 'Brief');
  });

  it('moves one id up or down and refuses moves past the ends', () => {
    assert.deepEqual(moveAttachment(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
    assert.deepEqual(moveAttachment(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
    assert.equal(moveAttachment(['a', 'b'], 0, -1), null);
    assert.equal(moveAttachment(['a', 'b'], 1, 1), null);
  });

  it('orders rows by sortOrder', () => {
    assert.deepEqual(
      orderedAttachments([{ sortOrder: 2 }, { sortOrder: 0 }, { sortOrder: 1 }]).map((row) => row.sortOrder),
      [0, 1, 2],
    );
  });
});
