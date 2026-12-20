'use client';

import { SHELL_EVENT, type PageMessage } from '@warehaus/native-bridge';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openPortalHref } from '../nav/openPortalHref';
import { SHELL_HELLO_KEY, SHELL_NAVIGATE_KEY } from './shellBoot';
import {
  MAC_SHELL_WAITING,
  WEB_SHELL,
  openExternalMessage,
  shellAfterMessage,
  shellKindFromAttribute,
  shellNavigateHref,
  type ShellState,
} from './shellState';

/** What useShell() gives a page: the shell state, and the shell actions it may ask for. */
export type Shell = ShellState & {
  /**
   * Asks the shell to open `url` in the system. True when the shell took it,
   * so the caller cancels its own navigation; false on the web, before the
   * hello, or for a link the bridge refuses, so the caller lets the link work.
   */
  openExternal: (url: string) => boolean;
};

/** Posts one message to the shell; true when it was handed over. Set by ShellSync. */
export type ShellPoster = (message: PageMessage) => boolean;

const WEB: Shell = { ...WEB_SHELL, openExternal: () => false };
const ShellContext = createContext<Shell>(WEB);
const PosterContext = createContext<(poster: ShellPoster | null) => void>(() => {});

/**
 * Mounted once in PortalShell. Starts as the web (server render matches), then
 * reads the boot script's `data-shell` and any hello it kept, and listens for
 * the next one. The window inset is CSS on `data-shell`, so it never waits for this.
 *
 * A `navigate` from the shell (a warehaus:// link) opens the Portal path
 * `portalLinkHref` resolves it to. One that landed before hydration is taken
 * from the boot script once.
 */
export function ShellProvider({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<ShellState>(WEB_SHELL);
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const shellRef = useRef(shell);
  shellRef.current = shell;
  const posterRef = useRef<ShellPoster | null>(null);
  const setPoster = useCallback((poster: ShellPoster | null) => {
    posterRef.current = poster;
  }, []);
  const openExternal = useCallback((url: string) => {
    const message = openExternalMessage(shellRef.current, url);
    const post = posterRef.current;
    return message != null && post != null && post(message);
  }, []);
  const value = useMemo<Shell>(() => ({ ...shell, openExternal }), [shell, openExternal]);

  useEffect(() => {
    if (shellKindFromAttribute(document.documentElement.dataset.shell) !== 'mac') return;
    const store = window as unknown as Record<string, unknown>;
    const navigate = (value: unknown) => {
      const href = shellNavigateHref(MAC_SHELL_WAITING, value);
      if (href) openPortalHref(href, (next) => routerRef.current.push(next));
    };
    setShell(shellAfterMessage(MAC_SHELL_WAITING, store[SHELL_HELLO_KEY]));
    const early = store[SHELL_NAVIGATE_KEY];
    delete store[SHELL_NAVIGATE_KEY];
    navigate(early);
    const onMessage = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setShell((current) => shellAfterMessage(current, detail));
      navigate(detail);
      delete store[SHELL_NAVIGATE_KEY];
    };
    window.addEventListener(SHELL_EVENT, onMessage);
    return () => window.removeEventListener(SHELL_EVENT, onMessage);
  }, []);

  return (
    <PosterContext.Provider value={setPoster}>
      <ShellContext.Provider value={value}>{children}</ShellContext.Provider>
    </PosterContext.Provider>
  );
}

/** Which shell the Portal runs in and what it can do. Pages branch on `can`, not on `kind`. */
export function useShell(): Shell {
  return useContext(ShellContext);
}

/**
 * For the shell sync module only: hands the provider the one function that
 * posts to the shell, so `openExternal` never reaches the bridge any other way.
 */
export function useShellPosterSlot(): (poster: ShellPoster | null) => void {
  return useContext(PosterContext);
}
