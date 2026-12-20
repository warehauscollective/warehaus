# Page width and Page header: design

Design for the Portal milestone "Dec 20 UI tweaks", task 01. Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-20 under `docs/design/figma-protocol.md`. Nothing was moved or archived, so `figma-id-map.md` has no new rows. The library is not published.

Two shared UI patterns, each one component in Portal - Component Library and one shared React component that every Portal tab uses:

- **Page width**: how wide page content runs and where it sits in the window.
- **Page header**: the breadcrumb, title and tabs at the top of a page, pinned while you scroll.

Avoid: wrapper, container, sticky nav.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| `Organism/Page header` (new set, 5 variants) | [`1516:18077`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1516-18077) | Component Library / Organisms |
| `Organism/Page width` (new set, 4 variants) | [`1517:18027`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1517-18027) | Component Library / Organisms |
| `Organism/Milestones` Size=1440 list: rows and cards fill the width (they were fixed at 1108) | `1164:28948` | Projects / Local components |
| Project page, canonical screen: Page header (full) and Page width | [`1166:13111`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1166-13111) (1440 Dark), `1166:13344` (390 Dark), Light `1166:13112`, `1166:13345` | Projects / P02 · Project page, SCREEN |
| Project page at 1920 | `1519:57104` (Dark), `1519:57441` (Light) | P02, SCREEN |
| Project page, scrolled | `1519:57778` (1440 Dark), `1519:58659` (390 Dark), `1519:59320` (1920 Dark); Light `1519:58282`, `1519:59042`, `1519:59697` | P02, SCREEN |
| Milestone page, canonical screen: Page header (full, with status pill) and Page width | [`1166:14090`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1166-14090) (1440 Dark), `1166:14307` (390 Dark), Light `1166:14091`, `1166:14308` | Projects / P03 · Milestone overview, SCREEN |
| Milestone page at 1920 | `1520:59966` (Dark), `1520:60630` (Light) | P03, SCREEN |
| Milestone page, scrolled | `1520:61123` (1440 Dark), `1520:62382` (390 Dark), `1520:63595` (1920 Dark); Light `1520:61768`, `1520:63077`, `1520:64209` | P03, SCREEN |

How the new frames are made:

- The 1920 frames are instances of the 1440 Dark component, resized to 1920. They show the page stretching with the window, so they follow every change to 1440 Dark.
- `Scrolled - 1440 Dark` and `Scrolled - 390 Dark` are components, 900 and 844 tall (one window). Each holds an instance of the canonical screen moved up by the scroll distance, with the pinned layers on top: the compact Page header, the Floating Sidebar and the dock. `Scrolled - 1920` is an instance of `Scrolled - 1440 Dark` at 1920.
- Light frames are instances on the Light variable mode, as everywhere.

Changelog lines: P02 (`1520:64823`), P03 (`1520:64824`), Component Library Organisms (`1520:75971`).

## Tokens

| Token | Value | Source |
|---|---|---|
| Page width cap | 1920 px. Above that the page stays centred, equal space on both sides. | new |
| Side margin, 1024 and up | 40 px. The Floating Sidebar sits in the left gutter (24 inset + 244 + 24 gap), so content starts 292 px from the page edge. | new |
| Side margin, 640 to 1023 | 24 px | new |
| Side margin, under 640 (390) | 16 px | new |
| Reading width | 720 px max, aligned left | new |
| Pinned background | `--nav-bg` (Figma `surface/nav`), the dock's see-through fill | existing |
| Pinned blur | 40 px backdrop blur (`backdrop-blur-2xl`; Figma `blur/nav`) | existing |
| Pinned border | 1 px bottom border in `--nav-border` (Figma `border/nav`), shown only after the page scrolls | existing token |

What uses which width:

- Full Page width: tables, lists, the milestone list, the task board, the project summary.
- Reading width (720): briefs, descriptions, notes and Account forms. Left aligned inside the Page width.
- Out of scope, keep their own widths: modals, auth screens, the Mac app window.

![Page width](screenshots/page-width-component-set.png)

## Page width component

`Organism/Page width`, `Size` × `Show guides`.

| `Size` | Window | Content width |
|---|---|---|
| `wide` | 2560 | Page capped at 1920 and centred (320 each side); content 1588 |
| `desktop` | 1440 | 1108 (292 left, 40 right) |
| `tablet` | 768 | 720 (24 each side) |
| `phone` | 390 | 358 (16 each side) |

On screens it is an instance behind the content, stretched to the frame, with Show guides off. Turn Show guides on to check the margins and the reading width.

## Page header component

`Organism/Page header`, `Size` × `State` × `Actions`.

| Variant | When |
|---|---|
| `Size=desktop, State=full, Actions=inline` | Top of the page, 1024 and up |
| `Size=desktop, State=compact, Actions=inline` | Scrolled, actions fit in the row |
| `Size=desktop, State=compact, Actions=more` | Scrolled, actions do not fit: all go into the More menu |
| `Size=phone, State=full, Actions=inline` | Top of the page, under 1024 |
| `Size=phone, State=compact, Actions=inline` | Scrolled, under 1024 |

Properties: `Title` (text), `Description` (text), `Show status` (milestone pages only), `Show description`, `Show actions`, `Show border` (on once the page has scrolled; always on for compact).

Contents:

- **Desktop full**: breadcrumb (back control and the full trail, current crumb muted), title (Geist SemiBold 30), status pill (milestone only), description (Geist 14, muted), actions on the right, tabs row.
- **Desktop compact** (64 tall): back control, breadcrumb trail ending with a separator, title (Geist SemiBold 18), status pill (milestone only), tabs, then the actions or the More trigger on the right. Description, runner chip and the rest of the full header scroll away.
- **Phone full**: top bar (back arrow and the parent name, then Menu), title (Geist SemiBold 28), description, status pill (milestone only), actions (wrapping), tabs.
- **Phone compact**: two rows only. Top bar (back arrow, page title truncated, Menu), then the tabs, which scroll sideways.

Breadcrumb trail:

- Project page: `Projects / Warehaus Portal`.
- Milestone page: `Projects / Warehaus Portal / Visitor Check-In`.
- Phones: the back arrow goes to the parent (Projects from a project, the project from a milestone). Going back returns to the tab you came from.

Every Portal tab (Dashboard, Projects list, project detail, milestone detail, Resources, Activity, Account) uses the Page header and keeps it pinned. Tabs without a full-to-compact change (Dashboard, Projects list, Resources, Activity, Account) use State=full with no breadcrumb back control where there is no parent, and show the border once scrolled. Pages stop setting their own max width or header layout.

![Page header](screenshots/page-header-component-set.png)

## Settled open items

1. **Scroll distance.** The border shows as soon as the page scrolls (scroll top above 0). The header turns compact at 96 px of scroll on desktop and 64 px on phones, and grows back to full under 48 px (desktop) and 32 px (phones). The gap stops it flickering at the threshold. With reduce motion on it switches without animating; otherwise the change is 200 ms ease-out on height and opacity.
2. **Tablet breakpoints.** Margins are 16 px under 640, 24 px from 640 to 1023, and 40 px from 1024 up. 1024 is also where the Floating Sidebar and the desktop dock start (the Portal's existing `lg`). Under 1024 the page uses the phone header and top bar.
3. **Desktop More menu.** Actions stay inline in the compact row when there are at most two of them and the window is 1280 or wider. Otherwise all of them move into one More menu (the `Atom/Trigger/More` trigger at the right end), in the order the full header shows them. The runner status chip never goes into the compact row or the menu; it stays in the full header.
   - Project page: New milestone, Deploy to main (Peter only). Three things in the full header, so the compact row uses More.
   - Milestone page: the one primary action of its status (Review milestone, Go, Approve, Approve designs) stays inline.
   - Phones: actions are never pinned. They sit in the full header and scroll away.

## Copy

- Breadcrumb crumbs: `Projects`, the project name, the milestone name. Separator `/`. Mono 12, uppercase.
- Phone top bar: `Menu`.
- More menu items use the button labels as they appear in the full header: `New milestone`, `Deploy to main`, `Review milestone`.
- Tabs keep their current labels: project `Milestones`, `Context`, `Activity`, `Project details`, `Deploys`; milestone `Overview`, `Tasks · 8`, `Reviews · 2`, `Activity`.

## Screens

| | |
|---|---|
| Project page, scrolled 1440 Dark | ![](screenshots/page-header-project-scrolled-1440-dark.png) |
| Milestone page, scrolled 1440 Dark | ![](screenshots/page-header-milestone-scrolled-1440-dark.png) |
| Project page, scrolled 390 Dark | ![](screenshots/page-header-scrolled-390-dark.png) |

## Notes for build

- One React component each: `PageWidth` and `PageHeader` in `apps/portal`. The 1108 px cap at `ProjectsContent.tsx:369` goes away.
- The pinned header sits inside the Page width column. Content scrolls under it and shows through the blur.
- The Floating Sidebar and the dock keep their current fixed positions.
- On the milestone page the brief, resources and review cards keep their widths in the left column at 1920; the loop and review cards above them and the Details panel follow the Page width.
- The 1440 Dark milestone frame had the dock over the Edit all details row before this task; that overlap is unchanged.
- Full-to-compact build (project page, task 04): the page passes `compact`, `full`, `tabs` and `compactActions` to `PageHeader` and renders it inside its `data-page-scroll` scroller, as a direct child of the content column. The full part (breadcrumb, title, description, actions) scrolls away; the pinned row (tabs, then the compact lead and actions once compact) sticks at the top of the scroller, so the page height never changes and nothing jumps. On phones the back row is published through `phoneTopBar.ts` and drawn by `MobileMenu` (parent name at the top, page title once compact); the pinned row holds only the tabs.
- Full-to-compact build (milestone page, task 05): `MilestoneDetailView` passes the same slots. Full: the trail `Projects / project / milestone` (`milestoneHeaderTrail` in `milestoneHeader.ts`; on Tasks the milestone crumb and back lead to the overview), the title with the status pill (`milestone-header-status`, a plain `StatusChip`; the Details panel keeps the status control), the subtitle and the milestone actions menu. Compact: back control, `Projects / project /`, the milestone name and the status pill, then the milestone tabs. Desktop compact actions, in order: the status move (`Move to <next>`, it presses the Details panel's play button) and Milestone actions (it scrolls back to the full header and opens the actions menu). Two actions stay inline at 1280 and up, otherwise More. The Deploy fix back link and the description stay in the scrolling body. Phones: the milestone publishes its back row to the phone top bar (back to the project, the milestone name once compact) and the milestone tabs pin under it. Going back keeps the project tab you came from: clearing `?milestone=` no longer re-reads the project tab from the address (`projectPageSearchKey`).

## Before and after (task 05)

`screenshots/dec-20-ui-tweaks/`: every Portal tab in `/preview` (fixtures) at 1440, 1920 and 390, Dark and Light. `before-*` is `main` before this milestone (f2867ac); `after-*` is this branch. `*-project-scrolled-*` and `*-milestone-scrolled-*` are the project and milestone pages (`?details=ship`) scrolled 400px: the compact pinned row on desktop, the phone top bar with the tabs pinned under it at 390. Names are `<when>-<tab>[-scrolled]-<width>-<theme>.png`.

Found in these checks and fixed in the shared `PageHeader`: the pinned row's right end ran under the fixed Notices bell (now inset 32px on desktop), and at 1440 the compact lead squeezed the milestone tabs (now capped at 48% of the row; the title truncates first).
