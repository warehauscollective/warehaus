# Figma clean up: findings for Peter

Milestone: Figma Design file clean up. File: **Warehaus Portal Design System** (`E9GFLqViSvJOhiykGlZP62`), the Portal's design-system file. Moves are in `docs/design/figma-id-map.md`, section Warehaus Portal Design System.

This list is for Peter's review. No token was created and no code was changed. Later tasks in the milestone add their own rows.

## Task 10: Lay out the Resources, Activity, Account and Onboarding screens

Page Screens (`1:6`) in Warehaus Portal Design System, built from the file's own Templates, Patterns and Components. Warehaus Studio was read only; it was used only to recover the AuthCard copy. Every screen frame stays. The Light instances follow the Dark components and were not edited.

What changed:

- Each Dark default variant on these screens now holds one Template/Page (`13:931`, Layout=list) instance. Rail tab, Dock tab, breadcrumb, title, description and header actions are set on its nested Floating Sidebar, Dock/Portal and Page header. The header Tabs and the empty Toolbar slot are hidden. The old hand-built layers moved to Archive, section "Screens before Template/Page · Resources, Activity and Account" (`69:18887`), one frame per variant named `<set> · <variant>`. Nothing was deleted.
  - R01 Resources list (`4:149800`): Content Pattern/Resource list.
  - R02 Resource detail (`4:149749`): Content Pattern/Resource detail State=portal-draft.
  - R03 Docs (`4:149509`): Toolbar Pattern/TaskBoard, Content Pattern/Docs.
  - V01 Activity (`4:156849`): Content Pattern/Activity feed. The hand-built rail, header and dock are gone.
  - V02 Staff notices (`4:156807`), V03 Client invites review (`4:156773`): Content Pattern/Staff notices and Pattern/Client invites review.
  - A01 Profile, A03 Your team, A04 Clients, A05 Client detail, A07 Notifications, A08 API tokens, A09 Get the apps, A10 Integrations: Content is Pattern/Account profile, Client team, Client list, ClientDetail, NotificationSettings, API tokens, MacAppCard and Integrations.
  - A02 Team & invites (`4:161634`): Content is the new Pattern/TeamInvites.
  - The overlay variants (Add resource, Edit resource, Publish to client, Invite staff, Invite teammate, the confirms and toasts) already held only the overlay pattern and were not changed.
- Onboarding O01 to O08: every AuthPageShell showed the Sign in card, including Sign up, Forgot password, Check your email and the invite screens. Each shell's nested Pattern/AuthCard now uses its own Flow (login, forgot, reset, signup, check-email, link-expired, accept-invite, decline), State=default.
- O09 Not found and O10 to O12 (emails) were already single pattern instances (Pattern/AuthCard Flow=not-found, Pattern/InviteEmail) and were not changed.
- Added to or fixed in the library first, then used on the screens:
  - Pattern/TeamInvites (`70:106953`, Patterns / Compositions / Account), Size 1440 and 390, with a Note text property, a description naming `TeamInvites` in `apps/portal/src/components/pages/TeamInvites.tsx`, and a Doc/Block (`70:106954`). It was built by moving the A02 tabs, staff list and note, not by copying them.
  - Atom/Bevel (`8:118533`): its Content frame is now a native slot (`72:5640`), as in Warehaus Studio. When the file was localized the slot became a plain frame, so every AuthCard variant built on Bevel lost its body and showed only "Bevel / Layered auth surface".
  - Pattern/AuthCard (`4:9401`): the default signup, check-email, link-expired, accept-invite and decline variants (`4:9446`, `4:9484`, `4:9598`, `4:9613`, `4:9654`, `4:9663`, `4:9696`, `4:9715`, `4:9882`) were refilled through the Bevel slot from Molecule/Field, Molecule/Rule, Atom/Text Link and Atom/Button, with the copy from Warehaus Studio. All 66 variants are now vertical auto layout, and Pattern/AuthPageShell's card hugs its height, so taller cards no longer spill out of the screen.
  - New gaps and paddings are bound to `space/s-1` to `space/s-5`.
- Sets were laid out on one row, Light rows placed under them, and sections resized; no sections overlap. Every changed section, and the AuthCard and Bevel Doc/Blocks, has a Changelog line dated 2026-12-24.

Not rebuilt, left as they were:

- A06 Client task source (`4:161438`): no page shell in the old screen, and the code has no client default task source panel (only `TaskSources` and `TaskSourcesPanel` on the project). Its Linear panel is hand-built, although Pattern/Linear connection exists.
- Pattern/AuthCard: 15 non-default variants still show the empty Bevel, because no screen uses them: signup ready (1440, 390), check-email resend (1440, 390), link-expired enter-email (1440, 390), accept-invite create-password (1440, 390), sign-in (1440), different-account (1440, 390), accepted (1440), cant-use (1440, 390), and decline done (1440). They need the same refill.

### Missing tokens

| Value | Where |
|---|---|
| Width 72 | Key column of the accept-invite details rows in Pattern/AuthCard |

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| ADMIN VIEW and SAMPLE DATA show as outline buttons in the R01 to R03 page headers | They were Atom/Tag/Audience and Atom/Tag/Sample data tags | Page header actions are buttons. Same as P01 in Task 09 |
| Floating Sidebar Tab=Account highlights Clients on every Account screen | Code highlights the current page (Profile, Team & invites and so on) | The sidebar has no selected item property. Peter to decide whether to add one |
| R03 Docs uses Pattern/TaskBoard (To Do, In Progress, Blocked, Done) | The old screen drew a five column board with Inbox, and the 390 frame had a project header and a Tasks by Status block | The library board wins. Peter to check against the code |
| Eyebrow lines such as "● PORTAL · ACCOUNT · ADMIN" are gone | | Page header has no eyebrow; the breadcrumb carries the place |
| A03 390 invite "+" button in the top bar was dropped | | The phone Page header shows no action here |
| A02 390 note now reads "Only Warehaus Staff can invite staff. Client Members and Client Admins are invited from the Clients tab." | The old 390 frame had only the second sentence | One Note property for both sizes |
| Raw frames inside Pattern/TeamInvites: the panel header and column labels | Plain markup in `TeamInvites.tsx` | No atom or molecule exists for them |
| Sign up password strength bars dropped; "Strength: Fair" stays as text | The code draws four bars | No component for the bars |
| AuthCard copy comes from Warehaus Studio's Organism/AuthCard | Not checked against `apps/portal` auth pages | Peter to compare in review |

## Milestone status against its goals

- One entry per component or pattern: done on Components (Tasks 06 and 07) and Patterns (Task 08); duplicates are on Archive.
- Every element inside a pattern is its own component: mostly done. The raw frames left inside patterns are listed in the Task 08, 09 and 10 mismatch tables.
- Variants defined at primitive and component level: done, with the empty AuthCard states above still to refill.
- Screens laid out outside the design system: every tab and Onboarding screen on Screens is now a Template/Page or a single pattern instance, except the screens listed under "Not rebuilt" in Tasks 09 and 10 (P02 New milestone, P03 Deploy fix header, P04 Task visibility, Create task and Attach picker, P06, P07, P08, P10 390 detail headers, A06).
- Missing tokens and mismatches: listed per task above, for Peter's review. No token was created and no code was changed.

## Task 09: Lay out the Dashboard and Projects screens

Page Screens (`1:6`) in Warehaus Portal Design System, built from the file's own Templates, Patterns and Components. Warehaus Studio was read only. Every screen frame stays. The Light instances follow the Dark components, so they were not edited.

What changed:

- Each Dark variant on these screens now holds one Template/Page (`13:931`) instance with its slots filled from the library. The old hand-built layers moved to Archive, section "Screens before Template/Page · Dashboard and Projects" (`56:74399`), one frame per variant named `<set> · <variant>`. Nothing was deleted.
  - D01 Dashboard (`4:44519`): Content is Pattern/Dashboard.
  - D02 Joined as staff (`4:44454`): Content is Pattern/Dashboard State=joined.
  - P01 Projects list (`4:79817`): all 20 variants use Layout=list with Pattern/Project list. FilterMenu, SortMenu and the scrim stay as overlays on top. The New project and New client variants now hold only Pattern/NewProjectForm and Pattern/NewClientForm, with no page behind them.
  - P02 Project page (`4:79220`): the shell variants (`4:79221`, `4:79243`, `53:113533`, `53:114141`) use Toolbar Molecule/ProjectSummary and Content Pattern/Milestones. The Clear runner repository variants hold only ConfirmFrame.
  - P03 Milestone overview (`4:78917`): 1440 uses Layout=detail with Content Pattern/MilestoneDetailView and Aside Pattern/Milestone properties. 390 stacks Milestone properties, then MilestoneDetailView.
  - P04 Milestone tasks board (`4:77481`): Content is Pattern/TaskBoard. The task modal, confirm and portal modal variants hold only the overlay pattern.
  - P05 Project details (`4:76886`): staff view uses Toolbar ProjectSummary and Content Pattern/Project details. Client view uses Pattern/SourceLinks.
  - P09 Milestone activity (`4:80491`): Content is Pattern/MilestoneRunFeed.
  - P10 Project deploys (`4:80530`): Toolbar ProjectSummary, Content Pattern/DeployLog.
  - P11 Project context (`4:80617`): Toolbar Molecule/SubTabRow Selected=resources, Content Pattern/ProjectResources.
- Page header text (crumb, title, description, actions, tabs) is set through Pattern/Page header properties and its nested Button labels, copied from the old screens.
- Added to the library first, then used on the screens. Each one has a description and a Doc/Block:
  - Molecule/ProjectSummary (`55:96887`, Components / Molecules / Stat), Size 1440 and 390, with text properties Client, Project status, Milestones and Next due.
  - Molecule/SubTabRow (`55:96968`, Components / Molecules / Navigation), Size × Selected (brief, glossary, decisions, resources).
  - Pattern/Dashboard gained State=joined (`55:96969` 1440, `55:96997` 390).
  - Pattern/MilestoneDetailView (`55:100195`, Patterns / Compositions / Milestone), Size 1440 and 390.
  - Pattern/Project details (`55:101571`, Patterns / Compositions / Project), Size 1440 and 390, staff only.
- Template/Page (`13:931`): Main padding is bound to `s-6` (1440) and `s-4` (390), so the content width is 1108 and 358. The 1440 variants also bind top `s-9`, bottom `s-11` and gap `s-7`; the 390 variants bind gap `s-6`. This changes every screen that uses the template.
- Sections were resized to fit, and the P03 Light rows were moved so they no longer overlap. Every changed section has a Changelog line dated 2026-12-24.

Not rebuilt, left as they were (hand-built or no library part):

- P02 New milestone and the milestone form AI states: hand-built modal, no pattern.
- P03 Deploy fix header.
- P04 Task visibility, Create task and Attach picker: hand-built, no pattern.
- P06 Task source: no shell in the old screen and no code component found.
- P07 Runner app and P08 Mac app: macOS window chrome, no library component.
- P10 390 deploy detail headers: hand-built Header frame.
- The Scrolled variants: they are instances of the other screens and follow them.

### Missing tokens

Values left unbound in the new components because no `Primitives` variable has them. `panel-padding` (20) and `panel-radius` (12) were not used because they name a panel.

| Value | Where |
|---|---|
| Padding 10 | SubTabRow tabs (32), Dashboard State=joined (2) |
| Padding 20, 28 | MilestoneDetailView (12 and 6), Dashboard State=joined 390 (8 of 20) |
| Gap 2, 6, 20, 28 | Dashboard State=joined (2, 2), MilestoneDetailView (3 of 20), SubTabRow (8 of 28) |
| Radius 12 | MilestoneDetailView cards (8) |
| Font size 10, 13, 15, 18, 28, 30 | ProjectSummary labels (6 of 10), MilestoneDetailView, Dashboard State=joined |

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| Molecule/ProjectSummary is a flat strip of four stats | ProjectSummary in `ProjectsContent.tsx` is a Surface with an icon block | Built from the old screens. Peter to decide whether Figma should follow the code |
| Pattern/Project details | No single code component. The staff Project details tab composes SourceLinks and the runner repository and build agent panels | Named after the tab |
| P01 Admin and Client tags sit in the page header actions | They sat in the old top bar | Template/Page has no top bar slot |
| P02 "Create milestones here…" hint | Shown in code above the milestone list | Dropped, because Pattern/Milestones has no hint slot |
| Raw frames inside the new patterns: D02 notice and cards, MilestoneDetailView section headings | Plain markup in code | No atom or molecule exists for them, so they stay drawn |
| P01 client 1440 variants (`4:80265`, `4:80281`, `4:80298`, `4:80314`) | | Breadcrumb hidden, as in the old screen. A third header action was not carried over |

## Task 08: Clean up the Patterns page

Page Patterns (`1:4`) in Warehaus Portal Design System. Warehaus Studio was not edited. The page keeps its three kind sections, in protocol order left to right: Organisms (`1:80`), Overlays (`1:81`), Compositions (`1:82`).

What changed:

- Each kind section is split into named sections sorted A to Z, with its Changelog at the top left:
  - Organisms: Auth (`52:111143`), Card (`52:111144`), Form (`52:111145`), Milestone (`52:111146`), Navigation (`52:111147`), Page (`52:111148`), Review (`52:111149`), Settings (`52:111150`).
  - Overlays: Confirm (`52:111298`), Menu (`52:111299`), Modal (`52:111300`), Modal body (`52:111301`), Runner (`52:111302`), Toast (`52:111303`). Overlays had no Changelog; one was added (`53:116083`).
  - Compositions: Account (`52:111562`), Activity (`52:111563`), Client (`52:111564`), Dashboard (`52:111565`), Deploy (`52:111566`), Milestone (`52:111567`), Project (`52:111568`), Resource (`52:111569`). Its "Changelog · Account compositions" frame is now the section's Changelog.
- Entries inside each section are sorted A to Z. Each entry is one component set with its Doc/Block on its left. The grid labels of GrillingModal and Page header stay beside their sets.
- Duplicates moved to Archive, section Patterns clean up (`52:110957`), with their Doc/Blocks. Neither had an instance, so there was nothing to re-point:
  - Pattern/Overlay/Modal (`4:1336`): a PortalModal drawn on a 1440 page with a scrim behind it.
  - Pattern/Overlay/Toast/Kanban (`4:20580`): an older Save failed and Moved toast. TaskBoard uses PortalToast, which has `error` and `moved`.
- Also moved to Archive: the GrillingModal Light mode frame (`4:19770`) and its label, because Light comes from the Theme mode, and the PortalModal / Motion spec frame (`31:32570`), because documentation lives in Doc/Blocks.
- Content copies merged: Body/Stage (tile menu) and Body/Stage (tile menu) - ready were the same stage list, with and without Shipped locked. They are now one set, **Pattern/Overlay/PortalModal/Body/Stage** (`52:110678`), with `State=ship-locked|ready-to-ship` (MilestoneStatusControl's values). The nodes were combined, not copied. The copy's Doc/Block moved to Archive.
- Checked and kept, because these are not duplicates:
  - Pattern/Portal/Auth Card is the card that every Pattern/AuthCard variant is built from.
  - Pattern/Portal/Background is the glow inside AuthPageShell.
  - ConfirmFrame and RunnerStatus wrap their Body sets.
  - OwnerMenu and DueDateMenu use the Body/Owner and Body/Due date sets for their 390 sheets.
  - FilterMenu (project list) and MilestoneFilterMenu (milestones) filter different fields.
- Renamed after the apps/portal code: Pattern/ClientDetail (was Client detail) and Pattern/NotificationSettings (was Notification settings). Other names stay as they are, because code comments cite them by name (for example Dock/Portal, Floating Sidebar, Page header) or there is no single code component with that name.
- Descriptions: the five modal bodies that had none (Stage, Owner, Due date, Visibility, What we're delivering) now name their code component and say when to use them. The Doc/Blocks that changed have updated Name, Purpose and Changelog fields.
- Bound to existing `Primitives` variables, in main components only, never inside instances:
  - 6,344 paddings and 4,373 gaps (`s-1` to `s-11`)
  - 879 radii (`radius-sm`, `radius`, `radius-lg`, `radius-pill`)
  - 6,274 font sizes (`t-xs` to `t-3xl`)
- 19 fills and 17 strokes are not bound to `Theme` yet. They are in Build agent (12 and 12), Milestone loop (7 fills) and TaskDetailModal (5 strokes).

### Missing tokens

| Value | Uses on Patterns |
|---|---|
| Padding 2, 3, 5, 6, 7, 10, 14 | 614, 166, 192, 1047, 64, 1932, 1531 |
| Padding 18, 20, 22, 28, 40 | 50, 285, 12, 96, 10. `panel-padding` is 20 but names a panel, so it was not used (as in Tasks 06 and 07) |
| Gap 2, 6, 10, 14, 20 | 690, 603, 954, 120, 74 |
| Gap 11.4 and off-grid values (7.99, 15.99, 23.99) | Fewer than 10 each. They look like rounding errors |
| Radius 2, 3, 4, 5, 6, 8, 9 | 62, 8, 207, 25, 97, 290, 57 |
| Radius 12 | 650. `panel-radius` is 12 but names a panel, so it was not used |
| Radius 14, 16, 20, 22 | 77, 12, 19, 12. `cut` is 22 but names the cut corner, so it was not used |
| Font size 10, 11, 13, 15 | 1034, 1252, 959, 235 |
| Font size 18, 21, 22, 26, 28, 30, 36, 10.56 | 53, 48, 59, 10, 17, 3, 4, 21 |

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| Corner bracket vectors (10 px), drawn on 10 patterns: Project list, ClientDetail, Client list, Resource detail, Account profile, NotificationSettings, API tokens, MacAppCard, Integrations, Resource list | No corner bracket element in apps/portal | Kept as drawn decoration. No atom was added, because the code does not have one. Peter to decide whether the code should get one or the Figma brackets should go |
| Status dots: 514 drawn ellipses (ReviewCard, Milestones, ConfirmFrame/Body, RunnerStatus/Body and others) | Dot, RunnerDotGlyph, FilterCount, drawn inline at each call site | No dot atom, so they stay drawn (as in Task 07) |
| Hidden `_old` icon drawings in MilestoneListCard, Milestones, MilestoneStatusControl and TaskDetailModal (about 275 vectors) | Atom/Icon replaced them | They are hidden, so they do not show. They were kept, not deleted. Peter to decide whether to remove them |
| Pattern/Project list row "warehaus.studio (Internal)" is a drawn frame | PortalRowLink with the Internal tag | Molecule/Row/Project has no internal variant, so the row stays drawn. No Figma-only variant was added |
| Pattern/Overlay/RunnerStatus, Pattern/Portal/Loading, Pattern/Next 404, Pattern/AuthPageShell, Pattern/Portal/Background | Full-page frames at 1440 × 900 or 1440 × 1024 | These are page-level patterns that the screens use (RunnerStatus 30 instances, AuthPageShell 30). They stay on Patterns. Moving them to Templates is outside this task |
| Pattern/AuthCard (66 variants), GrillingModal (70), ConfirmFrame and its Body (76 each) | One component each in code | These are state and kind variants, not content copies, so they stay as variants. Some text inside the variants is still raw, not exposed as text properties |
| Variant values Desktop/Mobile (Dock/Portal, Portal/Auth Card, Portal/Background, Portal/Loading, Next 404, RunnerStatus) and 1440/390 elsewhere | | The Size values are still mixed across sets. They were not renamed in this task (same as Task 07) |

## Task 07: Clean up the Components page (molecules)

Page Components (`1:3`), section Molecules (`1:79`) in Warehaus Portal Design System. Warehaus Studio was not edited. Atoms (`1:78`) were done in Task 06 and left as they are.

What changed:

- Molecules is split into 10 sections sorted A to Z: Editor (`52:80304`), Feedback (`52:80305`), Field (`52:80306`), Filter (`52:80307`), Link (`52:80308`), Navigation (`52:80309`), Row (`52:80310`), Slot (`52:80311`), Stat (`52:80312`), Status (`52:80313`). Entries inside each are sorted A to Z. Each entry is one main component or component set with its Doc/Block on its left. The section Changelog stays at the top left with a new line at the end.
- Duplicate: Molecule/Stat/Compact and Molecule/App/Stat Card were the same card at two paddings. They are now one set, **Molecule/Stat** (`50:5572`), with `Size=Default|Compact` and the Label, Value and Note text properties on both. The nodes were combined rather than copied, so every instance still points at its variant and keeps its text. The Compact Doc/Block and the three loose set labels (Local preview link, Open in Mogbot, Integration row) moved to Archive, section Components clean up · Molecules (`52:99752`).
- Built from atoms: raw layers that drew an atom were replaced with instances. Stage control's 60 lock vectors are Atom/Icon Lock, Notice's three "i" circles are Atom/Icon InfoCircle or Warning2 (tone colour kept), ValueButton's old local pencil is Atom/Icon Edit2, and MemberRow's three drawn avatars are Atom/Avatar Kind=Person (initials kept).
- Content as properties: 60 text properties and 38 icon instance-swap properties were added where a layer holds the same content in every variant, so binding does not change any variant. Copy that differs by variant (for example ItemState's per-Kind messages, Row/Deploy's per-State lines) stays in the variant, because a Figma text property gives every variant the same default.
- Renamed after the apps/portal code: ClientLink, NavBreadcrumb, Rule, NeedMilestoneBanner, RunnerStatusChip, MemberRow, TeamPersonRow, ActivityFeedRow, UsageStrip, SummaryStrip, ResultRow, OptionRow, FilterSection, Field (was Molecule/Portal/Field). Row/Run, Row/Attachment, OpenInMogbot, IntegrationRow, FigmaLinksRow, DropZone, Editor toolbar and Filter/Trigger keep their names because code comments cite them by that name.
- Every molecule has a one or two sentence description naming its code component and when to use it. Each Doc/Block's Name, Code, Purpose and Changelog fields were updated.
- Bound to existing `Primitives` variables: 910 paddings and gaps (`s-1` to `s-6`), 76 radii (`radius-sm`, `radius`, `radius-pill`), 331 font sizes (`t-xs`, `t-sm`, `t-base`, `t-md`). Fills and strokes were already all bound to `Theme`.

### Missing tokens

| Value | Where it is used |
|---|---|
| Gap or padding 1, 2, 3, 6, 7, 10, 14 | Across rows, chips, filters and status parts (6, 10 and 14 are the most common: 211, 207 and 131 uses) |
| Gap or padding 20 | 96 uses. `panel-padding` is 20 but names a panel, so it was not used (same call as Task 06) |
| Gap 6.5, 7.5, 8.5, 9.5 | Stage control segments (14 each) |
| Radius 12 | 46 uses (inputs, form fields). `panel-radius` is 12 but names a panel, so it was not used |
| Radius 2, 6, 8, 9, 14, 20 | Rows, icon buttons, chips and cards |
| Font size 10, 11, 13, 15, 18, 34 | Geist Mono 10 and 11 labels, Geist Medium 13 and 15, Geist Medium 18, Geist SemiBold 34. No size variable exists |
| Text styles | 183 text layers use a text style. The others match no style in family, weight, size, line height and letter spacing together |

### Mismatches with code

| Figma | Code | Note |
|---|---|---|
| Molecule/Stage control | No code component | Used twice, in the task detail Stage field on P04. Pattern/MilestoneStatusControl and StatusMenu cover status in code. Kept; Peter to decide whether to retire it |
| Molecule/SourceLinkForm and Molecule/Row/Attachment inputs (40 to 43 px, radius 12 or 16) | No shared Input; styled at the call site | Atom/Input is the 52 px auth field. Not swapped, so the forms keep their code look. No Figma-only Input size was added |
| Molecule/Row/Attachment icon buttons (32 px) | No IconButton component | Drawn frames holding an Atom/Icon. No atom added |
| Molecule/LocalPreviewLink button (icon and label, no fill) | Inline button in LocalPreview.tsx | Atom/Button has no leading icon slot, so it stays drawn |
| Molecule/Filter/Trigger count badge, RunnerStatusChip and Row/Deploy dots | FilterCount, RunnerDotGlyph, Dot in DeployLog.tsx | No atom for them; drawn shapes kept |
| Molecule/Notice | StateNotice, ErrorNotice | Two code components; the Figma name stays generic |
| Molecule/Row/Item, Row/Project, Row/Client, Row/Resource | All built on PortalRowLink with different content | Kept as separate entries because their structure differs, not only their copy |
| Molecule/Links/Visibility (a switch) | VisibilitySegment (closest) | Names differ |
| Molecule/Portal/Header, Molecule/Filter/Date range, Molecule/Row/Sub-task, Molecule/Add task field | No single code component with that name | Kept |
| Variant property names (Size Desktop/Mobile vs 1440/390, Audience, Kind) | Code props differ by component | Not renamed in this task; mixed Size values remain |
| Optional parts | | No new Show booleans were added; optional parts are still variant-driven |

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
