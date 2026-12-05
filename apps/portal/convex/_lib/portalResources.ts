import { ConvexError } from 'convex/values';
import { cleanRichTextDoc, RICH_TEXT_URL_MAX, safeLinkHref } from './richText';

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
export const PORTAL_RESOURCE_URL_MAX = RICH_TEXT_URL_MAX;
export const PORTAL_RESOURCE_LABEL_MAX = 200;

/** http(s) only, for attachment links. */
export function safeAttachmentUrl(value: string): string | null {
  const href = safeLinkHref(value);
  if (!href || href.startsWith('mailto:')) return null;
  return href;
}

/**
 * Sanitize a Tiptap (ProseMirror) JSON doc from the editor against the shared
 * allowlist in `./richText.ts`. Keeps only the allowed nodes and marks, drops
 * every other attribute, and keeps link hrefs that are http(s) or mailto. Returns the serialized doc. Throws on input that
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
  const doc = cleanRichTextDoc(parsed);
  if (!doc) throw new ConvexError('Content is not valid');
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
