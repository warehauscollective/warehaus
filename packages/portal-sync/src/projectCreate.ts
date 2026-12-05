/**
 * Staff project create → the Projects data source the portal already pulls.
 *
 * The outbox is the only Notion write. `NOTION_WRITEBACK_ENABLED` must be
 * exactly "true" or nothing is queued and nothing is sent. There is no
 * second create flag.
 * It does not write contacts, tasks, docs, resources, or activity.
 *
 * Live Projects schema (data source 39947c31-d003-4125-9c32-5e570d4c7e0e):
 * - Name is the title.
 * - Client is a relation to the Clients data source. Pull quarantines a project
 *   whose Client relation does not resolve, so staff must pick that client.
 * - Status is a status property and defaults to none. It is not required, so
 *   this payload omits it. The pull mapper stores "Inbox" when Status is empty.
 * - Source is a select. `portal` already exists. Send select, not rich text.
 * - Type is not required. Omitting it keeps Internal out of the project gate.
 * - Publish to Warehaus is a checkbox argument. This helper does not turn it on.
 *   The staff form passes true. A token create passes false unless the caller opts in.
 *   Archive is off.
 * - Tasks, Client Docs, and Ops (Internal) are relations. This path does not set them.
 */

import { normalizeNotionId } from './collections';
import { WRITEBACK_OFF_ERROR, type WriteProperties } from './writeback';

/** Mapper fallback when Notion Status is absent. Not written to Notion. */
export const PROJECT_CREATE_CONVEX_STATUS = 'Inbox' as const;

const EXTERNAL_ID = /^wh_prj_[a-z0-9]+$/;
const UNSAFE_TEXT = /notion\.(so|com)|amazonaws\.com/i;

export type ProjectCreateProperties = {
  Name: string;
  Client: [string];
  'Publish to Warehaus': boolean;
  Archive: false;
  Source: 'portal';
  'External ID': string;
};

export type ProjectCreateBuild =
  | { ok: true; properties: ProjectCreateProperties }
  | { ok: false; errors: string[] };

export const PROJECT_CREATE_OFF_ERROR = 'Project create is off. Nothing was sent to Notion.';

/**
 * Write-back is the only gate. Off returns the write-back error and sends nothing.
 */
export function planProjectCreateDispatch(flags: {
  writebackEnabled: boolean;
}): { ok: true } | { ok: false; error: string } {
  if (!flags.writebackEnabled) {
    return { ok: false, error: WRITEBACK_OFF_ERROR };
  }
  return { ok: true };
}

/** Warehaus Staff only. Client Admin and Client Member are rejected. */
export function projectCreateStaffAllowed(role: string | null | undefined): boolean {
  return role === 'Warehaus Staff';
}

export function isNotionPageId(id: string): boolean {
  return /^[0-9a-f]{32}$/i.test(id.replace(/-/g, ''));
}

export function createProjectExternalId(entropy: string): string {
  const suffix = entropy.toLowerCase().replace(/[^a-z0-9]/g, '');
  const externalId = `wh_prj_${suffix}`;
  if (!EXTERNAL_ID.test(externalId)) {
    throw new Error('Could not build a project External ID');
  }
  return externalId;
}

function projectNameErrors(name: string): string[] {
  if (!name) return ['Name is required'];
  if (UNSAFE_TEXT.test(name)) return ['Name must be client-safe'];
  if (name.length > 2000) return ['Name is too long'];
  return [];
}

function projectExternalIdErrors(externalId: string): string[] {
  return EXTERNAL_ID.test(externalId) ? [] : ['External ID must start with wh_prj_'];
}

/** Synthetic page id prefix for a project the Portal owns. It has no Notion page. */
export const PORTAL_PROJECT_PAGE_PREFIX = 'portal-project:';

export function portalProjectPageId(externalId: string): string {
  return `${PORTAL_PROJECT_PAGE_PREFIX}${externalId}`;
}

/** A project created in Convex only. A Notion pull never hides it and nothing writes it to Notion. */
export function isPortalOwnedProject(row: { notionPageId?: string | null } | null | undefined): boolean {
  return typeof row?.notionPageId === 'string' && row.notionPageId.startsWith(PORTAL_PROJECT_PAGE_PREFIX);
}

/**
 * Where a staff project create goes. A client with a real Notion page and
 * write-back on goes through the Notion outbox. Any other client (the staff
 * org, a client made in the Portal) or write-back off gets a project the
 * Portal owns, stored in Convex only.
 */
export function projectCreateOwner(input: {
  clientNotionPageId: string;
  writebackEnabled: boolean;
}): 'notion' | 'portal' {
  if (!input.writebackEnabled) return 'portal';
  return isNotionPageId(input.clientNotionPageId) ? 'notion' : 'portal';
}

export type PortalProjectCreateDraft = { name: string; externalId: string; publish: boolean };

/** Name and External ID checks for a project the Portal owns. No Client relation is needed. */
export function buildPortalProjectCreate(input: {
  name: string;
  externalId: string;
  publish: boolean;
}): { ok: true; draft: PortalProjectCreateDraft } | { ok: false; errors: string[] } {
  const name = input.name.trim();
  const errors = [...projectNameErrors(name), ...projectExternalIdErrors(input.externalId)];
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, draft: { name, externalId: input.externalId, publish: input.publish } };
}

export function buildProjectCreateProperties(input: {
  name: string;
  clientNotionPageId: string;
  externalId: string;
  publish: boolean;
}): ProjectCreateBuild {
  const name = input.name.trim();
  const errors = [
    ...projectNameErrors(name),
    ...(isNotionPageId(input.clientNotionPageId)
      ? []
      : ['Client must be a Notion page from the Clients data source']),
    ...projectExternalIdErrors(input.externalId),
  ];

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    properties: {
      Name: name,
      Client: [input.clientNotionPageId],
      'Publish to Warehaus': input.publish,
      Archive: false,
      Source: 'portal',
      'External ID': input.externalId,
    },
  };
}

/** Page-create body properties for Notion-Version 2025-09-03. */
/** A queued project-create payload as typed properties. Null when it is incomplete. */
export function asProjectCreateProperties(properties: WriteProperties): ProjectCreateProperties | null {
  const client = properties.Client;
  if (typeof properties.Name !== 'string') return null;
  if (!Array.isArray(client) || client.length !== 1 || typeof client[0] !== 'string') return null;
  const publish = properties['Publish to Warehaus'];
  if (typeof publish !== 'boolean') return null;
  if (properties.Archive !== false) return null;
  if (properties.Source !== 'portal') return null;
  if (typeof properties['External ID'] !== 'string') return null;
  return {
    Name: properties.Name,
    Client: [client[0]],
    'Publish to Warehaus': publish,
    Archive: false,
    Source: 'portal',
    'External ID': properties['External ID'],
  };
}

export function toNotionProjectCreateProperties(
  properties: ProjectCreateProperties,
): Record<string, unknown> {
  return {
    Name: { title: [{ type: 'text', text: { content: properties.Name } }] },
    Client: { relation: [{ id: properties.Client[0] }] },
    'Publish to Warehaus': { checkbox: properties['Publish to Warehaus'] },
    Archive: { checkbox: false },
    Source: { select: { name: 'portal' } },
    'External ID': {
      rich_text: [{ type: 'text', text: { content: properties['External ID'] } }],
    },
  };
}

export function projectCreatePageRequest(
  dataSourceId: string,
  properties: ProjectCreateProperties,
): {
  parent: { type: 'data_source_id'; data_source_id: string };
  properties: Record<string, unknown>;
} {
  return {
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties: toNotionProjectCreateProperties(properties),
  };
}

export function projectCreateSearchFilter(externalId: string): {
  property: 'External ID';
  rich_text: { equals: string };
} {
  return { property: 'External ID', rich_text: { equals: externalId } };
}

/**
 * Convex row written after Notion confirms the page.
 * Status is the pull mapper's fallback. Type stays empty.
 * No task, resource, or activity fields.
 */
export function projectCreateConvexFields(properties: ProjectCreateProperties): {
  name: string;
  status: typeof PROJECT_CREATE_CONVEX_STATUS;
  type: [];
  archive: false;
  publishToWarehaus: boolean;
  externalId: string;
  source: 'portal';
} {
  return {
    name: properties.Name,
    status: PROJECT_CREATE_CONVEX_STATUS,
    type: [],
    archive: false,
    publishToWarehaus: properties['Publish to Warehaus'],
    externalId: properties['External ID'],
    source: 'portal',
  };
}

export type ProjectCreateDedupe =
  | { action: 'create' }
  | { action: 'reuse'; notionPageId: string }
  | { action: 'reject'; reason: string };

/**
 * Same External ID and the same client: reuse that page.
 * A hit on another client is rejected and nothing is created.
 */
export function decideProjectCreateDedupe(input: {
  hits: readonly { notionPageId: string; clientNotionIds: readonly string[] }[];
  clientNotionPageId: string;
}): ProjectCreateDedupe {
  const want = normalizeNotionId(input.clientNotionPageId);
  for (const hit of input.hits) {
    const clients = hit.clientNotionIds.map(normalizeNotionId).filter(Boolean);
    if (clients.length !== 1 || clients[0] !== want) {
      return {
        action: 'reject',
        reason: 'A matching project already belongs to another client',
      };
    }
  }
  const own = input.hits[0];
  if (own) return { action: 'reuse', notionPageId: own.notionPageId };
  return { action: 'create' };
}
