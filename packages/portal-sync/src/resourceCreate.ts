/**
 * Staff resource create → the Shared Resources data source the portal already pulls.
 *
 * Links only: an http(s) URL, an optional title (the link's host when
 * blank) and an optional description. The
 * outbox is the only Notion write, and `NOTION_WRITEBACK_ENABLED` must be
 * exactly "true" or nothing is queued and nothing is sent.
 *
 * Shared Resources schema (see SHARED_RESOURCE_SCHEMA):
 * - Name is the title. URL is a url property. Description is rich text.
 * - Type is a select. A created resource is a link, the type the Portal
 *   already reads as Link (`/link|url/`).
 * - Project and Client are relations. A resource made from a milestone
 *   belongs to that milestone's project and its client.
 * - Publish to Warehaus is the client visibility. Off unless staff turn on
 *   Visible to client.
 * - Source is the `portal` select. External ID makes a retry find the page.
 */

import { normalizeNotionId } from './collections';
import { isNotionPageId } from './projectCreate';
import type { WriteProperties } from './writeback';

/** The Notion Type a created resource carries. */
export const RESOURCE_CREATE_TYPE = 'Link' as const;

const EXTERNAL_ID = /^wh_res_[a-z0-9_-]+$/;
const UNSAFE_URL_HOST = /notion\.(so|com)|amazonaws\.com|secure\.notion-static\.com/i;
const UNSAFE_TEXT = /notion\.(so|com)|amazonaws\.com/i;
export const RESOURCE_CREATE_TITLE_MAX = 200;
export const RESOURCE_CREATE_URL_MAX = 2000;
export const RESOURCE_CREATE_DESCRIPTION_MAX = 2000;

export type ResourceCreateProperties = {
  Name: string;
  URL: string;
  Description?: string;
  Type: typeof RESOURCE_CREATE_TYPE;
  Project: [string];
  Client: [string];
  'Publish to Warehaus': boolean;
  Source: 'portal';
  'External ID': string;
};

/** Every property name a resource-create payload may carry. */
export const RESOURCE_CREATE_PROPERTY_NAMES = [
  'Name',
  'URL',
  'Description',
  'Type',
  'Project',
  'Client',
  'Publish to Warehaus',
  'Source',
  'External ID',
] as const;

export type ResourceCreateBuild =
  | { ok: true; properties: ResourceCreateProperties }
  | { ok: false; errors: string[] };

export function resourceCreateExternalId(entropy: string): string {
  const suffix = entropy.toLowerCase().replace(/[^a-z0-9]/g, '');
  const externalId = `wh_res_${suffix}`;
  if (!EXTERNAL_ID.test(externalId)) throw new Error('Could not build a resource External ID');
  return externalId;
}

/** The trimmed URL when it is http or https, otherwise null. */
export function resourceCreateUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > RESOURCE_CREATE_URL_MAX) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  return value;
}

/**
 * The title a resource gets when staff leave Title blank: the first file's
 * name when there is one, otherwise the link's host (without `www.`). Empty
 * when there is neither a file nor a valid link. The client form and the
 * server both use this, so the saved title matches what the form showed.
 */
export function resourceCreateDefaultTitle(url: string | undefined, firstFileName?: string): string {
  const fileName = firstFileName?.trim().replace(/\s+/g, ' ') ?? '';
  if (fileName) return fileName.slice(0, RESOURCE_CREATE_TITLE_MAX);
  const link = resourceCreateUrl(url ?? '');
  if (!link) return '';
  return new URL(link).hostname.replace(/^www\./i, '').slice(0, RESOURCE_CREATE_TITLE_MAX);
}

/** The title to save: the trimmed title, or the default when it is blank. */
export function resourceCreateTitle(input: { title: string; url?: string; firstFileName?: string }): string {
  return input.title.trim() || resourceCreateDefaultTitle(input.url, input.firstFileName);
}

/**
 * Title, URL, description and External ID checks, shared by the Notion and the
 * Portal-only paths. A resource needs a link or a file, not both. A blank
 * title falls back to `resourceCreateDefaultTitle`. A URL that is filled in
 * must be valid even when there are files.
 */
export function resourceCreateFieldErrors(input: {
  title: string;
  url?: string;
  description?: string;
  externalId: string;
  fileCount?: number;
  firstFileName?: string;
}): string[] {
  const errors: string[] = [];
  const rawUrl = input.url?.trim() ?? '';
  const hasFile = (input.fileCount ?? 0) > 0 || Boolean(input.firstFileName?.trim());
  if (!rawUrl && !hasFile) {
    errors.push('Add a link or a file');
  } else if (rawUrl) {
    const url = resourceCreateUrl(rawUrl);
    if (!url) errors.push('URL must start with http:// or https://');
    else if (UNSAFE_URL_HOST.test(url)) errors.push('URL must not point at a Notion or raw S3 host');
  }
  const title = resourceCreateTitle(input);
  if (title && title.length > RESOURCE_CREATE_TITLE_MAX) {
    errors.push(`Title must be ${RESOURCE_CREATE_TITLE_MAX} characters or fewer`);
  } else if (title && UNSAFE_TEXT.test(title)) errors.push('Title must be client-safe');
  const description = input.description?.trim() ?? '';
  if (description.length > RESOURCE_CREATE_DESCRIPTION_MAX) {
    errors.push(`Description must be ${RESOURCE_CREATE_DESCRIPTION_MAX} characters or fewer`);
  } else if (UNSAFE_TEXT.test(description)) errors.push('Description must be client-safe');
  if (!EXTERNAL_ID.test(input.externalId)) errors.push('External ID must start with wh_res_');
  return errors;
}

export function buildResourceCreateProperties(input: {
  title: string;
  url: string;
  description?: string;
  projectNotionPageId: string;
  clientNotionPageId: string;
  publish: boolean;
  externalId: string;
}): ResourceCreateBuild {
  const errors = [
    ...resourceCreateFieldErrors(input),
    ...(isNotionPageId(input.projectNotionPageId) ? [] : ['Project must be a Notion page']),
    ...(isNotionPageId(input.clientNotionPageId) ? [] : ['Client must be a Notion page']),
  ];
  if (errors.length > 0) return { ok: false, errors };
  const description = input.description?.trim() ?? '';
  return {
    ok: true,
    properties: {
      Name: resourceCreateTitle(input),
      URL: input.url.trim(),
      ...(description ? { Description: description } : {}),
      Type: RESOURCE_CREATE_TYPE,
      Project: [input.projectNotionPageId],
      Client: [input.clientNotionPageId],
      'Publish to Warehaus': input.publish,
      Source: 'portal',
      'External ID': input.externalId,
    },
  };
}

/**
 * Why a queued resource-create payload is refused, or null. Only the create
 * fields; Name, URL, Project, Client and Source `portal` are required.
 */
export function resourceCreateEnqueueError(properties: WriteProperties): string | null {
  const allowed = new Set<string>(RESOURCE_CREATE_PROPERTY_NAMES);
  for (const name of Object.keys(properties)) {
    if (!allowed.has(name)) return `${name} is not part of resource create`;
  }
  if (typeof properties.Name !== 'string' || properties.Name.trim().length === 0) return 'Name is required';
  if (typeof properties.URL !== 'string' || !resourceCreateUrl(properties.URL)) {
    return 'URL must start with http:// or https://';
  }
  if ('Description' in properties && typeof properties.Description !== 'string') {
    return 'Description must be text';
  }
  if (properties.Type !== RESOURCE_CREATE_TYPE) return `Type must be ${RESOURCE_CREATE_TYPE}`;
  if (!singleRelation(properties.Project)) return 'Project is required';
  if (!singleRelation(properties.Client)) return 'Client is required';
  if (typeof properties['Publish to Warehaus'] !== 'boolean') {
    return 'Publish to Warehaus must be true or false';
  }
  if (properties.Source !== 'portal') return 'Source must be portal';
  if (typeof properties['External ID'] !== 'string' || !EXTERNAL_ID.test(properties['External ID'])) {
    return 'External ID must start with wh_res_';
  }
  return null;
}

function singleRelation(value: WriteProperties[string] | undefined): value is [string] {
  return Array.isArray(value) && value.length === 1 && typeof value[0] === 'string' && value[0].length > 0;
}

/** A queued resource-create payload as typed properties. Null when it is incomplete. */
export function asResourceCreateProperties(properties: WriteProperties): ResourceCreateProperties | null {
  if (resourceCreateEnqueueError(properties)) return null;
  const description = typeof properties.Description === 'string' ? properties.Description : '';
  return {
    Name: properties.Name as string,
    URL: properties.URL as string,
    ...(description ? { Description: description } : {}),
    Type: RESOURCE_CREATE_TYPE,
    Project: [(properties.Project as string[])[0]!],
    Client: [(properties.Client as string[])[0]!],
    'Publish to Warehaus': properties['Publish to Warehaus'] as boolean,
    Source: 'portal',
    'External ID': properties['External ID'] as string,
  };
}

export function toNotionResourceCreateProperties(properties: ResourceCreateProperties): Record<string, unknown> {
  return {
    Name: { title: [{ type: 'text', text: { content: properties.Name } }] },
    URL: { url: properties.URL },
    ...(properties.Description
      ? { Description: { rich_text: [{ type: 'text', text: { content: properties.Description } }] } }
      : {}),
    Type: { select: { name: properties.Type } },
    Project: { relation: [{ id: properties.Project[0] }] },
    Client: { relation: [{ id: properties.Client[0] }] },
    'Publish to Warehaus': { checkbox: properties['Publish to Warehaus'] },
    Source: { select: { name: 'portal' } },
    'External ID': { rich_text: [{ type: 'text', text: { content: properties['External ID'] } }] },
  };
}

export function resourceCreatePageRequest(
  dataSourceId: string,
  properties: ResourceCreateProperties,
): {
  parent: { type: 'data_source_id'; data_source_id: string };
  properties: Record<string, unknown>;
} {
  return {
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties: toNotionResourceCreateProperties(properties),
  };
}

export function resourceCreateSearchFilter(externalId: string): {
  property: 'External ID';
  rich_text: { equals: string };
} {
  return { property: 'External ID', rich_text: { equals: externalId } };
}

export type ResourceCreateDedupe =
  | { action: 'create' }
  | { action: 'reuse'; notionPageId: string }
  | { action: 'reject'; reason: string };

/**
 * Same External ID on the same project: reuse that page.
 * A hit on another project is rejected and nothing is created.
 */
export function decideResourceCreateDedupe(input: {
  hits: readonly { notionPageId: string; projectNotionIds: readonly string[] }[];
  projectNotionPageId: string;
}): ResourceCreateDedupe {
  const want = normalizeNotionId(input.projectNotionPageId);
  for (const hit of input.hits) {
    const projects = hit.projectNotionIds.map(normalizeNotionId).filter(Boolean);
    if (projects.length !== 1 || projects[0] !== want) {
      return { action: 'reject', reason: 'A matching resource already belongs to another project' };
    }
  }
  const own = input.hits[0];
  if (own) return { action: 'reuse', notionPageId: own.notionPageId };
  return { action: 'create' };
}

/** The Convex row fields written once Notion confirms the page. */
export function resourceCreateConvexFields(properties: ResourceCreateProperties): {
  title: string;
  url: string;
  description?: string;
  type: typeof RESOURCE_CREATE_TYPE;
  publishToWarehaus: boolean;
  archive: false;
  externalId: string;
  source: 'portal';
} {
  return {
    title: properties.Name,
    url: properties.URL,
    ...(properties.Description ? { description: properties.Description } : {}),
    type: RESOURCE_CREATE_TYPE,
    publishToWarehaus: properties['Publish to Warehaus'],
    archive: false,
    externalId: properties['External ID'],
    source: 'portal',
  };
}
