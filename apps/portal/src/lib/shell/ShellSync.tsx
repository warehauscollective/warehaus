'use client';

import { api } from '@convex/_generated/api';
import { useEffect } from 'react';
import { useFixturePreview } from '@/components/providers/FixturePreviewProvider';
import { usePortalData } from '@/hooks/usePortalData';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { isConvexConfigured } from '@/lib/convex/client';
import { useShell, useShellPosterSlot } from './ShellProvider';
import { attentionAdapterFor, postToShell, type AttentionFeedView } from './attentionSync';
import { pageActivity, webUpdateMessage } from './shellState';

/** The commit this build came from; empty on preview and local builds. */
const BUILD_SHA = process.env.NEXT_PUBLIC_PORTAL_BUILD_SHA ?? '';
/** While an update waits, the page reports again at least this often. */
const WEB_UPDATE_REPORT_MS = 30_000;

/**
 * The shell sync module (ADR-0006, decision 6). Mounted once in PortalShell.
 * One subscription to the Convex attention feed, shown through the adapter for
 * this shell: the Mac app gets an `attention` message, a browser gets the
 * count in the tab title. Renders nothing.
 *
 * Staff only, like the feed. The hello is sent again when notification
 * permission changes, so the feed is sent again too; the app does not notify
 * twice for an alert it has seen.
 *
 * Inside the Mac app it also watches the commit production web runs. When
 * that is not the commit this page was built from, it sends `webUpdateReady`
 * with whether someone is typing or has a modal open, and again whenever focus
 * moves, the window gains or loses focus, and every 30 seconds, so the shell
 * reloads only when nothing would be lost.
 */
export function ShellSync() {
  const shell = useShell();
  const setPoster = useShellPosterSlot();
  const { data } = usePortalData();
  const fixtures = useFixturePreview();
  const staff = data.tenant.mode === 'team';
  const enabled = isConvexConfigured() && staff && !fixtures && data.tenant.ok;
  const feed = useSafeQuery<AttentionFeedView>(api.attention.feed, enabled ? {} : 'skip').data;
  const watchWeb = enabled && shell.isMacApp && BUILD_SHA !== '';
  const deployedSha = useSafeQuery<{ sha: string } | null>(api.deploys.webCommit, watchWeb ? {} : 'skip').data?.sha ?? null;

  // useShell().openExternal posts through here: this module is the only one that touches postToShell.
  useEffect(() => {
    setPoster((message) => postToShell(window, message));
    return () => setPoster(null);
  }, [setPoster]);

  useEffect(() => {
    if (!feed) return;
    const adapter = attentionAdapterFor(shell, {
      doc: document,
      post: (message) => postToShell(window, message),
    });
    if (!adapter) return;
    adapter.show(feed);
    return adapter.clear;
  }, [feed, shell]);

  useEffect(() => {
    const report = () => {
      const message = webUpdateMessage(shell, BUILD_SHA, deployedSha, pageActivity(document));
      if (message) postToShell(window, message);
      return message != null;
    };
    if (!report()) return;
    // focusout fires before focus lands on the next element; read it a turn later.
    const later = () => window.setTimeout(report, 0);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    window.addEventListener('focus', report);
    window.addEventListener('blur', report);
    const timer = window.setInterval(report, WEB_UPDATE_REPORT_MS);
    return () => {
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
      window.removeEventListener('focus', report);
      window.removeEventListener('blur', report);
      window.clearInterval(timer);
    };
  }, [deployedSha, shell]);

  return null;
}
