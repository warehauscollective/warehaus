# Product Design Lead check: design

Design for the Portal milestone "Product Design Lead check" (decision 0021), task 01. Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-11-29 under `docs/design/figma-protocol.md`. Nothing was moved or archived, so `figma-id-map.md` has no new rows. The library is not published.

Build tasks copy the strings below character for character.

## Approval order

The Portal recorded "Designs approved by Peter" on 2026-11-27. These frames were drawn on 2026-11-29, so that approval did not cover them. Peter has not seen this design. The open questions at the end need his answer before the build tasks that depend on them.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| `Organism/DesignCheck` (new set, 8 variants) | [`1363:10466`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1363-10466) | Component Library / Organisms |
| `Organism/ReviewCard`: four new `State` values, each at 1440 and 390 | [`719:10269`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=719-10269) | Component Library / Organisms |
| `Organism/ConfirmFrame` and `Organism/ConfirmFrame/Body`: `Kind=override-design-check` | `1364:14424` (center), `1364:14475` (bottom); bodies `1364:14406`, `1364:14415` | Component Library / Organisms |
| Canonical screen: the review card instance is set to `State=design-check-pass` | [`1166:14090`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1166-14090) (1440 Dark), `1166:14307` (390 Dark); card instances `1250:42992`, `723:10345` | Projects / P03 · Milestone overview, SCREEN |
| Override confirm overlays (new) | `1364:38878` (1440 Dark), `1364:38980` (390 Dark), Light instances `1364:38953`, `1364:39059` | P03, OVERLAYS |

The canonical screen shows a milestone in Building, so its review card instance is hidden. Showing the instance gives the new card. Light frames are instances on the Light mode and follow the Dark components.

New `Organism/ReviewCard` variants:

| `State` | 1440 | 390 |
|---|---|---|
| `design-check-running` | `1364:10138` | `1364:10475` |
| `design-check-pass` | `1364:10207` | `1364:10544` |
| `design-check-fail` | `1364:10281` | `1364:10618` |
| `design-check-overridden` | `1364:10386` | `1364:10723` |

## The review card

The four states are `State=ready` with a Design check box under the build line (under the pill at 390). They apply to a visual milestone only. Staff and Peter see the card; clients never do.

| `State` | Eyebrow | Pill | Previews | Actions |
|---|---|---|---|---|
| `design-check-running` | READY TO SHIP · ITERATION 2 | Clock icon, DESIGN CHECK · RUNNING | shown | Request changes and Approve at 0.4 opacity, not pressable. Action note: "Approve opens when the design check passes · Peter only" |
| `design-check-pass` | READY TO SHIP · ITERATION 2 | Check icon, DESIGN CHECK · PASS | shown | as `ready` |
| `design-check-fail` | BUILDING · ITERATION 3 | Warning2 icon, DESIGN CHECK · FAIL | hidden | hidden. Last line, with the Clock icon: "The design check runs again when iteration 3 is ready for review." |
| `design-check-overridden` | READY TO SHIP · ITERATION 2 | Check icon, DESIGN CHECK · OVERRIDDEN | shown | as `ready` |

- The fail card shows after the milestone is back in Building, the way the Changes requested card does. Its iteration number is the new iteration.
- `State=fixes-needed` is the older hand-posted check ("You can still approve"). On a visual milestone `design-check-fail` replaces it. The variant stays in the set.

## The Design check box

`Organism/DesignCheck`, `State` × `Size`. A box with a 1 px `--border` stroke, radius 18 and padding 14 by 16, the same as the preview boxes. 1042 wide at 1440 and 316 at 390.

Top to bottom:

1. DESIGN CHECK, in the eyebrow style.
2. Result label: a 6 px dot and the result in Geist Mono 12, as the Blocked cause label on the task card.
3. Reason in Geist 14, then one line of meta in Geist Mono 12, `--muted`.
4. THIS RUN: `running` only. The run's events, time then text.
5. FINDINGS · N: `fail` and `overridden`. One row per finding, with a 1 px `--border` line above each.
6. SCREENSHOTS: `pass`, `fail` and `overridden`. Four tiles.
7. The override button and its hint: `running` and `fail`.

| `State` | Result label | Label colour | Reason | Meta |
|---|---|---|---|---|
| `running` | Running | `--info` | "Comparing the build with Figma in Dark and Light at 1440 and 390. Peter’s approval Ask opens when this passes." | "<runner> · last sign of life <time> ago" |
| `pass` | Pass | `--fg` | "The build matches Figma in Dark and Light at 1440 and 390." | "Checked <commit> · <date and time>" |
| `fail` | Fail | `--danger` | "<N> findings. Each one is an iteration task, and the milestone is back in Building." | "Checked <commit> · <date and time>" |
| `overridden` | Overridden · Pass | `--warning` | "<name> passed this check by hand · <date and time>" | "The runner’s result was Fail, with <N> findings." |

Sample event text in the frames: "Design check started on peteroqs-laptop-prod", "Screenshots taken · 4 of 4", "Comparing with Figma".

### Findings

- Each row is the finding in Geist 14, a pill naming the frame it was found on (1440 DARK, 1440 LIGHT, 390 DARK or 390 LIGHT, Geist Mono 12, `--muted`, 1 px `--border-2`), and the link "Open task", which opens the iteration task made from the finding.
- At 1440 the pill and link sit right of the text. At 390 they sit under it.
- Sample findings in the frames: "Focus ring is missing on the Approve button", "Sheet corner radius is 12, Figma has 18".

### Screenshots

- Four tiles in the order 1440 Dark, 1440 Light, 390 Dark, 390 Light. One row at 1440, two by two at 390.
- A tile is the thumbnail on `--surface-2` with radius 8, the frame name in Geist Mono 12, then "Matches Figma" in `--muted` or "<N> finding" in `--danger` (one finding in the frames: "1 finding").
- A tile with findings has a 1 px `--danger` stroke. The others have `--border`.
- Pressing a tile opens the full screenshot in a new tab.
- The grey page shape in the thumbnail stands in for the real screenshot.

### Override

- Button: "Mark as pass" (Secondary). Hint beside it at 1440 and under it at 390: "Any staff · saved with your name and the time".
- It shows on `running` and `fail`. `pass` and `overridden` have no button.
- It opens the confirm below. After it, the box is `State=overridden` and the card is `design-check-overridden`.

## Override confirm

`Organism/ConfirmFrame`, `Kind=override-design-check`. Center at 1440, bottom sheet at 390. Focus starts on Cancel, as on every confirm.

- Title: "Pass this design check by hand?"
- Body: "Peter’s approval Ask opens. Your name and the time are saved on the milestone, and the runner’s result stays on the record."
- Buttons: Cancel (Secondary), Mark as pass (Primary).

| Dark | Light |
|---|---|
| ![](screenshots/design-check-override-confirm-1440-dark.png) | ![](screenshots/design-check-override-confirm-1440-light.png) |

## States

Each image shows running, pass, fail and overridden.

| | Dark | Light |
|---|---|---|
| 1440 | ![](screenshots/design-check-card-1440-dark.png) | ![](screenshots/design-check-card-1440-light.png) |
| 390 | ![](screenshots/design-check-card-390-dark.png) | ![](screenshots/design-check-card-390-light.png) |

## Open questions for Peter

The milestone says staff can override the result and does not say more. The frames take a position on each point below; none is settled.

1. Override goes one way, to Pass. A staff member who thinks a passed build is wrong uses Request changes.
2. Overriding a failed check moves the milestone back to Ready to Ship. The frames do not say what happens to the iteration tasks the fail added. Open tasks block Shipped, so they need to be parked or left for staff.
3. An override cannot be undone from the card.
4. A check that cannot run (runner offline, screenshot error) has no state of its own. The card stays on Running until a staff member presses Mark as pass.
5. A milestone with no design task gets no check. Whether its card still shows a DESIGN CHECK pill is not drawn.

## Not drawn in this task

- The check on the milestone's Activity tab and in the Building panel's run feed.
- The Ask in the Attention feed and the Mac notification.
- A full-size screenshot viewer. The tile opens the image in a new tab.
