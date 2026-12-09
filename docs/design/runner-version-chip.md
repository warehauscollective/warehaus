# Mac app version on the runner health chip: design

Design for the Portal milestone "Mac App Updates", task 02 (brief: Version shown, Macs on the current version). Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-08 under `docs/design/figma-protocol.md`. Nothing was moved or archived, so `figma-id-map.md` has no new rows. The library is not published.

Peter has not approved this design yet. No build task starts until he presses Approve designs.

Build tasks copy the strings below character for character.

## Where it shows

The runner health chip on the project header (`RunnerStatusChip` and `RunnerStatusModal` in `apps/portal/src/components/projects/RunnerStatus.tsx`, Figma `Molecule/RunnerStatus`). Staff only, as today. Clients never see it. The version states sit beside the existing runner states (Ready, Working, Offline and the rest): a runner that is offline or out of date shows that state, as today. The version states replace Ready when the runner is ready.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| `Molecule/RunnerStatus`: new `State=Up to date`, `Updating`, `Behind`, each at `View=Compact` and `View=Expanded` | Up to date `1483:60098` / `1483:60103`; Updating `1483:60110` / `1483:60115`; Behind `1483:60122` / `1483:60127` | Component Library / Molecules, set [`1063:7524`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1063-7524) |
| `Organism/RunnerStatus/Body`: `State=Ready` gains the VERSION field; `State=Runners` lists each runner's version; new `State=Behind` with Download the Mac app | Ready `1063:7542`, Runners `1088:39122`, Behind `1483:60507` | Component Library / Organisms, set [`1063:7632`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1063-7632) |
| `Organism/Overlay/RunnerStatus`: new `State=Behind` | `1483:63149` (Desktop), `1483:63251` (Mobile) | Component Library / Organisms, set `1065:6920` |
| Project page header chip now shows `State=Up to date, View=Compact` | instances `1067:34869` (1440), `1067:34883` (390) | P02 screens `1166:13111`, `1166:13344` (Light instances follow) |
| Runner status behind overlays | 1440 Dark `1483:63355`, 1440 Light `1483:63396`, 390 Dark `1483:63437`, 390 Light `1483:63480` | Projects / P02 · Project page, OVERLAYS |
| Changelog line | `1483:63603` | P02 Changelog `1164:30808` |

The existing Runner status overlays (`1067:34894`, `1067:34982`) follow the Ready body, so they show the VERSION field.

## Chip

Layout and sizes are the existing chip: pill, 1px border, 12/500 label, Mono 11 muted meta. Compact is the resting chip; Expanded is the hover line at 1440.

| State | When | Dot and style | Compact label | Expanded label | Expanded meta |
|---|---|---|---|---|---|
| Up to date | Every runner on the project runs the latest Mac app release | Ready (green), `portal/border` | Ready · `<version>` | Runner ready | Version `<version>` · up to date |
| Updating | A release is less than an hour old and a runner is not on it yet | Ready (green), `portal/border` | Updating | Updating | Version `<on the Mac>` → `<latest>` · within the hour |
| Behind | A runner is still not on the latest release an hour after it | Warning dot, `portal/warning` border and label (the Out of date style) | Behind | Behind | `<on the Mac>` on `<runner name>` · latest `<latest>` |

Sample values in the frames: 1.4 up to date; 1.4 → 1.5 updating; 1.3 on studio-mini-prod, latest 1.5.

With several runners on the project, the chip shows the worst case: Behind if any runner is behind, else Updating if any is still inside its hour, else Up to date. The Expanded meta names the runner that is furthest behind.

## Modal (status step)

Pressing the chip opens Runner status, as today.

### Ready

The Fields list gains VERSION after RUNNER.

| Field | Copy |
|---|---|
| VERSION | Mac app `<version>` · up to date (Updating: Mac app `<on the Mac>` → `<latest>` · updating) |

### Behind

| Element | Copy |
|---|---|
| Status (warning dot, warning label) | Behind |
| RUNNER | `<runner name>` |
| VERSION | Mac app `<on the Mac>` on this Mac · latest `<latest>` |
| LAST SEEN | `<ago>` |
| MILESTONE | `<milestone>` or — |
| Helper (warning) | This Mac app is from before automatic updates, so it cannot update itself. Download the Mac app once: it replaces the old app and keeps the runner paired. Every later update is automatic. |
| Link (ExportSquare icon, underlined) | Download the Mac app |

The frame shows a Mac on a version from before automatic updates (brief: Macs on the current version). The download replaces the old app and keeps the runner registration in the Keychain, so there is no re-pairing. For a Mac that already updates itself and is behind only because it was asleep or offline, the helper reads: "`<runner name>` updates itself at its next check, within 15 minutes of coming online." and the link still shows. The Behind body has no Last runs list and no Manage runners button.

### Runners

Each runner row shows its version before when it was last seen.

| Element | Copy |
|---|---|
| Runner row second line | Version `<version>` · up to date · seen `<ago>` / Version `<version>` · behind · seen `<ago>` / Version `<version>` · updating · seen `<ago>` |

## Every string

Ready · `<version>` · Runner ready · Version `<version>` · up to date · Updating · Version `<on the Mac>` → `<latest>` · within the hour · Behind · `<on the Mac>` on `<runner name>` · latest `<latest>` · VERSION · Mac app `<version>` · up to date · Mac app `<on the Mac>` → `<latest>` · updating · Mac app `<on the Mac>` on this Mac · latest `<latest>` · This Mac app is from before automatic updates, so it cannot update itself. Download the Mac app once: it replaces the old app and keeps the runner paired. Every later update is automatic. · `<runner name>` updates itself at its next check, within 15 minutes of coming online. · Download the Mac app · Version `<version>` · up to date · seen `<ago>` · Version `<version>` · behind · seen `<ago>` · Version `<version>` · updating · seen `<ago>`

## Not in this task

The menu bar menu ("Version 1.4, up to date", "Update failed, will retry", Needs attention) is in the brief's design list but not in this task's detail. It is left for its own design task.

## Open questions for Peter

1. Compact shows "Ready · 1.4" so the version is visible without hovering. Should the resting chip stay "Ready" and keep the version for hover and the modal?
2. Where does Download the Mac app point? The frames assume a signed download link the Portal serves for the latest release.
