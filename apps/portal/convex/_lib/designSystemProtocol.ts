/**
 * The Figma design protocol the portal serves to agents through
 * `get_design_system_protocol` and `GET /api/v1/context/design-system`.
 * Every Warehaus project's Figma files follow it, so every design task reads
 * the same rules. Decided in ADR-0012 and ADR-0018 (file slots, publish step).
 * Project-neutral: a project's own file links are on its Project Details.
 * The portal only stores and serves this text. It never calls a model.
 */
export const DESIGN_SYSTEM_PROTOCOL_VERSION = 2;

export const DESIGN_SYSTEM_STARTER_URL = 'https://www.figma.com/design/GXimqkJADqq2Cprb0v3ZBT';
export const APP_STARTER_URL = 'https://www.figma.com/design/EOGTkBZsh9KglUqVHpP4cK';

export const DESIGN_SYSTEM_PROTOCOL = `# Warehaus design-system protocol

How every Warehaus project is designed in Figma. Read it before any design task, in any project. It replaces any older per-project Figma rules.

## A project's Figma files

- Every project has a Design System file. It is the base: every other file is built from it.
  - The **Design System file** holds reusable parts only: foundations, primitives, patterns and templates, with neutral sample content. It is published as a library.
  - An **App file** holds an app's real screens and overlays, with real copy, built from instances of that library.
  - A **Website file** holds a site's real pages, and a **Marketing file** holds campaign artwork, built the same way.
- A project has the App, Website and Marketing files it needs: one, or several of a kind. They are its **built files**. What this protocol says about the App file holds for each of them.
- Work in the built file the task names. When it names none, use the App file, or the only built file there is. With several and no App file, stop and ask.
- Example: \`ConfirmDialog\` is in the Design System file. "Archive project" is an instance of it, with its real copy, in the App file.
- Small one-off work, such as a single marketing template, may stay in one file that does both jobs.
- No library is shared between projects. Each project owns its own foundations.
- Staff add each file to its slot in **Figma files** on the project's Project Details tab in the Portal: Design system (required), App, Website and Marketing. A one-file project has the same link in two slots. Read them with \`get_project_context\` (\`designSystem.files\`, \`designSystemUrl\`, and \`appFileUrl\` for the file to use when a task names none).
- Do not create any other Figma file for the project, and no parallel copy of a page, part or screen.

## Set up design system

If a milestone has design tasks and the project has no Design System file or no built file, the first design task is **Set up design system**. It creates only what is missing:

- Design System file: a copy of the Design System starter (${DESIGN_SYSTEM_STARTER_URL}). Fill in the foundations from the project's code or brand.
- Built file: a copy of the App starter (${APP_STARTER_URL}), named for its use: App, Website or Marketing.

Staff then add each link to its slot on Project Details. Never edit or publish a starter. No other design task runs until this one is Done and Peter has approved the result.

## Pages

Design System file: **Cover**, **Docs** (the rules and how to use the library), **Brand & Foundations**, **Primitives**, **Patterns**, **Templates**, **Proposals** (options waiting on Peter), **_Utilities** (private helpers), **Archive**.

App, Website or Marketing file: a start page, one page per area of the product, site or campaign, and **Playground** (screen options waiting on Peter).

- An existing file keeps its own page names. Find the page that does the job; do not add a second one.
- Top-level sections sit side by side with a 240px gap, so each can grow downward.
- Agents never build from Proposals, Playground or Archive.

## Layers

- **Foundations**: the tokens (color, type, spacing, radius, elevation, motion), icons and logo.
- **Primitives**: single parts, such as Button, Input, Chip or Field, with every variant and state.
- **Patterns**: self-contained regions, overlays and repeated compositions, built from primitives.
- **Templates**: page layouts with slots, at 1440 and 390.
- **Screens**: real pages, in the built files only.

One exception in naming: the variable collection called \`Primitives\` holds raw token values. It keeps that name and has nothing to do with the Primitives layer.

## Design system first, then screens

Every visual milestone has two kinds of design task, in this order.

**1. Design system.** Works only in the Design System file.

- Check the library first and reuse what fits. Add only what is missing. If nothing is missing, change nothing and say so.
- Adding a variant or a property is fine. Renaming or removing one, or changing a default look, is a **breaking change**: do it only when the milestone calls for it, and list the screens it affects.
- Each new part gets a tile in the right numbered section, with its Doc/Block on the left.

**2. Screens.** Works only in the built file the task names.

- Before drawing, check that every library part the screens need is published and current. If one is not, stop and name it. Never draw a local stand-in, and never detach an instance.
- Lay out pages and overlays from library instances. A new screen starts from a published template. An existing screen keeps its structure until a milestone redesigns it.
- If a screen needs a part the library does not have, stop and name it. It is Design system work.

## Publishing

- Agents never publish a library. Peter does.
- When a Design system task changed the library, work stops there. Peter gets the changed parts and links, reviews them, publishes in Figma and presses **Published** in the Portal. Screens tasks start after that. If he asks for changes instead, the work goes back to the Design system step.
- When the library did not change, there is no stop.

## Variables

- Two collections in the Design System file: \`Primitives\` (raw values, one mode) and \`Theme\` (semantic aliases, modes \`Dark\` and \`Light\`). Parts and screens use \`Theme\` for color.
- Semantic names say role, then state (\`accent-hover\`). Never name a semantic token after its color.
- Dark and Light are variable modes. 1440 and 390 are frame sizes, never modes. No component has a Theme or Mode property.
- Composite values become styles: effect styles for shadows, text styles for type.
- A built file defines no variables of its own.
- There is no automatic token sync between Figma and code. Keep them in step by hand.

## Naming mirrors code

- A variable's leaf name is the CSS custom property without \`--\`, and its Web code syntax is \`var(--<leaf>)\`.
- Components have flat names that match the React component: \`Button\`, \`Field\`, \`ConfirmDialog\`, \`AppShell\`. No layer prefix.
- Properties are camelCase and match the code's props. Values are the code's literal values.
- A name that starts with \`_\` is private and is not published.
- No "v2", "final", "new", dates or "(proposal)" in names. Status lives in the section description or the Portal.

## Variants carry the states

- Hover, focus, pressed, disabled, loading, empty, error, open and every status are variants in the library, laid out as a labelled grid.
- A component set is never a whole screen.

## Screens and overlays

- One screen per route or tab, in its own numbered section with three groups: **Desktop (1440)**, **Mobile (390)** and **Overlays**.
- Every screen is shown in Dark and Light at 1440 and 390. Build the Dark frame, make it a component, and make Light an instance of it with the \`Theme\` mode set to Light. Edit only the Dark one.
- A state gets its own frame only when the page layout really changes, such as "Filtered empty". Every other state is a variant in the library.
- Each overlay appears once, with its real copy and no page behind it. It gets a 390 version only when its layout differs on mobile.
- Screens get no Doc/Block.

## Doc/Blocks

Beside every primitive, pattern and template, on its left, sits one \`Doc/Block\`: name, layer and code path; purpose; anatomy; properties and the code prop each maps to; states; do and don't; Dark and Light; and a changelog (date · who · what, newest first). Every component also has a short description.

## Iterating

- Iterate in place. Change the part or screen itself, and only what the task needs. Never copy one to make a new version.
- An edit to a library part updates its Doc/Block and adds one changelog line.
- Part options go on **Proposals**, screen options on **Playground**. Once Peter picks one, apply it in place and archive the rest.
- Archive, never delete.

## Approval

- Design comes first: Dark and Light at 1440 and 390, approved by Peter before build. Build tasks stay locked until then.
- An approval request lists the real screens first, so the first link opens the real screen, then any changed Design System sections. At the publish stop, only the Design System links.
- Peter approves in chat or the Portal, never in Notion.

## Adopting the protocol

An existing project switches to a Design System file and built files at its next visual milestone. Until then its Figma file stays as it is, and nobody restructures it inside an unrelated milestone.
`;

/** Which half of the design work a task does (ADR-0018). */
export type DesignStep = 'system' | 'screens';

const DONE_NOTE = 'When the Figma work is done, write `.runner/design-done.txt` and exit.';

const SYSTEM_STEP_RULES = `## This task: Design system step

Work only in the Design System file. Do not touch any other file, and do not publish.

${DONE_NOTE} Put in it, one per line:

1. \`Library: changed\` or \`Library: unchanged\`.
2. When it changed, one line per part: \`New: <part> | <layer> | <what it is>\`, \`Changed: <part> | <layer> | <what changed>\` or \`Breaking: <part> | <layer> | <what changed> | <affected screens, separated by commas>\`.
3. One line per section you changed: \`<section URL with its node-id> | <section name> | <page name>\`. When nothing changed, leave these out.

Example:

    Library: changed
    New: SearchField | Primitives | new component
    Breaking: ListRow | Patterns | subtitle renamed to meta | Projects list, Milestone overview
    https://www.figma.com/design/KEY/Name?node-id=12-34 | 01 · Inputs | Primitives`;

const SCREENS_STEP_RULES = `## This task: Screens step

Work only in the App, Website or Marketing file this task names, from published library instances. When it names none, use the one the Figma files section says to use. Do not change the Design System file.

First check every library part you need, in Figma. If one is missing, or is changed but not published, draw nothing: write one line to \`.runner/blocked.txt\` that names it, such as \`Unpublished part: SearchField (Primitives)\`, and stop.

${DONE_NOTE} Put one line per section you changed: \`<section URL with its node-id> | <section name> | <page name>\`.`;

const SETUP_STEP_RULES = `## This task: Set up design system

Create only the file that is missing, from its starter, as the protocol says. Do not publish any file.

${DONE_NOTE} Put \`Library: changed\` on the first line if you made the Design System file, or \`Library: unchanged\` if it was already there. Then one line per file you made: \`<file URL> | <file name>\`. Staff add each link to its slot on Project Details.`;

/**
 * The protocol as one design task gets it: the shared text, then what this
 * task's step writes and where it stops. A task with no step (written before
 * ADR-0018) gets the shared text only.
 */
export function designTaskProtocol(step: DesignStep | 'setup' | null): string {
  const rules =
    step === 'system' ? SYSTEM_STEP_RULES : step === 'screens' ? SCREENS_STEP_RULES : step === 'setup' ? SETUP_STEP_RULES : null;
  return rules ? `${DESIGN_SYSTEM_PROTOCOL}\n${rules}\n` : DESIGN_SYSTEM_PROTOCOL;
}
