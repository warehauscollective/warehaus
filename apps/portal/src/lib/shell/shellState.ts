import { SHELL_HANDLER_NAME, decodePageMessage, decodeShellMessage, type OpenExternal, type WebUpdateReady } from '@warehaus/native-bridge';
import { portalLinkHref } from '../nav/portalLink';

/**
 * Which shell the Portal runs in, and what that shell can do (ADR-0006).
 * Pages read this through useShell(); they never import the native bridge or
 * read the user agent. Pure, so it is tested without a browser.
 */
export type ShellKind = 'web' | 'mac';

export type ShellState = {
  kind: ShellKind;
  isMacApp: boolean;
  /** What the shell said it can do in its hello. All false until then. */
  /** `runnerControl`: the app takes Update now and Restart runner from a staff page. */
  can: { badge: boolean; notify: boolean; openExternal: boolean; runnerControl: boolean };
  /** The Mac app version from its hello, or null on the web and before hello. */
  appVersion: string | null;
  /** The runner this Mac app supervises, from its hello. Null on the web, before hello, or with no runner set up. */
  runnerId: string | null;
};

const NONE = Object.freeze({ badge: false, notify: false, openExternal: false, runnerControl: false });

export const WEB_SHELL: ShellState = Object.freeze({ kind: 'web', isMacApp: false, can: NONE, appVersion: null, runnerId: null });

/** Inside the Mac app before its hello arrives: the window CSS applies, nothing else is promised. */
export const MAC_SHELL_WAITING: ShellState = Object.freeze({ kind: 'mac', isMacApp: true, can: NONE, appVersion: null, runnerId: null });

/** The `data-shell` value the head boot script set on <html>. Anything else is the web. */
export function shellKindFromAttribute(value: string | null | undefined): ShellKind {
  return value === 'mac' ? 'mac' : 'web';
}

type WebkitWindow = { webkit?: { messageHandlers?: Record<string, unknown> } };

/** The Mac app adds a WKWebView message handler named `warehaus`. A browser has none. */
export function hasMacHandler(win: unknown): boolean {
  const handlers = (win as WebkitWindow | null | undefined)?.webkit?.messageHandlers;
  return typeof handlers === 'object' && handlers !== null && handlers[SHELL_HANDLER_NAME] != null;
}

/**
 * The state after a message from the shell. Only a valid `shell.hello` changes
 * it; a hello on the web is ignored, so a page script cannot pose as the app.
 */
export function shellAfterMessage(current: ShellState, value: unknown): ShellState {
  if (current.kind !== 'mac') return current;
  const decoded = decodeShellMessage(value);
  if (!decoded.ok || decoded.message.type !== 'shell.hello') return current;
  const { appVersion, capabilities, runnerId } = decoded.message;
  return {
    kind: 'mac',
    isMacApp: true,
    appVersion,
    runnerId: runnerId ?? null,
    can: {
      badge: capabilities.includes('badge'),
      notify: capabilities.includes('notify'),
      openExternal: capabilities.includes('openExternal'),
      runnerControl: capabilities.includes('runnerControl'),
    },
  };
}

/**
 * Where a `navigate` from the shell sends the page, or null. Only the Mac
 * shell navigates; the link is resolved by `portalLinkHref`, so a link the
 * Portal does not know leaves the page where it is.
 */
export function shellNavigateHref(current: ShellState, value: unknown): string | null {
  if (current.kind !== 'mac') return null;
  const decoded = decodeShellMessage(value);
  if (!decoded.ok || decoded.message.type !== 'navigate') return null;
  return portalLinkHref(decoded.message.url);
}

/** Whether reloading now would lose something: text being typed, or an open modal. */
export type PageActivity = { typing: boolean; modalOpen: boolean };

/** Inputs that take no typing; focus on one does not hold a reload back. */
const NOT_TYPED = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
/** PortalModal marks an open modal `aria-modal="true"`; a native <dialog> is open with `open`. */
export const MODAL_SELECTOR = '[aria-modal="true"], dialog[open]';

type FocusTarget = { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined;
type ActivityDocument = { activeElement: unknown; querySelector: (selector: string) => unknown };

/** What the page is doing now, read from the DOM. Pure over the document it is given. */
export function pageActivity(doc: ActivityDocument): PageActivity {
  const el = doc.activeElement as FocusTarget;
  const tag = el?.tagName?.toLowerCase();
  const typing =
    tag === 'textarea' ||
    (tag === 'input' && !NOT_TYPED.has((el?.type ?? 'text').toLowerCase())) ||
    el?.isContentEditable === true;
  return { typing, modalOpen: doc.querySelector(MODAL_SELECTOR) != null };
}

/**
 * The `webUpdateReady` to send the shell, or null. Only inside the Mac app,
 * and only when production runs another commit than this page was built from
 * (a build with no commit, a preview or local one, never asks). The bridge's
 * own decoder checks it, so the page never posts what the shell drops.
 */
export function webUpdateMessage(
  shell: ShellState,
  buildSha: string | null | undefined,
  deployedSha: string | null | undefined,
  activity: PageActivity,
): WebUpdateReady | null {
  if (!shell.isMacApp) return null;
  const build = buildSha?.trim().toLowerCase();
  const deployed = deployedSha?.trim().toLowerCase();
  if (!build || !deployed || build === deployed) return null;
  const decoded = decodePageMessage({ type: 'webUpdateReady', commit: deployed, ...activity });
  return decoded.ok && decoded.message.type === 'webUpdateReady' ? decoded.message : null;
}

/**
 * The `openExternal` to send the shell for `url`, or null. Only inside the Mac
 * app, once its hello said it can open links, and only for a link the bridge's
 * decoder takes (https today). The bridge refuses any other scheme, so a
 * mogbot:// link gets null and stays a normal link: the Mac window's
 * LinkRouter hands it to the system.
 */
export function openExternalMessage(shell: ShellState, url: string): OpenExternal | null {
  if (!shell.isMacApp || !shell.can.openExternal) return null;
  const decoded = decodePageMessage({ type: 'openExternal', url });
  return decoded.ok && decoded.message.type === 'openExternal' ? decoded.message : null;
}
