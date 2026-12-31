/**
 * The publish step (ADR-0018). A Design system task that changed the library
 * stops the design work until Peter publishes it in Figma and presses
 * Published. The milestone keeps what waits on him as `designPublish`: the
 * changed parts and the sections they are in. Also the names the design tasks
 * report for their section links. Pure.
 */

import type { DesignStep } from './designSystemProtocol';
import { builtFileLinks, defaultBuiltLink, designSystemLink, type SourceLink } from './sourceLinks';
import { FIGMA_FRAME_URL_LIMIT, figmaFrameLabel, normalizeFigmaUrl } from './tileLinks';

export const PART_CHANGES = ['new', 'changed', 'breaking'] as const;
export type PartChange = (typeof PART_CHANGES)[number];

export type LibraryPart = {
  name: string;
  /** Primitives, Patterns, Templates or Brand & Foundations. Empty when the report left it out. */
  layer: string;
  change: PartChange;
  /** What is new or what changed. */
  note: string;
  /** The screens a breaking change affects. */
  affects: string[];
};

/** What the milestone stores. Waiting on Peter until `publishedAt` is set. */
export type DesignPublish = {
  parts: LibraryPart[];
  /** The Design System file's changed sections. */
  links: string[];
  requestedAt: number;
  publishedAt?: number;
};

export type LibraryReport = { changed: boolean; parts: LibraryPart[] };

export const PART_LIMIT = 40;
const AFFECTS_LIMIT = 20;
const NAME_MAX = 120;
const NOTE_MAX = 240;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The runner's library report, cleaned. Null when it sent none (a runner older than ADR-0018). */
export function libraryReport(input: unknown): LibraryReport | null {
  const row = record(input);
  if (!row || typeof row.changed !== 'boolean') return null;
  if (!row.changed) return { changed: false, parts: [] };
  const parts: LibraryPart[] = [];
  for (const item of Array.isArray(row.parts) ? row.parts.slice(0, PART_LIMIT) : []) {
    const part = record(item);
    const name = text(part?.name, NAME_MAX);
    const change = PART_CHANGES.find((value) => value === part?.change);
    if (!part || !name || !change) continue;
    const affects = Array.isArray(part.affects) ? part.affects : [];
    parts.push({
      name,
      layer: text(part.layer, NAME_MAX),
      change,
      note: text(part.note, NOTE_MAX),
      affects:
        change === 'breaking'
          ? [...new Set(affects.map((screen) => text(screen, NAME_MAX)).filter(Boolean))].slice(0, AFFECTS_LIMIT)
          : [],
    });
  }
  return { changed: true, parts };
}

export function publishPending(publish: Pick<DesignPublish, 'publishedAt'> | null | undefined): boolean {
  return publish != null && publish.publishedAt == null;
}

/** Two unpublished changes to one part are one entry: a part nobody has yet stays new, and breaking stays breaking. */
function mergePart(before: LibraryPart, after: LibraryPart): LibraryPart {
  if (before.change === 'new') return { ...after, change: 'new', note: before.note || after.note, affects: [] };
  if (before.change !== 'breaking') return after;
  return {
    ...after,
    change: 'breaking',
    note: after.change === 'breaking' && after.note ? after.note : before.note,
    affects: [...new Set([...before.affects, ...after.affects])].slice(0, AFFECTS_LIMIT),
  };
}

/**
 * The publish stop after a Design system task is done, or null when nothing
 * changes. While Peter has not published, the parts add up. A change after he
 * published opens the stop again with only the new parts. No report on a
 * Design system step (an older runner) opens it with the parts unknown; on a
 * setup task it changes nothing, so that task keeps its own approval.
 */
export function designPublishAfter(input: {
  stored: DesignPublish | null | undefined;
  step: DesignStep | 'setup' | null;
  report: LibraryReport | null;
  links: readonly string[];
  at: number;
}): DesignPublish | null {
  if (input.step !== 'system' && input.step !== 'setup') return null;
  if (input.report ? !input.report.changed : input.step === 'setup') return null;
  const waiting = input.stored && publishPending(input.stored) ? input.stored : null;
  const parts = new Map((waiting?.parts ?? []).map((part) => [`${part.layer}\n${part.name}`.toLowerCase(), part]));
  for (const part of input.report?.parts ?? []) {
    const key = `${part.layer}\n${part.name}`.toLowerCase();
    const before = parts.get(key);
    parts.set(key, before ? mergePart(before, part) : part);
  }
  return {
    parts: [...parts.values()].slice(0, PART_LIMIT),
    links: [...new Set([...(waiting?.links ?? []), ...input.links])].slice(-FIGMA_FRAME_URL_LIMIT),
    requestedAt: input.at,
  };
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const PARTS_UNKNOWN_LINE = 'The library changed. The changed parts were not listed.';

/** "3 parts changed. 1 breaking change affects 2 screens." */
export function publishSummary(publish: Pick<DesignPublish, 'parts'>): string {
  if (publish.parts.length === 0) return PARTS_UNKNOWN_LINE;
  const line = `${count(publish.parts.length, 'part')} changed.`;
  const breaking = publish.parts.filter((part) => part.change === 'breaking');
  if (breaking.length === 0) return line;
  const screens = new Set(breaking.flatMap((part) => part.affects)).size;
  const label = count(breaking.length, 'breaking change');
  if (screens === 0) return `${line} ${label}.`;
  return `${line} ${label} ${breaking.length === 1 ? 'affects' : 'affect'} ${count(screens, 'screen')}.`;
}

/** "Projects list, Settings and Milestone overview" */
export function affectsLine(affects: readonly string[]): string | null {
  if (affects.length === 0) return null;
  const last = affects[affects.length - 1];
  return `Affects ${affects.length === 1 ? last : `${affects.slice(0, -1).join(', ')} and ${last}`}.`;
}

/** What a design task called one of its section links. */
export type FigmaLinkName = {
  url: string;
  name?: string;
  page?: string;
  /** The file the task worked in, from its step. */
  file?: DesignStep;
};

/** The stored names after a design task reports, for the links the milestone keeps. Null when nothing changes. */
export function figmaLinkNamesAfter(
  stored: readonly FigmaLinkName[] | undefined,
  reported: unknown,
  kept: readonly string[],
  step: DesignStep | null,
): FigmaLinkName[] | null {
  const current = stored ?? [];
  const byUrl = new Map(current.map((entry) => [entry.url, entry]));
  for (const item of Array.isArray(reported) ? reported.slice(0, 100) : []) {
    const row = record(item);
    const url = typeof row?.url === 'string' && row.url.length <= 2000 ? normalizeFigmaUrl(row.url.trim()) : null;
    if (!row || !url) continue;
    const name = text(row.name, NAME_MAX);
    const page = text(row.page, NAME_MAX);
    if (!name && !page && !step) continue;
    byUrl.set(url, { url, ...(name ? { name } : {}), ...(page ? { page } : {}), ...(step ? { file: step } : {}) });
  }
  const next = kept.map((url) => byUrl.get(url)).filter((entry): entry is FigmaLinkName => entry != null);
  return JSON.stringify(next) === JSON.stringify(current) ? null : next;
}

/** One section link as the milestone page lists it. */
export type FigmaLinkView = {
  url: string;
  /** The section's name, or its node id when the task did not name it. */
  label: string;
  /** "Warehaus Portal Design System · Primitives" */
  detail: string | null;
  file: DesignStep | null;
};

function figmaFileKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    // A branch link names the main file first, then the branch.
    return parts[2] === 'branch' && parts[3] ? parts[3] : (parts[1] ?? null);
  } catch {
    return null;
  }
}

/**
 * The milestone's section links, the built files' first (App, Website or
 * Marketing) so the first one opens a real screen, then the Design System file's, then links from neither. While a
 * publish waits on Peter, only the Design System links.
 */
export function figmaLinkViews(input: {
  urls: readonly string[] | undefined;
  names: readonly FigmaLinkName[] | undefined;
  sourceLinks: readonly SourceLink[] | null | undefined;
  publish?: DesignPublish | null;
}): FigmaLinkView[] {
  const system = designSystemLink(input.sourceLinks);
  const built = builtFileLinks(input.sourceLinks);
  const fallback = defaultBuiltLink(input.sourceLinks);
  const systemKey = figmaFileKey(system?.url);
  const names = new Map((input.names ?? []).map((entry) => [entry.url, entry]));
  const views = (input.urls ?? []).map((url, index): FigmaLinkView => {
    const named = names.get(url);
    const key = figmaFileKey(url);
    const builtFile = key ? built.find((link) => figmaFileKey(link.url) === key) : undefined;
    const inSystem = key !== null && key === systemKey;
    // One file in both slots cannot say which half a link is: the task's step does.
    const byKey = inSystem && builtFile ? null : inSystem ? 'system' : builtFile ? 'screens' : null;
    const file = byKey ?? named?.file ?? null;
    const fileName = file === 'system' ? system?.name : file === 'screens' ? (builtFile ?? fallback)?.name : null;
    const page = file === 'screens' ? null : named?.page;
    return {
      url,
      label: named?.name ?? figmaFrameLabel(url, index),
      detail: [fileName, page].filter(Boolean).join(' · ') || null,
      file,
    };
  });
  const waiting = publishPending(input.publish);
  if (waiting) {
    const links = new Set(input.publish?.links ?? []);
    return views.filter((view) => links.has(view.url) || (links.size === 0 && view.file === 'system'));
  }
  const rank = (view: FigmaLinkView) => (view.file === 'screens' ? 0 : view.file === 'system' ? 1 : 2);
  return [...views].sort((a, b) => rank(a) - rank(b));
}
