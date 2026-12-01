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
