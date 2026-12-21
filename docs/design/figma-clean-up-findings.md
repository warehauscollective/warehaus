# Figma clean up: findings for Peter

Milestone: Figma Design file clean up. File: Warehaus Studio (`TS3DcaCgrIdYf0jhvnMy3k`), page Portal - Component Library (`151:5387`). Moves are in `docs/design/figma-id-map.md`.

This list is for Peter's review. No token was created and no code was changed. Later tasks in the milestone add their own rows.

## Task 01: Set up design system (primitives)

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
