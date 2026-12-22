# Figma clean up: findings for Peter

Milestone: Figma Design file clean up. File: **Warehaus Portal Design System** (`E9GFLqViSvJOhiykGlZP62`), the Portal's design-system file. Moves are in `docs/design/figma-id-map.md`, section Warehaus Portal Design System.

This list is for Peter's review. No token was created and no code was changed. Later tasks in the milestone add their own rows.

## Task 06: Work on the correct design file (primitives)

Peter asked for the work to happen in Warehaus Portal Design System, not Warehaus Studio. Task 01's primitives clean-up was redone here. The file already existed from the Warehaus starter template, with its eight pages, the `Primitives` (84 variables, mode Value) and `Theme` (23 variables, Dark and Light) collections and the Primitives page swatches, so no file was copied. Under the design-system protocol the primitive-level components (atoms) sit on the Components page in the Atoms section (`1:78`); the Primitives page holds only variables.

What changed:

- The Atoms section is split into 18 sections sorted A to Z: Avatar, Badge, Bevel, Button, Checkbox, Chip, Favicon, Icon, Indicator, Input, Link, Logo, Mode toggle, Overlay, Radio, Switch, Tag, Text. Each entry is one main component or component set with its Doc/Block on its left. The section Changelog stays at the top left with a new line. Molecules (`1:79`) are untouched.
- Duplicates were re-pointed, then moved with their Doc/Blocks to Archive, section Components clean up · Atoms (`42:106811`): Atom/Portal/Button to Atom/Button Kind=Primary (37 instances, label kept in the Label property), Atom/Links/Switch to Atom/Switch (14), Atom/Links/Staff only tag to Atom/Tag/Visibility Staff only (18). The three spec frames (Button loading, Building indicator live, Favicon on tab bars) moved there too.
- Renamed after apps/portal code: Atom/ButtonSpinner, Atom/PortalCheckbox, Atom/PortalRadio, Atom/BuildingIndicator, Atom/StatusTriangleIndicator, Atom/Input (was Atom/Portal/Input). Feature-named atoms moved under their category: Atom/Tag/Link type, Atom/Tag/Visibility, Atom/Badge/Invite status. The Portal/ prefix went from Atom/Text Link and Atom/Error Text, since the whole file is the Portal. Atom/Icon property Style is now Variant (the `variant` prop).
- Atom/Button: Kind Secondary is now Outline (OutlineButton), a Label text property drives every variant, and State=disabled (opacity 0.55, as in code) was added for Primary, Outline and Ghost. The Primary label is Geist SemiBold (PrimaryButton uses weight 600), so the re-pointed Portal/Button instances look the same.
- Every atom has a description naming its code component and when to use it, and its Doc/Block's Code and Changelog fields were updated (Name too, where renamed).
- Bound to existing `Primitives` variables: 155 paddings and gaps (`s-1` to `s-6`), 9 radii (`radius-sm`, `radius-pill`), 24 font sizes (`t-xs`, `t-sm`). Fills and strokes were already bound to `Theme`, except the brand artwork below.

### Missing tokens

These values have no matching variable or text style. They stay unbound until Peter approves a token. A text style was applied only where family, weight, size, line height and letter spacing all matched; none did.

| Value | Node (first) | Where it is used |
|---|---|---|
| Text Geist SemiBold 12, line height auto | `4:23007` | Atom/Avatar initials |
| Text Geist Medium 12/18 | `4:23118` | Atom/Badge/Invite status |
| Text Geist Mono Regular 11, auto, 4% | `4:23060` | Atom/Badge/Recap, Stage, Status; Atom/Indicator/Published |
| Text Geist SemiBold 14, auto | `4:22977` | Atom/Button Primary. Style `label` is Medium 14/140% |
| Text Geist Medium 14, auto | `4:22979` | Atom/Button Outline, Danger, Ghost, Approve; Atom/Core/Button. `label` (14/140%) would make the button taller |
| Text Geist Medium 13, auto | `4:23085` | Atom/Chip/Filter |
| Text Geist Mono Regular 11, auto | `4:23086` | Atom/Chip/Filter count, Atom/SourceChip, Atom/SourceLinkKind |
| Text Geist Mono Regular 10, auto, 8% | `4:23092` | Atom/SourceChip, Atom/Tag/Sample data |
| Text Geist Regular 10/15 | `4:23101` | Atom/SourceChip |
| Text Geist Mono Medium 11/16 | `4:23102` | Atom/SourceChip |
| Text Geist Regular 14, auto | `8:118663` | Atom/Core/Input. `body-sm` is 14/160% |
| Text Geist Mono Regular 11, auto, 8% | `4:23077` | Atom/Tag/Audience |
| Text Geist Mono Regular 11/17 | `4:23104` | Atom/Tag/Link type |
| Text Geist Medium 11/17 | `4:23111` | Atom/Tag/Visibility |
| Text Inter Medium 14 and Inter Regular 12 | `8:118531` | Atom/Bevel sample labels (Inter, not Geist) |
| Fills `#1f1f1f`, `#ffffff`; strokes `#9647ff`, white 12% | `4:23330` | Atom/Favicon (brand artwork, not a theme colour) |
| Fill `#252525` | `9:27703` | Atom/Logo/Mark artwork |
| Fill black 10% | `4:23133` | Atom/Overlay/Scrim (code uses `--scrim`, which has no fill variable at 10%) |
| Padding 10 and 3, gap 6 | `4:23116` | Atom/Badge/Invite status |
| Padding 2 | `4:23537` | Atom/SourceLinkKind, Atom/Logo/Mark, Atom/Tag/Link type, Atom/Tag/Visibility |
| Padding 7, gap 5 | `4:23109` | Atom/Tag/Visibility |
| Padding 6 | `4:23134` | Atom/Trigger/More |
| Padding 12.8 | `8:118790` | Atom/Input (0.8rem in code) |
| Padding 13 | `8:118664` | Atom/Core/Input |
| Padding 20 | `8:118598` | Atom/Core/Button. `panel-padding` is 20 but names a panel, so it was not used |
| Gap 10, 18 | `9:27702`, `8:117855` | Atom/Logo, Logo/Mark, Logo/Type |
| Padding and gap 40, gap 80 | `8:118609` | Component set frames (grid spacing, not part of the component) |
| Radius 5 | `4:23005` | Component set frames (the dashed outline, not part of the component) |
| Radius 4 | `4:23137` | Atom/PortalCheckbox (code: 4) |
| Radius 8 | `8:118802` | Atom/Input reveal button, Atom/PortalRadio |
| Radius 13 | `8:118831` | Atom/Input focus ring |
| Radius 7, 9, 14 | `4:23330`, `4:23134`, `9:27703` | Atom/Favicon, Atom/Trigger/More, Atom/Logo/Mark |
| Radius 1, 1.5 and 2 | `4:22737` | Atom/Icon artwork (glyph shapes, not layout) |

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| Atom/Switch, 40 by 22 | NewResourceForm and NotificationSettings 40 by 22; ResourceDetail 44 by 26 with an 18 px thumb | The ResourceDetail switch has no Figma size |
| Atom/Links/Switch, smaller (archived) | No second switch size in code | Its instances now use Atom/Switch at 40 by 22. Peter sees the size change in review |
| Atom/Button Kind=Ghost: no border, label in fg | GhostButton: 1px `--border` border, `--muted` text | Library not changed; for Peter to decide |
| Atom/Button Kind=Danger and Approve | No component in primitives.tsx; styled at the call site | Kept as Kind values |
| Atom/Button hover, pressed, focus | Code has a press scale and a focus ring, no hover colour | No variants added |
| Atom/Badge/Stage, Status, Recap; Atom/Tag/*; Atom/Indicator/Published | All are `Pill` in primitives.tsx | Names differ; Figma splits Pill by use |
| Atom/Avatar, Atom/Chip/Filter, Atom/Trigger/More, Atom/Text Link, Atom/Error Text, Atom/Mode Toggle, Atom/Dock/Button | No shared code component; drawn inline | |
| Atom/Input State=Empty, Focus, Filled | No shared Input; PasswordInput covers Type=Password | State values are capitalised, unlike the lowercase interaction states in the protocol |
| Atom/Icon, Name and Variant only | Icon also takes `size` (2xs to xl) and `color` | Sizes are done by scaling the instance |
| Atom/Core/Button, Atom/Core/Input | Not in apps/portal (Warehaus Core brand) | Kept, described as Core only; Portal uses Atom/Button and Atom/Input |
| No Figma atom | Eyebrow, Surface, Section in primitives.tsx | Eyebrow is the text style `ds-eyebrow`. Surface and Section are layout, for the components task |
| Atom/Overlay/Scrim (retired) | The overlay supplies the scrim | Kept for its 69 instances |

### Open for Peter

- The brief says no separate documentation frames, but the design-system protocol puts a Doc/Block beside every component set, and this file has one for each. The Doc/Blocks were kept, paired with their component in each section.
- The Portal project's Context has no Design system (Figma) link yet (`designSystemUrl` is empty; the file is only a source link). Staff set it on the Context tab.

## Task 01: Set up design system (primitives), in the wrong file

Superseded by Task 06. This work was done in Warehaus Studio (`TS3DcaCgrIdYf0jhvnMy3k`), page Portal - Component Library (`151:5387`), which is a read-only archive. It is left as history; nobody builds from it.

What changed:

- The Atoms section (`1148:8964`) is now **Primitives**, split into 13 named sections sorted A to Z: Avatar, Badge, Button, Checkbox, Chip, Favicon, Icon, Indicator, Input, Overlay, Radio, Switch, Tag. It sits before Molecules and Organisms. Each section holds only main components or component sets.
- Duplicates were re-pointed, then moved to Archive — Portal (section `1555:156433`): Atom/Links/Switch to Atom/Switch, Atom/Links/Staff only tag to Atom/Tag/Visibility (Staff only), Portal/Button to Atom/Button (Kind=Primary, label kept).
- Spec frames and the Atoms changelog (not components) moved to the same Archive section.
- Portal/Input moved from Style Guide into Primitives / Input as Atom/Input.
- Renamed after code: Atom/PortalCheckbox, Atom/PortalRadio, Atom/ButtonSpinner, Atom/BuildingIndicator, Atom/StatusTriangleIndicator, Atom/Input. Atom/Button Kind Secondary is now Outline (OutlineButton). Atom/Icon property Style is now Variant (the `variant` prop). Feature-named atoms moved under their category: Atom/Tag/Link type, Atom/Tag/Visibility, Atom/Badge/Invite status.
- Atom/Button gained a Label text property and State=disabled (opacity 0.55, as in code) for Primary, Outline and Ghost. Its Primary label is now Geist SemiBold (PrimaryButton uses weight 600), so the re-pointed Portal/Button instances look the same.
- Every primitive main component has a description naming its code component and when to use it.
- Bound to existing variables: 3 colours (Portal/Semantic), 38 paddings and gaps (`space/1` to `space/4`), 5 radii (`radius/pill`, `radius/portal-button`, `radius/sm`).

### Missing tokens

These values have no matching variable or text style. They stay unbound until Peter approves a token. Text was bound only when a style matched family, weight, size and letter spacing without changing the layer's height. No style matched.

| Value | Node (first of each) | Where it is used |
|---|---|---|
| Text Geist SemiBold 12, line height auto | `281:7655` (2 nodes) | Atom/Avatar initials |
| Text Geist Medium 12/18 | `540:6877` (2) | Atom/Badge/Invite status |
| Text Geist Mono Regular 11, auto, letter spacing 4% | `278:7658` (17) | Atom/Badge/Recap, Stage, Status; Atom/Indicator/Published |
| Text Geist SemiBold 14, auto | `281:7633` (3) | Atom/Button Primary (code: 14px, weight 600, normal line height). `Live/Portal/Button` is 14/21 and would make the button taller |
| Text Geist Medium 14, auto | `281:7635` (8) | Atom/Button Outline, Danger, Ghost, Approve. `Warehaus/Label/Button` (14/120%) changes the height |
| Text Geist Medium 13, auto | `281:7645` (2) | Atom/Chip/Filter |
| Text Geist Mono Regular 11, auto | `281:7646` (8) | Atom/Chip/Filter count, Atom/SourceChip, Atom/SourceLinkKind |
| Text Geist Mono Regular 10, auto, 8% | `278:7670` (4) | Atom/SourceChip, Atom/Tag/Sample data |
| Text Geist Regular 10/15 | `458:27529` (1) | Atom/SourceChip |
| Text Geist Mono Medium 11/16 | `458:27530` (1) | Atom/SourceChip |
| Text Geist Mono Regular 11, auto, 8% | `278:7711` (2) | Atom/Tag/Audience |
| Text Geist Mono Regular 11/17 | `516:4879` (1) | Atom/Tag/Link type |
| Text Geist Medium 11/17 | `522:6300` (2) | Atom/Tag/Visibility |
| Fill `#1f1f1f` | `1420:12252` (2) | Atom/Favicon tile (brand artwork, not a theme colour) |
| Padding 10 left and right, 3 top and bottom, gap 6 | `540:6875` (2) | Atom/Badge/Invite status |
| Padding 2 top and bottom | `1485:16104` (5) | Atom/SourceLinkKind, Atom/Tag/Visibility |
| Padding 7 left and right, gap 5 | `522:6296` (2) | Atom/Tag/Visibility |
| Padding 12.8 top and bottom | `147:953` (9) | Atom/Input (0.8rem in code) |
| Radius 4 | `1261:8159` (2) | Atom/PortalCheckbox (code: 4) |
| Radius 8 | `1275:10435` (8) | Atom/Input reveal button, Atom/PortalRadio |
| Radius 13 | `153:6491` (3) | Atom/Input focus ring |
| Radius 7 | `1420:12252` (1) | Atom/Favicon |
| Radius 1, 1.5 and 2 | `281:7624` (17) | Atom/Icon artwork (glyph shapes, not layout) |

There are no Color, Spacing or Type sections on the page. Those foundations are the variable collections (Portal/Semantic, Brand/Spacing, Brand/Radius, Brand/Typography) and the text styles. The brief allows one main component or component set per entry, so no swatch frames were drawn.

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| Atom/Switch, 40 by 22 | NewResourceForm and NotificationSettings 40 by 22; ResourceDetail 44 by 26 with an 18 px thumb | The ResourceDetail switch has no Figma size |
| Atom/Links/Switch, 32 by 18 (archived) | No 32 by 18 switch in code | Its Links panel instances now use Atom/Switch at 40 by 22. Peter sees the size change in review |
| Atom/Button Kind=Ghost: no border, label in fg | GhostButton: 1px `--border` border, `--muted` text | Library not changed; for Peter to decide |
| Atom/Button Kind=Danger and Approve | No component in primitives.tsx; styled at the call site | Kept as Kind values |
| Atom/Button hover, pressed, focus | Code has a press scale and a focus ring, no hover colour | No variants added; the press and focus visuals are motion and outline only |
| Atom/Badge/Status | Pill with taskStatusColor; StatusBadge (filled, chevron) only for In review | Names differ |
| Atom/Badge/Stage | Pill, plus two local StageBadge functions (ClientScreens, DashboardHome) | Names differ |
| Atom/Tag/Audience, Atom/Tag/Link type, Atom/Tag/Sample data | Pill | Names differ |
| Atom/Avatar | No shared Avatar component | |
| Atom/Input State=Empty, Focus, Filled | No shared Input; PasswordInput covers Type=Password | State values are capitalised, unlike the lowercase interaction states in the protocol |
| Atom/Icon, Name and Variant only | Icon also takes `size` (2xs to xl) and `color` tokens | Sizes are done by scaling the instance |
| No Figma primitive | Eyebrow, Surface, Section in primitives.tsx | Eyebrow is the text style Warehaus/Eyebrow. Surface and Section are layout, so they belong to the components task |
| Atom/Overlay/Scrim (retired) | The prototype overlay supplies the scrim | Kept because 103 instances still use it on Library and Projects |

### Open for Peter

- The Portal - Component Library page has a banner, set 2026-12-20 in "Figma Design Skills Update", that marks it archived and read only, and AGENTS.md says the same. This milestone's brief says all edits happen in Warehaus Studio, so this task edited the page anyway. Decide which file is canonical before the components and patterns tasks run.
