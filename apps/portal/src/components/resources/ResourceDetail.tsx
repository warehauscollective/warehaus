'use client';

import { useState, type ReactNode } from 'react';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { Pill, PortalCheckbox, PrimaryButton, Surface } from '@/components/ui/primitives';
import { PortalModal } from '@/components/ui/PortalModal';
import { ConfirmFrame } from '@/components/projects/milestoneDetailsEdit';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { PublishChip, SyncChip } from '@/components/sync/SyncChip';
import { staffNotesHref } from '@warehaus/portal-sync';
import { notionNotesHref, recapSections, resourceMeta, usedInTasksSubtitle } from '@/lib/data/resourceDetail';
import { taskStatusColor } from '@/lib/data/view-models';
import { Icon } from '@/components/ui/Icon';
import { RichTextContent } from './RichTextContent';
import { ResourceAttachmentList } from './ResourceAttachments';
import type { ResourceAttachmentView } from '@/lib/data/resourceAttachments';
import { displayedTaskStatus } from '@/lib/data/taskStatus';

export type ResourceTaskRow = {
  id: string;
  name: string;
  status: string;
  isDone?: boolean;
  stage?: string | null;
  category?: string | null;
  projectName?: string | null;
  projectInternal?: boolean;
  date?: string | null;
  publishToWarehaus?: boolean;
};

export type ResourceDetailModel = {
  id: string;
  name: string;
  description?: string | null;
  type?: string | null;
  url?: string | null;
  projectName?: string | null;
  clientName?: string | null;
  updatedAt?: number | null;
  staff: boolean;
  publishToWarehaus?: boolean;
  notionPageId?: string | null;
  /** Staff-only Notion link for the full note. Clients do not receive this. */
  notesUrl?: string | null;
  syncHidden?: boolean;
  /** Made in the Portal: rich content, editable by staff, never sent to Notion. */
  portal?: boolean;
  /** Portal resources: the stored rich-text JSON. */
  body?: string | null;
  bodyLoading?: boolean;
  /** Portal resources: files and links in order. */
  attachments?: readonly ResourceAttachmentView[];
};

function LockedButton({ label, testId }: { label: string; testId: string }) {
  return (
    <button
      type="button"
      disabled
      aria-disabled="true"
      data-testid={testId}
      title="Not available yet"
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

function Section({
  title,
  subtitle,
  testId,
  children,
}: {
  title: string;
  subtitle: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <Surface style={{ padding: '2rem', borderRadius: '2.25rem' }}>
      <section data-testid={testId}>
        <h2 style={{ fontSize: 20, fontWeight: 600, lineHeight: '26px' }}>{title}</h2>
        <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4, lineHeight: '19px' }}>{subtitle}</p>
        <div className="mt-6">{children}</div>
      </section>
    </Surface>
  );
}

function formatDue(date: string | null | undefined): string | null {
  if (!date) return null;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed)) return date;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(parsed);
}

export function ResourceDetail({
  resource,
  tasks,
  tasksLoading,
  onOpenTask,
  onEdit,
  onSetPublished,
}: {
  resource: ResourceDetailModel;
  tasks: ResourceTaskRow[];
  tasksLoading: boolean;
  onOpenTask: (taskId: string) => void;
  /** Staff, Portal resources only. Notion-synced resources stay read-only. */
  onEdit?: () => void;
  /** Staff, Portal resources only. Publish (after the confirm step) or unpublish. */
  onSetPublished?: (published: boolean) => Promise<void>;
}) {
  if (resource.portal) {
    return (
      <PortalResourceDetail
        resource={resource}
        tasks={tasks}
        tasksLoading={tasksLoading}
        onOpenTask={onOpenTask}
        onEdit={resource.staff ? onEdit : undefined}
        onSetPublished={resource.staff ? onSetPublished : undefined}
      />
    );
  }
  const notesHref = resource.staff
    ? staffNotesHref(resource.notesUrl) ?? notionNotesHref(resource.notionPageId)
    : null;
  const published = resource.publishToWarehaus === true;
  const sections = recapSections(resource.description);
  const recapKind = /meeting|recap|notes/i.test(resource.type ?? '');
  const recapMark = recapKind ? (published ? 'Recap published' : 'Draft recap') : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto" data-testid="resource-detail" data-page-scroll="">
      <Surface style={{ padding: '2rem', borderRadius: '2.25rem' }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="resource-card-title" style={{ fontSize: 26, fontWeight: 600, lineHeight: '32px' }}>{resource.name}</h2>
            <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 6 }}>
              {resourceMeta(resource.type, resource.updatedAt)}
              {resource.projectName ? ` · ${resource.projectName}` : ''}
            </p>
          </div>
          {resource.staff ? <LockedButton label="Edit recap" testId="edit-recap" /> : null}
        </div>
        {resource.staff ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {recapMark ? (
              <span
                data-testid="recap-published"
                className="ds-mono inline-flex items-center whitespace-nowrap"
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 999,
                  padding: '4px 10px',
                  fontSize: 11,
                  color: 'var(--muted)',
                }}
              >
                {recapMark}
              </span>
            ) : null}
            {resource.publishToWarehaus != null ? <PublishChip published={published} /> : null}
            <SyncChip
              audience="staff"
              notionPageId={resource.notionPageId}
              syncHidden={resource.syncHidden}
            />
          </div>
        ) : null}
        {!resource.staff ? (
          <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 12 }}>A recap, not a transcript.</p>
        ) : null}
      </Surface>

      {resource.staff ? (
        <Section
          title="Publish to client"
          subtitle="Off by default. Only the recap below becomes visible, never the transcript."
          testId="publish-recap-panel"
        >
          <div className="flex items-center justify-between gap-4">
            <p style={{ fontSize: 14 }}>
              Publish recap{resource.clientName ? ` to ${resource.clientName}` : ''}
            </p>
            <button
              type="button"
              role="switch"
              aria-checked={published}
              aria-disabled="true"
              disabled
              data-testid="publish-recap"
              title="Publishing stays off until write-back is enabled"
              style={{
                width: 44,
                height: 26,
                borderRadius: 999,
                border: '1px solid var(--border)',
                background: published ? 'var(--fg)' : 'var(--bg)',
                position: 'relative',
                cursor: 'not-allowed',
                flex: '0 0 auto',
              }}
            >
              <span
                aria-hidden
                style={{
                  position: 'absolute',
                  top: 3,
                  left: published ? 21 : 3,
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  background: published ? 'var(--bg)' : 'var(--muted)',
                }}
              />
            </button>
          </div>
        </Section>
      ) : null}

      <Section
        title="Where this lives"
        subtitle={resource.staff ? 'Item, resource, then the full page in Notion' : 'Item, then this resource'}
        testId="where-this-lives"
      >
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => onOpenTask(task.id)}
                className="flex w-full items-center gap-3 text-left"
                style={{
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 18,
                  padding: '14px 16px',
                  color: 'inherit',
                  cursor: 'pointer',
                }}
              >
                <span className="ds-mono" style={{ fontSize: 11, color: 'var(--faint)', width: 72 }}>ITEM</span>
                <span className="where-lives-title min-w-0 flex-1" style={{ fontWeight: 600 }}>{task.name}</span>
              </button>
            </li>
          ))}
          <li
            className="flex items-center gap-3"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 18, padding: '14px 16px' }}
          >
            <span className="ds-mono" style={{ fontSize: 11, color: 'var(--faint)', width: 72 }}>RESOURCE</span>
            <span className="min-w-0 flex-1">
              <span className="where-lives-title block" style={{ fontWeight: 600 }}>{resource.name}</span>
              <span className="block" style={{ fontSize: 13, color: 'var(--muted)' }}>{resource.type ?? 'Shared resource'}</span>
            </span>
          </li>
          {resource.staff ? (
            <li
              className="flex flex-wrap items-center gap-3"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 18, padding: '14px 16px' }}
            >
              <span className="ds-mono" style={{ fontSize: 11, color: 'var(--faint)', width: 72 }}>FULL NOTES</span>
              <span className="min-w-0 flex-1">
                <span className="where-lives-title block" style={{ fontWeight: 600 }}>Notion page</span>
                <span className="block" style={{ fontSize: 13, color: 'var(--muted)' }}>
                  {notesHref ? 'Open the page in Notion' : 'No Notion page on this resource'}
                </span>
              </span>
              {notesHref ? (
                <a href={notesHref} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--fg)', fontSize: 14 }}>
                  Open full notes in Notion
                </a>
              ) : null}
            </li>
          ) : null}
        </ul>
      </Section>

      <Section
        title="Client-safe recap"
        subtitle={resource.staff ? 'This is exactly what the client can open' : 'A recap, not a transcript'}
        testId="client-safe-recap"
      >
        <div className="flex flex-col gap-4">
          {(
            [
              ['Summary', sections.summary],
              ['Decisions', sections.decisions],
              ['Action items', sections.actionItems],
            ] as const
          ).map(([label, text]) => (
            <div key={label}>
              <p className="ds-mono" style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--faint)' }}>{label.toUpperCase()}</p>
              <p style={{ fontSize: 14, lineHeight: '22px', marginTop: 6, overflowWrap: 'break-word', color: text ? 'var(--fg)' : 'var(--muted)' }}>
                {text ?? 'Not in this recap.'}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <style>{`
        .resource-card-title { min-width: 0; max-width: 100%; overflow-wrap: normal; word-break: normal; }
        @media (min-width: 481px) {
          .resource-card-title { overflow: hidden; overflow-wrap: break-word; }
        }
        .used-in-title { font-weight: 600; overflow-wrap: break-word; }
        .used-in-meta { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--muted); margin-top: 2px; }
        .where-lives-title { overflow-wrap: break-word; }
        @media (max-width: 480px) {
          .resource-card-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
          .used-in-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
          .where-lives-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; overflow-wrap: normal; }
        }
      `}</style>
      <UsedInTasks resource={resource} tasks={tasks} tasksLoading={tasksLoading} onOpenTask={onOpenTask} />
    </div>
  );
}

function UsedInTasks({
  resource,
  tasks,
  tasksLoading,
  onOpenTask,
}: {
  resource: ResourceDetailModel;
  tasks: ResourceTaskRow[];
  tasksLoading: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  return (
    <Section title="Used in tasks" subtitle={tasksLoading ? 'Loading tasks…' : usedInTasksSubtitle(tasks.length)} testId="used-in-tasks">
      {tasksLoading ? null : tasks.length === 0 ? (
        <div
          style={{
            border: '1px dashed var(--border)',
            borderRadius: 18,
            padding: '20px 16px',
          }}
        >
          <p style={{ fontSize: 14, fontWeight: 500 }}>Not used in any task yet</p>
          <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 6 }}>
            {resource.staff
              ? 'Open a task and use Attach to link this resource.'
              : 'Warehaus will show a task here when this resource is shared on it.'}
          </p>
        </div>
      ) : (
        <ul>
          {tasks.map((task) => {
            const due = formatDue(task.date);
            return (
              <li key={task.id} style={{ borderTop: '1px solid var(--border)' }}>
                <button
                  type="button"
                  onClick={() => onOpenTask(task.id)}
                  className="flex w-full flex-wrap items-center gap-2 text-left"
                  style={{ background: 'none', border: 0, padding: '1rem 0', color: 'inherit', cursor: 'pointer' }}
                >
                  {resource.staff ? <PortalCheckbox checked={task.isDone === true} disabled /> : null}
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="used-in-title block">{task.name}</span>
                    <span className="used-in-meta">
                      {[task.projectName, due ? `Due ${due}` : null].filter(Boolean).join(' · ') || 'Task'}
                    </span>
                  </span>
                  <span className="used-in-chips flex max-w-full flex-wrap items-center gap-2">
                    {task.stage === 'Awaiting Go' ? <Pill color="var(--danger)">Awaiting Go</Pill> : task.stage ? <Pill>{task.stage}</Pill> : null}
                    <Pill color={taskStatusColor(displayedTaskStatus(task.status, task.stage), task.isDone === true)}>{displayedTaskStatus(task.status, task.stage)}</Pill>
                    {resource.staff && task.category ? <Pill>{task.category}</Pill> : null}
                    {resource.staff && task.publishToWarehaus != null && !task.projectInternal ? (
                      <PublishChip published={task.publishToWarehaus} />
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

const portalButton = {
  fontSize: 14,
  fontWeight: 500,
  padding: '12px 16px',
  borderRadius: 9,
  border: '1px solid var(--border-2, var(--border))',
  background: 'transparent',
  color: 'var(--fg)',
  cursor: 'pointer',
} as const;

/** Detail for a resource made in the Portal (Figma: Organism/Resource detail, State=portal-*). */
function PortalResourceDetail({
  resource,
  tasks,
  tasksLoading,
  onOpenTask,
  onEdit,
  onSetPublished,
}: {
  resource: ResourceDetailModel;
  tasks: ResourceTaskRow[];
  tasksLoading: boolean;
  onOpenTask: (taskId: string) => void;
  onEdit?: () => void;
  onSetPublished?: (published: boolean) => Promise<void>;
}) {
  const published = resource.publishToWarehaus === true;
  const phone = useMaxWidth(480);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const writePublished = async (next: boolean) => {
    if (!onSetPublished || busy) return;
    setBusy(true);
    setPublishError(null);
    try {
      await onSetPublished(next);
      setConfirming(false);
    } catch (err) {
      setPublishError(userFacingErrorMessage(err, next ? 'Could not publish the resource' : 'Could not unpublish the resource'));
    } finally {
      setBusy(false);
    }
  };
  const meta = [
    'Portal resource',
    resource.staff ? resource.clientName : resource.projectName,
    resource.updatedAt != null ? `Edited ${resourceMeta(null, resource.updatedAt)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto" data-testid="resource-detail" data-portal-resource="" data-page-scroll="">
      <Surface style={{ padding: '2rem', borderRadius: '2.25rem' }}>
        <h2 className="resource-card-title" style={{ fontSize: 26, fontWeight: 600, lineHeight: '32px' }}>{resource.name}</h2>
        <p className="ds-mono" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>{meta}</p>
        {resource.staff ? (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <PublishChip published={published} />
              <span
                className="ds-mono inline-flex items-center gap-1 whitespace-nowrap"
                data-testid="resource-source-portal"
                style={{ border: '1px solid var(--border)', borderRadius: 999, padding: '4px 10px', fontSize: 11 }}
              >
                <span style={{ color: 'var(--faint)' }}>SOURCE</span> portal
              </span>
            </div>
            {onEdit || onSetPublished ? (
              <div className="mt-6 flex flex-wrap items-center gap-2">
                {onEdit ? (
                  <button type="button" data-testid="edit-resource" onClick={onEdit} style={portalButton}>
                    Edit
                  </button>
                ) : null}
                {onSetPublished && !published ? (
                  <PrimaryButton
                    testId="publish-resource"
                    height={42}
                    paddingInline={16}
                    disabled={busy}
                    onClick={() => {
                      setPublishError(null);
                      setConfirming(true);
                    }}
                  >
                    Publish to client
                  </PrimaryButton>
                ) : null}
                {onSetPublished && published ? (
                  <button
                    type="button"
                    data-testid="unpublish-resource"
                    disabled={busy}
                    onClick={() => void writePublished(false)}
                    style={{ ...portalButton, border: '1px solid transparent', color: 'var(--muted)', cursor: busy ? 'wait' : 'pointer' }}
                  >
                    {busy ? 'Unpublishing…' : 'Unpublish'}
                  </button>
                ) : null}
              </div>
            ) : null}
            {publishError && !confirming ? (
              <p role="alert" data-testid="resource-publish-error" className="mt-3" style={{ color: 'var(--danger-text)', fontSize: 14, lineHeight: '21px' }}>
                {publishError}
              </p>
            ) : null}
          </>
        ) : null}
      </Surface>

      {resource.staff && !published ? (
        <div
          data-testid="portal-draft-notice"
          className="flex gap-3"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 18, padding: '16px 24px' }}
        >
          <Icon name="InfoCircle" color="muted" className="shrink-0" />
          <span>
            <strong style={{ fontSize: 14, lineHeight: '20px' }}>Draft. Only staff can see this resource</strong>
            <span className="mt-1 block" style={{ fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>
              {resource.clientName ?? 'The client'} sees it after you publish it. Portal resources live in the Portal only and are never sent to Notion.
            </span>
          </span>
        </div>
      ) : null}

      <Section
        title="Content"
        subtitle={resource.staff ? 'Rich text, exactly as the client sees it' : 'Shared by Warehaus'}
        testId="portal-resource-content"
      >
        {resource.bodyLoading ? (
          <p aria-busy="true" style={{ color: 'var(--muted)', fontSize: 14 }}>Loading…</p>
        ) : (
          <RichTextContent
            value={resource.body}
            empty={
              <p style={{ fontSize: 14, color: 'var(--muted)' }}>
                {resource.staff ? 'No content yet. Use Edit to add a description.' : 'No description.'}
              </p>
            }
          />
        )}
      </Section>

      <Section
        title="Files & links"
        subtitle={resource.staff ? 'Downloads and links the client can open' : 'Download files and open links'}
        testId="portal-resource-files"
      >
        {resource.bodyLoading ? (
          <p aria-busy="true" style={{ color: 'var(--muted)', fontSize: 14 }}>Loading…</p>
        ) : (
          <ResourceAttachmentList items={resource.attachments ?? []} staff={resource.staff} />
        )}
      </Section>

      <UsedInTasks resource={resource} tasks={tasks} tasksLoading={tasksLoading} onOpenTask={onOpenTask} />

      {confirming && onSetPublished ? (
        <PortalModal
          testId="resource-publish-confirm"
          label="Publish to client?"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
          narrow={phone}
          sheet="bottom"
          width={640}
          header="default"
          focusCancel
          showFooter={false}
        >
          <ConfirmFrame
            busy={busy}
            error={publishError}
            confirmLabel="Publish"
            onCancel={() => setConfirming(false)}
            onConfirm={() => void writePublished(true)}
          >
            <p style={{ fontSize: 14, lineHeight: '21px' }}>
              {resource.clientName ? `${resource.clientName}’s client users` : 'Client users'} will see {resource.name} in their Portal.
            </p>
            <div className="mt-3" style={{ border: '1px solid var(--border)', borderRadius: 14, padding: '4px 16px' }}>
              {(
                [
                  ['THEY SEE', 'Title, content, files and links, read only'],
                  ['HIDDEN', 'Other drafts, staff-only resources and Notion notes'],
                  ['WHO', resource.clientName ? `Client users on ${resource.clientName}` : 'Client users on this client'],
                ] as const
              ).map(([label, value], index) => (
                <div key={label} className="flex gap-3 py-3" style={{ borderTop: index === 0 ? 'none' : '1px solid var(--border)' }}>
                  <span style={{ width: 120, flex: '0 0 auto', fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>{label}</span>
                  <span style={{ fontSize: 14, lineHeight: '21px' }}>{value}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 flex items-center gap-2" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
              <Icon name="Eye" color="muted" size="xs" className="shrink-0" />
              Nothing changes until you confirm. You can unpublish any time.
            </p>
          </ConfirmFrame>
        </PortalModal>
      ) : null}
    </div>
  );
}
