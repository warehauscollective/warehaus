# Design-system research: one Figma structure for every Warehaus project

Milestone "Figma Design Skills Update", task 01. Status: waiting on Peter. Peter approves this structure before any Figma change; it is the milestone's first design approval. No Figma file was changed for this note.

The question: how do strong design systems lay out a Figma file, and what single structure should every Warehaus project file copy from the starter template? The brief has already settled five layers (Primitives, Components, Patterns, Templates, Screens), two variable tiers, Dark and Light as modes, 1440 and 390 as frame sizes, nothing published, and guidelines that live in Figma.

## The six systems on four points

| System | Page structure | Variable tiers and naming | Variant and property naming | Documentation blocks |
|---|---|---|---|---|
| **Atomic Design** (Brad Frost) | Five stages: atoms, molecules, organisms, templates, pages. It names no Figma layout, but most teams give each stage a page or section. | Tokens are not a stage in the original model. Later writing adds them below atoms. No naming rule. | None. The model is about composition, not properties. | Pattern Lab shows a description, the code and a "lineage" list (where the pattern is used and what it uses). |
| **Material 3** (Google kit) | A cover and getting-started page, then styles (color, type, shape, elevation), then components, roughly one page each, then examples. | Three tiers: reference (`md.ref.palette.primary40`), system (`md.sys.color.primary`), component (`md.comp.filled-button.container.color`). Light and Dark are modes; contrast levels are more modes. | Title Case properties. States are words: `State=Enabled`, `Hovered`, `Focused`, `Pressed`, `Disabled`. Booleans such as `Show icon`. | Per component: overview, anatomy with numbered callouts, specs, usage guidelines with do and don't pairs, accessibility. |
| **Polaris** (Shopify) | One components library file, with foundations (tokens, icons) kept apart from components. | A scale tier (`--p-space-400`, `--p-border-radius-200`) and a semantic color tier by role: `--p-color-bg-surface`, `--p-color-text-secondary`, `--p-color-bg-fill-critical`, with `-hover` and `-active` suffixes for states. | Properties follow the React props: `variant` (primary, secondary, plain), `tone` (critical, success), `size` (slim, medium, large). | Web docs: purpose, examples, props, best practices, content guidelines, accessibility, with do and don't. |
| **Atlassian** (ADS) | Separate libraries for foundations and components. Each component sits on the canvas beside its usage notes. | Base tokens (raw palette, such as Blue500) are hidden from designers. Design tokens are semantic, dot named: `color.text.subtle`, `color.background.neutral.hovered`, `elevation.surface.raised`, `space.200`. CSS is `--ds-*`. Light and Dark are themes. | States sit in the token name (`.hovered`, `.pressed`) and in a `State` property. Appearance and spacing follow the React props. | Usage page: when to use, anatomy, best practices, content guidelines, accessibility. Note: in ADS, "primitives" means layout components (Box, Stack, Inline), not tokens. |
| **Primer** (GitHub) | A Primer Primitives library (variables only) kept apart from the Primer Web components library. | Three tiers: base (raw scales), functional (`fgColor-muted`, `bgColor-accent-emphasis`, `borderColor-default`, `shadow-resting-small`), and component tokens (`button-primary-bgColor-rest`). Figma variables use the CSS names. States are `rest`, `hover`, `active`, `disabled`. | Property names mirror the React props, so `variant`, `size` and the slot props read the same in Figma and code. | Per component: overview, anatomy, options, accessibility, and usage guidelines with do and don't images. |
| **Simple Design System** (Figma) | Cover, components grouped by type, then examples split into sections (compositions) and pages (templates). The same structure exists in a React repo, linked by Code Connect. | Collections for primitives (raw color, size) and a semantic `Color` collection with Light and Dark modes: `Background/Brand/Default`, `Text/Default/Secondary`. The code syntax is `--sds-color-background-brand-default`, so the variable path mirrors the CSS name. | Title Case: `Variant=Primary`, `State=Hover`, `Size=Medium`. Boolean plus instance-swap pairs for slots: `Has Icon Start` with `Icon Start`. | Light. A description on each component and the docs in code. It shows the structure, not a documentation habit. |

### What they agree on

1. **Two or three token tiers.** Raw values sit at the bottom, and designers never apply them directly. Semantic aliases sit above and change by mode. Material and Primer add a third, per-component tier. We stop at two (brief); a component token is added only when code has one.
2. **Semantic names say role, then state.** `bg`, `surface`, `fg`, `border`, plus `-hover`, `-press` and so on. Nobody names a semantic token after its color.
3. **Variable names mirror code.** Primer and SDS put the CSS name in each variable's code syntax, so Dev Mode shows the variable designers picked.
4. **Properties mirror component props.** Polaris, Primer and SDS keep property and value names aligned with React. Our ADR-0006 rule already does this.
5. **Slots are a boolean plus an instance swap.** That beats variant explosion.
6. **Docs sit beside the component** and repeat one layout: purpose, anatomy, variants and properties, states, do and don't, accessibility. Only Material and Atlassian show Dark and Light side by side; we make it required.

## Recommendation

### Page list and order

Every project file has these eight pages, in this order, with no others:

1. **Read me**: the cover (project, Portal project link, repository, file owner), the file map (one line per page), the rules (a short mirror of the protocol) and the token map table. The cover is the file thumbnail.
2. **Primitives**: no components. One section shows the variable collections as swatches, scales and the type ramp, each labelled with its CSS name. Text styles and effect styles are documented here.
3. **Components**: atoms, then molecules, in two sections. Each component set has its documentation block on its left.
4. **Patterns**: organisms, overlays (modals, sheets, toasts, menus, popovers, confirms) and repeated compositions, in sections by kind. Each pattern has a documentation block.
5. **Templates**: page layouts with slots, such as the app shell or a list or detail page. Each has a 1440 and a 390 component. Slots use an instance swap to a `Slot` placeholder, or Figma's native slots where the file has them.
6. **Screens**: only truly unique screens, one section per screen, named `<letter><nn> · <Screen>`. Each section keeps the current SCREEN row (1440 Dark and 390 Dark by hand, Light as instances on the Light mode) and its Changelog. Its OVERLAYS row holds instances of Patterns overlays, not drawn copies. Each screen is a Template instance with filled slots.
7. **Exploration**: options waiting on Peter. Empty when nothing is open.
8. **Archive**: retired frames. Move, never copy; nobody builds from it.

A Portal-sized product fits on one Screens page, with sections ordered by tab letter (O, D, P, R, V, A).

### Variable collections and tiers

Two collections. The tokens come from three CSS files. Note that `apps/portal/src/app/globals.css`, named in the task, does not exist. The Portal's tokens are in:

- `packages/tokens/dist/tokens.css`: scales.
- `packages/ui/src/styles/brand.css`: `--ink`, `--paper`, and the `.ds-scope` semantic set the Portal draws with.
- `apps/portal/src/styles/global.css`: Portal-only aliases and the compact-density overrides.

| Collection | Tier | Modes | Contents (Portal) | Scoping |
|---|---|---|---|---|
| `Primitives` | 1, raw | one (`Value`) | `color/ink`, `color/paper`, the neutral steps behind the oklch literals (`color/gray-18`, `gray-27`, `gray-34`…), the status hues; `space/s-1`…`s-11`; `radius/radius-sm`, `radius`, `radius-lg`, `radius-pill`; `size/icon-2xs`…`icon-xl`; `type/t-xs`…`t-3xl`, `lh-*`, `ls-*`, `font-display`, `font-body`, `font-mono`; `motion/speed` (180). | Raw colors are hidden from the fill picker. Space, radius and type scales stay pickable, because code uses `--s-4` and `--radius` directly. |
| `Theme` | 2, semantic aliases | `Dark`, `Light` | `color/bg`, `bg-2`, `surface`, `surface-2`, `fg`, `muted`, `faint`, `border`, `border-2`, `ring`, `accent`, `accent-hover`, `accent-press`, `accent-fg`, `accent-tint`, `success`, `warning`, `warn`, `danger`, `danger-text`, `scrim`; `effect/scrim-blur`. Every value is an alias to `Primitives`, set per mode exactly as `.ds-scope` and `:root.light .ds-scope` set it. | Only `Theme` colors show in the fill, stroke and text pickers. |

Rules:

- **The leaf name is the CSS name without `--`.** Group folders (`color/`, `space/`) are only for browsing. Every variable's Web code syntax is `var(--<leaf>)`.
- A raw value with no CSS name today (an oklch literal) gets a scale name such as `gray-18`. That name is marked Figma-only in its description until code adopts it. Automatic sync is out of scope.
- Composite tokens Figma variables cannot hold become styles with the CSS name. These are `modal-shadow` (effect style) and `ease` (noted on the Primitives page, used as the prototype's custom bezier). The type classes become text styles built from variables: `type-display-expressive`, `type-heading`, `ds-eyebrow`, `ds-lead`, `ds-mono`, body.
- The legacy site aliases (`--background`, `--foreground`, the cyan `--accent`, the Dream, Design and Develop pillars) are not in the Portal file. They belong to the website's own file when it adopts the protocol.
- Compact density stays in code only. There is no Density mode.
- 1440 and 390 are frame sizes, never modes.

### Naming rules

- **Pages**: exactly the eight names above.
- **Components**: `<Layer>/<Name>`, where the name matches the React component: `Atom/Button`, `Molecule/Field`, `Pattern/Milestone panel`, `Pattern/Overlay/Runner status`, `Template/App shell`. The Components page keeps Atom and Molecule as name prefixes and sections. Organisms become `Pattern/`.
- **Property order**: `Variant`, `Size`, `State`, then booleans, then instance swaps, then text properties.
- **Property names** are Title Case. **Values** are the code's literal values (ADR-0006, Peter, 2026-11-25): `State=waiting-for-build`, `Sheet=center`. Interaction states with no prop use lowercase `default`, `hover`, `focus`, `pressed`, `disabled`, `loading`, `empty`, `error`. So the brief's example `State=Hover` is written `State=hover`.
- **Slots** are a boolean `Show <Slot>` paired with an instance swap `<Slot>`, such as `Show Leading Icon` and `Leading Icon`. Other booleans read as a yes or no question (`Is Peter`). Text properties name the content (`Label`, `Helper`).
- There is no Theme or Mode property; Dark and Light come from `Theme` modes.
- Screen sections and frames keep the existing pattern, for example `P07 · Milestone page` and `Projects / Milestone page - 390 Light`. Names carry no em dashes, "v2", "final", "new" or dates.
- **Glossary**: in our glossary, "Primitives" means tokens (as in Primer). It does not mean Atlassian's layout components.

### Documentation-block layout

There is one `Doc/Block` component, a 480 px wide vertical auto-layout frame on the left of every component set and pattern. It is filled through its slots, so every block looks the same. Top to bottom:

1. **Header**: the name, the layer, the code component path (`apps/portal/src/components/...`) and a one-line status.
2. **Purpose**: when to use it and when not to, in one or two sentences.
3. **Anatomy**: an instance with numbered markers and a legend that names each part.
4. **Variants and properties**: a table of property, values, and the React prop each maps to.
5. **States**: a pointer to the set's grid, which shows every state, plus the rule for each state that is not obvious.
6. **Do and don't**: at least one pair of instances, each with a one-line reason.
7. **Dark and Light**: the same instance twice, side by side, with the `Theme` mode set to Dark and then to Light.
8. **Changelog**: date · who · what, newest first.

The Read me page uses the same block for the file itself. There is no separate document; this repo's `docs/design/figma-protocol.md` points to the file.

Peter approves this structure before the Figma tasks run.
