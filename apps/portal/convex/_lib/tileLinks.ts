/**
 * Staff-only tile links. The local preview is a localhost URL. The Figma
 * link is an https figma.com URL. Neither is the Vercel review preview.
 * Empty input clears the field. The same stored value writes nothing.
 */

import { LOCAL_PREVIEW_PROTOCOL } from '@warehaus/runner-protocol';
import { LOCAL_PREVIEW_DEFAULT, localPreviewCommand } from './agentRun';
import { LOCAL_PREVIEW_LEGACY_NOTE, localPreviewRuns } from './localPreview';

export const LOCAL_PREVIEW_INVALID = 'Use a localhost link, like http://localhost:3200.';
export const FIGMA_LINK_INVALID = 'Use an https figma.com link.';

export type TileLinkField = 'localPreview' | 'figma';

export type TileLinkDecision =
  | { ok: true; wrote: false }
  | { ok: true; wrote: true; url: string | null }
  | { ok: false; reason: string };

function clean(value: string | null): string {
  return value?.trim() ?? '';
}

/** http://localhost or http://127.0.0.1, with an optional port and path. */
export function normalizeLocalPreviewUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  if (url.port) {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }
  return url.toString();
}

/** https://figma.com or https://www.figma.com, with a path. */
export function normalizeFigmaUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'figma.com' && host !== 'www.figma.com') return null;
  if (url.pathname === '/' || url.pathname === '') return null;
  return url.toString();
}

export function tileLinkChangeDecision(input: {
  field: TileLinkField;
  from: string | null;
  to: string | null;
}): TileLinkDecision {
  const raw = clean(input.to);
  if (!raw) {
    if (!clean(input.from)) return { ok: true, wrote: false };
    return { ok: true, wrote: true, url: null };
  }
  const url = input.field === 'localPreview' ? normalizeLocalPreviewUrl(raw) : normalizeFigmaUrl(raw);
  if (!url) {
    return { ok: false, reason: input.field === 'localPreview' ? LOCAL_PREVIEW_INVALID : FIGMA_LINK_INVALID };
  }
  if (url === clean(input.from)) return { ok: true, wrote: false };
  return { ok: true, wrote: true, url };
}

/** Host shown beside the local preview button. No URL means the preview is not running. */
export function localPreviewHint(url: string | null | undefined): string {
  if (!url) return 'preview not running';
  try {
    const parsed = new URL(url);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return 'preview not running';
  }
}

export type LocalPreviewMode = 'dimmed' | 'starting' | 'live' | 'stopped' | 'failed' | 'none' | 'legacy' | 'manual';

export type LocalPreviewView = {
  mode: LocalPreviewMode;
  /** The link the button opens. Null when the button is not clickable. */
  href: string | null;
  /** Names the Mac that hosts the preview: the link opens only there. */
  hostNote: string | null;
  /** The command to copy, for an older runner or a preview that is not running. */
  command: string | null;
  /** Why it Stopped or Failed, why there is None, or the note that the runner needs updating. */
  reason: string | null;
};

/**
 * What the Local preview button on the tile shows, staff only. It belongs to
 * Building and Ready to Ship and is dimmed at every other status. A link staff
 * typed by hand opens as it is. A runner on protocol 8 reports Starting, Live,
 * Stopped, Failed or None; the button is clickable only at Live. None is a
 * project with no local preview: its Setup recipe turns it off, or its Runner
 * setup is missing (the reason says which), never Failed. With no state, or
 * an older runner, it falls back to the default link and the command.
 */
export function localPreviewView(input: {
  status: string;
  url?: string | null;
  state?: string | null;
  reason?: string | null;
  source?: string | null;
  host?: string | null;
  branch?: string | null;
  /** The hosting runner's protocol version, when known. */
  runnerProtocol?: number | null;
}): LocalPreviewView {
  const url = input.url?.trim() || null;
  const host = input.host?.trim() || null;
  const hostNote = host ? `Runs on ${host}. The link opens only on that Mac.` : null;
  const command = input.branch?.trim() ? localPreviewCommand(input.branch.trim()) : null;
  const none = { href: null, hostNote: null, command: null, reason: null };
  if (!localPreviewRuns(input.status)) return { mode: 'dimmed', ...none };
  if (input.source === 'staff' && url) return { mode: 'manual', href: url, hostNote: null, command: null, reason: null };
  const older = input.runnerProtocol != null && input.runnerProtocol < LOCAL_PREVIEW_PROTOCOL;
  const state = older ? null : input.state;
  const reason = input.reason?.trim() || null;
  switch (state) {
    case 'starting':
      return { mode: 'starting', href: null, hostNote, command: null, reason: null };
    case 'live':
      return { mode: 'live', href: url ?? LOCAL_PREVIEW_DEFAULT, hostNote, command: null, reason: null };
    case 'stopped':
      return { mode: 'stopped', href: null, hostNote, command, reason };
    case 'failed':
      return { mode: 'failed', href: null, hostNote, command, reason };
    case 'none':
      return { mode: 'none', href: null, hostNote, command: null, reason };
    default:
      return {
        mode: 'legacy',
        href: url ?? LOCAL_PREVIEW_DEFAULT,
        hostNote: null,
        command,
        reason: LOCAL_PREVIEW_LEGACY_NOTE,
      };
  }
}

/** Most Figma section links a milestone keeps. */
export const FIGMA_FRAME_URL_LIMIT = 20;
/** Most entries read from one report, so a huge payload costs nothing. */
const FIGMA_FRAME_URL_SCAN = 100;

/**
 * The section links a milestone stores after a design task reports some. Each
 * one is cleaned with normalizeFigmaUrl(); invalid and duplicate links are
 * dropped. New links join the ones already stored, and past the limit the
 * oldest go. Returns null when the stored list would not change.
 */
export function figmaFrameUrlsAfter(stored: readonly string[] | undefined, reported: unknown): string[] | null {
  if (!Array.isArray(reported)) return null;
  const current = stored ?? [];
  const next = [...current];
  for (const value of reported.slice(0, FIGMA_FRAME_URL_SCAN)) {
    if (typeof value !== 'string' || value.length > 2000) continue;
    const url = normalizeFigmaUrl(value.trim());
    if (url && !next.includes(url)) next.push(url);
  }
  const kept = next.slice(-FIGMA_FRAME_URL_LIMIT);
  if (kept.length === current.length && kept.every((url, index) => url === current[index])) return null;
  return kept;
}

/**
 * The label on one stored section link in the Details panel. A stored link
 * carries no section name, so the label is the section's node id from the URL
 * ("Section 1352:49584"), or its place in the list when the URL has none.
 */
export function figmaFrameLabel(url: string, index: number): string {
  let node: string | null = null;
  try {
    node = new URL(url).searchParams.get('node-id');
  } catch {
    node = null;
  }
  const match = node ? /^(\d+)[-:](\d+)$/.exec(node.trim()) : null;
  return match ? `Section ${match[1]}:${match[2]}` : `Section ${index + 1}`;
}

/**
 * The Figma link the tile's Status box opens beside Approve designs: the
 * hand-set link first, else the first stored section link, else none. The
 * Details panel lists them in the same order.
 */
export function firstFigmaLink(figmaUrl?: string | null, figmaFrameUrls?: readonly string[]): string | null {
  const handSet = figmaUrl?.trim();
  if (handSet) return handSet;
  const stored = figmaFrameUrls?.find((url) => url.trim());
  return stored ? stored.trim() : null;
}
