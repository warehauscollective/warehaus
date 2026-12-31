/**
 * Project source links: the Figma files and docs a project's work reads from.
 * Pure helpers. The list lives only in the Portal; nothing writes it to Notion.
 * A Figma link may fill a slot (ADR-0018): Design system, at most one and never
 * removed once set, or App, Website or Marketing, any number of each. A link
 * without a slot is a plain source link.
 */

export type SourceLinkKind = 'figma' | 'doc' | 'other';

export type SourceLink = {
  id: string;
  url: string;
  kind: SourceLinkKind;
  name: string;
  note?: string;
  /** Set on the one Figma link that is the project's Design System file. */
  designSystem?: true;
  /** Set on a Figma link that is one of the files built from the Design System file. */
  slot?: BuiltSlot;
};

/** The files built from the Design System file. A project may have several of each. */
export const BUILT_SLOTS = ['app', 'website', 'marketing'] as const;
export type BuiltSlot = (typeof BUILT_SLOTS)[number];
/** Every slot of the Figma files section, the required one first. */
export type FileSlot = 'designSystem' | BuiltSlot;
export const FILE_SLOTS: readonly FileSlot[] = ['designSystem', ...BUILT_SLOTS];
export const SLOT_LABEL: Record<FileSlot, string> = {
  designSystem: 'Design system',
  app: 'App',
  website: 'Website',
  marketing: 'Marketing',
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
export const SLOT_NOT_FIGMA = 'Paste a link to a Figma file';
export const DESIGN_SYSTEM_REQUIRED = 'Every project needs a design system file. Change the file instead';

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
      link.designSystem === other.designSystem &&
      link.slot === other.slot
    );
  });
}

/** The slot a link fills, or null. Only a Figma link fills one. */
export function linkSlot(link: SourceLink): FileSlot | null {
  if (link.kind !== 'figma') return null;
  return link.designSystem ? 'designSystem' : (link.slot ?? null);
}

/** The project's Design System file, or null. */
export function designSystemLink(links: readonly SourceLink[] | null | undefined): SourceLink | null {
  return (links ?? []).find((link) => linkSlot(link) === 'designSystem') ?? null;
}

/** The App, Website and Marketing files, in that order, each kind in list order. */
export function builtFileLinks(links: readonly SourceLink[] | null | undefined): SourceLink[] {
  return BUILT_SLOTS.flatMap((slot) => (links ?? []).filter((link) => linkSlot(link) === slot));
}

/**
 * The file a Screens task works in when it names none: the first App file, or
 * the only file there is. Null when there is no file, or several and no App file.
 */
export function defaultBuiltLink(links: readonly SourceLink[] | null | undefined): SourceLink | null {
  const files = builtFileLinks(links);
  return files.find((link) => link.slot === 'app') ?? (files.length === 1 ? files[0] : null);
}

/** Links that fill no slot: docs, other links, and Figma links staff have not placed. */
export function otherSourceLinks(links: readonly SourceLink[] | null | undefined): SourceLink[] {
  return (links ?? []).filter((link) => linkSlot(link) === null);
}

/** True for an http(s) link on figma.com. */
export function isFigmaUrl(raw: string | null | undefined): boolean {
  const url = sourceLinkUrl(raw);
  if (!url) return false;
  const host = new URL(url).hostname.toLowerCase();
  return host === 'figma.com' || host.endsWith('.figma.com');
}

/** A link in `slot`, or in none. */
function inSlot(link: SourceLink, slot: FileSlot | null): SourceLink {
  const next = { ...link };
  delete next.designSystem;
  delete next.slot;
  if (slot === 'designSystem') next.designSystem = true;
  else if (slot) next.slot = slot;
  return next;
}

export type LinksResult = { ok: true; links: SourceLink[] } | { ok: false; error: string };

/**
 * The list with `id` in `slot`. Taking the Design system slot moves the link
 * that held it out of the slot, so one link holds it. The Design system link
 * itself cannot leave its slot. Null takes any other link out of its slot.
 */
export function setLinkSlot(links: readonly SourceLink[], id: string, slot: FileSlot | null): LinksResult {
  const target = links.find((link) => link.id === id);
  if (!target) return { ok: false, error: SOURCE_LINK_NOT_FOUND };
  if (slot && (target.kind !== 'figma' || !isFigmaUrl(target.url))) return { ok: false, error: SLOT_NOT_FIGMA };
  if (slot !== 'designSystem' && linkSlot(target) === 'designSystem') return { ok: false, error: DESIGN_SYSTEM_REQUIRED };
  return {
    ok: true,
    links: links.map((link) => {
      if (link.id === id) return inSlot(link, slot);
      return slot === 'designSystem' && link.designSystem ? inSlot(link, null) : link;
    }),
  };
}

/** The list with a new link at the end, in `slot` when given. */
export function addSourceLink(links: readonly SourceLink[], link: SourceLink, slot?: FileSlot | null): LinksResult {
  if (links.length >= SOURCE_LINK_LIMIT) return { ok: false, error: SOURCE_LINK_LIMIT_REACHED };
  const next = [...links, link];
  return slot ? setLinkSlot(next, link.id, slot) : { ok: true, links: next };
}

/** The list with one link edited. A link in a slot stays in it, so it has to stay a Figma link. */
export function updateSourceLink(links: readonly SourceLink[], next: SourceLink): LinksResult {
  const before = links.find((link) => link.id === next.id);
  if (!before) return { ok: false, error: SOURCE_LINK_NOT_FOUND };
  const slot = linkSlot(before);
  if (slot && (next.kind !== 'figma' || !isFigmaUrl(next.url))) return { ok: false, error: SLOT_NOT_FIGMA };
  const edited = inSlot(next, slot);
  return { ok: true, links: links.map((link) => (link.id === next.id ? edited : link)) };
}

/** The list without a link. The Design system file can be changed, not removed. */
export function removeSourceLink(links: readonly SourceLink[], id: string): LinksResult {
  const target = links.find((link) => link.id === id);
  if (target && linkSlot(target) === 'designSystem') return { ok: false, error: DESIGN_SYSTEM_REQUIRED };
  return { ok: true, links: links.filter((link) => link.id !== id) };
}

/** One source a runner reads before working. `main` is the default built file, else the project's first link. */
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
 * order, then the milestone's Figma link when it has one and the list does not
 * already hold it. The main source is the file screens go in by default, or the
 * first link when the project has no such file.
 */
export function runnerSources(
  links: readonly SourceLink[] | null | undefined,
  milestoneFigmaUrl?: string | null,
): RunnerSource[] {
  const main = defaultBuiltLink(links) ?? links?.[0];
  const out: RunnerSource[] = (links ?? []).map((link) => ({
    url: link.url,
    kind: link.kind,
    name: link.name,
    ...(link.note ? { note: link.note } : {}),
    ...(link === main ? { main: true as const } : {}),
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
