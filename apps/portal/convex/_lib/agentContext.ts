/**
 * Agent context (ADR-0016): what a runner job's prompt is told about its
 * project and milestone, chosen per job kind, in a fixed stable-first order,
 * within a character budget. Pure rules. The Convex reads that feed it live in
 * `agentContextStore.ts`.
 */

import type { BriefFieldKey } from './projectContext';
import { builtFileLinks, defaultBuiltLink, designSystemLink, type BuiltSlot, type RunnerSource, type SourceLink } from './sourceLinks';

export type AgentContextKind =
  | 'planning'
  | 'buildTask'
  | 'designTask'
  | 'designCheck'
  | 'cursorBuild'
  | 'assist'
  | 'grilling';

export const AGENT_CONTEXT_KINDS: readonly AgentContextKind[] = [
  'planning',
  'buildTask',
  'designTask',
  'designCheck',
  'cursorBuild',
  'assist',
  'grilling',
];

type Include = 'yes' | 'no' | 'short';

export type AgentContextRule = {
  projectBrief: Include;
  glossary: boolean;
  decisions: boolean;
  /** 'brief' is the milestone and its brief; 'form' is the assist form text in its place. */
  milestone: 'brief' | 'form';
  sources: boolean;
  /** 'visual' includes it only on a visual milestone (Cursor build). */
  designSystem: boolean | 'visual';
  protocol: boolean;
  resources: boolean;
  /** Characters of context. The protocol, when sent, is outside the budget. */
  budget: number;
};

/** ADR-0016, decision 2 and 3. */
export const AGENT_CONTEXT_RULES: Record<AgentContextKind, AgentContextRule> = {
  planning: {
    projectBrief: 'yes', glossary: true, decisions: true, milestone: 'brief', sources: true,
    designSystem: true, protocol: false, resources: true, budget: 16_000,
  },
  buildTask: {
    projectBrief: 'short', glossary: true, decisions: false, milestone: 'brief', sources: true,
    designSystem: false, protocol: false, resources: true, budget: 6_000,
  },
  designTask: {
    projectBrief: 'short', glossary: true, decisions: false, milestone: 'brief', sources: true,
    designSystem: true, protocol: true, resources: true, budget: 6_000,
  },
  designCheck: {
    projectBrief: 'no', glossary: false, decisions: false, milestone: 'brief', sources: false,
    designSystem: true, protocol: false, resources: false, budget: 6_000,
  },
  cursorBuild: {
    projectBrief: 'short', glossary: true, decisions: false, milestone: 'brief', sources: true,
    designSystem: 'visual', protocol: false, resources: true, budget: 6_000,
  },
  assist: {
    projectBrief: 'yes', glossary: true, decisions: false, milestone: 'form', sources: false,
    designSystem: false, protocol: false, resources: false, budget: 6_000,
  },
  grilling: {
    projectBrief: 'yes', glossary: true, decisions: true, milestone: 'brief', sources: true,
    designSystem: true, protocol: false, resources: true, budget: 40_000,
  },
};

/** The short project brief: its first section, at most this many characters. */
export const SHORT_BRIEF_MAX = 1_500;

/** Milestone resources read for one job. Bounded. */
export const RESOURCE_LIMIT = 30;

export const MORE_HINT = 'call get_project_context';
const CUT_MARK = `… (cut to fit: ${MORE_HINT})`;
/** A section cut to fit the budget keeps at least this much. */
const MIN_CUT_KEEP = 200;

export type AgentContextSectionKey =
  | 'protocol'
  | 'projectBrief'
  | 'glossary'
  | 'decisions'
  | 'milestone'
  | 'sources'
  | 'designSystem'
  | 'resources'
  | 'task';

/** ADR-0016, decision 4: most stable first, so prompt caching reuses the opening. */
export const SECTION_ORDER: readonly AgentContextSectionKey[] = [
  'protocol',
  'projectBrief',
  'glossary',
  'decisions',
  'milestone',
  'sources',
  'designSystem',
  'resources',
  'task',
];

const SECTION_TITLES: Record<AgentContextSectionKey, string> = {
  protocol: 'Design-system protocol',
  projectBrief: 'Project brief',
  glossary: 'Glossary',
  decisions: 'Decisions',
  milestone: 'Milestone',
  sources: 'Sources',
  designSystem: 'Figma files',
  resources: 'Milestone resources',
  task: 'Task',
};

export type AgentContextSection = {
  key: AgentContextSectionKey;
  title: string;
  text: string;
  /** Entries left out to fit the budget. */
  omitted?: number;
  /** True when the text itself was cut to fit. */
  cut?: true;
};

export type AgentContext = {
  kind: AgentContextKind;
  budget: number;
  /** Characters of section text inside the budget (the protocol is not counted). */
  chars: number;
  sections: AgentContextSection[];
};

export type AgentContextInput = {
  kind: AgentContextKind;
  project: {
    name: string;
    sourceLinks?: readonly SourceLink[] | null;
  } | null;
  /** From `readProjectContext`. Absent when the kind needs none of it. */
  projectContext?: {
    brief: ReadonlyArray<{ key: BriefFieldKey; label: string; body: string }>;
    terms: ReadonlyArray<{ term: string; definition: string }>;
    decisions: ReadonlyArray<{ number: number; title: string; body: string }>;
  } | null;
  milestone?: {
    name: string;
    objective: string;
    goals: readonly string[];
    /** The settled grilling brief, or null. */
    brief: string | null;
    /** A milestone with a design task. Decides the design-system link on a Cursor build. */
    visual?: boolean;
  } | null;
  /** What the runner is told to read: from `runnerSources`. */
  sources?: readonly RunnerSource[];
  resources?: ReadonlyArray<{ title: string; url: string | null }>;
  /** Resources beyond the read limit. */
  resourcesMore?: number;
  task?: { title: string; detail?: string | null } | null;
  /** Assist only: the milestone form as the person has it. */
  formText?: string | null;
  /** The design-system protocol text. Sent only where the kind's rule says so. */
  protocol?: string;
};

/* ---------- text helpers ---------- */

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `term` appears in `text` as a whole word or phrase, ignoring case. */
export function namesTerm(text: string, term: string): boolean {
  const needle = term.trim();
  if (!needle) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(needle)}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

/* ---------- section text ---------- */

export function projectBriefText(
  brief: ReadonlyArray<{ label: string; body: string }>,
  mode: 'yes' | 'short',
): string {
  const set = brief.filter((field) => field.body.trim() !== '');
  if (set.length === 0) return '';
  if (mode === 'short') {
    const first = set[0];
    return clip(`${first.label}: ${first.body}`, SHORT_BRIEF_MAX);
  }
  return set.map((field) => `${field.label}: ${field.body}`).join('\n\n');
}

function termLine(term: { term: string; definition: string }): string {
  return `- ${term.term}: ${term.definition}`;
}

function decisionLine(decision: { number: number; title: string; body: string }): string {
  const head = `- ${decision.number}. ${decision.title}`;
  return decision.body ? `${head}: ${decision.body}` : head;
}

/** Glossary order (ADR-0016): terms named in the milestone or task text first, then the rest; each group alphabetical. */
export function orderTerms<T extends { term: string }>(terms: readonly T[], namedIn: string): T[] {
  const named: T[] = [];
  const rest: T[] = [];
  for (const term of terms) (namesTerm(namedIn, term.term) ? named : rest).push(term);
  named.sort((a, b) => byName(a.term, b.term));
  rest.sort((a, b) => byName(a.term, b.term));
  return [...named, ...rest];
}

/** Newest first: the highest decision number first. */
export function orderDecisions<T extends { number: number }>(decisions: readonly T[]): T[] {
  return [...decisions].sort((a, b) => b.number - a.number);
}

/**
 * As many lines as fit in `max` characters, in order, then
 * "N more: call get_project_context" when any were left out.
 */
export function fitLines(lines: readonly string[], max: number): { text: string; omitted: number } {
  const total = lines.join('\n');
  if (total.length <= max) return { text: total, omitted: 0 };
  const kept: string[] = [];
  let used = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const omittedIfStop = lines.length - kept.length - 1;
    const note = `${omittedIfStop} more: ${MORE_HINT}`;
    const add = (kept.length ? 1 : 0) + line.length;
    // Room for this line plus the note for whatever is still after it.
    const after = omittedIfStop > 0 ? 1 + note.length : 0;
    if (used + add + after > max) break;
    kept.push(line);
    used += add;
  }
  const omitted = lines.length - kept.length;
  const note = `${omitted} more: ${MORE_HINT}`;
  return { text: kept.length ? `${kept.join('\n')}\n${note}` : note, omitted };
}

function milestoneText(milestone: NonNullable<AgentContextInput['milestone']>): string {
  const parts = [`Name: ${milestone.name}`];
  if (milestone.objective.trim()) parts.push(`Objective: ${milestone.objective.trim()}`);
  const goals = milestone.goals.map((goal) => goal.trim()).filter(Boolean);
  if (goals.length) parts.push(`Goals:\n${goals.map((goal) => `- ${goal}`).join('\n')}`);
  if (milestone.brief) parts.push(`Brief:\n${milestone.brief}`);
  return parts.join('\n\n');
}

function sourceLine(source: RunnerSource): string {
  const tag = source.main ? ' (main source)' : '';
  const note = source.note ? `: ${source.note}` : '';
  return `- ${source.name}${tag}: ${source.url}${note}`;
}

/** What each built file holds, for the prompts. */
const BUILT_FILE_TEXT: Record<BuiltSlot, string> = {
  app: 'App file (real screens and overlays)',
  website: 'Website file (real pages)',
  marketing: 'Marketing file (campaign artwork)',
};

/** The project's Figma files as the Context tab, MCP and prompts see them (ADR-0016, decision 5; ADR-0018). */
export type DesignSystemView = {
  /** The Design System file, or null when the slot is empty. */
  marked: { name: string; url: string } | null;
  /** The file a Screens task works in when it names none: the App file, or the only built file. */
  app: { name: string; url: string } | null;
  /** The App, Website and Marketing files. */
  files: Array<{ slot: BuiltSlot; name: string; url: string }>;
  /** The Figma sources, listed in the prompt when a file is missing. */
  figma: Array<{ name: string; url: string }>;
  /** The prompt text of the Figma files section. */
  text: string;
};

/**
 * The project's Design System file and the App, Website and Marketing files
 * built from it. With the Design System file or every built file missing, the
 * text says so and lists the Figma sources. The one rule: prompts and MCP read
 * it from here.
 */
export function designSystemView(
  links: readonly SourceLink[] | null | undefined,
  sources: ReadonlyArray<{ kind: string; name: string; url: string }>,
): DesignSystemView {
  const file = (link: SourceLink | null) => (link ? { name: link.name, url: link.url } : null);
  const marked = file(designSystemLink(links));
  const app = file(defaultBuiltLink(links));
  const files = builtFileLinks(links).map((link) => ({ slot: link.slot as BuiltSlot, name: link.name, url: link.url }));
  const figma = sources.filter((source) => source.kind === 'figma').map(({ name, url }) => ({ name, url }));
  const lines: string[] = [];
  if (marked && files.length === 1 && marked.url === files[0].url) {
    lines.push(`One file holds the reusable parts and the screens. ${marked.name}: ${marked.url}`);
  } else {
    lines.push(
      marked
        ? `Design System file (reusable parts, published library). ${marked.name}: ${marked.url}`
        : 'Design System file: none added yet. Every project needs one.',
      ...files.map((entry) => `${BUILT_FILE_TEXT[entry.slot]}. ${entry.name}: ${entry.url}`),
    );
    if (files.length === 0) lines.push('App, Website or Marketing file: none added yet.');
    if (files.length > 1) {
      lines.push(
        app
          ? `Work in the file the task names. When it names none, use ${app.name}.`
          : 'Work in the file the task names. When it names none, stop and ask which file.',
      );
    }
  }
  if (!marked || files.length === 0) {
    if (figma.length === 0) lines.push('The project has no Figma source.');
    else lines.push('The Figma sources:', ...figma.map((source) => `- ${source.name}: ${source.url}`));
  }
  return { marked, app, files, figma, text: lines.join('\n') };
}

/** The design-system section's prompt text. */
export function designSystemText(
  links: readonly SourceLink[] | null | undefined,
  sources: readonly RunnerSource[],
): string {
  return designSystemView(links, sources).text;
}

function resourceLine(resource: { title: string; url: string | null }): string {
  return resource.url ? `- ${resource.title}: ${resource.url}` : `- ${resource.title}`;
}

function taskText(task: NonNullable<AgentContextInput['task']>): string {
  const detail = task.detail?.trim();
  return detail ? `${task.title}\n\n${detail}` : task.title;
}

/* ---------- assembly ---------- */

function sectionLength(sections: readonly AgentContextSection[]): number {
  return sections.filter((s) => s.key !== 'protocol').reduce((sum, s) => sum + s.text.length, 0);
}

/**
 * The sections a job of this kind gets, in the fixed order, within its budget.
 * Over budget, the glossary and decisions are trimmed first (relevant terms
 * and newest decisions kept); then, as a last resort, the longest remaining
 * section is cut.
 */
export function buildAgentContext(input: AgentContextInput): AgentContext {
  const rule = AGENT_CONTEXT_RULES[input.kind];
  const budget = rule.budget;
  const fixed = new Map<AgentContextSectionKey, string>();
  const ctx = input.projectContext ?? null;
  const sources = input.sources ?? [];

  if (rule.protocol && input.protocol) fixed.set('protocol', input.protocol);
  if (rule.projectBrief !== 'no' && ctx) {
    const text = projectBriefText(ctx.brief, rule.projectBrief);
    if (text) fixed.set('projectBrief', text);
  }
  if (rule.milestone === 'form') {
    const form = input.formText?.trim();
    if (form) fixed.set('milestone', form);
  } else if (input.milestone) {
    fixed.set('milestone', milestoneText(input.milestone));
  }
  if (rule.sources && sources.length) fixed.set('sources', sources.map(sourceLine).join('\n'));
  const wantsDesignSystem = rule.designSystem === 'visual' ? input.milestone?.visual === true : rule.designSystem;
  if (wantsDesignSystem && input.project) {
    fixed.set('designSystem', designSystemText(input.project.sourceLinks, sources));
  }
  if (rule.resources && input.resources?.length) {
    const lines = input.resources.map(resourceLine);
    if (input.resourcesMore) lines.push(`${input.resourcesMore} more resources on the milestone page.`);
    fixed.set('resources', lines.join('\n'));
  }
  if (input.task) fixed.set('task', taskText(input.task));

  // Glossary and decisions share what the fixed sections leave.
  const fixedChars = [...fixed].filter(([key]) => key !== 'protocol').reduce((sum, [, text]) => sum + text.length, 0);
  let room = Math.max(0, budget - fixedChars);
  const namedIn = [input.milestone ? milestoneText(input.milestone) : '', input.formText ?? '', input.task ? taskText(input.task) : ''].join('\n');
  const termLines = rule.glossary && ctx ? orderTerms(ctx.terms, namedIn).map(termLine) : [];
  const decisionLines = rule.decisions && ctx ? orderDecisions(ctx.decisions).map(decisionLine) : [];
  const termNeed = termLines.join('\n').length;
  const decisionNeed = decisionLines.join('\n').length;
  let termRoom = termNeed;
  if (termNeed + decisionNeed > room) {
    // Each gets half; what one leaves unused goes to the other.
    termRoom = Math.min(termNeed, Math.max(Math.floor(room / 2), room - decisionNeed));
  }
  const trimmed = new Map<AgentContextSectionKey, { text: string; omitted: number }>();
  if (termLines.length) {
    const fit = fitLines(termLines, termRoom);
    trimmed.set('glossary', fit);
    room -= fit.text.length;
  }
  if (decisionLines.length) trimmed.set('decisions', fitLines(decisionLines, room));

  const sections: AgentContextSection[] = [];
  for (const key of SECTION_ORDER) {
    const text = fixed.get(key);
    if (text !== undefined) {
      sections.push({ key, title: SECTION_TITLES[key], text });
      continue;
    }
    const fit = trimmed.get(key);
    if (fit) {
      sections.push({
        key,
        title: SECTION_TITLES[key],
        text: fit.text,
        ...(fit.omitted ? { omitted: fit.omitted } : {}),
      });
    }
  }

  // Last resort: the fixed sections alone are over budget. Cut the longest.
  for (let guard = 0; guard < sections.length && sectionLength(sections) > budget; guard += 1) {
    const excess = sectionLength(sections) - budget;
    const longest = sections
      .filter((s) => s.key !== 'protocol' && !s.cut)
      .sort((a, b) => b.text.length - a.text.length)[0];
    if (!longest) break;
    const keep = Math.max(MIN_CUT_KEEP, longest.text.length - excess - CUT_MARK.length);
    if (keep >= longest.text.length) break;
    longest.text = `${longest.text.slice(0, keep).trimEnd()}${CUT_MARK}`;
    longest.cut = true;
  }
  return { kind: input.kind, budget, chars: sectionLength(sections), sections };
}

/** The sections as one markdown block, for a template's context slot. */
export function renderAgentContext(context: Pick<AgentContext, 'sections'>): string {
  return context.sections.map((section) => `## ${section.title}\n\n${section.text}`).join('\n\n');
}

/**
 * The full view (ADR-0016, decision 1): every project-level section with no
 * budget and nothing trimmed, for MCP `get_project_context` and the Context
 * tab. The glossary is alphabetical and decisions newest first, as in a job's
 * context; there is no milestone, task or protocol.
 */
export type FullAgentContextInput = {
  project: { name: string; sourceLinks?: readonly SourceLink[] | null };
  projectContext: NonNullable<AgentContextInput['projectContext']>;
  sources: readonly RunnerSource[];
};

export type FullAgentContext = {
  sources: RunnerSource[];
  designSystem: DesignSystemView;
  sections: AgentContextSection[];
};

export function buildFullAgentContext(input: FullAgentContextInput): FullAgentContext {
  const { projectContext: ctx, sources } = input;
  const designSystem = designSystemView(input.project.sourceLinks, sources);
  const texts = new Map<AgentContextSectionKey, string>();
  const brief = projectBriefText(ctx.brief, 'yes');
  if (brief) texts.set('projectBrief', brief);
  if (ctx.terms.length) texts.set('glossary', orderTerms(ctx.terms, '').map(termLine).join('\n'));
  if (ctx.decisions.length) texts.set('decisions', orderDecisions(ctx.decisions).map(decisionLine).join('\n'));
  if (sources.length) texts.set('sources', sources.map(sourceLine).join('\n'));
  texts.set('designSystem', designSystem.text);
  const sections: AgentContextSection[] = [];
  for (const key of SECTION_ORDER) {
    const text = texts.get(key);
    if (text !== undefined) sections.push({ key, title: SECTION_TITLES[key], text });
  }
  return { sources: [...sources], designSystem, sections };
}
