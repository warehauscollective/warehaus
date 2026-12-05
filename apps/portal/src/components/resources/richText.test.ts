import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getSchema } from '@tiptap/react';
import {
  cleanRichTextDoc,
  isRichTextEmpty,
  parseRichText,
  RICH_TEXT_MARK_TYPES,
  RICH_TEXT_NODE_TYPES,
} from '@convex/_lib/richText';
import { sanitizeResourceBody } from '@convex/_lib/portalResources';
import { normalizeLinkInput, richTextExtensions } from './richTextExtensions';

Object.assign(globalThis, { React });
const { RichTextContent } = await import('./RichTextContent');

const render = (value: string | null) => renderToStaticMarkup(createElement(RichTextContent, { value }));

describe('rich text editor schema', () => {
  it('builds exactly the nodes and marks the server keeps', () => {
    const schema = getSchema(richTextExtensions());
    assert.deepEqual(Object.keys(schema.nodes).sort(), [...RICH_TEXT_NODE_TYPES].sort());
    assert.deepEqual(Object.keys(schema.marks).sort(), [...RICH_TEXT_MARK_TYPES].sort());
  });

  it('offers H2 and H3 only', () => {
    const schema = getSchema(richTextExtensions());
    const heading = schema.nodes.heading!;
    assert.ok(heading.create({ level: 2 }));
    const levels = (richTextExtensions()[0]!.options as { heading: { levels: number[] } }).heading.levels;
    assert.deepEqual(levels, [2, 3]);
  });
});

describe('normalizeLinkInput', () => {
  it('accepts http(s), mailto, bare domains and email addresses', () => {
    assert.equal(normalizeLinkInput('https://warehaus.co/x'), 'https://warehaus.co/x');
    assert.equal(normalizeLinkInput('  warehaus.co/brand '), 'https://warehaus.co/brand');
    assert.equal(normalizeLinkInput('example.com:8080/path'), 'https://example.com:8080/path');
    assert.equal(normalizeLinkInput('maya@example.com'), 'mailto:maya@example.com');
    assert.equal(normalizeLinkInput('mailto:maya@example.com'), 'mailto:maya@example.com');
  });

  it('refuses other schemes and relative paths', () => {
    assert.equal(normalizeLinkInput('javascript:alert(1)'), null);
    assert.equal(normalizeLinkInput('data:text/html,hi'), null);
    assert.equal(normalizeLinkInput('/admin'), null);
    assert.equal(normalizeLinkInput('   '), null);
  });
});

describe('cleanRichTextDoc', () => {
  it('keeps strike and hard breaks, drops underline, rules and H1', () => {
    const cleaned = cleanRichTextDoc({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Top' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'a', marks: [{ type: 'strike' }, { type: 'underline' }, { type: 'strike' }] },
            { type: 'hardBreak', content: [{ type: 'text', text: 'hidden' }] },
          ],
        },
        { type: 'horizontalRule' },
        { type: 'image', attrs: { src: 'https://x.test/a.png' } },
      ],
    });
    assert.deepEqual(cleaned, {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Top' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'strike' }] }, { type: 'hardBreak' }] },
      ],
    });
  });

  it('is what the server stores', () => {
    const raw = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'underline' }] }] }] });
    assert.deepEqual(JSON.parse(sanitizeResourceBody(raw)), cleanRichTextDoc(JSON.parse(raw)));
  });

  it('reports empty docs', () => {
    assert.equal(isRichTextEmpty(parseRichText('{"type":"doc","content":[{"type":"paragraph"}]}')), true);
    assert.equal(isRichTextEmpty(parseRichText('not json')), true);
    assert.equal(isRichTextEmpty(parseRichText('{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":" hi"}]}]}')), false);
  });
});

describe('RichTextContent', () => {
  it('renders the allowlisted nodes and marks as elements', () => {
    const html = render(
      JSON.stringify({
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Handoff' }] },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Read ', marks: [{ type: 'italic' }] },
              { type: 'text', text: 'this', marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://warehaus.co' } }] },
            ],
          },
          { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
          { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'q' }] }] },
          { type: 'codeBlock', content: [{ type: 'text', text: 'const a = "<b>";' }] },
        ],
      }),
    );
    assert.match(html, /<h3>Handoff<\/h3>/);
    assert.match(html, /<em>Read <\/em>/);
    assert.match(html, /<a href="https:\/\/warehaus.co" target="_blank" rel="noopener noreferrer nofollow"><strong>this<\/strong><\/a>/);
    assert.match(html, /<ol start="3"><li><p>one<\/p><\/li><\/ol>/);
    assert.match(html, /<blockquote><p>q<\/p><\/blockquote>/);
    assert.match(html, /<pre><code>const a = &quot;&lt;b&gt;&quot;;<\/code><\/pre>/);
  });

  it('never draws unsafe links, raw HTML or unknown nodes', () => {
    const html = render(
      JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { style: 'color:red' },
            content: [
              { type: 'text', text: '<img src=x onerror=alert(1)>', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
            ],
          },
          { type: 'iframe', attrs: { src: 'https://evil.test' } },
        ],
      }),
    );
    assert.doesNotMatch(html, /<a |<img|<iframe|javascript:|style="color/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  it('shows the empty slot for missing or invalid content', () => {
    assert.equal(render(null), '');
    assert.equal(render('<p>hi</p>'), '');
    assert.equal(
      renderToStaticMarkup(createElement(RichTextContent, { value: '{"type":"doc"}', empty: createElement('span', null, 'No content') })),
      '<span>No content</span>',
    );
  });
});
