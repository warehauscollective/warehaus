'use client';

/**
 * Resources page data. One interface, two adapters:
 *
 * - live: Convex queries (staff roster or the client's own lists)
 * - fixture: the Northwind fixtures, for preview and design review
 *
 * The page picks neither. `useResourcesPage` reads the fixture flag once and
 * returns one shape, so the page carries no fixture branches. Row types come
 * from the Convex return types, and the fixtures must satisfy them, so a
 * server shape change that the fixtures miss fails `tsc`.
 */

import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useState } from 'react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { clientMayOpenGranolaRecap } from '@warehaus/portal-sync';
import { PORTAL_RESOURCE_PAGE_PREFIX } from '@convex/_lib/portalResources';
import type { ResourceTaskRow } from '@/components/resources/ResourceDetail';
import { useFixturePreview } from '@/components/providers/FixturePreviewProvider';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useStaffCrossOrg } from '@/hooks/useStaffCrossOrg';
import { isConvexConfigured } from '@/lib/convex/client';
import { isStudioProjectName, withoutClientLeaks } from '@/lib/data/clientDetail';
import { FIXTURE_CLIENTS, FIXTURE_DOCS, FIXTURE_PROJECTS, FIXTURE_RESOURCES, FIXTURE_TASKS, FIXTURE_TASK_RESOURCES } from '@/lib/data/fixtures';
import { resourceAttachmentMeta, resourceSourceLabel } from '@/lib/data/resourceList';
import { uploadToConvexStorage, type ResourceAttachmentView } from '@/lib/data/resourceAttachments';
import { staffRosterQueriesDeployed } from '@/lib/data/staffRoster';

type StaffResource = FunctionReturnType<typeof api.sharedResources.listForStaff>[number];
type ClientResource = FunctionReturnType<typeof api.sharedResources.listForClient>[number];
type StaffDoc = FunctionReturnType<typeof api.clientDocs.listForStaff>[number];
type ClientDoc = FunctionReturnType<typeof api.clientDocs.listForClient>[number];

/** A resource row as the page reads it. Staff rows carry the staff-only fields. */
export type ResourceRow = ClientResource & Partial<Omit<StaffResource, keyof ClientResource>> & { attachedCount?: number };
export type DocRow = ClientDoc & Partial<Omit<StaffDoc, keyof ClientDoc>>;

// Fixture drift guard: the fixtures must keep the staff server shape.
FIXTURE_RESOURCES satisfies readonly (StaffResource & { attachedCount?: number })[];
FIXTURE_DOCS satisfies readonly StaffDoc[];

export type ResourcesPage = {
  rows: ResourceRow[];
  docs: DocRow[];
  /** The resource list has not arrived yet. */
  loading: boolean;
  /** Staff only: the roster query failed. */
  error: string | null;
  docsPending: boolean;
  /** Staff only: the last Granola import failed. */
  importFailed: boolean;
  retryImport: () => void;
  retrying: boolean;
  /** Tasks that use a resource. Live reads cover only the open resource. */
  tasksFor: (resourceId: string) => { data: ResourceTaskRow[]; loading: boolean };
  attachmentCount: (row: ResourceRow) => number | undefined;
  attachmentCopy: (row: ResourceRow) => string;
  /** Rich content of the open resource when it is a Portal resource. */
  portalDetail: { data: PortalResourceView | null; loading: boolean };
  /** Staff writes for Portal resources. */
  editing: ResourceEditing;
  /** Add resource: the New resource form, with the Project picker. */
  newResource: ResourceNewForm;
};

/** `orgId`: the project's client, sent with a files create. */
export type ResourceProjectOption = { id: string; name: string; orgId?: string };

export type ResourceNewForm = {
  /** True in fixture preview: the form returns a local row and writes nothing. */
  fixtures: boolean;
  /** Projects staff may add a link to: the tenant's, or every visible client's on the staff tenant. */
  projectOptions: ResourceProjectOption[];
};

/** A Portal resource's content, as the detail page and the editor read it. */
export type PortalResourceView = {
  id: string;
  title: string;
  body: string | null;
  orgId: string | null;
  /** Staff only: true for a Portal resource. Notion rows never reach the editor. */
  editable: boolean;
  published: boolean | null;
  updatedAt: number | null;
  /** Files and links in order. Files carry a download URL, never a storage id. */
  attachments: ResourceAttachmentView[];
};

export type ResourceClientOption = { id: string; name: string };

export type ResourceEditing = {
  /** False in fixture preview: the editor opens, and save closes it without writing. */
  live: boolean;
  clientOptions: ResourceClientOption[];
  update: (input: { resourceId: string; title: string; body: string | null }) => Promise<void>;
  /** Publish a Portal resource to its client (after the confirm step), or take it back to a draft. */
  setPublished: (resourceId: string, published: boolean) => Promise<void>;
  /** Files and links on a Portal resource. Each call writes at once. */
  attachments: ResourceAttachmentOps;
};

export type ResourceAttachmentOps = {
  /** Mints an upload intent, sends the file with progress, then attaches it. */
  uploadFile: (
    resourceId: string,
    file: File,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal,
  ) => Promise<void>;
  addLink: (resourceId: string, url: string, title?: string) => Promise<void>;
  remove: (attachmentId: string) => Promise<void>;
  reorder: (resourceId: string, attachmentIds: string[]) => Promise<void>;
};

/** Fixture preview: nothing is written. Uploads report progress and finish. */
const FIXTURE_ATTACHMENT_OPS: ResourceAttachmentOps = {
  uploadFile: async (_resourceId, _file, onProgress) => {
    onProgress(1);
  },
  addLink: async () => {},
  remove: async () => {},
  reorder: async () => {},
};

/** A row made in the Portal. Notion-synced rows are read-only. */
export function isPortalResourceRow(row: Pick<ResourceRow, 'notionPageId'> & { origin?: string | null }): boolean {
  if (row.origin === 'portal') return true;
  return typeof row.notionPageId === 'string' && row.notionPageId.startsWith(PORTAL_RESOURCE_PAGE_PREFIX);
}

/** Unique clients from rows that carry an org and a client name, sorted by name. */
export function resourceClientOptions(
  rows: readonly { orgId?: string | null; clientName?: string | null }[],
): ResourceClientOption[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const id = row.orgId?.trim();
    const name = row.clientName?.trim();
    if (!id || !name || seen.has(id)) continue;
    seen.set(id, name);
  }
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Projects for the New resource form's picker, sorted by label. Rows hidden by
 * sync are left out. When the rows span more than one client, each label leads
 * with the client name so two clients' projects of the same name stay apart.
 */
export function resourceProjectOptions(
  rows: readonly { id?: string | null; name?: string | null; clientName?: string | null; orgId?: string | null; syncHidden?: boolean | null }[],
): ResourceProjectOption[] {
  const usable = rows.filter((row) => row.id && row.name?.trim() && row.syncHidden !== true);
  const clients = new Set(usable.map((row) => row.clientName?.trim() || ''));
  const prefix = clients.size > 1;
  const seen = new Map<string, ResourceProjectOption>();
  for (const row of usable) {
    const id = row.id as string;
    if (seen.has(id)) continue;
    const name = (row.name as string).trim();
    const client = row.clientName?.trim();
    const orgId = row.orgId ? String(row.orgId) : undefined;
    seen.set(id, { id, name: prefix && client ? `${client} · ${name}` : name, ...(orgId ? { orgId } : {}) });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

type Input = {
  isStaff: boolean;
  hostSlug: string | undefined;
  tenantOk: boolean;
  openResourceId: string | null;
};

export function clientMayOpenResource(row: ResourceRow): boolean {
  if (row.publishToWarehaus === false || row.syncHidden) return false;
  if (isStudioProjectName(row.projectName)) return false;
  return clientMayOpenGranolaRecap({
    notionPageId: row.notionPageId,
    source: (row as { source?: string | null }).source,
    publishToWarehaus: row.publishToWarehaus,
    description: row.description,
  });
}

function forViewer(rows: readonly ResourceRow[], isStaff: boolean): ResourceRow[] {
  if (isStaff) return [...rows];
  return rows.filter(clientMayOpenResource).map((row) => withoutClientLeaks(row));
}

function liveCopy(row: ResourceRow): string {
  const source = isPortalResourceRow(row) ? 'Portal resource' : resourceSourceLabel(row.type);
  const count = typeof row.attachedCount === 'number' ? row.attachedCount : 0;
  if (row.projectName) return resourceAttachmentMeta(source, row.projectName, Math.max(0, count - 1));
  return source;
}

/** Fixture tasks linked to a resource, filtered the way a client would see them. */
export function fixtureTasksFor(resourceId: string, staff: boolean): ResourceTaskRow[] {
  const ids = new Set(
    FIXTURE_TASK_RESOURCES.filter((link) => link.resourceId === resourceId).map((link) => link.taskId),
  );
  return FIXTURE_TASKS.filter((task) => ids.has(task.id)).flatMap((task) => {
    const project = FIXTURE_PROJECTS.find((item) => item.id === task.projectId);
    if (!staff) {
      if (task.syncHidden || task.publishToWarehaus === false) return [];
      if (!project || project.internal || project.publishToWarehaus === false || isStudioProjectName(project.name)) {
        return [];
      }
    }
    const row: ResourceTaskRow = {
      id: task.id,
      name: task.name,
      status: task.status,
      isDone: task.isDone,
      stage: task.stage,
      category: task.category,
      projectName: project?.name ?? task.projectName,
      projectInternal: Boolean(project?.internal || isStudioProjectName(project?.name)),
      date: task.date,
      ...(staff ? { publishToWarehaus: task.publishToWarehaus } : {}),
    };
    return [staff ? row : withoutClientLeaks(row)];
  });
}

/** Fixture adapter. Pure, so tests can read it without React. */
export function fixtureResourcesPage(isStaff: boolean): ResourcesPage {
  return {
    rows: forViewer(FIXTURE_RESOURCES, isStaff),
    docs: [...FIXTURE_DOCS],
    loading: false,
    error: null,
    docsPending: false,
    importFailed: false,
    retryImport: () => {},
    retrying: false,
    tasksFor: (resourceId) => ({ data: fixtureTasksFor(resourceId, isStaff), loading: false }),
    attachmentCount: (row) => {
      const linked = fixtureTasksFor(row.id, isStaff).length;
      if (!isStaff) return linked;
      return Math.max(linked, row.attachedCount ?? 0);
    },
    attachmentCopy: (row) => {
      const tasks = fixtureTasksFor(row.id, isStaff);
      if (tasks.length > 0) return resourceAttachmentMeta(resourceSourceLabel(row.type), tasks[0]?.name, tasks.length - 1);
      return liveCopy(row);
    },
    portalDetail: { data: null, loading: false },
    editing: {
      live: false,
      clientOptions: isStaff ? FIXTURE_CLIENTS.map((client) => ({ id: client.id, name: client.name })) : [],
      update: async () => {},
      setPublished: async () => {},
      attachments: FIXTURE_ATTACHMENT_OPS,
    },
    newResource: {
      fixtures: true,
      projectOptions: isStaff
        ? resourceProjectOptions(
            FIXTURE_PROJECTS.map((project) => ({
              id: project.id,
              name: project.name,
              clientName: FIXTURE_CLIENTS.find((client) => client.id === project.orgId)?.name ?? null,
              orgId: project.orgId,
            })),
          )
        : [],
    },
  };
}

function useLiveResourcesPage(input: Input & { enabled: boolean }): ResourcesPage {
  const { enabled, isStaff, hostSlug, tenantOk, openResourceId } = input;
  const on = enabled && isConvexConfigured();
  const staffArgs = on && isStaff && tenantOk ? { hostSlug } : 'skip';
  const clientArgs = on && !isStaff && tenantOk ? { hostSlug } : 'skip';
  const resourceArgs = openResourceId ? { hostSlug, resourceId: openResourceId as Id<'sharedResources'> } : null;

  const staff = useStaffCrossOrg(on && isStaff, hostSlug);
  const clientRows = useSafeQuery<ResourceRow[]>(api.sharedResources.listForClient, clientArgs);
  const clientDocs = useSafeQuery<DocRow[]>(api.clientDocs.listForClient, clientArgs);
  const liveSync = useSafeQuery<{ granola?: { lastError: string | null } }>(api.portalData.getSyncHealth, staffArgs);
  const staffUsed = useSafeQuery<ResourceTaskRow[]>(
    api.sharedResources.usedInTasks,
    on && isStaff && resourceArgs ? resourceArgs : 'skip',
  );
  const clientUsed = useSafeQuery<ResourceTaskRow[]>(
    api.sharedResources.usedInTasksForClient,
    on && !isStaff && resourceArgs ? resourceArgs : 'skip',
  );
  const retry = useMutation(api.sync.granola.retryImport);
  const [retrying, setRetrying] = useState(false);
  const updateResource = useMutation(api.portalResources.update);
  const setResourcePublished = useMutation(api.portalResources.setPublished);
  const mintUploadUrl = useMutation(api.portalResources.generateUploadUrl);
  const addFile = useMutation(api.portalResources.addFile);
  const addLink = useMutation(api.portalResources.addLink);
  const removeAttachment = useMutation(api.portalResources.removeAttachment);
  const reorderAttachments = useMutation(api.portalResources.reorderAttachments);

  const source = (isStaff ? staff.resources ?? [] : clientRows.data ?? []) as ResourceRow[];
  const openRow = openResourceId ? source.find((row) => row.id === openResourceId) ?? null : null;
  const portalOpen = Boolean(on && resourceArgs && openRow && isPortalResourceRow(openRow));
  const staffPortal = useSafeQuery<PortalResourceView>(
    api.portalResources.getForStaff,
    portalOpen && isStaff && resourceArgs ? resourceArgs : 'skip',
  );
  const clientPortal = useSafeQuery<Omit<PortalResourceView, 'orgId' | 'editable' | 'published'>>(
    api.portalResources.getForClient,
    portalOpen && !isStaff && resourceArgs ? resourceArgs : 'skip',
  );
  const portalState = isStaff ? staffPortal : clientPortal;
  const portalData: PortalResourceView | null = portalState.data
    ? {
        id: String(portalState.data.id),
        title: portalState.data.title,
        body: portalState.data.body ?? null,
        orgId: 'orgId' in portalState.data ? String(portalState.data.orgId) : null,
        editable: 'editable' in portalState.data ? portalState.data.editable === true : false,
        published: 'published' in portalState.data ? portalState.data.published === true : null,
        updatedAt: portalState.data.updatedAt ?? null,
        attachments: (portalState.data.attachments ?? []).map((item) => ({ ...item, id: String(item.id) })),
      }
    : null;
  const used = isStaff ? staffUsed : clientUsed;
  return {
    rows: forViewer(source, isStaff),
    docs: (isStaff ? staff.docs ?? [] : clientDocs.data ?? []) as DocRow[],
    loading: isStaff ? staff.resourcesLoading : clientRows.loading,
    error: isStaff ? staff.resourcesError ?? null : null,
    docsPending: isStaff ? staffRosterQueriesDeployed() && staff.docs == null : clientDocs.loading,
    importFailed: isStaff && Boolean(liveSync.data?.granola?.lastError),
    retryImport: () => {
      if (!on || retrying) return;
      setRetrying(true);
      void retry({ hostSlug }).finally(() => setRetrying(false));
    },
    retrying,
    tasksFor: (resourceId) =>
      resourceId === openResourceId ? { data: used.data ?? [], loading: used.loading } : { data: [], loading: false },
    attachmentCount: (row) => (typeof row.attachedCount === 'number' ? row.attachedCount : undefined),
    attachmentCopy: liveCopy,
    portalDetail: { data: portalData, loading: portalOpen && portalState.loading },
    editing: {
      live: on && isStaff,
      clientOptions: isStaff
        ? resourceClientOptions((staff.projects ?? []) as { orgId?: string | null; clientName?: string | null }[])
        : [],
      update: async ({ resourceId, title, body }) => {
        if (!on || !isStaff) return;
        await updateResource({
          hostSlug,
          resourceId: resourceId as Id<'sharedResources'>,
          title,
          ...(body != null ? { body } : {}),
        });
      },
      setPublished: async (resourceId, published) => {
        if (!on || !isStaff) return;
        await setResourcePublished({ hostSlug, resourceId: resourceId as Id<'sharedResources'>, published });
      },
      attachments: {
        uploadFile: async (resourceId, file, onProgress, signal) => {
          if (!on || !isStaff) return;
          const id = resourceId as Id<'sharedResources'>;
          const { uploadUrl, intentId } = await mintUploadUrl({ hostSlug, resourceId: id, byteSize: file.size });
          const storageId = await uploadToConvexStorage(uploadUrl, file, onProgress, signal);
          await addFile({
            hostSlug,
            resourceId: id,
            intentId,
            storageId: storageId as Id<'_storage'>,
            filename: file.name,
            byteSize: file.size,
            ...(file.type ? { mimeType: file.type } : {}),
          });
        },
        addLink: async (resourceId, url, title) => {
          if (!on || !isStaff) return;
          await addLink({ hostSlug, resourceId: resourceId as Id<'sharedResources'>, url, ...(title ? { title } : {}) });
        },
        remove: async (attachmentId) => {
          if (!on || !isStaff) return;
          await removeAttachment({ hostSlug, attachmentId: attachmentId as Id<'resourceAttachments'> });
        },
        reorder: async (resourceId, attachmentIds) => {
          if (!on || !isStaff) return;
          await reorderAttachments({
            hostSlug,
            resourceId: resourceId as Id<'sharedResources'>,
            attachmentIds: attachmentIds as Id<'resourceAttachments'>[],
          });
        },
      },
    },
    newResource: {
      fixtures: false,
      projectOptions: isStaff
        ? resourceProjectOptions(
            (staff.projects ?? []) as { id?: string | null; name?: string | null; clientName?: string | null; orgId?: string | null; syncHidden?: boolean | null }[],
          )
        : [],
    },
  };
}

/** The page's one data seam. Fixture mode is read here and nowhere else on the page. */
export function useResourcesPage(input: Input): ResourcesPage {
  const fixtures = useFixturePreview();
  const live = useLiveResourcesPage({ ...input, enabled: !fixtures });
  return fixtures ? fixtureResourcesPage(input.isStaff) : live;
}
