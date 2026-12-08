'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { PrimaryButton } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/Icon';
import { resourceKind } from '@/components/tasks/AttachedResourceRow';
import { PortalTilePane, PortalWorkspace } from '@/components/layout/PortalWorkspace';
import { NavBreadcrumb } from '@/components/nav/NavBreadcrumb';
import { ResourceDetail } from '@/components/resources/ResourceDetail';
import { ResourceEditorSheet } from '@/components/resources/ResourceEditorSheet';
import { NEW_RESOURCE_FIXTURE_STATES, NewResourceForm, type NewResourceFixtureState } from '@/components/resources/NewResourceForm';
import { usePortalView } from '@/components/providers/PortalViewProvider';
import { tenantEyebrow, usePortalData } from '@/hooks/usePortalData';
import { usePortalAuth } from '@/hooks/usePortalAuth';
import { getHostSlugFromLocation } from '@/lib/auth/host-slug';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { clientSafeResourceText } from '@warehaus/portal-sync';
import { clientMayOpenResource, isPortalResourceRow, useResourcesPage, type ResourceRow } from '@/lib/data/resourcesPage';
import { PublishChip } from '@/components/sync/SyncChip';
import {
  attachedHint,
  isDraftRecap,
  isPortalDraft,
  isMeetingResource,
  resourceListStats,
  resourceMatchesFilter,
  resourceTitleLine,
  type ResourceListFilter,
} from '@/lib/data/resourceList';
import { openPortalHref, portalNavDetail } from '@/lib/nav/openPortalHref';
import { resourceStateAfterNav } from '@/lib/nav/tabHome';
import { rememberTileElement, useRouteSurfaceKey } from '@/components/layout/PortalRouteSurface';

type ResourceScreen = 'ready' | 'empty' | 'loading' | 'error' | 'long';

const LONG_RESOURCE_STAFF =
  'Kickoff and wireframe review with the full Northwind Foods marketing and operations team · Sep 29';
const LONG_RESOURCE_CLIENT =
  'Kickoff and wireframe review with the full Northwind Foods team · Sep 29';

function LockedStateButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      disabled
      aria-disabled="true"
      style={{
        fontSize: 14,
        fontWeight: 500,
        padding: '12px 16px',
        borderRadius: 9,
        border: '1px solid var(--border)',
        background: 'transparent',
        color: 'var(--muted)',
        cursor: 'not-allowed',
      }}
    >
      {label}
    </button>
  );
}

function GranolaFailedNotice({ onRetry, pending }: { onRetry?: () => void; pending?: boolean }) {
  return (
    <div data-testid="granola-import-failed">
      <div
        role="alert"
        style={{
          border: '1px solid var(--danger)',
          borderRadius: 18,
          padding: '16px 24px',
          display: 'flex',
          gap: 12,
          alignItems: 'flex-start',
        }}
      >
        <span
          aria-hidden
          style={{
            width: 20,
            height: 20,
            borderRadius: 999,
            border: '1.25px solid var(--danger)',
            color: 'var(--danger-text)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 11,
            fontWeight: 600,
            flex: '0 0 auto',
          }}
        >
          !
        </span>
        <span>
          <p style={{ color: 'var(--danger-text)', fontWeight: 600, fontSize: 14, lineHeight: '20px' }}>Granola import failed</p>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 4, lineHeight: '19px' }}>
            The last import did not finish. Existing notes are unchanged.
          </p>
        </span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={pending}
        data-testid="retry-granola-import"
        style={{
          marginTop: 24,
          fontSize: 14,
          fontWeight: 500,
          padding: '12px 16px',
          borderRadius: 9,
          border: '1px solid var(--border-2, var(--border))',
          background: 'transparent',
          color: 'var(--fg)',
          cursor: pending ? 'wait' : 'pointer',
        }}
      >
        Retry import
      </button>
    </div>
  );
}

function ResourcePreviewState({
  screen,
  staff,
  onRetry,
  pending,
}: {
  screen: Exclude<ResourceScreen, 'ready'>;
  staff: boolean;
  onRetry?: () => void;
  pending?: boolean;
}) {
  if (screen === 'loading') {
    return (
      <div className="flex flex-col gap-3" aria-busy="true" data-testid="resource-state-loading">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="animate-pulse" style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--bg)' }} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="animate-pulse" style={{ height: 12, borderRadius: 99, background: 'var(--bg)' }} />
              <div className="animate-pulse" style={{ height: 10, width: 160, borderRadius: 99, background: 'var(--bg)' }} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (screen === 'error') {
    if (staff) return <GranolaFailedNotice onRetry={onRetry} pending={pending} />;
    return (
      <div role="alert" data-testid="resource-state-error" style={{ border: '1px solid var(--danger)', borderRadius: 18, padding: '16px 24px', display: 'flex', gap: 12 }}>
        <span
          aria-hidden
          style={{
            width: 20,
            height: 20,
            borderRadius: 999,
            border: '1.25px solid var(--danger)',
            color: 'var(--danger-text)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 11,
            fontWeight: 600,
            flex: '0 0 auto',
          }}
        >
          !
        </span>
        <span>
          <p style={{ color: 'var(--danger-text)', fontWeight: 600, fontSize: 14, lineHeight: '20px' }}>We could not load your resources</p>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 4, lineHeight: '19px' }}>Try again in a moment.</p>
        </span>
      </div>
    );
  }
  if (screen === 'empty') {
    return (
      <div
        data-testid="resource-state-empty"
        className="flex flex-col items-center text-center"
        style={{ border: '1px dashed var(--border)', borderRadius: 18, padding: '3rem 1.5rem' }}
      >
        <p style={{ fontWeight: 600 }}>{staff ? 'No recap published yet' : 'Nothing shared yet'}</p>
        <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8, maxWidth: 420 }}>
          {staff
            ? 'This meeting note is a draft recap. Publish it to share summary, decisions and action items with the client.'
            : 'When Warehaus shares a meeting recap or file, it will appear here.'}
        </p>
        {staff ? (
          <div className="mt-3">
            <LockedStateButton label="Review draft recap" />
          </div>
        ) : null}
      </div>
    );
  }
  return null;
}

function pathId(pathname: string, prefix: string): string | null {
  const match = pathname.match(new RegExp(`^${prefix}([^/?#]+)`));
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function ResourcesContent() {
  const pathname = usePathname() || '';
  const { sectionFor, setSectionFor } = usePortalView();
  const { data, error } = usePortalData();
  const { portalSession } = usePortalAuth();
  const hostSlug =
    typeof window !== 'undefined' ? getHostSlugFromLocation() ?? undefined : undefined;
  const activeSection = sectionFor('resources');
  const isStaff = Boolean(portalSession?.isStaff);

  const [openResourceId, setOpenResourceId] = useState<string | null>(null);
  const [navDocId, setNavDocId] = useState<string | null>(null);
  const [resourceScreen, setResourceScreen] = useState<ResourceScreen>('ready');

  // Preview and deep links pass ?resource= or /resources/:id. The initializer
  // cannot read window during SSR, so apply the id after mount.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const screen = params.get('resources');
    if (screen === 'empty' || screen === 'loading' || screen === 'error' || screen === 'long') {
      setResourceScreen(screen);
    }
    const id = params.get('resource') ?? pathId(window.location.pathname, '/resources/');
    if (id && screen !== 'empty' && screen !== 'loading' && screen !== 'error' && screen !== 'long') {
      setOpenResourceId(id);
    } else if (!id && screen !== 'long') {
      setOpenResourceId(null);
    }
  }, [pathname]);
  const page = useResourcesPage({ isStaff, hostSlug, tenantOk: data.tenant.ok, openResourceId });
  const { rows, docs, loading, docsPending, importFailed, retrying } = page;
  const onRetryImport = page.retryImport;
  const [draftOnly, setDraftOnly] = useState(false);
  const keepDraft = useRef(false);
  const narrow = useMaxWidth(480);
  const filter: ResourceListFilter = draftOnly
    ? 'draft-recap'
    : activeSection === 'meeting-notes' || activeSection === 'files-links'
      ? activeSection
      : 'all';
  const visible = rows.filter((row) =>
    resourceMatchesFilter({ ...row, portal: isPortalResourceRow(row) }, isStaff || filter !== 'draft-recap' ? filter : 'all'),
  );
  useEffect(() => {
    if (keepDraft.current) {
      keepDraft.current = false;
      return;
    }
    setDraftOnly(false);
  }, [activeSection]);

  useEffect(() => {
    const read = (event?: Event) => {
      const detail = event ? portalNavDetail(event) : null;
      if (event && !detail) return;
      const preview = window.location.pathname.startsWith('/preview');
      const nav = resourceStateAfterNav({ detail, search: window.location.search, preview });
      if (nav.close) {
        setOpenResourceId(null);
        setNavDocId(null);
        return;
      }
      if (nav.resource) setOpenResourceId(nav.resource);
      setNavDocId(nav.doc);
    };
    read();
    const onNav = (event: Event) => read(event);
    window.addEventListener('wh-portal-nav', onNav);
    return () => window.removeEventListener('wh-portal-nav', onNav);
  }, [pathname]);

  const [editor, setEditor] = useState<null | { kind: 'edit'; resourceId: string }>(null);
  const [creating, setCreating] = useState(false);
  // Fixture preview only: `?newResource=<state>` opens the form in that state.
  const [fixtureFormState, setFixtureFormState] = useState<NewResourceFixtureState | undefined>(undefined);
  useEffect(() => {
    if (!page.newResource.fixtures || !isStaff) return;
    const value = new URLSearchParams(window.location.search).get('newResource');
    const state = NEW_RESOURCE_FIXTURE_STATES.find((item) => item === value);
    if (!state) return;
    setFixtureFormState(state);
    setCreating(true);
  }, [page.newResource.fixtures, isStaff]);
  const openResource = (id: string) => {
    setOpenResourceId(id);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'resources');
    url.searchParams.set('resource', id);
    window.history.replaceState(window.history.state, '', `${url.pathname}?${url.searchParams.toString()}`);
  };
  // Add resource: a link or files. A link alone is written to the Notion Resources
  // database first, then copied in. With files it is a Portal resource and the files
  // go to Convex storage, never to Notion. Each project option carries its client (orgId).
  const newResourceForm =
    isStaff && creating ? (
      <NewResourceForm
        project={{ kind: 'picker', options: page.newResource.projectOptions }}
        fixtures={page.newResource.fixtures}
        fixtureState={fixtureFormState}
        hostSlug={hostSlug}
        onClose={() => {
          setCreating(false);
          setFixtureFormState(undefined);
        }}
        onCreated={(resource) => {
          setCreating(false);
          setFixtureFormState(undefined);
          // A fixture row is local to the form and never reaches the list.
          if (!page.newResource.fixtures) openResource(resource.id);
        }}
      />
    ) : null;
  const editedRow = editor ? rows.find((item) => item.id === editor.resourceId) ?? null : null;
  const editedDetail = editor && page.portalDetail.data?.id === editor.resourceId ? page.portalDetail.data : null;
  const editorSheet = !isStaff || !editor ? null : editedDetail?.editable ? (
    <ResourceEditorSheet
      key={editedDetail.id}
      mode={{
        kind: 'edit',
        resourceId: editedDetail.id,
        published: editedDetail.published === true,
        clientName: editedRow?.clientName ?? null,
      }}
      initial={{ title: editedDetail.title, body: editedDetail.body, orgId: editedDetail.orgId ?? '' }}
      clients={page.editing.clientOptions}
      attachments={{ saved: editedDetail.attachments, ops: page.editing.attachments }}
      onClose={() => setEditor(null)}
      onSave={async (value) => {
        await page.editing.update({ resourceId: editedDetail.id, title: value.title, body: value.body });
        return editedDetail.id;
      }}
      onSaved={() => setEditor(null)}
    />
  ) : null;

  const pathDocId = pathId(pathname, '/docs/') ?? navDocId;
  const pathResourceId = pathId(pathname, '/resources/');
  const resourcesPending = loading;
  const surfaceResourceId = resourceScreen === 'long' ? 'long' : pathResourceId || openResourceId;
  useRouteSurfaceKey(
    pathDocId ? `doc:${pathDocId}` : surfaceResourceId ? `resource:${surfaceResourceId}` : 'list',
  );

  if (pathDocId) {
    const doc = docs.find((item) => item.id === pathDocId);
    const allowed = Boolean(doc) && (isStaff || (doc?.publishToWarehaus !== false && doc?.status !== 'Draft' && !doc?.syncHidden));
    return (
      <PortalWorkspace eyebrow={tenantEyebrow(data.tenant, 'Docs')} title={allowed && doc ? doc.title : 'Doc'}>
        <PortalTilePane>
          <article data-testid="focused-doc" className="flex flex-col gap-2">
            {docsPending ? (
              <p aria-busy="true" style={{ color: 'var(--muted)' }}>Loading…</p>
            ) : !allowed || !doc ? (
              <p style={{ color: 'var(--muted)' }}>That isn&apos;t available.</p>
            ) : (
              <>
                <h2 style={{ fontSize: 16, fontWeight: 500 }}>{doc.title}</h2>
                <p style={{ fontSize: 'var(--t-sm)', color: 'var(--muted)' }}>{doc.summary ?? '—'}</p>
                <p style={{ fontSize: 'var(--t-sm)' }}>Type {doc.docType ?? '—'}</p>
                {isStaff && doc.publishToWarehaus != null ? <PublishChip published={doc.publishToWarehaus} /> : null}
              </>
            )}
          </article>
        </PortalTilePane>
      </PortalWorkspace>
    );
  }

  const selectedId = resourceScreen === 'long' ? null : pathResourceId || openResourceId;
  const longRow = resourceScreen === 'long'
    ? rows.find((item) => item.id === 'r-notes') ?? rows.find((item) => isMeetingResource(item.type)) ?? null
    : null;
  const opened = longRow ?? (selectedId ? rows.find((item) => item.id === selectedId) ?? null : null);
  if (opened || (selectedId && !longRow)) {
    const row = opened;
    const shownName = resourceScreen === 'long' && row ? (isStaff ? LONG_RESOURCE_STAFF : LONG_RESOURCE_CLIENT) : row?.name;
    const allowed = Boolean(row) && (isStaff || clientMayOpenResource(row as ResourceRow));
    const taskState = row ? page.tasksFor(row.id) : { data: [], loading: false };
    const closeResource = () => {
      setOpenResourceId(null);
      setResourceScreen('ready');
      const url = new URL(window.location.href);
      url.searchParams.delete('resource');
      url.searchParams.delete('resources');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    };
    const heading = allowed && shownName ? shownName : 'Resource';
    const portal = Boolean(row) && isPortalResourceRow(row as ResourceRow);
    const portalDetail = portal && page.portalDetail.data?.id === row?.id ? page.portalDetail.data : null;
    return (
      <PortalWorkspace
        eyebrow={tenantEyebrow(data.tenant, 'Resources')}
        title={heading}
        titleLines={resourceScreen === 'long' && allowed ? 2 : 1}
        breadcrumb={
          <NavBreadcrumb
            back="always"
            onBack={closeResource}
            parent={{ label: 'Resources', onClick: closeResource }}
            current={heading}
          />
        }
      >
        <PortalTilePane>
          {resourcesPending ? (
            <p aria-busy="true" style={{ color: 'var(--muted)' }}>Loading…</p>
          ) : !allowed || !row ? (
            <p data-testid="resource-detail" style={{ color: 'var(--muted)' }}>That isn&apos;t available.</p>
          ) : (
            <ResourceDetail
              resource={{
                id: row.id,
                name: shownName ?? row.name,
                description: isStaff ? row.description : clientSafeResourceText(row.description),
                type: row.type,
                url: row.url,
                projectName: row.projectName,
                clientName: row.clientName,
                updatedAt: row.updatedAt ?? row.lastSyncedAt ?? null,
                staff: isStaff,
                ...(isStaff
                  ? {
                      publishToWarehaus: row.publishToWarehaus,
                      notionPageId: row.notionPageId,
                      notesUrl: (row as { sourceNotionUrl?: string | null }).sourceNotionUrl,
                      syncHidden: row.syncHidden,
                    }
                  : {}),
                ...(portal
                  ? {
                      portal: true,
                      body: portalDetail?.body ?? null,
                      bodyLoading: page.portalDetail.loading,
                      attachments: portalDetail?.attachments ?? [],
                    }
                  : {}),
              }}
              tasks={taskState.data ?? []}
              tasksLoading={taskState.loading}
              onOpenTask={(taskId) => openPortalHref(`/tasks/${taskId}`)}
              onEdit={
                isStaff && portal && portalDetail?.editable
                  ? () => setEditor({ kind: 'edit', resourceId: row.id })
                  : undefined
              }
              onSetPublished={
                isStaff && portal && portalDetail?.editable
                  ? (published) => page.editing.setPublished(row.id, published)
                  : undefined
              }
            />
          )}
          {editorSheet}
        </PortalTilePane>
      </PortalWorkspace>
    );
  }

  const counted = rows.map((row) => ({
    type: row.type,
    publishToWarehaus: isStaff ? row.publishToWarehaus : true,
    attachedCount: page.attachmentCount(row),
    portal: isPortalResourceRow(row),
  }));
  const stats = resourceListStats(counted, isStaff);
  const chips: Array<{ key: ResourceListFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: stats.total },
    { key: 'meeting-notes', label: 'Meeting notes', count: stats.meetings },
    { key: 'files-links', label: 'Files & links', count: stats.files },
    ...(isStaff ? [{ key: 'draft-recap' as const, label: 'Drafts', count: stats.drafts }] : []),
  ];
  const chooseFilter = (key: ResourceListFilter) => {
    if (key === 'draft-recap') {
      keepDraft.current = true;
      setDraftOnly(true);
      setSectionFor('resources', 'all');
      return;
    }
    keepDraft.current = false;
    setDraftOnly(false);
    setSectionFor('resources', key);
  };

  return (
    <PortalWorkspace
      eyebrow={tenantEyebrow(data.tenant, 'Resources')}
      title="Resources"
      actions={
        isStaff ? (
          <PrimaryButton testId="add-resource" onClick={() => setCreating(true)}>
            Add resource
          </PrimaryButton>
        ) : undefined
      }
    >
      <PortalTilePane>
        <div className="flex h-full min-h-0 flex-col gap-8 overflow-y-auto" data-testid="resources-list" data-page-scroll="">
          <div
            className={`grid grid-cols-1 gap-4 ${isStaff ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
            data-testid="resource-kpis"
          >
            {[
              { label: 'Meeting notes', value: stats.meetings, hint: attachedHint(stats.attached, isStaff) },
              ...(isStaff
                ? [{ label: 'Drafts', value: stats.drafts, hint: 'Not visible to clients' }]
                : []),
              { label: 'Published recaps', value: stats.published, hint: isStaff ? 'Client-safe only' : 'Shared with you' },
            ].map((stat) => (
              <div
                key={stat.label}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 28,
                  padding: 'clamp(1.25rem, 2vw, 2rem)',
                }}
              >
                <p className="ds-mono" style={{ fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--muted)' }}>
                  {stat.label}
                </p>
                <p className="kpi-figure">{loading ? '…' : stat.value}</p>
                <p style={{ marginTop: 12, fontSize: 14 }}>{loading ? 'Loading' : stat.hint}</p>
              </div>
            ))}
          </div>
          <section
            data-testid="all-resources"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 36,
              padding: 'clamp(1.25rem, 2vw, 3rem)',
            }}
          >
            <h2 style={{ fontSize: 20, fontWeight: 600, lineHeight: '26px' }}>All resources</h2>
            <p style={{ marginTop: 4, fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>
              Each resource attaches to one or more items.
            </p>
            {importFailed && resourceScreen === 'ready' ? (
              <div className="mt-6">
                <GranolaFailedNotice onRetry={onRetryImport} pending={retrying} />
              </div>
            ) : null}
            {resourceScreen !== 'ready' && resourceScreen !== 'long' ? (
              <div className="mt-6">
                <ResourcePreviewState
                  screen={resourceScreen}
                  staff={isStaff}
                  onRetry={onRetryImport}
                  pending={retrying}
                />
              </div>
            ) : (
              <>
                <div
                  className="mt-6 flex gap-2"
                  data-testid="resource-filters"
                  style={narrow ? { overflowX: 'auto', flexWrap: 'nowrap', scrollbarWidth: 'none' } : { flexWrap: 'wrap' }}
                >
                  {chips.map((chip) => {
                    const active = filter === chip.key;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => chooseFilter(chip.key)}
                        className="inline-flex shrink-0 items-center gap-2"
                        style={{
                          padding: '8px 16px',
                          borderRadius: 999,
                          border: active ? '1px solid var(--border-2)' : '1px solid var(--border)',
                          background: active ? 'var(--surface-2)' : 'transparent',
                          color: active ? 'var(--fg)' : 'var(--muted)',
                          fontSize: 13,
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        {chip.label}
                        <span className="ds-mono" style={{ fontSize: 11, color: 'var(--faint)' }}>{chip.count}</span>
                      </button>
                    );
                  })}
                </div>
                {resourceScreen === 'ready' && (error || page.error) ? (
                  <p style={{ fontSize: 13, color: 'var(--danger-text)', marginTop: 16 }}>
                    {isStaff ? error || page.error : 'We could not load your resources'}
                  </p>
                ) : null}
                {loading ? (
                  <div className="mt-4 flex flex-col gap-2" aria-busy="true">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="animate-pulse" style={{ height: 64, borderRadius: 12, background: 'var(--bg)' }} />
                    ))}
                  </div>
                ) : null}
                {!loading && visible.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 16 }}>
                    {isStaff ? 'No resources match these filters.' : 'Nothing shared yet.'}
                  </p>
                ) : null}
                {!loading && visible.length > 0 ? (
                  <ul className="mt-2">
                    {visible.map((row) => {
                      const kind = resourceKind(row.type ?? null);
                      const meeting = isMeetingResource(row.type);
                      const portalRow = isPortalResourceRow(row);
                      const draft = isStaff && (isDraftRecap(row) || isPortalDraft({ ...row, portal: portalRow }));
                      const recap = meeting ? (draft ? 'Draft recap' : 'Recap published') : portalRow && draft ? 'Draft' : null;
                      const when = row.updatedAt ?? row.lastSyncedAt ?? null;
                      const marks = (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          {recap ? (
                            <span
                              data-testid={draft ? 'resource-draft-badge' : undefined}
                              className="ds-mono inline-flex items-center whitespace-nowrap"
                              style={{
                                border: draft ? '1px dashed var(--border-2)' : '1px solid var(--border-2)',
                                background: draft ? 'transparent' : 'var(--surface-2)',
                                borderRadius: 999,
                                padding: '4px 12px',
                                fontSize: 11,
                                letterSpacing: '0.44px',
                                color: draft ? 'var(--muted)' : 'var(--fg)',
                              }}
                            >
                              {recap}
                            </span>
                          ) : null}
                          {isStaff && row.publishToWarehaus != null ? <PublishMark published={row.publishToWarehaus === true} /> : null}
                        </span>
                      );
                      return (
                        <li key={row.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <button
                            type="button"
                            data-testid="resource-row"
                            className="flex w-full items-center gap-4 py-6 text-left"
                            style={{ background: 'transparent', color: 'inherit' }}
                            onClick={(event) => {
                              rememberTileElement(event.currentTarget);
                              openResource(row.id);
                            }}
                          >
                            <span
                              className="inline-flex shrink-0 items-center justify-center"
                              style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--muted)' }}
                            >
                              <Icon name={kind.icon} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate" style={{ fontSize: 16, fontWeight: 500 }}>{resourceTitleLine(row.name, when)}</span>
                              <span className="ds-mono mt-1 block truncate" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
                                {page.attachmentCopy(row)}
                              </span>
                              {narrow ? <span className="mt-2 flex">{marks}</span> : null}
                            </span>
                            {narrow ? null : marks}
                            <Icon name="ArrowRight2" color="muted" className="shrink-0 opacity-70" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </>
            )}
            <div
              className="mt-6 flex gap-3"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 18, padding: '16px 24px' }}
            >
              <span
                aria-hidden
                className="inline-flex shrink-0 items-center justify-center"
                style={{ width: 20, height: 20, borderRadius: 999, border: '1.25px solid var(--muted)', color: 'var(--muted)', fontSize: 11, fontWeight: 600 }}
              >
                i
              </span>
              <span>
                <strong style={{ fontSize: 14, lineHeight: '20px' }}>Full notes stay in Notion</strong>
                <span className="mt-1 block" style={{ fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>
                  Only a published, client-safe recap (summary, decisions, action items) can be opened by a client. Transcripts are never shown to clients.
                </span>
              </span>
            </div>
          </section>
        </div>
        {editorSheet}
        {newResourceForm}
      </PortalTilePane>
    </PortalWorkspace>
  );
}

function PublishMark({ published }: { published: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap" style={{ padding: '4px 8px' }}>
      {published ? (
        <span
          aria-hidden
          style={{
            width: 8,
            height: 8,
            background: 'var(--fg)',
            WebkitMask: 'url(/icons/docs-dot-on.svg) center / contain no-repeat',
            mask: 'url(/icons/docs-dot-on.svg) center / contain no-repeat',
          }}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/docs-dot-off.svg" alt="" width={8} height={8} />
      )}
      <span className="ds-mono" style={{ fontSize: 11, letterSpacing: '0.44px', color: published ? 'var(--fg)' : 'var(--muted)' }}>
        {published ? 'Published' : 'Not published'}
      </span>
    </span>
  );
}
