/**
 * The Figma design-system protocol the portal serves to agents through
 * `get_design_system_protocol` and `GET /api/v1/context/design-system`.
 * Every Warehaus project's Figma file follows it, so every design task reads
 * the same rules. Decided in ADR-0012; the research behind the structure is
 * `docs/design/design-system-research.md`.
 * The portal only stores and serves this text. It never calls a model.
 */
export const DESIGN_SYSTEM_PROTOCOL_VERSION = 1;

export const DESIGN_SYSTEM_PROTOCOL = `# Warehaus design-system protocol

How every Warehaus project is designed in Figma. Read it before any design task, in any project. It replaces any older per-project Figma rules.

## One file per project

- Each project has exactly one Figma file: its **design-system file**. Everything the project designs lives there: primitives, components, patterns, templates and screens.
- A new design-system file starts as a copy of the **Warehaus starter template**. The template has the pages, page names and documentation blocks, and no brand values.
- Each file is standalone and owns its own primitives. No library is shared across clients or projects.
- The project's design-system file is the one Figma source link marked as the design system file on the project's Project Details tab in the Portal. Staff mark it there; the Context tab shows it read-only. Read it with \`get_project_context\` (\`designSystemUrl\`); the runner puts it in every design task and in the planner's prompt. When Figma source links exist but none is marked, the runner lists them instead.
- If a milestone has design tasks and the project has no design-system link, the first design task is **Set up design system**: copy the starter template, fill in the primitives from the project's code or brand, and add it as a Figma source link on Project Details, marked as the design system file. No screen task runs until that task is Done and Peter has approved it.
- Do not create any other Figma file for the project. No new file outside the project's own design-system file, no parallel copy of a page or screen.
- Nothing is published. Components are local to the file. Do not publish the file as a library.

## Pages

Every design-system file has these eight pages, in this order, and no others:

1. **Read me**: the cover (project, Portal project link, repository, file owner), the file map with one line per page, the rules (a short mirror of this protocol) and the token map. The cover is the file thumbnail.
2. **Primitives**: no components. The variable collections shown as swatches, scales and the type ramp, each labelled with its CSS name. Text styles and effect styles are documented here.
3. **Components**: atoms, then molecules, in two sections.
4. **Patterns**: organisms, overlays (modals, sheets, toasts, menus, popovers, confirms) and repeated compositions, in sections by kind.
5. **Templates**: page layouts with slots, such as the app shell or a list or detail page. Each has a 1440 and a 390 component.
6. **Screens**: only truly unique screens, one section per screen.
7. **Exploration**: options waiting on Peter. Empty when nothing is open.
8. **Archive**: retired frames. Nobody builds from it.

## The five layers

- **Primitives**: the tokens, as Figma variables: color, type, spacing, radius, elevation and motion. Not frames.
- **Components**: atoms (one element that cannot be split, such as Button, Icon, Chip, Input) and molecules (a few atoms working as one, such as Field or Menu item), with every variant and state.
- **Patterns**: organisms (a self-contained region, such as a header or a task card), overlays, and repeated compositions, built from components.
- **Templates**: page layouts with slots. A slot is an instance swap to a \`Slot\` placeholder, or a native Figma slot where the file has them.
- **Screens**: only truly unique screens. Each screen is a Template instance with its slots filled. States are variants, never copied screens.

Build bottom up. If a screen needs something that is not there, add it to the right layer first, then use it.

## Variables: two tiers, two modes

- Two collections:
  - \`Primitives\` (tier 1, raw values, one mode \`Value\`): color scales, space, radius, size, type, motion. Raw colors are hidden from the fill picker; scales code uses directly (space, radius, type) stay pickable.
  - \`Theme\` (tier 2, semantic aliases, modes \`Dark\` and \`Light\`): \`bg\`, \`surface\`, \`fg\`, \`muted\`, \`border\`, \`accent\`, \`accent-hover\`, \`danger\` and so on. Every value is an alias to a \`Primitives\` variable. Only \`Theme\` colors show in the fill, stroke and text pickers.
- Semantic names say role, then state (\`accent-hover\`, \`accent-press\`). Never name a semantic token after its color.
- Dark and Light are variable modes. 1440 and 390 are frame sizes, never modes. There is no Theme or Mode property on any component.
- Composite values a variable cannot hold become styles with the CSS name: effect styles for shadows, text styles built from type variables.
- Automatic token sync between Figma and code is out of scope. Keep them in step by hand.

## Naming mirrors code

- A variable's leaf name is the CSS custom property without \`--\`. Group folders (\`color/\`, \`space/\`) are only for browsing. Set each variable's Web code syntax to \`var(--<leaf>)\`.
- A raw value with no CSS name yet gets a scale name (such as \`gray-18\`) and its description says it is Figma-only until code adopts it.
- Components are named \`<Layer>/<Name>\`, where the name matches the code component: \`Atom/Button\`, \`Molecule/Field\`, \`Pattern/Task card\`, \`Pattern/Overlay/Confirm\`, \`Template/App shell\`.
- Property order: \`Variant\`, \`Size\`, \`State\`, then booleans, then instance swaps, then text properties.
- Property names are Title Case. Values are the code's literal prop values (\`State=waiting-for-build\`, \`Sheet=center\`). Interaction states with no prop use lowercase \`default\`, \`hover\`, \`focus\`, \`pressed\`, \`disabled\`, \`loading\`, \`empty\`, \`error\`.
- A slot is a boolean \`Show <Slot>\` paired with an instance swap \`<Slot>\` (\`Show Leading Icon\` and \`Leading Icon\`). Other booleans read as a yes or no question (\`Is Peter\`). Text properties name the content (\`Label\`, \`Helper\`).
- Screen sections are \`<letter><2 digits> · <Screen>\`, such as \`P07 · Milestone page\`. Frames are \`<Area> / <View> - <1440 or 390> <Dark or Light>\`.
- No em dashes, "v2", "final", "new", dates or "(proposal)" in names. Status lives in the section description or the Portal.

## Variants carry the states

- A component with more than one look is a component set. Hover, focus, pressed, disabled, loading, empty, error, open and every status are variants. A component state never gets its own screen.
- A page-level state (empty list, first run, whole-page error) gets its own screen only when the layout changes structurally. Otherwise it is a variant of the content region.
- Lay each set out as a grid with a label row and column, so every combination is visible.
- A component set is never a whole screen.
- Screens and patterns use instances only. No raw frame stands in for a component, and no instance is detached.

## Screens: Dark and Light at 1440 and 390

- Each screen section has a SCREEN row and, when the screen opens overlays, an OVERLAYS row.
- Only 1440 Dark and 390 Dark are built by hand, then made components. 1440 Light and 390 Light are instances of them with the \`Theme\` mode set to Light. Edit only the Dark components; never detach a Light instance.
- The OVERLAYS row holds instances of the overlays from Patterns, not drawn copies. An overlay frame holds only the overlay, with no page behind it.

## Read me and documentation blocks

The guidelines live in the file. There is no separate document.

- The **Read me** page holds the cover, the file map, the rules and the token map.
- Beside every component set and pattern, on its left, sits one \`Doc/Block\` instance (480 px wide, vertical auto layout). Top to bottom:
  1. Header: name, layer, code component path, one-line status.
  2. Purpose: when to use it and when not to.
  3. Anatomy: an instance with numbered markers and a legend.
  4. Variants and properties: property, values, and the code prop each maps to.
  5. States: a pointer to the set's grid, and the rule for any state that is not obvious.
  6. Do and don't: at least one pair of instances, each with a one-line reason.
  7. Dark and Light: the same instance twice, with the \`Theme\` mode set to Dark, then Light.
  8. Changelog: date · who · what, newest first.
- Every component also has a short description: when to use it and the code component it maps to.

## Iterating

- Iterate in place. Change the component, pattern, template or screen itself. Never copy a screen or a page to make a new version.
- Every edit adds one line to the Changelog of its section or documentation block: date · who · what · node IDs · source.
- While you edit a section, put a lock line at the top of its Changelog: \`🔒 <who> editing <what> since <time>\`. Remove it when done. Do not edit a section someone else has locked.
- Side-by-side options go only on the **Exploration** page. Once Peter picks one, apply it in place and move the options to **Archive**.
- Archive, never delete. Move, never copy. Record moves and renumbers where the project keeps its Figma ID map.

## Approval

- Design comes first: Dark and Light at 1440 and 390, approved by Peter before build.
- An approval request links the component sets or patterns that changed and the one screen that uses them (its 1440 Dark frame). Peter never gets a deck of state screens.
- A design task's done note lists the URLs of the sections it changed, one per line.
- Peter approves in Grok Bot or the Portal, never in Notion.

## Adopting the protocol

Each project adopts this protocol in its own milestone, at the latest at its next visual milestone. Until then, its existing Figma file stays as it is and nobody restructures it inside an unrelated milestone.
`;
