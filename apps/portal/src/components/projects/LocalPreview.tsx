'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import { OutlineButton } from '@/components/ui/primitives';
import { localPreviewHint, type LocalPreviewView } from '@convex/_lib/tileLinks';
import { LOCAL_PREVIEW_NONE_TEXT, localPreviewSetupNeeded, localPreviewUrlFor } from '@convex/_lib/localPreview';
import { fieldStyle } from './milestoneChrome';

/**
 * The Local preview button, its Details button and hint on the milestone tile,
 * and the Local preview panel (docs/design/local-preview.md). Staff only.
 */

export const LOCAL_PREVIEW_DETAILS_LABEL = 'Preview details';
export const LOCAL_PREVIEW_DIMMED_HINT = 'Building and Ready to Ship only';
export const LOCAL_PREVIEW_NOTES = [
  'UI changes show during Building; Convex changes show from Ready to Ship.',
  'For watching the build. Approval stays on the Vercel preview link.',
  'Shared dev uses the production Notion token, so a preview that writes can change the real Warehaus Notion.',
] as const;
export const LOCAL_PREVIEW_ROOM_PREFIX = 'Stopped to make room for';
export const LOCAL_PREVIEW_SETUP_NEEDED = 'Setup needed';

export type LocalPreviewFacts = {
  view: LocalPreviewView;
  /** The runner's Mac. */
  host: string | null;
  port: number | null;
  branch: string | null;
  status: string;
};

/** Mono 11, the hint beside the button. */
const MONO: CSSProperties = {
  fontFamily: 'var(--font-mono), ui-monospace, monospace',
  fontSize: 11,
  lineHeight: '16px',
  letterSpacing: '0.04em',
};

function Dot({ color }: { color: string }) {
  return <span aria-hidden style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 999, background: color, flexShrink: 0 }} />;
}

/** 390 copy below lg, 1440 copy from lg. A narrow board column always shows the 390 copy. */
function Sized({ narrow, phone, wide }: { narrow: boolean; phone: ReactNode; wide: ReactNode }) {
  if (narrow) return <>{phone}</>;
  return (
    <>
      {phone ? <span className="lg:hidden">{phone}</span> : null}
      {wide ? <span className="hidden lg:inline">{wide}</span> : null}
    </>
  );
}

function runnerLink(facts: LocalPreviewFacts): string | null {
  if (facts.port != null) return localPreviewUrlFor(facts.port);
  return facts.view.href;
}

/** `host:port` of a link, for the hint. */
function hostPort(url: string | null): string {
  return url ? localPreviewHint(url) : '';
}

export function LocalPreviewLink({
  facts,
  narrow,
  buttonStyle,
  onDetails,
  onStartAgain,
  startBusy = false,
}: {
  facts: LocalPreviewFacts;
  narrow: boolean;
  /** The tile's link button style. */
  buttonStyle: (dimmed: boolean) => CSSProperties;
  onDetails: () => void;
  onStartAgain?: () => void;
  startBusy?: boolean;
}) {
  const { view, host } = facts;
  const order = narrow ? undefined : 'lg:order-1';
  const label = <Sized narrow={narrow} phone="Preview" wide="Local preview" />;
  const port = facts.port ?? null;
  let button: ReactNode;
  switch (view.mode) {
    case 'live':
    case 'legacy':
    case 'manual':
      button = (
        <a data-testid="milestone-local-preview" data-state={view.mode} className={order} href={view.href ?? undefined} style={buttonStyle(false)}>
          <Dot color="var(--success)" />
          <Icon name="Monitor" />
          {label}
        </a>
      );
      break;
    case 'starting':
      button = (
        <button type="button" disabled data-testid="milestone-local-preview" data-state="starting" className={order} style={{ ...buttonStyle(false), opacity: 0.6, cursor: 'default' }}>
          <Icon name="Refresh" />
          Starting…
        </button>
      );
      break;
    case 'stopped':
      button = (
        <button type="button" disabled data-testid="milestone-local-preview" data-state="stopped" className={order} style={{ ...buttonStyle(false), cursor: 'default' }}>
          <Dot color="var(--faint)" />
          Stopped
        </button>
      );
      break;
    case 'failed':
      button = (
        <button type="button" disabled data-testid="milestone-local-preview" data-state="failed" className={order} style={{ ...buttonStyle(false), color: 'var(--danger-text)', cursor: 'default' }}>
          <Icon name="Warning2" />
          Failed
        </button>
      );
      break;
    default:
      button = (
        <button type="button" disabled data-testid="milestone-local-preview" data-state={view.mode === 'none' ? 'none' : 'dimmed'} className={order} style={{ ...buttonStyle(true), cursor: 'default' }}>
          <Icon name="Monitor" />
          {label}
        </button>
      );
  }
  const startAgain = onStartAgain ? (
    <button
      type="button"
      data-testid="milestone-local-preview-start-again"
      onClick={onStartAgain}
      disabled={startBusy}
      style={{ ...MONO, fontWeight: 500, color: 'var(--accent)', textDecoration: 'underline', background: 'none', border: 0, padding: 0, cursor: startBusy ? 'default' : 'pointer', opacity: startBusy ? 0.6 : 1 }}
    >
      Start again
    </button>
  ) : null;
  const warn = (text: string) => <span style={{ color: 'var(--warning)' }}>{text}</span>;
  let hint: ReactNode = null;
  switch (view.mode) {
    case 'dimmed':
      hint = <Sized narrow={narrow} phone={null} wide={LOCAL_PREVIEW_DIMMED_HINT} />;
      break;
    case 'starting':
      hint = <Sized narrow={narrow} phone={null} wide={`${host ?? 'runner'}${port != null ? ` · port ${port}` : ''}`} />;
      break;
    case 'live': {
      const at = hostPort(view.href);
      hint = <Sized narrow={narrow} phone={at} wide={host ? `${at} · ${host}` : at} />;
      break;
    }
    case 'stopped':
    case 'failed': {
      const reason = view.reason ? (
        <span style={view.mode === 'failed' ? { color: 'var(--danger-text)' } : undefined}>{view.reason}</span>
      ) : null;
      hint = (
        <>
          {reason ? <Sized narrow={narrow} phone={null} wide={reason} /> : null}
          {startAgain}
        </>
      );
      break;
    }
    case 'none':
      // Never Failed: the project has no local preview, or its Runner setup is missing (the setup Ask names what).
      hint = (
        <>
          <span data-testid="milestone-local-preview-none">{LOCAL_PREVIEW_NONE_TEXT}</span>
          {localPreviewSetupNeeded(view.reason) ? (
            <button
              type="button"
              data-testid="milestone-local-preview-setup-needed"
              onClick={onDetails}
              style={{ ...MONO, fontWeight: 500, color: 'var(--fg)', textDecoration: 'underline', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
            >
              {LOCAL_PREVIEW_SETUP_NEEDED}
            </button>
          ) : null}
        </>
      );
      break;
    case 'legacy':
      hint = (
        <Sized
          narrow={narrow}
          phone={warn('update runner')}
          wide={<>{hostPort(view.href)} · {warn('update the runner')}</>}
        />
      );
      break;
    case 'manual':
      hint = <Sized narrow={narrow} phone="set by hand" wide={`${hostPort(view.href)} · set by hand`} />;
      break;
  }
  return (
    <>
      {button}
      <button
        type="button"
        data-testid="milestone-local-preview-details"
        aria-label={LOCAL_PREVIEW_DETAILS_LABEL}
        title={LOCAL_PREVIEW_DETAILS_LABEL}
        className={order}
        onClick={onDetails}
        style={{ ...buttonStyle(false), width: 32, padding: 0, justifyContent: 'center' }}
      >
        <Icon name="InfoCircle" />
      </button>
      {hint ? (
        <span
          data-testid="milestone-preview-hint"
          className={narrow ? 'inline-flex flex-wrap items-center' : 'inline-flex flex-wrap items-center lg:order-2'}
          style={{ ...MONO, gap: 8, color: 'var(--muted)' }}
        >
          {hint}
        </span>
      ) : null}
    </>
  );
}

const KEY: CSSProperties = { ...MONO, color: 'var(--faint)', width: 72, flexShrink: 0 };

function Field({ name, children, faint = false }: { name: string; children: ReactNode; faint?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', minWidth: 0 }}>
      <span style={KEY}>{name}</span>
      <span style={{ ...MONO, fontSize: 12, color: faint ? 'var(--faint)' : 'var(--fg)', overflowWrap: 'anywhere', minWidth: 0 }}>{children}</span>
    </div>
  );
}

function Box({ tone, icon, children }: { tone: 'plain' | 'warning' | 'danger'; icon?: 'InfoCircle' | 'Warning2'; children: ReactNode }) {
  const border = tone === 'danger' ? 'var(--danger)' : tone === 'warning' ? 'var(--warning)' : 'var(--border-2)';
  const color = tone === 'danger' ? 'var(--danger-text)' : 'var(--fg)';
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', border: `1px solid ${border}`, borderRadius: 12, padding: '10px 12px', fontSize: 13, lineHeight: '18px', color }}>
      {icon ? <span style={{ flexShrink: 0, marginTop: 1 }}><Icon name={icon} /></span> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>{children}</div>
    </div>
  );
}

export type LocalPreviewEditor = {
  draft: string;
  error: string | null;
  busy: boolean;
  /** A stored link, so Clear shows. */
  stored: boolean;
  onDraft: (value: string) => void;
  onSave: () => void;
  onClear: () => void;
  onCancel: () => void;
};

const primaryStyle = (disabled: boolean): CSSProperties => ({
  background: 'var(--accent)',
  color: 'var(--accent-fg)',
  border: 0,
  borderRadius: 9,
  padding: '8px 14px',
  fontSize: 14,
  textDecoration: 'none',
  cursor: disabled ? 'default' : 'pointer',
  opacity: disabled ? 0.4 : 1,
  whiteSpace: 'nowrap',
});

export function LocalPreviewPanel({
  facts,
  editing,
  editor,
  onEdit,
  onStartAgain,
  startBusy = false,
  startError = null,
}: {
  facts: LocalPreviewFacts;
  /** Edit link or Set link by hand was pressed. A manual link always shows the editor. */
  editing: boolean;
  editor: LocalPreviewEditor;
  onEdit: () => void;
  onStartAgain?: () => void;
  startBusy?: boolean;
  startError?: string | null;
}) {
  const { view, host, branch } = facts;
  const [copied, setCopied] = useState(false);
  const mode = editing ? 'manual' : view.mode;
  const setupNeeded = localPreviewSetupNeeded(view.reason);
  const mac = host ?? 'the runner’s Mac';
  const runnerUrl = runnerLink(facts);
  const status: { label: string; dot: string; meta: string | null } = (() => {
    switch (mode) {
      case 'starting':
        return { label: 'Starting…', dot: 'var(--info)', meta: host };
      case 'live':
        return { label: 'Live', dot: 'var(--success)', meta: hostPort(view.href) || null };
      case 'stopped':
        return { label: 'Stopped', dot: 'var(--faint)', meta: null };
      case 'failed':
        return { label: 'Failed', dot: 'var(--danger)', meta: null };
      case 'none':
        return { label: 'No local preview', dot: 'var(--faint)', meta: setupNeeded ? LOCAL_PREVIEW_SETUP_NEEDED : 'Setup recipe' };
      case 'legacy':
        return { label: 'Default link', dot: 'var(--warning)', meta: 'Older runner' };
      case 'manual':
        return { label: 'Set by hand', dot: 'var(--success)', meta: 'Staff link' };
      default:
        return { label: 'Not running', dot: 'var(--faint)', meta: facts.status };
    }
  })();
  const runsOn =
    mode === 'dimmed' || (mode === 'none' && !host) ? 'The runner that builds this milestone'
      : mode === 'legacy' ? 'Your Mac'
        : mode === 'manual' ? 'Whichever Mac serves it'
          : host ?? '—';
  const linkValue = mode === 'dimmed' || mode === 'none' ? '—' : mode === 'live' || mode === 'legacy' ? view.href ?? '—' : runnerUrl ?? '—';
  const linkFaint = mode === 'starting' || mode === 'stopped' || mode === 'failed';
  const copy = () => {
    if (!view.command) return;
    void navigator.clipboard?.writeText(view.command).then(() => setCopied(true)).catch(() => undefined);
  };
  let block: ReactNode = null;
  switch (mode) {
    case 'dimmed':
      block = <p style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>The preview starts by itself when a runner claims the first task in Building, and runs through Ready to Ship.</p>;
      break;
    case 'starting':
      block = <p style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>The runner is starting the preview from its own worktree of {branch ?? 'the milestone branch'}. The link opens when it is Live.</p>;
      break;
    case 'live':
      block = <p style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>The link opens only on {mac}. On another Mac, localhost points at that Mac instead.</p>;
      break;
    case 'stopped': {
      const reason = view.reason ?? 'The preview stopped.';
      const room = reason.startsWith(LOCAL_PREVIEW_ROOM_PREFIX);
      block = (
        <Box tone="plain" icon="InfoCircle">
          <span>{`${reason.replace(/\.$/, '')}.`}{room ? ' A runner keeps at most 2 previews running.' : ''}</span>
        </Box>
      );
      break;
    }
    case 'failed':
      block = (
        <Box tone="danger" icon="Warning2">
          <span>{`${(view.reason ?? 'The preview failed to start').replace(/\.$/, '')}.`} The runner log on {mac} has the details.</span>
        </Box>
      );
      break;
    case 'none':
      block = (
        <Box tone="plain" icon="InfoCircle">
          {setupNeeded ? (
            <>
              <span>{`${LOCAL_PREVIEW_NONE_TEXT} yet. ${(view.reason ?? 'The Runner setup is missing').replace(/\.$/, '')}.`}</span>
              <span style={{ color: 'var(--muted)' }}>The setup Ask on {mac} names the file and the keys to fill in. The build goes on, and the preview starts by itself once the file is filled in, with no rerun.</span>
            </>
          ) : (
            <span>{`${LOCAL_PREVIEW_NONE_TEXT}. Its Setup recipe (.warehaus/runner.json) turns the preview off.`}</span>
          )}
        </Box>
      );
      break;
    case 'legacy':
      block = (
        <Box tone="warning">
          <span>Update the runner to start the preview by itself.</span>
          {view.command ? (
            <>
              <span>Until then, run this on your Mac, then open the link:</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 9, padding: '6px 6px 6px 10px' }}>
                <code data-testid="local-preview-command" style={{ ...MONO, fontSize: 12, flex: 1, minWidth: 0, overflowWrap: 'anywhere', color: 'var(--fg)' }}>{view.command}</code>
                <button type="button" data-testid="local-preview-copy" onClick={copy} style={{ background: 'none', border: 0, color: 'var(--accent)', fontSize: 13, cursor: 'pointer', padding: '2px 6px' }}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </>
          ) : null}
        </Box>
      );
      break;
    case 'manual':
      block = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            data-testid="milestone-tile-link-input"
            aria-label="Local preview link"
            value={editor.draft}
            onChange={(event) => editor.onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') editor.onSave();
            }}
            placeholder="http://localhost:3200"
            style={{ ...fieldStyle, width: '100%', borderColor: 'var(--accent)' }}
            disabled={editor.busy}
          />
          <p style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
            A link staff typed by hand. The runner never overwrites it. Clear it to go back to the runner’s link.
          </p>
          {editor.error ? (
            <p role="alert" data-testid="milestone-tile-link-error" style={{ margin: 0, color: 'var(--danger-text)', fontSize: 13, lineHeight: '18px' }}>
              {editor.error}
            </p>
          ) : null}
        </div>
      );
      break;
  }
  const editLink = (
    <button type="button" data-testid="local-preview-edit" onClick={onEdit} style={{ background: 'none', border: 0, color: 'var(--fg)', fontSize: 14, cursor: 'pointer', padding: '8px 10px' }}>
      Edit link
    </button>
  );
  let actions: ReactNode;
  switch (mode) {
    case 'none':
      actions = (
        <button type="button" data-testid="local-preview-set" onClick={onEdit} style={{ background: 'none', border: 0, color: 'var(--fg)', fontSize: 14, cursor: 'pointer', padding: '8px 10px' }}>
          Set link by hand
        </button>
      );
      break;
    case 'dimmed':
      actions = <OutlineButton nowrap onClick={onEdit} testId="local-preview-set">Set link by hand</OutlineButton>;
      break;
    case 'starting':
      actions = (
        <>
          {editLink}
          <button type="button" disabled style={primaryStyle(true)}>Open preview</button>
        </>
      );
      break;
    case 'live':
    case 'legacy':
      actions = (
        <>
          {editLink}
          <a data-testid="local-preview-open" href={view.href ?? undefined} style={primaryStyle(false)}>Open preview</a>
        </>
      );
      break;
    case 'stopped':
    case 'failed':
      actions = (
        <>
          {editLink}
          {onStartAgain ? (
            <button type="button" data-testid="local-preview-start-again" onClick={onStartAgain} disabled={startBusy} style={primaryStyle(startBusy)}>
              Start again
            </button>
          ) : null}
        </>
      );
      break;
    case 'manual':
      actions = (
        <>
          {editor.stored ? (
            <button type="button" data-testid="local-preview-clear" onClick={editor.onClear} disabled={editor.busy} style={{ background: 'none', border: 0, color: 'var(--fg)', fontSize: 14, cursor: 'pointer', padding: '8px 10px', marginRight: 'auto' }}>
              Clear
            </button>
          ) : null}
          <OutlineButton nowrap onClick={editor.onCancel}>Cancel</OutlineButton>
          <button type="button" data-testid="local-preview-save" onClick={editor.onSave} disabled={editor.busy} style={primaryStyle(editor.busy)}>
            Save
          </button>
        </>
      );
      break;
  }
  const notes: { icon: 'InfoCircle' | 'Eye' | 'Warning2'; text: string; warn?: boolean }[] = [
    { icon: 'InfoCircle', text: LOCAL_PREVIEW_NOTES[0] },
    { icon: 'Eye', text: LOCAL_PREVIEW_NOTES[1] },
    { icon: 'Warning2', text: LOCAL_PREVIEW_NOTES[2], warn: true },
  ];
  return (
    <div data-testid="local-preview-panel" data-state={mode} style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '8px 24px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Dot color={status.dot} />
        <span data-testid="local-preview-status" style={{ fontFamily: 'var(--font-geist), var(--font-body)', fontWeight: 500, fontSize: 14, lineHeight: '21px' }}>{status.label}</span>
        {status.meta ? <span style={{ ...MONO, color: 'var(--muted)', marginLeft: 'auto' }}>{status.meta}</span> : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {mode === 'manual' || mode === 'none' ? null : <Field name="LINK" faint={linkFaint}>{linkValue}</Field>}
        {mode === 'none' && !setupNeeded ? <Field name="RECIPE">.warehaus/runner.json · no preview</Field> : null}
        <Field name="RUNS ON">{runsOn}</Field>
        <Field name="BRANCH">{branch ?? '—'}</Field>
      </div>
      {block}
      {mode === 'none' ? null : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--surface-2)', borderRadius: 12, padding: '10px 12px' }}>
          {notes.map((note) => (
            <div key={note.icon} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, lineHeight: '18px', color: 'var(--muted)' }}>
              <span style={{ flexShrink: 0, marginTop: 1, color: note.warn ? 'var(--warning)' : undefined }}><Icon name={note.icon} /></span>
              <span>{note.text}</span>
            </div>
          ))}
        </div>
      )}
      {startError ? (
        <p role="alert" data-testid="local-preview-start-error" style={{ margin: 0, color: 'var(--danger-text)', fontSize: 13, lineHeight: '18px' }}>{startError}</p>
      ) : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{actions}</div>
    </div>
  );
}
