// The one fill function every runner prompt uses (ADR-0016, decision 6).
// Templates stay here in `prompts/*.md`; the Portal sends the Agent context
// sections for the job kind on the claim's `context` field, and each prompt
// builder fills its template slots from those sections when they are there.
// An older Portal sends no `context`: the builders then fall back to the
// milestone fields, as before.

/** Untrusted milestone or project text, fenced so the agent does not follow instructions inside it. */
export function fenceUntrusted(label, value) {
  const text = String(value ?? '').replaceAll('<<<', '').replaceAll('>>>', '');
  return `<<<${label}>>>\n${text}\n<<<END ${label}>>>`;
}

/** Replaces every `{{key}}` with its value; a key with no value becomes ''. */
export function fill(template, values) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => (key in values ? String(values[key]) : ''));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A `## Heading` section of a template, up to the next `## ` heading or the end. */
function sectionPattern(heading) {
  return new RegExp(`\\n## ${escapeRegExp(heading)}\\n[\\s\\S]*?(?=\\n## |$)`);
}

/**
 * Fills the template. `drop` maps a `## Heading` to the slot it holds: when that
 * slot is empty the whole section goes, so a prompt never shows an empty heading.
 */
export function fillPrompt(template, values, drop = {}) {
  let source = template;
  for (const [heading, key] of Object.entries(drop)) {
    if (!values[key]) source = source.replace(sectionPattern(heading), '');
  }
  return fill(source, values);
}

/** Fence labels for the Portal's section keys. */
const SECTION_LABELS = {
  projectBrief: 'PROJECT BRIEF',
  glossary: 'GLOSSARY',
  decisions: 'DECISIONS',
  milestone: 'MILESTONE',
  sources: 'SOURCES',
  designSystem: 'DESIGN SYSTEM',
  resources: 'RESOURCES',
  task: 'TASK',
};

/** The project sections, shown together under one heading in a prompt. Stable first. */
export const PROJECT_SECTION_KEYS = Object.freeze(['projectBrief', 'glossary', 'decisions']);

/** True when the claim carries Agent context (a Portal with ADR-0016). */
export function hasAgentContext(context) {
  return Array.isArray(context?.sections);
}

/** The claim's context sections by key, with blank or malformed ones left out. */
export function contextSections(context) {
  const out = new Map();
  if (!hasAgentContext(context)) return out;
  for (const section of context.sections) {
    if (!section || typeof section.key !== 'string' || typeof section.text !== 'string') continue;
    const text = section.text.trim();
    if (!text || out.has(section.key)) continue;
    const title = typeof section.title === 'string' && section.title.trim() ? section.title.trim() : section.key;
    out.set(section.key, { key: section.key, title, text });
  }
  return out;
}

/**
 * One section as prompt text. The design-system protocol is Portal text, not
 * milestone data, so it goes in a plain markdown fence; everything else is
 * fenced as untrusted.
 */
export function sectionBlock(section) {
  if (section.key === 'protocol') return ['~~~~markdown', section.text.replaceAll('~~~~', '~~~'), '~~~~'].join('\n');
  return fenceUntrusted(SECTION_LABELS[section.key] ?? 'CONTEXT', section.text);
}

/** One section's fenced text, or '' when the context does not have it. */
export function contextSection(context, key) {
  const section = contextSections(context).get(key);
  return section ? sectionBlock(section) : '';
}

/**
 * Several sections, in the order given, each under a `### Title`, or '' when
 * none are there.
 */
export function contextSectionsBlock(context, keys) {
  const sections = contextSections(context);
  return keys
    .map((key) => sections.get(key))
    .filter(Boolean)
    .map((section) => `### ${section.title}\n\n${sectionBlock(section)}`)
    .join('\n\n');
}
