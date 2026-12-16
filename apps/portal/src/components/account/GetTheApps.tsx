'use client';

import { useEffect, useState } from 'react';
import { api } from '@convex/_generated/api';
import type { RunnerAppReleaseView } from '@convex/_lib/runnerApp';
import { ACCOUNT_CARD_CSS } from '@/components/account/accountCardCss';
import { TeamStateNotice } from '@/components/account/teamStates';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { MAC_APP_DOWNLOAD_PATH } from '@/lib/data/appDownloads';

/** The card reads only these two fields. The file always comes from MAC_APP_DOWNLOAD_PATH. */
export type MacAppRelease = Pick<RunnerAppReleaseView, 'version' | 'publishedAt'>;

/** Undefined while loading, null before the first release. */
export type MacAppCardRelease = MacAppRelease | null | undefined;

export const APPS_PREVIEW_STATES = ['live', 'no-release', 'loading'] as const;
export type AppsPreviewState = (typeof APPS_PREVIEW_STATES)[number];

/** `?apps=` on a fixture preview. Anything else reads as live, the state on the frames. */
export function appsPreviewState(value: string | null | undefined): AppsPreviewState {
  return APPS_PREVIEW_STATES.find((state) => state === value) ?? 'live';
}

/** The sample values on the Figma frames. */
const FIXTURE_RELEASE: MacAppRelease = { version: '1.4', publishedAt: Date.UTC(2026, 11, 8, 17) };

export function appsPreviewRelease(state: AppsPreviewState): MacAppCardRelease {
  if (state === 'loading') return undefined;
  return state === 'no-release' ? null : FIXTURE_RELEASE;
}

/** "Version 1.4 · Released Dec 8, 2026", on the New York calendar day. */
export function macReleaseLine(release: MacAppRelease): string {
  const day = new Date(release.publishedAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  });
  return `Version ${release.version} · Released ${day}`;
}

/** Figma Organism/MacAppCard (1502:59665). Local to this card; the base is `.account-card`. */
const MAC_APP_CARD_CSS = `
.mac-app-card { position: relative; padding: 24px; border-radius: 28px; }
.mac-app-card-row { display: flex; flex-direction: column; gap: 24px; }
.mac-app-card-title { font-family: var(--font-display); font-size: 18px; line-height: 26px; font-weight: 700; margin: 0; }
.mac-app-card-bracket { position: absolute; width: 11px; height: 11px; box-sizing: border-box; pointer-events: none; }
.mac-app-download {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 12px 16px;
  border: 0;
  border-radius: 9px;
  background: var(--accent);
  color: var(--accent-fg);
  font-family: var(--font-body);
  font-size: 14px;
  font-weight: 500;
  line-height: 18px;
  text-decoration: none;
}
/* Beats the .ds-scope link rule (color: inherit), which would hide the label on the accent fill. */
.ds-scope a.mac-app-download { color: var(--accent-fg); }
.mac-app-download:disabled { opacity: 0.55; cursor: not-allowed; }
@media (min-width: 768px) {
  .mac-app-card { padding: 48px; border-radius: 36px; }
  .mac-app-card-row { flex-direction: row; align-items: center; justify-content: space-between; }
  .mac-app-card-title { font-size: 22px; }
}
`;

const BRACKET = '1px solid var(--border-2)';

function SkeletonLine({ width, height }: { width: number; height: number }) {
  return (
    <span
      aria-hidden
      className="block animate-pulse"
      style={{ width, maxWidth: '100%', height, borderRadius: 9, background: 'var(--surface-2)' }}
    />
  );
}

export function MacAppCard({ release }: { release: MacAppCardRelease }) {
  const state = release === undefined ? 'loading' : release ? 'live' : 'no-release';
  return (
    <section className="account-card mac-app-card" data-testid="mac-app-card" data-state={state} aria-busy={state === 'loading' || undefined}>
      <span aria-hidden className="mac-app-card-bracket" style={{ top: 12, left: 12, borderTop: BRACKET, borderLeft: BRACKET }} />
      <span aria-hidden className="mac-app-card-bracket" style={{ bottom: 12, right: 12, borderBottom: BRACKET, borderRight: BRACKET }} />
      {release === undefined ? (
        <div className="mac-app-card-row" role="status" data-testid="mac-app-loading">
          <span className="sr-only">Loading the latest release</span>
          <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 8 }}>
            <SkeletonLine width={96} height={26} />
            <SkeletonLine width={240} height={20} />
            <SkeletonLine width={200} height={19} />
          </div>
          <SkeletonLine width={98} height={42} />
        </div>
      ) : (
        <div className="mac-app-card-row">
          <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 8 }}>
            <h2 className="mac-app-card-title">Mac app</h2>
            <p
              data-testid="mac-app-release"
              style={{ margin: 0, fontSize: 15, lineHeight: '20px', color: release ? 'var(--fg)' : 'var(--muted)' }}
            >
              {release ? macReleaseLine(release) : 'No release yet'}
            </p>
            <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', color: 'var(--muted)' }}>Apple silicon, macOS 14 or later</p>
          </div>
          {release ? (
            <a data-testid="mac-app-download" href={MAC_APP_DOWNLOAD_PATH} className="account-sign-out mac-app-download">
              Download
            </a>
          ) : (
            <button type="button" data-testid="mac-app-download" disabled className="account-sign-out mac-app-download">
              Download
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function GetTheAppsView({ release, failed = false }: { release: MacAppCardRelease; failed?: boolean }) {
  return (
    <div className="account-profile flex h-full min-h-0 flex-col overflow-y-auto" data-testid="get-the-apps" data-page-scroll="">
      <style>{ACCOUNT_CARD_CSS + MAC_APP_CARD_CSS}</style>
      {failed ? (
        // A failed read is not "No release yet".
        <TeamStateNotice testId="mac-app-error" title="We couldn't load the latest release" body="Try again in a moment." />
      ) : (
        <MacAppCard release={release} />
      )}
    </div>
  );
}

/**
 * Account > Get the apps, staff only. Spec: docs/design/get-the-apps.md.
 * The query is reactive, so the card turns live when the first release is recorded.
 */
export function GetTheApps({ live, preview, hostSlug }: { live: boolean; preview: boolean; hostSlug?: string }) {
  const latest = useSafeQuery<MacAppRelease | null>(api.runnerApp.latestDownload, live && !preview ? { hostSlug } : 'skip');
  const [previewState, setPreviewState] = useState<AppsPreviewState>('live');
  useEffect(() => {
    if (preview) setPreviewState(appsPreviewState(new URLSearchParams(window.location.search).get('apps')));
  }, [preview]);

  if (preview) return <GetTheAppsView release={appsPreviewRelease(previewState)} />;
  return <GetTheAppsView release={latest.data} failed={!live || latest.error != null} />;
}
