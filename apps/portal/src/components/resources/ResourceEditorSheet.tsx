'use client';

import { useCallback, useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { PORTAL_RESOURCE_TITLE_MAX } from '@convex/_lib/portalResources';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import type { ResourceAttachmentView } from '@/lib/data/resourceAttachments';
import type { ResourceAttachmentOps, ResourceClientOption } from '@/lib/data/resourcesPage';
import { ResourceAttachmentsEditor, type ResourceAttachmentsEditorHandle } from './ResourceAttachments';
import { RichTextEditor } from './RichTextEditor';

/**
 * Add resource and Edit resource (Figma: Organism/Resource editor, centered
 * sheet at 1440, bottom sheet at 390). Staff only. A new resource saves as a
 * draft; publishing is a separate step on the resource page. Portal resources
 * live in Convex only and are never sent to Notion.
 *
 * Files and links: on a saved resource each one writes as it is added. On a
 * new resource they wait, and upload in order right after the draft is
 * created. If any fail, the sheet stays open on the new draft to retry them.
 */
export type ResourceEditorValue = {
  title: string;
  body: string | null;
  orgId: string;
};

export type ResourceEditorMode =
  | { kind: 'new' }
  | { kind: 'edit'; resourceId: string; published: boolean; clientName: string | null };

export function resourceEditorCanSave(draft: { title: string; orgId: string }, saving: boolean): boolean {
  return !saving && draft.title.trim().length > 0 && draft.orgId.length > 0;
}

export function ResourceEditorSheet({
  mode,
  initial,
  clients,
  attachments,
  onClose,
  onSave,
  onSaved,
}: {
  mode: ResourceEditorMode;
  initial: ResourceEditorValue;
  clients: readonly ResourceClientOption[];
  /** Saved files and links (edit) and the writes for them. */
  attachments: { saved: readonly ResourceAttachmentView[]; ops: ResourceAttachmentOps };
  onClose: () => void;
  /**
   * Creates (resourceId null) or updates the resource and resolves to its id,
   * or null when nothing was written (fixture preview). Rejects with the
   * server error; the sheet stays open and keeps the entries.
   */
  onSave: (value: ResourceEditorValue, resourceId: string | null) => Promise<string | null>;
  /** Everything saved. The page closes the sheet and opens the resource. */
  onSaved: (resourceId: string | null) => void;
}) {
  const narrow = useMaxWidth(480);
  const ids = useId();
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState<string | null>(initial.body);
  const [orgId, setOrgId] = useState(initial.orgId || (clients.length === 1 ? clients[0]!.id : ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A new resource whose draft exists but whose files or links still need a retry. */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const files = useRef<ResourceAttachmentsEditorHandle>(null);
  const onBusyChange = useCallback((busy: boolean) => setUploading(busy), []);

  const isNew = mode.kind === 'new' && !createdId;
  const liveId = mode.kind === 'edit' ? mode.resourceId : null;
  const clientName =
    mode.kind === 'edit' ? mode.clientName : clients.find((client) => client.id === orgId)?.name ?? null;
  const published = mode.kind === 'edit' && mode.published;
  const canSave = resourceEditorCanSave({ title, orgId }, saving);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSave) {
      if (!title.trim()) setError('Add a title');
      else if (!orgId) setError('Choose a client');
      return;
    }
    if (files.current?.busy()) {
      setError('Wait for the uploads to finish');
      return;
    }
    setSaving(true);
    setError(null);
    let id: string | null;
    try {
      id = await onSave({ title: title.trim(), body, orgId }, liveId ?? createdId);
    } catch (err) {
      setError(userFacingErrorMessage(err, isNew ? 'Could not save the resource' : 'Could not save your changes'));
      setSaving(false);
      return;
    }
    if (mode.kind === 'new' && id && files.current?.hasWaiting()) {
      setCreatedId(id);
      const ok = await files.current.flush(id);
      if (!ok) {
        setError('The draft is saved, but some files or links did not upload. Retry or remove them, then save again.');
        setSaving(false);
        return;
      }
    }
    onSaved(id ?? createdId);
  };

  const close = () => (createdId ? onSaved(createdId) : onClose());

  const label = isNew ? 'Add resource' : 'Edit resource';
  return (
    <PortalModal
      testId="resource-editor"
      label={label}
      header="default"
      onClose={close}
      locked={saving || uploading}
      narrow={narrow}
      sheet="bottom"
      width={760}
      blueFocus
      footer={
        <div className="flex items-center gap-2" style={{ flexWrap: narrow ? 'wrap' : 'nowrap' }}>
          <span className="ds-mono" style={{ flex: '1 1 auto', fontSize: 12, color: 'var(--muted)', minWidth: 0 }}>
            {uploading
              ? 'Uploading files…'
              : isNew
                ? 'Saves as a draft · Esc to close'
                : published
                  ? 'Changes show to the client on save'
                  : 'Still a draft · Esc to close'}
          </span>
          <OutlineButton onClick={close} disabled={saving || uploading} testId="resource-editor-cancel">
            {createdId ? 'Close' : 'Cancel'}
          </OutlineButton>
          <PrimaryButton
            type="submit"
            form={`${ids}-form`}
            disabled={!canSave}
            loading={saving}
            testId="resource-editor-save"
          >
            {saving ? 'Saving…' : isNew ? 'Save draft' : 'Save changes'}
          </PrimaryButton>
        </div>
      }
    >
      <form
        id={`${ids}-form`}
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-6"
        style={{ padding: narrow ? '0 20px 24px' : '0 24px 24px' }}
      >
        <div className={narrow ? 'flex flex-col gap-4' : 'flex gap-4'}>
          <label className="flex min-w-0 flex-col gap-2" style={{ flex: '1 1 auto' }}>
            <span className="ds-mono" style={LABEL_STYLE}>Title *</span>
            <input
              data-testid="resource-editor-title"
              value={title}
              maxLength={PORTAL_RESOURCE_TITLE_MAX}
              placeholder="Untitled resource"
              required
              aria-invalid={error === 'Add a title' || undefined}
              onChange={(event) => setTitle(event.target.value)}
              style={FIELD_STYLE}
            />
          </label>
          <label className="flex flex-col gap-2" style={{ flex: narrow ? '1 1 auto' : '0 0 180px', minWidth: 0 }}>
            <span className="ds-mono" style={LABEL_STYLE}>Client *</span>
            {mode.kind === 'new' && !createdId ? (
              <select
                data-testid="resource-editor-client"
                value={orgId}
                required
                aria-invalid={error === 'Choose a client' || undefined}
                onChange={(event) => setOrgId(event.target.value)}
                style={FIELD_STYLE}
              >
                <option value="">{clients.length ? 'Choose a client' : 'No clients yet'}</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            ) : (
              <span data-testid="resource-editor-client" style={{ ...FIELD_STYLE, color: 'var(--muted)' }}>
                {clientName ?? 'Client'}
              </span>
            )}
          </label>
        </div>

        <div className="flex flex-col gap-2">
          <span className="ds-mono" style={LABEL_STYLE} id={`${ids}-content`}>Content</span>
          <RichTextEditor
            value={initial.body}
            onChange={setBody}
            label="Content"
            placeholder="Write a description or paste content. Headings, lists and links are kept; anything else is cleaned up on save."
            disabled={saving}
            testId="resource-editor-content"
          />
        </div>

        <div className="flex flex-col gap-2" data-testid="resource-editor-files">
          <span className="ds-mono" style={LABEL_STYLE}>Files &amp; links</span>
          <ResourceAttachmentsEditor
            ref={files}
            resourceId={liveId}
            saved={attachments.saved}
            ops={attachments.ops}
            disabled={saving}
            narrow={narrow}
            onBusyChange={onBusyChange}
          />
        </div>

        <div
          data-testid="resource-editor-visibility"
          className="flex gap-3"
          style={{ border: '1px solid var(--border)', borderRadius: 18, padding: '16px 20px', background: 'var(--surface-2)' }}
        >
          <Icon name={published ? 'Eye' : 'EyeSlash'} color="muted" className="shrink-0" />
          <span className="min-w-0">
            <span className="block" style={{ fontSize: 14, fontWeight: 500, lineHeight: '20px' }}>
              {published ? 'Published · the client can see it' : 'Draft · only staff can see it'}
            </span>
            <span className="ds-mono mt-1 block" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
              {published
                ? `${clientName ?? 'The client'} sees your changes as soon as you save. Saved in the Portal only, never sent to Notion.`
                : `Clients see nothing until you publish it${clientName ? ` to ${clientName}` : ''}. Saved in the Portal only, never sent to Notion.`}
            </span>
          </span>
        </div>

        {error ? (
          <p role="alert" data-testid="resource-editor-error" style={{ fontSize: 13, color: 'var(--danger-text)' }}>
            {error}
          </p>
        ) : null}
      </form>
    </PortalModal>
  );
}

const LABEL_STYLE: CSSProperties = {
  fontSize: 12,
  letterSpacing: '0.04em',
  color: 'var(--muted)',
};

const FIELD_STYLE: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  border: '1px solid var(--border)',
  borderRadius: 12,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  padding: '12px 14px',
  minHeight: 46,
};
