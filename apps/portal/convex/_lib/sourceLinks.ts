/**
 * Project source links: the Figma files and docs a project's work reads from.
 * Pure helpers. The list lives only in the Portal; nothing writes it to Notion.
 * The first link is the main source. At most one Figma link is marked as the
 * project's design-system file (`designSystem: true`).
 */

export type SourceLinkKind = 'figma' | 'doc' | 'other';

export type SourceLink = {
  id: string;
  url: string;
  kind: SourceLinkKind;
  name: string;
  note?: string;
  /** Set on the one Figma link that is the project's design-system file. */
  designSystem?: true;
};

export type SourceLinkInput = {
  url: string;
  kind: SourceLinkKind;
  name: string;
  note?: string | null;
};

export const SOURCE_LINK_LIMIT = 20;
export const SOURCE_LINK_NAME_MAX = 120;
export const SOURCE_LINK_NOTE_MAX = 200;
export const SOURCE_LINK_URL_MAX = 2000;

export const SOURCE_LINK_LIMIT_REACHED = 'A project holds at most 20 source links';
export const SOURCE_LINK_URL_INVALID = 'A source link needs an http or https URL';
export const SOURCE_LINK_NAME_REQUIRED = 'A source link needs a name';
export const SOURCE_LINK_NAME_TOO_LONG = `A source link name is at most ${SOURCE_LINK_NAME_MAX} characters`;
export const SOURCE_LINK_NOT_FOUND = 'Source link not found';
export const SOURCE_LINK_ORDER_MISMATCH = 'The new order must list every source link once';
export const SOURCE_LINK_DESIGN_SYSTEM_NOT_FIGMA = 'Only a Figma link can be the design system file';

const KINDS: readonly SourceLinkKind[] = ['figma', 'doc', 'other'];

/** An http(s) URL, trimmed, or null. */
export function sourceLinkUrl(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value || value.length > SOURCE_LINK_URL_MAX) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return value;
  } catch {
    return null;
  }
}

/** One line: newlines and runs of whitespace collapse to a space, capped. Empty is undefined. */
export function sourceLinkNote(raw: string | null | undefined): string | undefined {
  const value = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return undefined;
  return value.slice(0, SOURCE_LINK_NOTE_MAX).trim();
}

export type NormalizeResult =
  | { ok: true; link: Omit<SourceLink, 'id'> }
  | { ok: false; error: string };

/** Trims and checks the fields of a link a staff member typed. */
export function normalizeSourceLink(input: SourceLinkInput): NormalizeResult {
  const url = sourceLinkUrl(input.url);
  if (!url) return { ok: false, error: SOURCE_LINK_URL_INVALID };
  const name = (input.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: SOURCE_LINK_NAME_REQUIRED };
  if (name.length > SOURCE_LINK_NAME_MAX) return { ok: false, error: SOURCE_LINK_NAME_TOO_LONG };
  const kind: SourceLinkKind = KINDS.includes(input.kind) ? input.kind : 'other';
  const note = sourceLinkNote(input.note);
  return { ok: true, link: note ? { url, kind, name, note } : { url, kind, name } };
}

/**
 * The links a project starts with, from its Notion Figma Link and Docs URL.
 * Empty or invalid values are skipped. `makeId` names each new link.
 */
export function seedFromNotion(
  figmaLink: string | null | undefined,
  docsUrl: string | null | undefined,
  makeId: (index: number) => string = (index) => `notion-${index}`,
): SourceLink[] {
  const out: SourceLink[] = [];
  const figma = sourceLinkUrl(figmaLink);
  if (figma) out.push({ id: makeId(out.length), url: figma, kind: 'figma', name: 'Figma' });
  const docs = sourceLinkUrl(docsUrl);
  if (docs) out.push({ id: makeId(out.length), url: docs, kind: 'doc', name: 'Docs' });
  return out;
}

/**
 * Seeded links after the ones already in the list, skipping a URL the list
 * already holds, capped at the limit.
 */
export function mergeSeed(existing: readonly SourceLink[], seeded: readonly SourceLink[]): SourceLink[] {
  const urls = new Set(existing.map((link) => link.url));
  const ids = new Set(existing.map((link) => link.id));
  const out = [...existing];
  for (const link of seeded) {
    if (out.length >= SOURCE_LINK_LIMIT) break;
    if (urls.has(link.url) || ids.has(link.id)) continue;
    urls.add(link.url);
    ids.add(link.id);
    out.push(link);
  }
  return out;
}

/** The list in the given id order, or null when the ids are not the same set. */
export function reorderSourceLinks(links: readonly SourceLink[], orderedIds: readonly string[]): SourceLink[] | null {
  if (orderedIds.length !== links.length) return null;
  if (new Set(orderedIds).size !== orderedIds.length) return null;
  const byId = new Map(links.map((link) => [link.id, link]));
  const out: SourceLink[] = [];
  for (const id of orderedIds) {
    const link = byId.get(id);
    if (!link) return null;
    out.push(link);
  }
  return out;
}

/** The list with one link moved to `toIndex` (clamped), or null when the id is missing. */
export function moveSourceLink(links: readonly SourceLink[], id: string, toIndex: number): SourceLink[] | null {
  const from = links.findIndex((link) => link.id === id);
  if (from < 0) return null;
  const out = [...links];
  const [link] = out.splice(from, 1);
  const to = Math.max(0, Math.min(out.length, Math.trunc(toIndex)));
  out.splice(to, 0, link);
  return out;
}

/** True when two lists hold the same links in the same order. */
export function sameSourceLinks(a: readonly SourceLink[], b: readonly SourceLink[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((link, index) => {
    const other = b[index];
    return (
      link.id === other.id &&
      link.url === other.url &&
      link.kind === other.kind &&
      link.name === other.name &&
      (link.note ?? undefined) === (other.note ?? undefined) &&
      link.designSystem === other.designSystem
    );
  });
}

/** The link marked as the project's design-system file, or null. */
export function designSystemLink(links: readonly SourceLink[] | null | undefined): SourceLink | null {
  return (links ?? []).find((link) => link.designSystem === true && link.kind === 'figma') ?? null;
}

/** A link without the design-system flag. */
function unmarked(link: SourceLink): SourceLink {
  if (!link.designSystem) return link;
  const { designSystem: _flag, ...rest } = link;
  return rest;
}

export type MarkDesignSystemResult = { ok: true; links: SourceLink[] } | { ok: false; error: string };

/**
 * The list with `id` marked as the design-system file and every other link
 * unmarked, so at most one is marked. A null id clears the mark. Only a Figma
 * link can be marked.
 */
export function markDesignSystemLink(links: readonly SourceLink[], id: string | null): MarkDesignSystemResult {
  if (id !== null) {
    const target = links.find((link) => link.id === id);
    if (!target) return { ok: false, error: SOURCE_LINK_NOT_FOUND };
    if (target.kind !== 'figma') return { ok: false, error: SOURCE_LINK_DESIGN_SYSTEM_NOT_FIGMA };
  }
  return {
    ok: true,
    links: links.map((link) => (link.id === id ? { ...unmarked(link), designSystem: true as const } : unmarked(link))),
  };
}

/**
 * A link after staff edit it: keeps the design-system mark of the link it
 * replaces while it stays a Figma link, and drops the mark otherwise.
 */
export function keepDesignSystemMark(previous: SourceLink, next: SourceLink): SourceLink {
  const base = unmarked(next);
  return previous.designSystem && base.kind === 'figma' ? { ...base, designSystem: true } : base;
}

/** One source a runner reads before working. `main` is set on the project's first link. */
export type RunnerSource = {
  url: string;
  kind: SourceLinkKind;
  name: string;
  note?: string;
  main?: true;
};

export const MILESTONE_FIGMA_SOURCE_NAME = 'Milestone Figma';

/**
 * What a runner is told to read before working: the project's source links in
 * order (the first is the main source), then the milestone's Figma link when
 * it has one and the list does not already hold it.
 */
export function runnerSources(
  links: readonly SourceLink[] | null | undefined,
  milestoneFigmaUrl?: string | null,
): RunnerSource[] {
  const out: RunnerSource[] = (links ?? []).map((link, index) => ({
    url: link.url,
    kind: link.kind,
    name: link.name,
    ...(link.note ? { note: link.note } : {}),
    ...(index === 0 ? { main: true as const } : {}),
  }));
  const figma = sourceLinkUrl(milestoneFigmaUrl);
  if (figma && !out.some((source) => source.url === figma)) {
    out.push({ url: figma, kind: 'figma', name: MILESTONE_FIGMA_SOURCE_NAME });
  }
  return out;
}

/**
 * The Figma file key of a figma.com link (`/design/<key>`, `/file/<key>`,
 * `/proto/<key>`, `/board/<key>`; a branch link gives its branch key), or null.
 */
export function figmaFileKey(raw: string | null | undefined): string | null {
  const url = sourceLinkUrl(raw);
  if (!url) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (host !== 'figma.com' && !host.endsWith('.figma.com')) return null;
  const match = /^\/(?:design|file|proto|board)\/([A-Za-z0-9]+)(?:\/branch\/([A-Za-z0-9]+))?(?:\/|$)/.exec(parsed.pathname);
  if (!match) return null;
  return match[2] ?? match[1];
}

export const DESIGN_SYSTEM_MIGRATED_NAME = 'Design system';

export type DesignSystemMigration =
  /** The old field is empty: nothing to do. */
  | { action: 'none' }
  /** A matching Figma link is marked (or already was); clear the old field. */
  | { action: 'marked'; links: SourceLink[]; linkId: string }
  /** A new Figma link holds the old URL, marked; clear the old field. */
  | { action: 'added'; links: SourceLink[]; linkId: string }
  /**
   * Another link is already marked. The old URL is kept as an unmarked Figma
   * link (added when no link has its file key) and the mark stays; clear the
   * old field.
   */
  | { action: 'kept'; links: SourceLink[]; linkId: string }
  /** The old URL has no Figma file key: leave everything for staff. */
  | { action: 'invalid' }
  /** The list is full, so the old URL cannot be added: leave everything for staff. */
  | { action: 'full' };

/**
 * Where a project's old `designSystemUrl` goes in its source links, once.
 * The first Figma link with the same file key is marked; otherwise a new
 * Figma link is added and marked. A link staff already marked keeps the mark.
 */
export function migrateDesignSystemUrl(
  links: readonly SourceLink[] | null | undefined,
  designSystemUrl: string | null | undefined,
  makeId: () => string,
): DesignSystemMigration {
  const url = (designSystemUrl ?? '').trim();
  if (!url) return { action: 'none' };
  const key = figmaFileKey(url);
  const cleanUrl = sourceLinkUrl(url);
  if (!key || !cleanUrl) return { action: 'invalid' };
  const current = [...(links ?? [])];
  const marked = designSystemLink(current);
  const match = current.find((link) => link.kind === 'figma' && figmaFileKey(link.url) === key) ?? null;

  if (marked && (!match || match.id !== marked.id)) {
    if (figmaFileKey(marked.url) === key) return { action: 'marked', links: current, linkId: marked.id };
    if (match) return { action: 'kept', links: current, linkId: match.id };
    if (current.length >= SOURCE_LINK_LIMIT) return { action: 'full' };
    const id = makeId();
    return { action: 'kept', links: [...current, { id, url: cleanUrl, kind: 'figma', name: DESIGN_SYSTEM_MIGRATED_NAME }], linkId: id };
  }
  if (match) {
    const result = markDesignSystemLink(current, match.id);
    return { action: 'marked', links: result.ok ? result.links : current, linkId: match.id };
  }
  if (current.length >= SOURCE_LINK_LIMIT) return { action: 'full' };
  const id = makeId();
  const added: SourceLink = { id, url: cleanUrl, kind: 'figma', name: DESIGN_SYSTEM_MIGRATED_NAME, designSystem: true };
  return { action: 'added', links: [...current.map(unmarked), added], linkId: id };
}
