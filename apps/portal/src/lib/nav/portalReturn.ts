import type { PortalNavDetail } from './openPortalHref';

const KEY = 'wh-portal-return';

/**
 * How the task open moved the URL, so close can undo exactly that.
 * - `push`: one history entry was added. Close is `history.back()`.
 * - `replace`: the origin entry was replaced (search). Close replaces it back.
 * - `inline`: the URL did not change (fixture board). Close only drops the task.
 */
export type PortalReturnMode = 'push' | 'replace' | 'inline';

/** Where a task was opened from: path with search, and the page scroll. */
export type PortalReturn = {
  path: string;
  /** Top of the page scroller (`[data-page-scroll]`) the user was reading. */
  scroll: number;
  /** `window.scrollY` at open. Phone layouts can scroll the window. */
  windowScroll: number;
  /** The task the dialog shows now. A nested open moves it, the origin stays. */
  taskId: string;
  mode: PortalReturnMode;
  /** This page load. A return written by an earlier load or another tab is stale. */
  load: string;
};

/** What close should do. */
export type PortalCloseAction =
  | { kind: 'back'; to: PortalReturn }
  | { kind: 'replace'; href: string; to: PortalReturn | null }
  | { kind: 'inline'; to: PortalReturn | null };

/**
 * One id per document. sessionStorage survives a reload and is copied into a
 * duplicated tab; this id is not, so a return from either is ignored.
 */
const LOAD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function portalReturnLoadId(): string {
  return LOAD_ID;
}

function safePath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Parse a stored return. Anything malformed, from another load, or for another task is null. */
export function parsePortalReturn(
  raw: string | null,
  input: { load: string; taskId?: string | null },
): PortalReturn | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  if (!safePath(entry.path)) return null;
  if (entry.load !== input.load) return null;
  if (typeof entry.taskId !== 'string' || !entry.taskId) return null;
  if (input.taskId != null && entry.taskId !== input.taskId) return null;
  const mode = entry.mode === 'push' || entry.mode === 'replace' || entry.mode === 'inline' ? entry.mode : null;
  if (!mode) return null;
  return {
    path: entry.path,
    scroll: finite(entry.scroll),
    windowScroll: finite(entry.windowScroll),
    taskId: entry.taskId,
    mode,
    load: entry.load,
  };
}

/**
 * What closing the task dialog does. In-app opens go back to their origin.
 * A deep link (no valid return) replaces to the task's project, or Projects,
 * and fixture preview without a return only drops the task.
 */
export function portalCloseAction(input: {
  stored: PortalReturn | null;
  fixtures: boolean;
  projectId: string | null;
}): PortalCloseAction {
  const to = input.stored;
  if (to?.mode === 'push') return { kind: 'back', to };
  if (to?.mode === 'replace') return { kind: 'replace', href: to.path, to };
  if (to?.mode === 'inline' || input.fixtures) return { kind: 'inline', to };
  return { kind: 'replace', href: input.projectId ? `/projects/${input.projectId}` : '/projects', to: null };
}

type ScrollerLike = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  getBoundingClientRect: () => { left: number; right: number; top: number; bottom: number; width: number; height: number };
  closest: (selector: string) => unknown;
};

/** The page scrollers on screen now: under the viewport's center column and not inside a dialog. */
function visibleScrollers(doc: Document): ScrollerLike[] {
  const view = doc.defaultView;
  const center = (view?.innerWidth ?? 0) / 2;
  return Array.from(doc.querySelectorAll<HTMLElement>('[data-page-scroll]')).filter((el) => {
    if (el.closest('[role="dialog"]')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left <= center && rect.right >= center;
  });
}

/** Scroll of the page the user is on: the furthest-scrolled visible page scroller. */
export function readPageScroll(scrollers: readonly Pick<ScrollerLike, 'scrollTop'>[]): number {
  return scrollers.reduce((top, el) => Math.max(top, el.scrollTop), 0);
}

/** The scroller to restore: the first visible one tall enough to reach `top`. */
export function pickRestoreScroller<T extends Pick<ScrollerLike, 'scrollHeight' | 'clientHeight'>>(
  scrollers: readonly T[],
  top: number,
): T | null {
  if (top <= 0) return null;
  return scrollers.find((el) => el.scrollHeight - el.clientHeight >= top) ?? null;
}

/** A task dialog URL: `/tasks/:id`, or fixture preview's `?task=`. */
export function isTaskLocation(pathname: string, search: string): boolean {
  if (pathname.startsWith('/tasks/')) return true;
  return new URLSearchParams(search.replace(/^\?/, '')).has('task');
}

/** The task id in a `/tasks/:id` href, or null. */
export function taskIdFromHref(href: string): string | null {
  const match = href.match(/^\/tasks\/([^/?#]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Remember the page a task is opened from. Call it before every task open:
 * row links, board cards, and search. `mode` says how the open moves the URL.
 */
export function rememberPortalReturn(taskId: string, mode: PortalReturnMode = 'push'): void {
  const store = storage();
  if (!store) return;
  const path = `${window.location.pathname}${window.location.search}`;
  if (!safePath(path)) return;
  // A task URL is not an origin. A nested open keeps the first origin instead.
  if (isTaskLocation(window.location.pathname, window.location.search)) {
    notePortalTaskHop(taskId);
    return;
  }
  const entry: PortalReturn = {
    path,
    scroll: readPageScroll(visibleScrollers(document)),
    windowScroll: window.scrollY,
    taskId,
    mode,
    load: LOAD_ID,
  };
  store.setItem(KEY, JSON.stringify(entry));
}

/**
 * A task opened from inside the task dialog replaces the dialog's URL, so the
 * origin stays one step back. Move the stored task id to the new task.
 */
export function notePortalTaskHop(taskId: string): void {
  const store = storage();
  if (!store) return;
  const current = parsePortalReturn(store.getItem(KEY), { load: LOAD_ID });
  if (!current) return;
  store.setItem(KEY, JSON.stringify({ ...current, taskId }));
}

/** Drop a stored return. */
export function clearPortalReturn(): void {
  storage()?.removeItem(KEY);
}

/** Read the return for `taskId` without clearing it. Stale returns read as null. */
export function peekPortalReturn(taskId?: string | null): PortalReturn | null {
  return parsePortalReturn(storage()?.getItem(KEY) ?? null, { load: LOAD_ID, taskId });
}

/** Read and clear the return for `taskId`. Stale returns read as null and are dropped too. */
export function takePortalReturn(taskId?: string | null): PortalReturn | null {
  const value = peekPortalReturn(taskId);
  clearPortalReturn();
  return value;
}

/**
 * Put the page scroll back once the origin has rendered. Content can load
 * after the route, so this retries for about two seconds.
 */
export function restorePortalScroll(to: PortalReturn | null): void {
  if (!to || typeof window === 'undefined') return;
  if (to.scroll <= 0 && to.windowScroll <= 0) return;
  const deadline = Date.now() + 2000;
  const tick = () => {
    const here = `${window.location.pathname}${window.location.search}`;
    if (here === to.path) {
      const el = pickRestoreScroller(visibleScrollers(document) as unknown as HTMLElement[], to.scroll);
      const windowReady = to.windowScroll <= 0 || document.documentElement.scrollHeight - window.innerHeight >= to.windowScroll;
      if ((to.scroll <= 0 || el) && windowReady) {
        if (el) el.scrollTop = to.scroll;
        if (to.windowScroll > 0) window.scrollTo(window.scrollX, to.windowScroll);
        return;
      }
    }
    if (Date.now() < deadline) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

/**
 * Fixture preview keeps the tab in `?tab=`. The nav event that brings back the
 * tab, project, doc, or resource a task was opened from.
 */
export function fixtureReturnDetail(path: string): PortalNavDetail {
  const params = new URLSearchParams(path.split('?')[1] ?? '');
  const tab = params.get('tab');
  return {
    tab:
      tab === 'projects' || tab === 'resources' || tab === 'activity' || tab === 'account' || tab === 'dashboard'
        ? tab
        : 'dashboard',
    project: params.get('project'),
    task: null,
    doc: params.get('doc'),
    resource: params.get('resource'),
  };
}

function labelForTab(tab: string | null): string {
  if (tab === 'activity') return 'Back to activity';
  if (tab === 'projects') return 'Back to board';
  if (tab === 'resources') return 'Back to resources';
  if (tab === 'account') return 'Back to account';
  if (!tab || tab === 'dashboard') return 'Back to dashboard';
  return 'Back';
}

/**
 * Close label for a task opened from `path`. Real routes are path tabs
 * (`/activity`). Fixture preview keeps the tab in `?tab=`. No stored return
 * means the board.
 */
export function taskCloseLabel(path: string | null): string {
  if (!path) return 'Back to board';
  const [pathname = '', search = ''] = path.split('?');
  const segment = pathname.replace(/\/+$/, '').split('/').filter(Boolean)[0] ?? '';
  if (segment === '') return labelForTab('dashboard');
  if (segment === 'preview') return labelForTab(new URLSearchParams(search).get('tab'));
  return labelForTab(segment);
}
