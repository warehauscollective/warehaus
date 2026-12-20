'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Phone top bar back row. A page with a parent (the project page) publishes
 * its back arrow here, and MobileMenu draws it in place of the wordmark.
 * At the top the label is the parent name; once the Page header is compact
 * it is the page title. See docs/design/page-width-and-header.md.
 */
export type PhoneTopBarBack = {
  /** Parent page name, shown while the Page header is full. */
  parent: string;
  /** Page title, shown once the Page header is compact. */
  title: string;
  compact: boolean;
  onBack: () => void;
};

export function phoneTopBarLabel(back: Pick<PhoneTopBarBack, 'parent' | 'title' | 'compact'>): string {
  return back.compact ? back.title : back.parent;
}

/** Accessible name of the back arrow: always where it goes. */
export function phoneTopBarBackName(back: Pick<PhoneTopBarBack, 'parent'>): string {
  return `Back to ${back.parent}`;
}

const entries = new Map<string, PhoneTopBarBack>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setPhoneTopBarBack(tab: string, back: PhoneTopBarBack | null): void {
  if (back) entries.set(tab, back);
  else entries.delete(tab);
  emit();
}

export function readPhoneTopBarBack(tab: string): PhoneTopBarBack | null {
  return entries.get(tab) ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePhoneTopBarBack(tab: string): PhoneTopBarBack | null {
  return useSyncExternalStore(
    subscribe,
    () => readPhoneTopBarBack(tab),
    () => null,
  );
}

/** Publish the back row while the page is mounted. `null` clears it. */
export function usePublishPhoneTopBarBack(
  tab: string,
  back: { parent: string; title: string; compact: boolean; onBack: () => void } | null,
): void {
  const onBack = useRef(back?.onBack);
  onBack.current = back?.onBack;
  const active = back != null;
  const parent = back?.parent ?? '';
  const title = back?.title ?? '';
  const compact = back?.compact ?? false;
  useEffect(() => {
    if (!active) return;
    setPhoneTopBarBack(tab, { parent, title, compact, onBack: () => onBack.current?.() });
  }, [tab, active, parent, title, compact]);
  useEffect(() => {
    if (!active) return;
    return () => setPhoneTopBarBack(tab, null);
  }, [tab, active]);
}
