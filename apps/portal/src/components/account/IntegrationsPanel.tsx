'use client';

import { useState, type MouseEvent } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import { ACCOUNT_CARD_CSS } from '@/components/account/accountCardCss';
import { Icon } from '@/components/ui/Icon';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useShell } from '@/lib/shell';
import { postToShell } from '@/lib/shell/attentionSync';

/** Where "Get Mogbot" points (Figma Molecule/IntegrationRow 1530:18946). */
export const MOGBOT_GET_URL = 'https://github.com/native-io-team/mogbot';

/** Copy from Figma Organism/Integrations (1530:106644), character for character. */
export const INTEGRATIONS_COPY = {
  title: 'Integrations',
  body: 'Apps you open from the Portal. Each one is yours alone and follows you to every computer and phone.',
  staffOnly: 'Staff only',
  mogbot: 'Mogbot',
  mogbotBody: 'Open a milestone’s branch in Mogbot from its tile and its Overview. Only you see the button.',
  installNote: 'Mogbot must be installed on this device.',
  getMogbot: 'Get Mogbot ↗',
  added: 'ADDED',
  add: 'Add',
  remove: 'Remove',
} as const;

/** Local to this card; the base is `.account-card`. 390 first, 1440 from 768 up. */
const INTEGRATIONS_CSS = `
.integrations-card { position: relative; padding: 24px; border-radius: 28px; }
.integrations-title { font-family: var(--font-body); font-size: 18px; line-height: 26px; font-weight: 600; margin: 0; }
.integrations-bracket { position: absolute; width: 11px; height: 11px; box-sizing: border-box; pointer-events: none; }
.integration-row { display: flex; flex-direction: column; align-items: flex-start; gap: 16px; padding: 20px 0; border-top: 1px solid var(--border); }
.integration-main { display: flex; gap: 16px; align-items: flex-start; width: 100%; min-width: 0; }
.integration-note { display: flex; flex-wrap: wrap; gap: 4px 8px; font-family: var(--font-mono); font-size: 11px; }
.integration-button {
  box-sizing: border-box;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 12px 16px;
  background: transparent;
  color: var(--fg);
  border: 1px solid var(--border-2);
  border-radius: 9px;
  font-family: var(--font-body);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.integration-button:disabled { opacity: 0.55; cursor: not-allowed; }
.integration-button:focus-visible,
.integration-link:focus-visible { outline: 2px solid var(--fg); outline-offset: 3px; }
.ds-scope a.integration-link, .integration-link { color: var(--fg); text-decoration: underline; }
@media (min-width: 768px) {
  .integrations-card { padding: 48px; border-radius: 36px; }
  .integrations-title { font-family: var(--font-display); font-size: 22px; font-weight: 700; }
  .integration-row { flex-direction: row; align-items: center; gap: 24px; }
  .integration-main { flex: 1 1 0; width: auto; }
  .integration-button { width: auto; }
}
`;

const BRACKET = '1px solid var(--border-2)';

/**
 * Staff-only Integrations section on the Account page (Figma A10, 1532:68514).
 * Mogbot is the first row: Add or Remove flips `integrationPrefs.mogbot` for the
 * signed-in staff member only. No secret is stored, and the Portal does not
 * check whether Mogbot is installed. Clients get nothing rendered.
 */
export function IntegrationsPanel({
  staff,
  live,
  hostSlug,
}: {
  staff: boolean;
  /** Signed-in Convex session. Fixture preview keeps the switch in memory. */
  live: boolean;
  hostSlug?: string;
}) {
  if (!staff) return null;
  return <StaffIntegrations live={live} hostSlug={hostSlug} />;
}

function StaffIntegrations({ live, hostSlug }: { live: boolean; hostSlug?: string }) {
  const remote = useSafeQuery<{ mogbot: boolean }>(api.integrationPrefs.mine, live ? { hostSlug } : 'skip');
  const setMogbot = useMutation(api.integrationPrefs.setMogbot);
  const [local, setLocal] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const connected = local ?? remote.data?.mogbot ?? false;
  const loading = live && remote.loading && remote.data === undefined && local === null;

  const toggle = async () => {
    const next = !connected;
    setSaving(true);
    setError(false);
    try {
      if (live) {
        const saved = await setMogbot({ connected: next, hostSlug });
        setLocal(saved.mogbot);
      } else {
        setLocal(next);
      }
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <IntegrationsView
      mogbot={connected}
      busy={saving || loading}
      error={error ? 'Could not save. Try again.' : remote.error && live ? 'We could not load your integrations. Try again.' : null}
      onToggleMogbot={() => void toggle()}
    />
  );
}

/** The card itself, pure over its props so tests render it without Convex. */
export function IntegrationsView({
  mogbot,
  busy = false,
  error = null,
  onToggleMogbot,
}: {
  mogbot: boolean;
  busy?: boolean;
  error?: string | null;
  onToggleMogbot?: () => void;
}) {
  const shell = useShell();
  const openGetMogbot = (event: MouseEvent<HTMLAnchorElement>) => {
    // Inside the Mac app the shell opens the link in the browser; on the web it is a normal link.
    if (shell.can.openExternal && postToShell(window, { type: 'openExternal', url: MOGBOT_GET_URL })) {
      event.preventDefault();
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="account-integrations" data-page-scroll="">
      <style>{ACCOUNT_CARD_CSS + INTEGRATIONS_CSS}</style>
      <section className="account-card integrations-card" aria-labelledby="account-integrations-title">
        <span aria-hidden className="integrations-bracket" style={{ top: 12, left: 12, borderTop: BRACKET, borderLeft: BRACKET }} />
        <span aria-hidden className="integrations-bracket" style={{ bottom: 12, right: 12, borderBottom: BRACKET, borderRight: BRACKET }} />
        <header className="flex flex-col" style={{ gap: 8 }}>
          <h2 id="account-integrations-title" className="integrations-title">
            {INTEGRATIONS_COPY.title}
          </h2>
          <p style={{ margin: 0, fontSize: 15, lineHeight: '20px', color: 'var(--fg)' }}>{INTEGRATIONS_COPY.body}</p>
          <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>{INTEGRATIONS_COPY.staffOnly}</p>
        </header>
        <div className="flex flex-col">
          <div className="integration-row" data-testid="integration-row-mogbot" data-state={mogbot ? 'added' : 'not-added'}>
            <div className="integration-main">
              <span
                aria-hidden
                className="flex shrink-0 items-center justify-center"
                style={{ width: 36, height: 36, borderRadius: 9, background: 'var(--surface-2)' }}
              >
                <Icon name="Code" color="muted" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 6 }}>
                <div className="flex items-center" style={{ gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--fg)' }}>{INTEGRATIONS_COPY.mogbot}</h3>
                  {mogbot ? (
                    <span
                      data-testid="integration-mogbot-added"
                      style={{
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'var(--surface-2)',
                        color: 'var(--muted)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 10,
                      }}
                    >
                      {INTEGRATIONS_COPY.added}
                    </span>
                  ) : null}
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{INTEGRATIONS_COPY.mogbotBody}</p>
                <p className="integration-note" style={{ margin: 0 }}>
                  <span style={{ color: 'var(--muted)' }}>{INTEGRATIONS_COPY.installNote}</span>
                  <a
                    className="integration-link"
                    data-testid="integration-get-mogbot"
                    href={MOGBOT_GET_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={openGetMogbot}
                  >
                    {INTEGRATIONS_COPY.getMogbot}
                  </a>
                </p>
              </div>
            </div>
            <button
              type="button"
              className="integration-button"
              data-testid="integration-mogbot-toggle"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={onToggleMogbot}
            >
              {mogbot ? INTEGRATIONS_COPY.remove : INTEGRATIONS_COPY.add}
            </button>
          </div>
        </div>
        {error ? (
          <p role="alert" data-testid="integrations-error" style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--danger-text)' }}>
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
