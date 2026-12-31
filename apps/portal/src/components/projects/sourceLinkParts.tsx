'use client';

import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import type { FileSlot, SourceLinkInput } from '@convex/_lib/sourceLinks';

/** Shared by the Figma files and Other links panels on Project details. */
export type SourceLinkHandlers = {
  /** With a slot, the link is a Figma file of that kind. */
  onAdd: (input: SourceLinkInput, slot?: FileSlot) => Promise<void>;
  onUpdate: (id: string, input: SourceLinkInput) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onReorder: (ids: string[]) => Promise<void>;
  /** Puts a Figma link in a slot. */
  onSetSlot: (id: string, slot: FileSlot) => Promise<void>;
};

export const SOURCE_LINK_SAVE_ERROR = 'Couldn’t save the link. Nothing changed.';
export const SOURCE_LINK_REMOVE_ERROR = 'Couldn’t remove the link. Nothing changed.';

export const eyebrow: CSSProperties = { margin: 0, fontSize: 11, lineHeight: '17px', fontWeight: 400, color: 'var(--muted)' };
export const muted13: CSSProperties = { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--muted)' };
export const meta12: CSSProperties = { ...muted13, fontSize: 12, lineHeight: '18px' };
export const errorText: CSSProperties = { ...muted13, color: 'var(--danger-text)' };
export const cardStyle: CSSProperties = { border: '1px solid var(--border-2)', borderRadius: 8, padding: 16 };
export const focusRing =
  'focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2';

const inputStyle = (invalid: boolean): CSSProperties => ({
  width: '100%',
  border: `1px solid var(${invalid ? '--danger' : '--border'})`,
  borderRadius: 10,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  padding: '10px 12px',
  fontSize: 14,
  lineHeight: '21px',
});

/** The panel both sections draw: a label, a count and the rows. */
export function LinksPanel({
  testId,
  label,
  count,
  readOnly,
  children,
}: {
  testId: string;
  label: string;
  count: string | null;
  readOnly: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      data-readonly={readOnly ? 'true' : undefined}
      className="flex flex-col gap-4"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--panel-radius, 12px)', padding: 20 }}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="ds-mono" style={eyebrow}>
          {label}
        </h2>
        {count ? (
          <p data-testid={`${testId}-count`} style={{ ...meta12, whiteSpace: 'nowrap' }}>
            {count}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function LinkName({ url, name }: { url: string; name: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      data-testid="source-link-name"
      className={focusRing}
      style={{ color: 'var(--fg)', fontSize: 14, lineHeight: '21px', fontWeight: 500, overflowWrap: 'anywhere' }}
    >
      {name}
    </a>
  );
}

export function TextField({
  label,
  testId,
  value,
  error,
  onChange,
  type = 'text',
  mono = false,
  placeholder,
  maxLength,
  autoFocus = false,
  disabled,
}: {
  label: ReactNode;
  testId: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  type?: 'text' | 'url';
  mono?: boolean;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  disabled: boolean;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span style={muted13}>{label}</span>
      <input
        autoFocus={autoFocus}
        data-testid={testId}
        type={type}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        spellCheck={type === 'url' ? false : undefined}
        autoCapitalize={type === 'url' ? 'none' : undefined}
        autoCorrect={type === 'url' ? 'off' : undefined}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${testId}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={`${mono ? 'ds-mono ' : ''}${focusRing}`}
        style={inputStyle(Boolean(error))}
      />
      {error ? (
        <span id={`${testId}-error`} role="alert" style={errorText}>
          {error}
        </span>
      ) : null}
    </label>
  );
}

/** A dialog with a form: centered at 1440, a bottom sheet at 390. `onSubmit` returns false when a field is wrong. */
export function LinkFormDialog({
  testId,
  title,
  subtitle,
  submitLabel,
  narrow,
  onClose,
  onSubmit,
  children,
}: {
  testId: string;
  title: string;
  subtitle?: string;
  submitLabel: string;
  narrow: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void> | false;
  children: (busy: boolean) => ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const saving = onSubmit();
    if (saving === false) return;
    setBusy(true);
    setError(null);
    try {
      await saving;
      onClose();
    } catch (err) {
      setError(userFacingErrorMessage(err, SOURCE_LINK_SAVE_ERROR));
      setBusy(false);
    }
  };
  return (
    <PortalModal
      testId={testId}
      label={title}
      header="compact"
      width={520}
      narrow={narrow}
      sheet={narrow ? 'bottom' : 'center'}
      sheetClearance={narrow ? '67px' : undefined}
      blueFocus
      locked={busy}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4" style={{ padding: narrow ? '0 16px 24px' : '0 24px 24px' }}>
        {subtitle ? <p style={muted13}>{subtitle}</p> : null}
        {children(busy)}
        {error ? (
          <p role="alert" data-testid="source-link-save-error" style={errorText}>
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <OutlineButton testId="source-link-cancel" disabled={busy} onClick={onClose}>
            Cancel
          </OutlineButton>
          <PrimaryButton type="submit" loading={busy} testId="source-link-save">
            {submitLabel}
          </PrimaryButton>
        </div>
      </form>
    </PortalModal>
  );
}

/** Asks before a file or link is removed. */
export function RemoveLinkDialog({
  title,
  body,
  name,
  confirmLabel,
  narrow,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  name: string;
  confirmLabel: string;
  narrow: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(userFacingErrorMessage(err, SOURCE_LINK_REMOVE_ERROR));
      setBusy(false);
    }
  };
  return (
    <PortalModal
      testId="remove-source-link-dialog"
      label={title}
      header="compact"
      showIcon
      headerIcon={<Icon name="Warning2" size="lg" />}
      width={520}
      narrow={narrow}
      sheet={narrow ? 'bottom' : 'center'}
      sheetClearance={narrow ? '67px' : undefined}
      focusCancel
      blueFocus
      locked={busy}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="flex flex-col gap-4" style={{ padding: '0 24px 24px' }}>
        <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)', overflowWrap: 'anywhere' }}>{name}</p>
        <p
          role={error ? 'alert' : undefined}
          style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: error ? 'var(--danger-text)' : 'var(--muted)' }}
        >
          {error ?? body}
        </p>
        <div className="flex justify-start gap-2">
          <OutlineButton testId="remove-source-link-cancel" disabled={busy} onClick={onClose}>
            Cancel
          </OutlineButton>
          <button
            type="button"
            data-testid="remove-source-link-confirm"
            disabled={busy}
            onClick={() => void confirm()}
            className={focusRing}
            style={{
              background: 'transparent',
              color: 'var(--danger)',
              border: '1px solid var(--danger)',
              borderRadius: 9,
              fontSize: 14,
              fontWeight: 500,
              lineHeight: '21px',
              padding: '12px 16px',
              cursor: busy ? 'progress' : 'pointer',
              opacity: busy ? 0.7 : 1,
            }}
          >
            {busy ? 'Removing…' : confirmLabel}
          </button>
        </div>
      </div>
    </PortalModal>
  );
}
