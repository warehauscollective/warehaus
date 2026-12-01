import { ConvexError } from 'convex/values';

/**
 * Resources made in the Portal live in Convex only. They are never sent to
 * Notion, and a Notion pull never creates, overwrites, hides, or reveals one.
 *
 * `sharedResources.notionPageId` is required by the sync schema, so a Portal
 * resource carries a synthetic id with this prefix (as Granola recaps do with
 * `granola:`). It can never match a real Notion page id.
 */
export const PORTAL_RESOURCE_PAGE_PREFIX = 'portal-resource:';

/** Upper bound on one uploaded resource file, in bytes (25 MB). */
export const PORTAL_RESOURCE_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** Upper bound on files and links attached to one resource. */
export const PORTAL_RESOURCE_ATTACHMENT_MAX = 50;

export function portalResourcePageId(uuid: string): string {
  return `${PORTAL_RESOURCE_PAGE_PREFIX}${uuid}`;
}

/** True for a resource the Portal owns. Notion sync must leave it alone. */
export function isPortalResource(
  row: { origin?: string | null; notionPageId?: string | null } | null | undefined,
): boolean {
  if (!row) return false;
  if (row.origin === 'portal') return true;
  return typeof row.notionPageId === 'string' && row.notionPageId.startsWith(PORTAL_RESOURCE_PAGE_PREFIX);
}

/** Longest title a Portal resource may carry. */
export const PORTAL_RESOURCE_TITLE_MAX = 200;

/** Longest serialized body, after sanitizing (200 KB). */
export const PORTAL_RESOURCE_BODY_MAX_CHARS = 200_000;

/** Longest link URL or attachment label. */
export const PORTAL_RESOURCE_URL_MAX = 2048;
export const PORTAL_RESOURCE_LABEL_MAX = 200;

const BODY_MAX_DEPTH = 24;

type JsonNode = {
  type: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: JsonNode[];
  text?: string;
};

/** Block and inline nodes the editor may store. Anything else is dropped. */
const NODE_TYPES = new Set([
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
  'horizontalRule',
]);

const MARK_TYPES = new Set(['bold', 'italic', 'strike', 'underline', 'code', 'link']);

/** http(s) or mailto only. Returns the trimmed URL or null. */
export function safeLinkHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (!href || href.length > PORTAL_RESOURCE_URL_MAX) return null;
  try {
    const parsed = new URL(href);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') return href;
  } catch {
    return null;
  }
  return null;
}

/** http(s) only, for attachment links. */
export function safeAttachmentUrl(value: string): string | null {
  const href = safeLinkHref(value);
  if (!href || href.startsWith('mailto:')) return null;
  return href;
}

function cleanMarks(marks: unknown): JsonNode['marks'] {
  if (!Array.isArray(marks)) return undefined;
  const out: NonNullable<JsonNode['marks']> = [];
  for (const mark of marks) {
    if (!mark || typeof mark !== 'object') continue;
    const type = (mark as { type?: unknown }).type;
    if (typeof type !== 'string' || !MARK_TYPES.has(type)) continue;
    if (type === 'link') {
      const href = safeLinkHref((mark as { attrs?: { href?: unknown } }).attrs?.href);
      if (!href) continue;
      out.push({ type, attrs: { href } });
      continue;
    }
    out.push({ type });
  }
  return out.length ? out : undefined;
}

function cleanAttrs(type: string, attrs: unknown): Record<string, unknown> | undefined {
  const raw = attrs && typeof attrs === 'object' ? (attrs as Record<string, unknown>) : {};
  if (type === 'heading') {
    const level = Number(raw.level);
    return { level: level >= 1 && level <= 3 ? Math.floor(level) : 2 };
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

function cleanNode(node: unknown, depth: number): JsonNode | null {
  if (!node || typeof node !== 'object' || depth > BODY_MAX_DEPTH) return null;
  const type = (node as { type?: unknown }).type;
  if (typeof type !== 'string' || !NODE_TYPES.has(type) || (type === 'doc' && depth > 0)) return null;
  if (type === 'text') {
    const text = (node as { text?: unknown }).text;
    if (typeof text !== 'string' || text.length === 0) return null;
    const marks = cleanMarks((node as { marks?: unknown }).marks);
    return marks ? { type, text, marks } : { type, text };
  }
  const out: JsonNode = { type };
  const attrs = cleanAttrs(type, (node as { attrs?: unknown }).attrs);
  if (attrs) out.attrs = attrs;
  const content = (node as { content?: unknown }).content;
  if (Array.isArray(content) && type !== 'hardBreak' && type !== 'horizontalRule') {
    const children = content.map((child) => cleanNode(child, depth + 1)).filter((child): child is JsonNode => !!child);
    if (children.length) out.content = children;
  }
  return out;
}

/**
 * Sanitize a Tiptap (ProseMirror) JSON doc from the editor. Keeps only the
 * allowed nodes and marks, drops every other attribute, and keeps link hrefs
 * that are http(s) or mailto. Returns the serialized doc. Throws on input that
 * is not a doc or is too large.
 */
export function sanitizeResourceBody(raw: string): string {
  if (raw.length > PORTAL_RESOURCE_BODY_MAX_CHARS * 2) throw new ConvexError('Content is too long');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConvexError('Content is not valid');
  }
  if (!parsed || typeof parsed !== 'object' || (parsed as { type?: unknown }).type !== 'doc') {
    throw new ConvexError('Content is not valid');
  }
  const doc = cleanNode(parsed, 0) ?? { type: 'doc' };
  const serialized = JSON.stringify(doc);
  if (serialized.length > PORTAL_RESOURCE_BODY_MAX_CHARS) throw new ConvexError('Content is too long');
  return serialized;
}

/** Trimmed, bounded title. Throws when empty. */
export function cleanResourceTitle(raw: string): string {
  const title = raw.trim().replace(/\s+/g, ' ');
  if (!title) throw new ConvexError('Title is required');
  if (title.length > PORTAL_RESOURCE_TITLE_MAX) throw new ConvexError(`Title must be ${PORTAL_RESOURCE_TITLE_MAX} characters or fewer`);
  return title;
}

/** Trimmed label, or undefined when blank. */
export function cleanAttachmentLabel(raw: string | undefined): string | undefined {
  if (raw == null) return undefined;
  const label = raw.trim().replace(/\s+/g, ' ');
  if (!label) return undefined;
  return label.slice(0, PORTAL_RESOURCE_LABEL_MAX);
}
