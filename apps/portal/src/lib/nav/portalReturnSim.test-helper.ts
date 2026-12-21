/**
 * Test-only browser stand-in for task open and close: one tab's history,
 * sessionStorage, location, and a page scroller. Not imported by app code.
 */
import {
  portalCloseAction,
  rememberPortalReturn,
  notePortalTaskHop,
  takePortalReturn,
  type PortalCloseAction,
  type PortalReturnMode,
} from './portalReturn';

export type NavSim = {
  /** Current path with search. */
  here: () => string;
  /** Scroll of the page scroller the user is reading. */
  scroll: number;
  /** Open a task the way the app does: remember, then move the URL. */
  open: (taskId: string, mode: PortalReturnMode, target: string) => void;
  /** Open a task from inside the task dialog: the dialog URL is replaced. */
  hop: (taskId: string, target: string) => void;
  /** Close the dialog showing `taskId`, and apply what close decided. */
  close: (taskId: string, input: { fixtures?: boolean; projectId: string | null }) => PortalCloseAction;
  /** Store raw JSON under the return key, as an earlier tab or load would have. */
  storeRaw: (raw: string) => void;
  entries: () => string[];
};

const KEY = 'wh-portal-return';

export function installNavSim(start: string[]): NavSim {
  const stack = [...start];
  let index = stack.length - 1;
  const store = new Map<string, string>();
  const scrollers = [{ scrollTop: 0, scrollHeight: 4000, clientHeight: 800 }];
  const split = (path: string) => {
    const at = path.indexOf('?');
    return at < 0 ? { pathname: path, search: '' } : { pathname: path.slice(0, at), search: path.slice(at) };
  };
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = {
    get location() {
      return split(stack[index]!);
    },
    scrollY: 0,
    innerWidth: 1440,
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  };
  g.document = {
    defaultView: g.window,
    querySelectorAll: () =>
      scrollers.map((el) => ({
        ...el,
        get scrollTop() {
          return sim.scroll;
        },
        closest: () => null,
        getBoundingClientRect: () => ({ left: 0, right: 1440, top: 0, bottom: 800, width: 1440, height: 800 }),
      })),
  };
  const push = (path: string) => {
    stack.splice(index + 1, stack.length, path);
    index = stack.length - 1;
  };
  const replace = (path: string) => {
    stack[index] = path;
  };
  const sim: NavSim = {
    here: () => stack[index]!,
    scroll: 0,
    open(taskId, mode, target) {
      rememberPortalReturn(taskId, mode);
      if (mode === 'push') push(target);
      else if (mode === 'replace') replace(target);
    },
    hop(taskId, target) {
      notePortalTaskHop(taskId);
      replace(target);
    },
    close(taskId, input) {
      const action = portalCloseAction({
        stored: takePortalReturn(taskId),
        fixtures: input.fixtures ?? false,
        projectId: input.projectId,
      });
      if (action.kind === 'back') {
        index -= 1;
        sim.scroll = action.to.scroll;
      } else if (action.kind === 'replace') {
        replace(action.href);
        sim.scroll = action.to?.scroll ?? 0;
      }
      return action;
    },
    storeRaw(raw) {
      store.set(KEY, raw);
    },
    entries: () => [...stack],
  };
  return sim;
}

export function uninstallNavSim(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g.window;
  delete g.document;
}
