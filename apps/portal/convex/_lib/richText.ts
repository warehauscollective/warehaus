/**
 * The one allowlist for Portal rich text (resource content).
 *
 * The Tiptap editor (`src/components/resources/richTextExtensions.ts`), the
 * server sanitizer (`sanitizeResourceBody` in `./portalResources.ts`) and the
 * read-only renderer (`src/components/resources/RichTextContent.tsx`) all read
 * these sets, so the editor can only produce what the server keeps and the
 * renderer only draws what the server kept.
 *
 * Pure module: no Convex server imports, safe to bundle into the client.
 */

/** Block and inline nodes rich text may contain. Anything else is dropped. */
export const RICH_TEXT_NODE_TYPES = [
  'doc',
  'paragraph',
  'text',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'hardBreak',
] as const;

/** Inline marks rich text may carry. */
export const RICH_TEXT_MARK_TYPES = ['bold', 'italic', 'strike', 'code', 'link'] as const;

/** Heading levels the editor offers (H2, H3) and the server keeps. */
export const RICH_TEXT_HEADING_LEVELS = [2, 3] as const;

/** URL schemes a link mark may use. */
export const RICH_TEXT_LINK_PROTOCOLS = ['http', 'https', 'mailto'] as const;

/** Longest link URL. */
export const RICH_TEXT_URL_MAX = 2048;

/** Deepest nesting kept; deeper content is dropped. */
export const RICH_TEXT_MAX_DEPTH = 24;

export type RichTextNodeType = (typeof RICH_TEXT_NODE_TYPES)[number];
export type RichTextMarkType = (typeof RICH_TEXT_MARK_TYPES)[number];

export type RichTextMark = { type: RichTextMarkType; attrs?: { href: string } };

export type RichTextNode = {
  type: RichTextNodeType;
  attrs?: Record<string, unknown>;
  marks?: RichTextMark[];
  content?: RichTextNode[];
  text?: string;
};

const NODE_SET: ReadonlySet<string> = new Set(RICH_TEXT_NODE_TYPES);
const MARK_SET: ReadonlySet<string> = new Set(RICH_TEXT_MARK_TYPES);
const HEADING_SET: ReadonlySet<number> = new Set(RICH_TEXT_HEADING_LEVELS);
const LEAF_TYPES: ReadonlySet<string> = new Set(['hardBreak', 'text']);

/** http(s) or mailto only. Returns the trimmed URL or null. */
export function safeLinkHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (!href || href.length > RICH_TEXT_URL_MAX) return null;
  try {
    const protocol = new URL(href).protocol.replace(/:$/, '');
    if ((RICH_TEXT_LINK_PROTOCOLS as readonly string[]).includes(protocol)) return href;
  } catch {
    return null;
  }
  return null;
}

function cleanMarks(marks: unknown): RichTextMark[] | undefined {
  if (!Array.isArray(marks)) return undefined;
  const out: RichTextMark[] = [];
  const seen = new Set<string>();
  for (const mark of marks) {
    if (!mark || typeof mark !== 'object') continue;
    const type = (mark as { type?: unknown }).type;
    if (typeof type !== 'string' || !MARK_SET.has(type) || seen.has(type)) continue;
    if (type === 'link') {
      const href = safeLinkHref((mark as { attrs?: { href?: unknown } }).attrs?.href);
      if (!href) continue;
      out.push({ type: 'link', attrs: { href } });
    } else {
      out.push({ type: type as RichTextMarkType });
    }
    seen.add(type);
  }
  return out.length ? out : undefined;
}

function cleanAttrs(type: string, attrs: unknown): Record<string, unknown> | undefined {
  const raw = attrs && typeof attrs === 'object' ? (attrs as Record<string, unknown>) : {};
  if (type === 'heading') {
    const level = Number(raw.level);
    // Any level the editor does not offer folds into the top allowed level.
    return { level: HEADING_SET.has(level) ? level : RICH_TEXT_HEADING_LEVELS[0] };
  }
  if (type === 'orderedList') {
    const start = Number(raw.start);
    return { start: Number.isInteger(start) && start > 0 && start < 100_000 ? start : 1 };
  }
  if (type === 'codeBlock' && typeof raw.language === 'string' && /^[a-z0-9+#-]{1,32}$/i.test(raw.language)) {
    return { language: raw.language };
  }
  return undefined;
}

function cleanNode(node: unknown, depth: number): RichTextNode | null {
  if (!node || typeof node !== 'object' || depth > RICH_TEXT_MAX_DEPTH) return null;
  const type = (node as { type?: unknown }).type;
  if (typeof type !== 'string' || !NODE_SET.has(type) || (type === 'doc' && depth > 0)) return null;
  if (type === 'text') {
    const text = (node as { text?: unknown }).text;
    if (typeof text !== 'string' || text.length === 0) return null;
    const marks = cleanMarks((node as { marks?: unknown }).marks);
    return marks ? { type, text, marks } : { type, text };
  }
  const out: RichTextNode = { type: type as RichTextNodeType };
  const attrs = cleanAttrs(type, (node as { attrs?: unknown }).attrs);
  if (attrs) out.attrs = attrs;
  const content = (node as { content?: unknown }).content;
  if (Array.isArray(content) && !LEAF_TYPES.has(type)) {
    const children = content.map((child) => cleanNode(child, depth + 1)).filter((child): child is RichTextNode => !!child);
    if (children.length) out.content = children;
  }
  return out;
}

/**
 * Clean a parsed Tiptap (ProseMirror) JSON value against the allowlist. Keeps
 * only allowed nodes and marks, drops every other attribute, and keeps link
 * hrefs that are http(s) or mailto. Returns null when the value is not a doc.
 */
export function cleanRichTextDoc(value: unknown): RichTextNode | null {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'doc') return null;
  return cleanNode(value, 0) ?? { type: 'doc' };
}

/** Parse and clean stored rich text. Returns null for empty or invalid input. */
export function parseRichText(raw: string | null | undefined): RichTextNode | null {
  if (!raw) return null;
  try {
    return cleanRichTextDoc(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** True when a doc has no visible text. */
export function isRichTextEmpty(doc: RichTextNode | null | undefined): boolean {
  if (!doc) return true;
  const stack: RichTextNode[] = [doc];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'text' && node.text && node.text.trim()) return false;
    if (node.content) stack.push(...node.content);
  }
  return true;
}
