'use client';

import { useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useAction } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import {
  newResourceExternalId,
  newResourceFieldErrors,
  type CreatedResource,
  type NewResourceFieldErrors,
} from './newResource';

/**
 * Figma Organism/NewResourceForm (1468:41120). Links only.
 * `fixed`: opened from Attach resources, the project is the milestone's and shown read-only.
 * `picker`: opened from Add resource on the Resources page, staff choose the project.
 */
export type NewResourceProject =
  | { kind: 'fixed'; id: string; name: string }
  | { kind: 'picker'; options: readonly { id: string; name: string }[]; initialId?: string };

const SERVER_ERROR_FALLBACK = 'Notion did not respond. Your entries are kept. Try again.';

const inputStyle: CSSProperties = {
  width: '100%',
  minHeight: 44,
  boxSizing: 'border-box',
  border: '1px solid var(--border-2)',
  borderRadius: 18,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  padding: '10px 12px',
};

const invalidStyle: CSSProperties = { border: '2px solid var(--danger)', padding: '9px 11px' };

const captionStyle: CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--muted)' };

export function NewResourceForm({
  project,
  fixtures,
  hostSlug,
  onClose,
  onCreated,
}: {
  project: NewResourceProject;
  fixtures: boolean;
  hostSlug?: string;
  onClose: () => void;
  onCreated: (resource: CreatedResource) => void;
}) {
  const createInNotion = useAction(api.resourceCreate.createInNotion);
  const phone = useMaxWidth(767);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [visible, setVisible] = useState(false);
  const [projectId, setProjectId] = useState(
    project.kind === 'fixed' ? project.id : (project.initialId ?? project.options[0]?.id ?? ''),
  );
  const [fieldErrors, setFieldErrors] = useState<NewResourceFieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // One External ID for the life of this form, kept across retries.
  const [externalId] = useState(newResourceExternalId);
  const titleRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);

  const close = () => {
    if (!pending) onClose();
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const checked = newResourceFieldErrors(title, url);
    // Links only here, so "Add a link or a file" shows on the URL field.
    const errors: NewResourceFieldErrors = checked.errors.source
      ? { url: checked.errors.source }
      : checked.errors;
    setFieldErrors(errors);
    if (errors.url) {
      urlRef.current?.focus();
      return;
    }
    const resourceTitle = checked.title;
    if (!projectId) return;
    setServerError(null);
    if (fixtures) {
      onCreated({ id: `r-local-${externalId}`, title: resourceTitle });
      return;
    }
    setPending(true);
    try {
      const result = await createInNotion({
        hostSlug,
        projectId: projectId as Id<'projects'>,
        title: resourceTitle,
        url: url.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        visibleToClient: visible,
        externalId,
      });
      if (result.ok) {
        onCreated({ id: result.resourceId, title: result.title });
        return;
      }
      setServerError(result.error || SERVER_ERROR_FALLBACK);
    } catch (err) {
      setServerError(userFacingErrorMessage(err, SERVER_ERROR_FALLBACK));
    } finally {
      setPending(false);
    }
  };

  return (
    <PortalModal
      testId="new-resource-dialog"
      label="New resource"
      onClose={close}
      narrow={phone}
      sheet="bottom"
      width={640}
      header="default"
      blueFocus
      locked={pending}
      panelStyle={{ padding: '8px 24px 16px' }}
      footer={
        phone ? (
          <PrimaryButton type="submit" form="new-resource-form" loading={pending} testId="new-resource-create" className="w-full">
            {pending ? 'Creating…' : 'Create resource'}
          </PrimaryButton>
        ) : (
          <div className="flex w-full items-center gap-2">
            <p className="ds-mono" style={captionStyle}>↵ to create · Esc to close</p>
            <span className="flex-1" />
            <OutlineButton disabled={pending} onClick={close}>
              Cancel
            </OutlineButton>
            <PrimaryButton type="submit" form="new-resource-form" loading={pending} testId="new-resource-create">
              {pending ? 'Creating…' : 'Create resource'}
            </PrimaryButton>
          </div>
        )
      }
    >
      <form id="new-resource-form" data-testid="new-resource-form" className="flex flex-col gap-4" noValidate onSubmit={onSubmit}>
        <Field label="Title *" error={fieldErrors.title} errorId="new-resource-title-error">
          <input
            ref={titleRef}
            data-testid="new-resource-title"
            value={title}
            disabled={pending}
            aria-invalid={fieldErrors.title ? true : undefined}
            aria-describedby={fieldErrors.title ? 'new-resource-title-error' : undefined}
            onChange={(event) => setTitle(event.target.value)}
            className="milestone-field"
            style={fieldErrors.title ? { ...inputStyle, ...invalidStyle } : inputStyle}
          />
        </Field>
        <Field label="URL *" error={fieldErrors.url} errorId="new-resource-url-error">
          <input
            ref={urlRef}
            data-testid="new-resource-url"
            type="url"
            inputMode="url"
            value={url}
            disabled={pending}
            aria-invalid={fieldErrors.url ? true : undefined}
            aria-describedby={fieldErrors.url ? 'new-resource-url-error' : undefined}
            onChange={(event) => setUrl(event.target.value)}
            className="milestone-field"
            style={fieldErrors.url ? { ...inputStyle, ...invalidStyle } : inputStyle}
          />
        </Field>
        <Field label="Description (optional)">
          <input
            data-testid="new-resource-description"
            value={description}
            disabled={pending}
            onChange={(event) => setDescription(event.target.value)}
            className="milestone-field"
            style={inputStyle}
          />
        </Field>
        {project.kind === 'fixed' ? (
          <div className="flex flex-col" style={{ gap: 6 }}>
            <span className="ds-mono" style={captionStyle}>Project</span>
            <p data-testid="new-resource-project" className="flex items-center" style={{ minHeight: 44, margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)' }}>
              {project.name}
            </p>
            <p className="ds-mono flex items-start" style={{ ...captionStyle, gap: 6, margin: 0 }}>
              <Icon name="Lock" size="sm" color="muted" style={{ flex: '0 0 auto', marginTop: 2 }} />
              <span>Set from this milestone. The resource is added to its project.</span>
            </p>
          </div>
        ) : (
          <Field label="Project *">
            <span className="relative flex items-center">
              <span className="pointer-events-none absolute" style={{ left: 12, display: 'inline-flex' }}>
                <Icon name="Kanban" color="muted" />
              </span>
              <select
                data-testid="new-resource-project"
                value={projectId}
                disabled={pending}
                onChange={(event) => setProjectId(event.target.value)}
                className="milestone-field"
                style={{ ...inputStyle, appearance: 'none', padding: '10px 36px', cursor: 'pointer' }}
              >
                {project.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute" style={{ right: 12, display: 'inline-flex' }}>
                <Icon name="ArrowDown2" size="sm" color="muted" />
              </span>
            </span>
          </Field>
        )}
        <div
          className="flex items-center"
          style={{ gap: 12, padding: 12, border: '1px solid var(--border)', borderRadius: 18 }}
        >
          <Icon name={visible ? 'Eye' : 'EyeSlash'} color="muted" style={{ flex: '0 0 auto' }} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span id="new-resource-visible-label" style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500, color: 'var(--fg)' }}>
              Visible to client
            </span>
            <span className="ds-mono" style={captionStyle}>
              {visible ? 'On · the client can see it.' : 'Off · staff only. Turn on to share it with the client.'}
            </span>
          </div>
          <PortalSwitch
            checked={visible}
            disabled={pending}
            labelledBy="new-resource-visible-label"
            testId="new-resource-visible"
            onChange={setVisible}
          />
        </div>
        {serverError ? (
          <div
            role="alert"
            data-testid="new-resource-error"
            className="flex items-start"
            style={{ gap: 12, padding: '16px 24px', border: '1px solid var(--danger)', borderRadius: 18, background: 'var(--surface)' }}
          >
            <span
              aria-hidden
              className="inline-flex items-center justify-center"
              style={{ flex: '0 0 auto', width: 20, height: 20, borderRadius: 999, border: '1.25px solid var(--danger)', color: 'var(--danger)', fontSize: 11, fontWeight: 600 }}
            >
              !
            </span>
            <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 4 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: '20px', fontWeight: 600, color: 'var(--danger)' }}>Could not create the resource</p>
              <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>{serverError}</p>
            </div>
          </div>
        ) : null}
      </form>
    </PortalModal>
  );
}

function Field({ label, error, errorId, children }: { label: string; error?: string; errorId?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col" style={{ gap: 6 }}>
      <span className="ds-mono" style={captionStyle}>{label}</span>
      {children}
      {error ? (
        <span id={errorId} role="alert" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--danger)' }}>
          {error}
        </span>
      ) : null}
    </label>
  );
}

/** Figma Atom/Switch (278:7686), 40 by 22. */
function PortalSwitch({
  checked,
  disabled,
  labelledBy,
  testId,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  labelledBy: string;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: 'relative',
        flex: '0 0 auto',
        width: 40,
        height: 22,
        boxSizing: 'border-box',
        borderRadius: 999,
        border: '1px solid var(--border-2)',
        background: checked ? 'var(--fg)' : 'var(--surface-2)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'background 150ms ease-out',
      }}
    >
      <span
        aria-hidden
        style={{
          position: 'absolute',
          top: 2,
          left: checked ? 20 : 2,
          width: 16,
          height: 16,
          borderRadius: 999,
          background: checked ? 'var(--bg)' : 'var(--muted)',
          transition: 'left 150ms ease-out',
        }}
      />
    </button>
  );
}
