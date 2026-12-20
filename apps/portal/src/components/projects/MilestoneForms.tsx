'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useMutation } from 'convex/react';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { formatDueDate } from '@convex/_lib/milestoneDetails';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { PortalModal } from '@/components/ui/PortalModal';
import { Icon } from '@/components/ui/Icon';
import { NewResourceForm } from '@/components/resources/NewResourceForm';
import { afterResourceCreated, mergeCreatedChoices, pendingCreated, type CreatedResource } from '@/components/resources/newResource';
import { ButtonSpinner, OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { DueDateMenu, OwnerMenu, anchoredMenuBox, menuButtons, nextDialogFocus, type OwnerChoice } from './milestoneDetailsEdit';
import { type PortalTask } from '@/lib/data/view-models';
import {
  FieldLabel,
  Panel,
  fieldStyle,
} from './milestoneChrome';
import { type ResourceChoice, milestoneDetachOptions, createdStamp, fixtureOwnerChoices } from './milestoneTile';
import { TaskLine, pickerFieldStyle, textButton } from './roadmapParts';
import { BuildingIndicator } from './BuildingIndicator';
import {
  ASSIST_CLIENT_TIMEOUT_MS,
  CANCEL_ASSIST_LABEL,
  GENERATE_DONE_WHEN_FALLBACK_ERROR,
  GENERATE_DONE_WHEN_LABEL,
  GENERATE_DONE_WHEN_WORKING,
  IMPROVE_BRIEF_FALLBACK_ERROR,
  IMPROVE_BRIEF_LABEL,
  IMPROVE_BRIEF_WORKING,
  UNDO_LABEL,
  assistCancelled,
  assistDisabled,
  assistEdited,
  assistFailed,
  assistJobOutcome,
  assistRunApplies,
  assistRunOpened,
  assistStarted,
  assistSucceeded,
  assistUndone,
  fixtureAssist,
  fixtureAssistMode,
  idleAssist,
  type AssistJobView,
  type AssistKind,
  type AssistOutcome,
  type AssistRun,
  type AssistState,
} from './milestoneAssist';

export function MoreMenu({
  milestone,
  busy,
  attachable,
  describedBy,
  onPublish,
  onAttach,
  onDetach,
}: {
  milestone: MilestoneRoadmapView;
  busy: boolean;
  attachable: { id: string; name: string }[];
  describedBy?: string;
  onPublish: () => void;
  onAttach: (taskId: string) => void;
  onDetach: (taskId: string) => void;
}) {
  return (
    <Panel>
      <div className="flex flex-col gap-4">
        <div>
          <OutlineButton disabled={busy} describedBy={describedBy} onClick={onPublish}>
            {milestone.publishToWarehaus ? 'Unpublish' : 'Publish'}
          </OutlineButton>
        </div>
        <label className="flex flex-col gap-2" style={{ fontSize: 13, color: 'var(--muted)' }}>
          Assign existing task
          <select
            data-testid="milestone-attach"
            defaultValue=""
            aria-describedby={describedBy}
            disabled={busy || attachable.length === 0}
            onChange={(event) => {
              const taskId = event.target.value;
              event.target.value = '';
              if (taskId) onAttach(taskId);
            }}
            style={fieldStyle}
          >
            <option value="">{attachable.length === 0 ? 'No unassigned tasks' : 'Choose a task'}</option>
            {attachable.map((task) => (
              <option key={task.id} value={task.id}>
                {task.name}
              </option>
            ))}
          </select>
        </label>
        {milestoneDetachOptions(milestone.rows).length > 0 ? (
          <label className="flex flex-col gap-2" style={{ fontSize: 13, color: 'var(--muted)' }}>
            Remove from milestone
            <select
              data-testid="milestone-detach"
              defaultValue=""
              aria-describedby={describedBy}
              disabled={busy}
              onChange={(event) => {
                const taskId = event.target.value;
                event.target.value = '';
                if (taskId) onDetach(taskId);
              }}
              style={fieldStyle}
            >
              <option value="">Choose a task</option>
              {milestoneDetachOptions(milestone.rows).map((task) => (
                <option key={task.id} value={task.id}>
                  {task.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </Panel>
  );
}

export function TaskLines({
  milestone,
  tasks,
  staff,
  busy,
  onOpenTask,
  onDetach,
}: {
  milestone: MilestoneRoadmapView;
  tasks: readonly PortalTask[];
  staff: boolean;
  busy: boolean;
  onOpenTask?: (task: PortalTask) => void;
  onDetach: (taskId: string) => void;
}) {
  return (
    <div data-testid="milestone-tasks" className="flex flex-col gap-2">
      {milestone.rows.map((row) => (
        <div key={row.id}>
          <TaskLine
            row={row}
            testId="milestone-task"
            onOpen={
              onOpenTask
                ? () => {
                    const task = tasks.find((item) => item.id === row.id);
                    if (task) onOpenTask(task);
                  }
                : undefined
            }
          />
          {staff ? (
            <button type="button" data-testid="milestone-detach" disabled={busy} onClick={() => onDetach(row.id)} style={textButton}>
              Remove from milestone
            </button>
          ) : null}
          {row.children.map((child) => (
            <div key={child.id} className="pl-4">
              <TaskLine row={child} testId="milestone-subtask" />
              {staff && child.onMilestone ? (
                <button type="button" data-testid="milestone-detach-subtask" disabled={busy} onClick={() => onDetach(child.id)} style={textButton}>
                  Remove from milestone
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function resourceSummary(ids: readonly string[], choices: readonly ResourceChoice[]): string {
  if (ids.length === 0) return 'No resources attached yet';
  const titles = ids
    .map((id) => choices.find((choice) => choice.id === id)?.title)
    .filter((title): title is string => Boolean(title));
  return titles.length > 0 ? titles.join(', ') : `${ids.length} attached`;
}

/** The milestone's project, fixed in the New resource form opened from Attach resources. */
export type MilestoneResourceProject = { id: string; name: string };

/**
 * Created resources the live query has not returned yet, merged into the
 * choices, and selected. Shared by New milestone and Edit milestone details.
 */
function useCreatedResources(choices: readonly ResourceChoice[]) {
  const [created, setCreated] = useState<CreatedResource[]>([]);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const waitingCount = pendingCreated(choices, created).length;
  useEffect(() => {
    // The live query now has these rows: stop carrying the local copies.
    if (waitingCount !== created.length) setCreated((rows) => pendingCreated(choices, rows));
  }, [choices, created.length, waitingCount]);
  return {
    freshIds,
    merged: mergeCreatedChoices(choices, created),
    add: (resource: CreatedResource, resourceIds: readonly string[], setResourceIds: (ids: string[]) => void) => {
      const next = afterResourceCreated({ created, resourceIds }, resource);
      setCreated(next.created);
      setFreshIds((ids) => (ids.includes(resource.id) ? ids : [...ids, resource.id]));
      setResourceIds(next.resourceIds);
    },
  };
}

const resourceRowStyle = {
  borderRadius: 12,
  padding: '10px 12px',
  color: 'var(--fg)',
  cursor: 'pointer',
  gap: 12,
} as const;

export function AttachResourcesModal({
  choices,
  freshIds = [],
  resourceIds,
  phone,
  project,
  fixtures,
  hostSlug,
  onChange,
  onCreated,
  onClose,
}: {
  choices: readonly ResourceChoice[];
  /** Ids created from this form. They carry the New tag. */
  freshIds?: readonly string[];
  resourceIds: readonly string[];
  phone: boolean;
  project: MilestoneResourceProject;
  fixtures: boolean;
  hostSlug?: string;
  onChange: (ids: string[]) => void;
  onCreated: (resource: CreatedResource) => void;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const fresh = new Set(freshIds);
  return (
    <>
    <PortalModal
      testId="milestone-attach-dialog"
      label="Attach resources"
      onClose={onClose}
      narrow={phone}
      sheet="bottom"
      width={760}
      header="default"
      blueFocus
      hidden={creating}
      panelStyle={{ padding: '8px 24px 16px' }}
      footer={
        <div className="flex w-full items-center gap-2">
          {phone ? null : <p className="ds-mono" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>Esc to close</p>}
          <span className="flex-1" />
          <OutlineButton onClick={onClose}>Done</OutlineButton>
        </div>
      }
    >
      {choices.length === 0 ? (
        <div
          data-testid="milestone-attach-empty"
          className="flex flex-col items-center"
          style={{ gap: 16, padding: '32px 24px', border: '1px dashed var(--border-2)', borderRadius: 12 }}
        >
          <PrimaryButton testId="milestone-new-resource" onClick={() => setCreating(true)}>
            New resource
          </PrimaryButton>
          <p style={{ margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--muted)', textAlign: 'center' }}>
            Add a link to this project. It is attached when you save the milestone.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Project resources">
          {choices.map((choice) => {
            const selected = resourceIds.includes(choice.id);
            return (
              <li key={choice.id}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChange(selected ? resourceIds.filter((id) => id !== choice.id) : [...resourceIds, choice.id])}
                  className="milestone-field flex w-full items-center text-left"
                  style={{
                    ...resourceRowStyle,
                    border: selected ? '1px solid var(--fg)' : '1px solid var(--border)',
                    background: selected ? 'var(--surface-2)' : 'transparent',
                  }}
                >
                  <Icon name="Link" color="muted" style={{ flex: '0 0 auto' }} />
                  <span className="min-w-0 flex-1" style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>{choice.title}</span>
                  {fresh.has(choice.id) ? (
                    <span
                      data-testid="milestone-resource-new"
                      className="ds-mono"
                      style={{ fontSize: 12, lineHeight: '18px', color: 'var(--muted)', border: '1px solid var(--border-2)', borderRadius: 999, padding: '3px 8px' }}
                    >
                      New
                    </span>
                  ) : null}
                  <span style={{ fontSize: 13, lineHeight: '20px', color: selected ? 'var(--fg)' : 'var(--muted)' }}>{selected ? 'Selected' : 'Attach'}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              data-testid="milestone-new-resource"
              onClick={() => setCreating(true)}
              className="milestone-field flex w-full items-center text-left"
              style={{ ...resourceRowStyle, gap: 8, border: '1px dashed var(--border-2)', background: 'transparent' }}
            >
              <Icon name="Add" color="muted" style={{ flex: '0 0 auto' }} />
              <span className="min-w-0 flex-1" style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>New resource</span>
              <span style={{ fontSize: 13, lineHeight: '20px', color: 'var(--muted)' }}>Add a link</span>
            </button>
          </li>
        </ul>
      )}
    </PortalModal>
    {/* New resource: a link, files, or both. Files go to Convex storage; the server reads the client from the project. */}
    {creating ? (
      <NewResourceForm
        project={{ kind: 'fixed', id: project.id, name: project.name }}
        fixtures={fixtures}
        hostSlug={hostSlug}
        onClose={() => setCreating(false)}
        onCreated={(resource) => {
          onCreated(resource);
          setCreating(false);
        }}
      />
    ) : null}
    </>
  );
}

export function EditDialog({
  milestone,
  choices: liveChoices,
  project,
  fixtures,
  hostSlug,
  busy,
  saveError,
  onClose,
  onSave,
}: {
  milestone: MilestoneRoadmapView;
  choices: ResourceChoice[];
  project: MilestoneResourceProject;
  fixtures: boolean;
  hostSlug?: string;
  busy: boolean;
  saveError: string | null;
  onClose: () => void;
  /** `choices` includes resources created in this dialog, so a fixture save can show their titles. */
  onSave: (fields: { name: string; objective: string; goals: string[]; resourceIds: string[]; choices: ResourceChoice[] }) => void;
}) {
  const createdResources = useCreatedResources(liveChoices);
  const choices = createdResources.merged;
  const [name, setName] = useState(milestone.name);
  const [objective, setObjective] = useState(milestone.objective);
  const [goals, setGoals] = useState(milestone.goals.join('\n'));
  const [resourceIds, setResourceIds] = useState(milestone.resources.map((resource) => resource.id));
  const [fieldErrors, setFieldErrors] = useState<MilestoneFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const objectiveRef = useRef<HTMLTextAreaElement>(null);
  const goalsRef = useRef<HTMLTextAreaElement>(null);
  const phone = useMaxWidth(767);
  return (
    <>
    <PortalModal
      testId="milestone-edit-dialog"
      label="Edit all details"
      onClose={onClose}
      narrow={phone}
      sheet="bottom"
      width={760}
      header="default"
      blueFocus
      hidden={attachOpen}
      panelStyle={{ padding: '8px 24px 16px' }}
      footer={
        <div className="flex flex-wrap gap-2">
          <OutlineButton disabled={busy} onClick={onClose}>
            Cancel
          </OutlineButton>
          <PrimaryButton type="submit" form="milestone-edit-form" loading={busy}>
            Save milestone
          </PrimaryButton>
        </div>
      }
    >
      <form
        id="milestone-edit-form"
        data-testid="milestone-edit-form"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const nextGoals = goals.split('\n').map((line) => line.trim()).filter(Boolean);
          const errors = milestoneFieldErrors(name, objective, goals);
          setFieldErrors(errors);
          const first = firstInvalidField(errors);
          if (first) {
            setError('Enter the missing fields. Nothing was saved.');
            focusField(first, { name: nameRef, objective: objectiveRef, goals: goalsRef });
            return;
          }
          setError(null);
          onSave({ name, objective, goals: nextGoals, resourceIds, choices });
        }}
      >
        <FormFields
          name={name}
          objective={objective}
          goals={goals}
          resourceIds={resourceIds}
          choices={choices}
          fieldErrors={fieldErrors}
          nameRef={nameRef}
          objectiveRef={objectiveRef}
          goalsRef={goalsRef}
          onName={setName}
          onObjective={setObjective}
          onGoals={setGoals}
          onOpenAttach={() => setAttachOpen(true)}
          projectId={project.id as Id<'projects'>}
          fixtures={fixtures}
          hostSlug={hostSlug}
        />
        {error ? <FormAlert>{error}</FormAlert> : null}
        {saveError ? <FormAlert>{saveError}</FormAlert> : null}
      </form>
    </PortalModal>
    {attachOpen ? (
      <AttachResourcesModal
        choices={choices}
        freshIds={createdResources.freshIds}
        resourceIds={resourceIds}
        phone={phone}
        project={project}
        fixtures={fixtures}
        hostSlug={hostSlug}
        onChange={setResourceIds}
        onCreated={(resource) => createdResources.add(resource, resourceIds, setResourceIds)}
        onClose={() => setAttachOpen(false)}
      />
    ) : null}
    </>
  );
}

function createDialogBounds(anchor: HTMLElement): { top: number; right: number; bottom: number; left: number } {
  const dialog = anchor.closest('[role="dialog"]');
  const dialogRect = dialog?.getBoundingClientRect();
  const header = dialog?.querySelector('[data-modal-header]');
  const footer = dialog?.querySelector('[data-testid="portal-modal-footer"]');
  const top = header ? header.getBoundingClientRect().bottom : (dialogRect?.top ?? 0);
  const bottom = footer ? footer.getBoundingClientRect().top : (dialogRect?.bottom ?? window.innerHeight);
  return {
    top,
    right: dialogRect?.right ?? window.innerWidth,
    bottom,
    left: dialogRect?.left ?? 0,
  };
}

/** Desktop owner and due menus. Portaled so the dialog footer cannot cover them. */
export function FieldMenu({
  anchorRef,
  onClose,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setHost(document.body);
  }, []);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const anchor = anchorRef.current;
    if (!menu || !anchor || !host || typeof anchor.getBoundingClientRect !== 'function') return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const box = anchoredMenuBox({
        anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
        menu: { width: rect.width, height: menu.offsetHeight },
        bounds: createDialogBounds(anchor),
        align: 'left',
      });
      menu.style.position = 'fixed';
      menu.style.top = `${box.top}px`;
      menu.style.left = `${box.left}px`;
      menu.style.width = `${rect.width}px`;
      menu.style.zIndex = '90';
      menu.dataset.placement = box.placement;
    };
    place();
    menu.querySelector<HTMLElement>('[data-menu-initial-focus]')?.focus({ preventScroll: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(menu);
    window.addEventListener('resize', place);
    const scroll = anchor.closest('[data-portal-modal-body]');
    scroll?.addEventListener('scroll', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
      scroll?.removeEventListener('scroll', place);
    };
  }, [anchorRef, host]);
  useEffect(() => {
    if (!host) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [anchorRef, host]);
  useEffect(() => {
    const anchor = anchorRef.current;
    return () => {
      const target = returnFocus.current ?? anchor;
      target?.focus({ preventScroll: true });
      window.requestAnimationFrame(() => target?.focus({ preventScroll: true }));
    };
  }, [anchorRef]);
  if (!host) return null;
  return createPortal(
    <div
      ref={menuRef}
      className="ds-scope"
      data-testid="milestone-field-menu"
      data-menu-layer=""
      style={{ background: 'transparent' }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          returnFocus.current = anchorRef.current;
          onCloseRef.current();
          return;
        }
        if (event.key === 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          const anchor = anchorRef.current;
          returnFocus.current = anchor ? nextDialogFocus(anchor, event.shiftKey) : null;
          onCloseRef.current();
          return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const items = menuButtons(menuRef.current);
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || items.length === 0) return;
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
        items[(next + items.length) % items.length]?.focus({ preventScroll: true });
      }}
    >
      {children}
    </div>,
    host,
  );
}

export function CreateMilestone({
  projectId,
  projectName,
  fixtures,
  hostSlug,
  resourceChoices: liveChoices,
  onClose,
  onFixture,
}: {
  projectId: Id<'projects'>;
  projectName: string;
  fixtures: boolean;
  hostSlug?: string;
  resourceChoices: ResourceChoice[];
  onClose: () => void;
  onFixture: (milestone: MilestoneRoadmapView) => void;
}) {
  const create = useMutation(api.milestones.create);
  const createdResources = useCreatedResources(liveChoices);
  const resourceChoices = createdResources.merged;
  const ownerQuery = useSafeQuery<OwnerChoice[]>(
    api.milestones.ownerChoices,
    fixtures ? 'skip' : { projectId, hostSlug },
  );
  const people = fixtures ? fixtureOwnerChoices(projectId) : (ownerQuery.data ?? []);
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('');
  const [goals, setGoals] = useState('');
  const [resourceIds, setResourceIds] = useState<string[]>([]);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [layer, setLayer] = useState<'form' | 'attach' | 'owner' | 'due'>('form');
  const [fieldErrors, setFieldErrors] = useState<MilestoneFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const objectiveRef = useRef<HTMLTextAreaElement>(null);
  const goalsRef = useRef<HTMLTextAreaElement>(null);
  const ownerAnchor = useRef<HTMLButtonElement>(null);
  const dueAnchor = useRef<HTMLButtonElement>(null);
  const phone = useMaxWidth(767);
  const ownerName = ownerId ? people.find((person) => person.id === ownerId)?.name ?? null : null;
  const menuSwapped = layer === 'attach' || (phone && (layer === 'owner' || layer === 'due'));
  const picker = (kind: 'owner' | 'due') => (
    kind === 'owner' ? (
      <OwnerMenu
        people={people}
        currentId={ownerId}
        sheet={phone}
        foot="Saved when you create the milestone."
        onPick={(id) => {
          setOwnerId(id);
          setLayer('form');
        }}
        onClose={() => setLayer('form')}
      />
    ) : (
      <DueDateMenu
        value={dueDate}
        sheet={phone}
        foot="Saved when you create the milestone."
        onPick={(next) => {
          setDueDate(next);
          setLayer('form');
        }}
        onClose={() => setLayer('form')}
      />
    )
  );
  return (
    <>
    <PortalModal
      testId="milestone-create-dialog"
      label="New milestone"
      onClose={onClose}
      narrow={phone}
      sheet="bottom"
      width={760}
      header="default"
      blueFocus
      hidden={menuSwapped}
      panelStyle={{ padding: '8px 24px 16px' }}
      footer={
        <div className="flex flex-wrap gap-2">
          <OutlineButton disabled={busy} onClick={onClose}>
            Cancel
          </OutlineButton>
          <PrimaryButton type="submit" form="milestone-create" loading={busy}>
            Create milestone
          </PrimaryButton>
        </div>
      }
    >
      <form
        id="milestone-create"
        data-testid="milestone-create"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const nextGoals = goals.split('\n').map((line) => line.trim()).filter(Boolean);
          const errors = milestoneFieldErrors(name, objective, goals);
          setFieldErrors(errors);
          const first = firstInvalidField(errors);
          if (first) {
            setError('Enter the missing fields. Nothing was saved.');
            focusField(first, { name: nameRef, objective: objectiveRef, goals: goalsRef });
            return;
          }
          setError(null);
          if (fixtures) {
            onFixture({
              id: `m-local-${createdStamp()}`,
              name: name.trim(),
              objective: objective.trim(),
              goals: nextGoals,
              status: 'Idea',
              approval: 'unreviewed',
              note: null,
              approverName: null,
              decidedAt: null,
              publishToWarehaus: false,
              resources: resourceIds
                .map((id) => resourceChoices.find((choice) => choice.id === id))
                .filter((choice): choice is ResourceChoice => choice != null)
                .map((choice) => ({ id: choice.id, title: choice.title, url: null })),
              openCount: 0,
              doneCount: 0,
              countIsDecision: false,
              rows: [],
              ownerContactId: ownerId,
              ownerName,
              dueDate,
              creatorName: people[0]?.name ?? null,
            });
            onClose();
            return;
          }
          setBusy(true);
          setError(null);
          void create({
            hostSlug,
            projectId,
            name,
            objective,
            goals: nextGoals,
            ...(resourceIds.length > 0 ? { resourceIds: resourceIds as Id<'sharedResources'>[] } : {}),
            ...(ownerId ? { ownerContactId: ownerId as Id<'contacts'> } : {}),
            ...(dueDate ? { dueDate } : {}),
          })
            .then(() => onClose())
            .catch((err: unknown) => {
              setError(userFacingErrorMessage(err, 'Could not create the milestone.'));
            })
            .finally(() => setBusy(false));
        }}
      >
        <p style={{ fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>
          Describe the outcome. Tasks only exist inside this milestone.
        </p>
        <FormFields
          name={name}
          objective={objective}
          goals={goals}
          resourceIds={resourceIds}
          choices={resourceChoices}
          fieldErrors={fieldErrors}
          nameRef={nameRef}
          objectiveRef={objectiveRef}
          goalsRef={goalsRef}
          onName={setName}
          onObjective={setObjective}
          onGoals={setGoals}
          onOpenAttach={() => setLayer('attach')}
          projectId={projectId}
          fixtures={fixtures}
          hostSlug={hostSlug}
          plan={
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="relative flex flex-col gap-2">
                <span style={{ fontSize: 14 }}>Owner</span>
                <button
                  ref={ownerAnchor}
                  type="button"
                  data-testid="milestone-create-owner"
                  className="milestone-field milestone-picker text-left"
                  data-open={layer === 'owner' ? 'true' : 'false'}
                  onClick={() => setLayer(layer === 'owner' ? 'form' : 'owner')}
                  style={pickerFieldStyle}
                >
                  {ownerName ?? 'Choose a person'}
                </button>
                {layer === 'owner' && !phone ? <FieldMenu anchorRef={ownerAnchor} onClose={() => setLayer('form')}>{picker('owner')}</FieldMenu> : null}
              </div>
              <div className="relative flex flex-col gap-2">
                <span style={{ fontSize: 14 }}>Due date</span>
                <button
                  ref={dueAnchor}
                  type="button"
                  data-testid="milestone-create-due"
                  className="milestone-field milestone-picker text-left"
                  data-open={layer === 'due' ? 'true' : 'false'}
                  onClick={() => setLayer(layer === 'due' ? 'form' : 'due')}
                  style={pickerFieldStyle}
                >
                  {formatDueDate(dueDate) ?? 'Choose a date'}
                </button>
                {layer === 'due' && !phone ? <FieldMenu anchorRef={dueAnchor} onClose={() => setLayer('form')}>{picker('due')}</FieldMenu> : null}
              </div>
            </div>
          }
        />
        <p
          style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: 16,
            fontSize: 13,
            lineHeight: '20px',
            color: 'var(--muted)',
          }}
        >
          The milestone is saved first. Add its tasks on the Tasks tab. You can edit the list after.
        </p>
        {error ? <FormAlert>{error}</FormAlert> : null}
      </form>
    </PortalModal>
    {layer === 'attach' ? (
      <AttachResourcesModal
        choices={resourceChoices}
        freshIds={createdResources.freshIds}
        resourceIds={resourceIds}
        phone={phone}
        project={{ id: projectId, name: projectName }}
        fixtures={fixtures}
        hostSlug={hostSlug}
        onChange={setResourceIds}
        onCreated={(resource) => createdResources.add(resource, resourceIds, setResourceIds)}
        onClose={() => setLayer('form')}
      />
    ) : null}
    {phone && layer === 'owner' ? (
      <PortalModal testId="milestone-create-owner-sheet" label="Owner" onClose={() => setLayer('form')} narrow sheet="bottom" width={390} blueFocus>
        {picker('owner')}
      </PortalModal>
    ) : null}
    {phone && layer === 'due' ? (
      <PortalModal testId="milestone-create-due-sheet" label="Due date" onClose={() => setLayer('form')} narrow sheet="bottom" width={390} blueFocus>
        {picker('due')}
      </PortalModal>
    ) : null}
    </>
  );
}

type MilestoneFieldErrors = { name?: string; objective?: string; goals?: string };

type MilestoneField = keyof MilestoneFieldErrors;

function milestoneFieldErrors(name: string, objective: string, goals: string): MilestoneFieldErrors {
  const errors: MilestoneFieldErrors = {};
  if (!name.trim()) errors.name = 'Enter a milestone name.';
  if (!objective.trim()) errors.objective = 'Enter the brief.';
  if (!goals.split('\n').some((line) => line.trim())) errors.goals = 'Enter at least one completion line.';
  return errors;
}

function firstInvalidField(errors: MilestoneFieldErrors): MilestoneField | null {
  if (errors.name) return 'name';
  if (errors.objective) return 'objective';
  if (errors.goals) return 'goals';
  return null;
}

function focusField(
  field: MilestoneField,
  refs: {
    name: RefObject<HTMLInputElement | null>;
    objective: RefObject<HTMLTextAreaElement | null>;
    goals: RefObject<HTMLTextAreaElement | null>;
  },
) {
  const node = refs[field].current;
  node?.focus();
  node?.scrollIntoView({ block: 'nearest' });
}

function FormAlert({ children }: { children: string }) {
  return (
    <p data-testid="milestone-error" role="alert" style={{ margin: 0, fontSize: 13, lineHeight: '18px', color: 'var(--danger-text)' }}>
      {children}
    </p>
  );
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <span id={id} role="alert" style={{ fontSize: 13, lineHeight: '18px', color: 'var(--danger-text)' }}>
      {children}
    </span>
  );
}

type FieldAssistOptions = {
  fixtures: boolean;
  /** Queues the runner assist job. Throws the no-runner or needs-update message when no runner can take it. */
  request: () => Promise<Id<'assistJobs'>>;
  cancelJob: (jobId: Id<'assistJobs'>) => Promise<unknown>;
};

/**
 * One AI assist control: queues a runner assist job, locks only its own field
 * while the job is open, replaces the text on success with a one-step Undo,
 * and shows a short error on failure with the text unchanged. Cancel, the
 * 2-minute guard and unmounting (closing New milestone or Edit all details)
 * cancel the job and drop any late result. Nothing is saved here.
 */
function useFieldAssist(kind: AssistKind, value: string, onChange: (value: string) => void, options: FieldAssistOptions) {
  const [state, setState] = useState<AssistState>(idleAssist);
  const [jobId, setJobId] = useState<Id<'assistJobs'> | null>(null);
  const runRef = useRef<AssistRun | null>(null);
  const jobIdRef = useRef<Id<'assistJobs'> | null>(null);
  const previousRef = useRef('');
  const latest = useRef({ onChange, cancelJob: options.cancelJob });
  latest.current = { onChange, cancelJob: options.cancelJob };
  const fallback = kind === 'brief' ? IMPROVE_BRIEF_FALLBACK_ERROR : GENERATE_DONE_WHEN_FALLBACK_ERROR;
  const job = useSafeQuery<AssistJobView>(api.milestoneAssist.job, jobId ? { jobId } : 'skip');

  /** Ends the open run. A job still open on the server is cancelled there too. */
  const close = (cancelOnServer: boolean) => {
    const id = jobIdRef.current;
    runRef.current = null;
    jobIdRef.current = null;
    setJobId(null);
    if (cancelOnServer && id) void latest.current.cancelJob(id).catch(() => {});
  };

  const settle = (outcome: AssistOutcome) => {
    if (outcome.kind === 'pending') return;
    close(outcome.kind === 'failed');
    if (outcome.kind === 'done') {
      latest.current.onChange(outcome.text);
      setState(assistSucceeded(previousRef.current));
    } else if (outcome.kind === 'failed') {
      setState((current) => assistFailed(current, outcome.message));
    } else {
      setState(assistCancelled);
    }
  };

  // The job's latest state from the server.
  useEffect(() => {
    const run = runRef.current;
    if (!jobId || !run || jobIdRef.current !== jobId) return;
    if (job.error) settle({ kind: 'failed', message: fallback });
    else settle(assistJobOutcome(job.data, run.startedAt, Date.now(), fallback));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, job.data, job.error]);

  // The client-side 2-minute guard, in case the server's expiry never reaches the form.
  const runId = state.working ? runRef.current?.id ?? null : null;
  useEffect(() => {
    const run = runRef.current;
    if (runId === null || !run || run.id !== runId) return;
    const timer = window.setTimeout(
      () => {
        if (!assistRunApplies(runRef.current, run)) return;
        settle(assistJobOutcome(null, run.startedAt, Date.now(), fallback));
      },
      Math.max(0, run.startedAt + ASSIST_CLIENT_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  // Closing the form cancels the open job and drops its result.
  useEffect(
    () => () => {
      const id = jobIdRef.current;
      runRef.current = null;
      jobIdRef.current = null;
      if (id) void latest.current.cancelJob(id).catch(() => {});
    },
    [],
  );

  return {
    state,
    start: async () => {
      if (state.working) return;
      const run = assistRunOpened(runRef.current, Date.now());
      runRef.current = run;
      previousRef.current = value;
      setState(assistStarted);
      if (options.fixtures) {
        try {
          const text = await fixtureAssist(kind, fixtureAssistMode(typeof window === 'undefined' ? '' : window.location.search));
          if (assistRunApplies(runRef.current, run)) settle({ kind: 'done', text });
        } catch (err) {
          if (assistRunApplies(runRef.current, run)) settle({ kind: 'failed', message: userFacingErrorMessage(err, fallback) });
        }
        return;
      }
      try {
        const id = await options.request();
        if (!assistRunApplies(runRef.current, run)) {
          // Cancelled or closed while the request was in flight.
          void latest.current.cancelJob(id).catch(() => {});
          return;
        }
        jobIdRef.current = id;
        setJobId(id);
      } catch (err) {
        if (!assistRunApplies(runRef.current, run)) return;
        runRef.current = null;
        setState((current) => assistFailed(current, userFacingErrorMessage(err, fallback)));
      }
    },
    cancel: () => {
      close(true);
      setState(assistCancelled);
    },
    edit: (next: string) => {
      setState(assistEdited);
      onChange(next);
    },
    undo: () => {
      const { state: next, text } = assistUndone(state);
      setState(next);
      if (text !== null) onChange(text);
    },
  };
}

/** The working line under a field, with Cancel beside it. Cancel carries the Building indicator's loader. */
function AssistWorking({ id, testId, children, onCancel }: { id: string; testId: string; children: string; onCancel: () => void }) {
  return (
    <span className="flex flex-wrap items-center justify-between gap-3">
      <span id={id} className="inline-flex items-center gap-2" style={{ fontSize: 13, lineHeight: '18px', color: 'var(--muted)' }}>
        <ButtonSpinner />
        {children}
      </span>
      <button
        type="button"
        data-testid={testId}
        onClick={onCancel}
        className="milestone-text-button inline-flex items-center gap-1.5"
        style={{ ...textButton, color: 'var(--fg)' }}
      >
        <BuildingIndicator state="live" size={12} label="AI assist working" />
        {CANCEL_ASSIST_LABEL}
      </button>
    </span>
  );
}

function UndoButton({ testId, onClick }: { testId: string; onClick: () => void }) {
  return (
    <button type="button" data-testid={testId} onClick={onClick} className="milestone-text-button" style={{ ...textButton, color: 'var(--fg)' }}>
      {UNDO_LABEL}
    </button>
  );
}

function FormFields({
  name,
  objective,
  goals,
  resourceIds,
  choices,
  fieldErrors,
  nameRef,
  objectiveRef,
  goalsRef,
  onName,
  onObjective,
  onGoals,
  onOpenAttach,
  projectId,
  fixtures,
  hostSlug,
  plan,
}: {
  name: string;
  objective: string;
  goals: string;
  resourceIds: string[];
  choices: ResourceChoice[];
  fieldErrors: MilestoneFieldErrors;
  nameRef: RefObject<HTMLInputElement | null>;
  objectiveRef: RefObject<HTMLTextAreaElement | null>;
  goalsRef: RefObject<HTMLTextAreaElement | null>;
  onName: (value: string) => void;
  onObjective: (value: string) => void;
  onGoals: (value: string) => void;
  onOpenAttach: () => void;
  projectId: Id<'projects'>;
  fixtures: boolean;
  hostSlug?: string;
  plan?: ReactNode;
}) {
  const requestAssist = useMutation(api.milestoneAssist.request);
  const cancelAssist = useMutation(api.milestoneAssist.cancel);
  const assistOptions = (kind: 'improve_brief' | 'done_when'): FieldAssistOptions => ({
    fixtures,
    request: async () =>
      (await requestAssist({ projectId, kind, name: name.trim(), brief: objective, ...(hostSlug ? { hostSlug } : {}) })).jobId,
    cancelJob: (jobId) => cancelAssist({ jobId }),
  });
  const brief = useFieldAssist('brief', objective, onObjective, assistOptions('improve_brief'));
  const doneWhen = useFieldAssist('doneWhen', goals, onGoals, assistOptions('done_when'));
  const briefError = brief.state.error ?? fieldErrors.objective;
  const goalsError = doneWhen.state.error ?? fieldErrors.goals;
  const briefDescribedBy = brief.state.working ? 'milestone-brief-working' : briefError ? 'milestone-brief-error' : undefined;
  const goalsDescribedBy = doneWhen.state.working ? 'milestone-goals-working' : goalsError ? 'milestone-goals-error' : undefined;
  return (
    <>
      <label className="flex flex-col gap-2">
        <span style={{ fontSize: 14 }}>Milestone name *</span>
        <input
          ref={nameRef}
          value={name}
          aria-invalid={fieldErrors.name ? true : undefined}
          aria-describedby={fieldErrors.name ? 'milestone-name-error' : undefined}
          onChange={(event) => onName(event.target.value)}
          className="milestone-field"
          style={fieldStyle}
        />
        {fieldErrors.name ? <FieldError id="milestone-name-error">{fieldErrors.name}</FieldError> : null}
      </label>
      <div className="flex flex-col gap-2">
        <div className="flex min-h-7 items-center justify-between gap-3">
          <label htmlFor="milestone-brief" style={{ fontSize: 14 }}>Brief *</label>
          {brief.state.undo !== null && !brief.state.working ? <UndoButton testId="milestone-brief-undo" onClick={brief.undo} /> : null}
        </div>
        <div className="relative">
          <textarea
            id="milestone-brief"
            data-testid="milestone-brief"
            ref={objectiveRef}
            value={objective}
            readOnly={brief.state.working}
            aria-busy={brief.state.working ? true : undefined}
            aria-invalid={briefError ? true : undefined}
            aria-describedby={briefDescribedBy}
            onChange={(event) => brief.edit(event.target.value)}
            rows={2}
            className="milestone-field"
            placeholder="What should be delivered, and what needs to happen?"
            style={{ ...fieldStyle, resize: 'vertical', paddingRight: 44, opacity: brief.state.working ? 0.6 : 1 }}
          />
          <button
            type="button"
            data-testid="milestone-brief-ai"
            aria-label={IMPROVE_BRIEF_LABEL}
            title={IMPROVE_BRIEF_LABEL}
            disabled={assistDisabled(objective, brief.state.working)}
            aria-busy={brief.state.working ? true : undefined}
            onClick={() => void brief.start()}
            className="milestone-assist-icon absolute inline-flex items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-40"
            style={{ top: 8, right: 8, width: 28, height: 28, border: 0, background: 'transparent', color: 'var(--fg)', cursor: 'pointer' }}
          >
            {brief.state.working ? <ButtonSpinner /> : <Icon name="MagicStar" size="md" />}
          </button>
        </div>
        {brief.state.working ? (
          <AssistWorking id="milestone-brief-working" testId="milestone-brief-cancel" onCancel={brief.cancel}>
            {IMPROVE_BRIEF_WORKING}
          </AssistWorking>
        ) : briefError ? (
          <FieldError id="milestone-brief-error">{briefError}</FieldError>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-3">
          <label htmlFor="milestone-goals" style={{ fontSize: 14 }}>Done when *</label>
          <div className="flex items-center gap-3">
            {doneWhen.state.undo !== null && !doneWhen.state.working ? <UndoButton testId="milestone-goals-undo" onClick={doneWhen.undo} /> : null}
            <OutlineButton
              testId="milestone-generate-done-when"
              height={28}
              paddingInline={10}
              disabled={assistDisabled(objective, false)}
              loading={doneWhen.state.working}
              onClick={() => void doneWhen.start()}
            >
              <span className="inline-flex items-center gap-1.5" style={{ fontSize: 13 }}>
                {doneWhen.state.working ? null : <Icon name="MagicStar" size="sm" />}
                {GENERATE_DONE_WHEN_LABEL}
              </span>
            </OutlineButton>
          </div>
        </div>
        <textarea
          id="milestone-goals"
          data-testid="milestone-goals"
          ref={goalsRef}
          value={goals}
          readOnly={doneWhen.state.working}
          aria-busy={doneWhen.state.working ? true : undefined}
          aria-invalid={goalsError ? true : undefined}
          aria-describedby={goalsDescribedBy}
          onChange={(event) => doneWhen.edit(event.target.value)}
          rows={2}
          className="milestone-field"
          placeholder="Describe the acceptance criteria for this milestone."
          style={{ ...fieldStyle, resize: 'vertical', opacity: doneWhen.state.working ? 0.6 : 1 }}
        />
        {doneWhen.state.working ? (
          <AssistWorking id="milestone-goals-working" testId="milestone-goals-cancel" onCancel={doneWhen.cancel}>
            {GENERATE_DONE_WHEN_WORKING}
          </AssistWorking>
        ) : goalsError ? (
          <FieldError id="milestone-goals-error">{goalsError}</FieldError>
        ) : null}
      </div>
      {plan}
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <FieldLabel>RESOURCES</FieldLabel>
          <p data-testid="milestone-resource-count" aria-live="polite" style={{ margin: '4px 0 0', fontSize: 14, lineHeight: '21px' }}>
            {resourceSummary(resourceIds, choices)}
          </p>
        </div>
        <OutlineButton testId="milestone-attach-resources" onClick={onOpenAttach}>
          Attach resources
        </OutlineButton>
      </div>
    </>
  );
}
