# Detailed Deploy modal: design

Design for the Portal milestone "More deploy options", task 01. Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-06 under `docs/design/figma-protocol.md`. Nothing was moved or archived, so `figma-id-map.md` has no new rows. Existing node IDs were kept: the overlay frames were edited in place, not remade as components. The library is not published.

Peter has not approved this design yet. No build task starts until he presses Approve designs.

Build tasks copy the strings below character for character.

## What it replaces

**Deploy to main** on the project header (`Organism/DeployToMain`, `1333:23575`, unchanged) opens this modal. It replaces the simple confirm. It is still the only way to deploy to production (ADR-0009). In code it is `DeployDialog` in `apps/portal/src/components/projects/DeployToMain.tsx`. Its Figma source is still `Organism/ConfirmFrame`, `Kind=deploy-main`.

The modal covers only the deploy that is about to run or is running. History stays in the Deploys tab (P10). Clients never see the modal. Other staff open it read-only.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| `Organism/ConfirmFrame/Body`: new `Kind=deploy-main` bodies, `State` = `confirm`, `confirm-no-mac`, `running`, `failed`, `read-only`, each at `Sheet=center` (638) and `Sheet=bottom` (390) | center: `1472:14804`, `1472:14964`, `1472:15118`, `1472:15244`, `1472:15386`; bottom: `1472:14884`, `1472:15041`, `1472:15181`, `1472:15315`, `1472:15472` | Component Library / Organisms, set [`785:5528`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=785-5528) |
| `Organism/ConfirmFrame`, `Kind=deploy-main`: existing `confirm`, `running` and `failed` variants now use the new bodies (edited in place) | `1332:9478`, `1332:9526`, `1332:9574` (center); `1332:9622`, `1332:9672`, `1332:9722` (bottom) | Component Library / Organisms, set [`721:10343`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=721-10343) |
| `Organism/ConfirmFrame`, `Kind=deploy-main`: new `State=confirm-no-mac` and `State=read-only` | `1472:20360`, `1472:20708` (center); `1472:20533`, `1472:20890` (bottom) | same set |
| Ready overlay (canonical), refit to the taller modal | `1333:23586` (1440 Dark), `1333:23709` (390 Dark), Light instances `1333:23667`, `1333:23794` | Projects / P02 · Project page, OVERLAYS |
| State overlays (new, after the existing row) | see the table below | Projects / P02 · Project page, OVERLAYS |
| Changelog line | `1472:59385` | P02 Changelog `1164:30808` |

Overlay frames, one per state. Each Dark frame is a component, and each Light frame is an instance of it in Light mode.

| State | `State` value | 1440 Dark | 1440 Light | 390 Dark | 390 Light |
|---|---|---|---|---|---|
| Ready | `confirm` | `1333:23586` | `1333:23667` | `1333:23709` | `1333:23794` |
| Ready, no Mac app changes | `confirm-no-mac` | `1472:57261` | `1472:57440` | `1472:57529` | `1472:57712` |
| Deploying | `running` | `1472:57803` | `1472:57968` | `1472:58043` | `1472:58212` |
| Failed | `failed` | `1472:58289` | `1472:58462` | `1472:58545` | `1472:58722` |
| Read-only (staff other than Peter) | `read-only` | `1472:58807` | `1472:58995` | `1472:59093` | `1472:59285` |

`State` values follow the existing code values (`confirm`, `running`, `failed`). `confirm-no-mac` and `read-only` are new.

## Layout

- Desktop: `PortalModal` center, width 640. Phone: bottom sheet, width 390. Same as today.
- Body padding 8 / 24 / 16, gap 14. A summary card is a 1px `portal/border` box, radius 14, padding 4 / 16. Its rows have padding 12 and a top border on every row after the first. The label column is Geist Mono 12, `portal/muted`, 120 wide (92 for Ready on 390, 104 for steps on 390).
- Targets are two bordered option boxes (radius 12, padding 12 / 14) holding `Atom/Checkbox`. They sit side by side at 1440 and stack at 390. A ticked, enabled target has an `portal/fg` border. Otherwise the border is `portal/border`.
- A greyed target has opacity 45%. In read-only, targets have opacity 70% and cannot be clicked.
- What changes: a 6px dot (`portal/accent` when the part changes, `portal/faint` when it does not), the part name, and a Mono 12 muted status on the right.
- Step status icons are 16px: `TickCircle` in `portal/fg` (done), `Atom/Icon/Spinner` (running), `CloseCircle` in `portal/danger` (failed), no icon (skipped, not started). The failed label is Geist Medium in `portal/danger`. The duration is Mono 12 muted, on the right.
- Footer: a top border, buttons aligned right.

## Copy

Sample values in the frames: deployed commit `37c0fcf`, main `a41e0c2`, 7 commits, Mac app `1.4.2` to `1.4.3`, milestones "Add filters in the project list" (PR #212) and "Iconsax icons across the Portal" (PR #214). Placeholders below are in `<angle brackets>`.

### 1. Ready (`confirm`)

Shown to Peter when the commits since the last deploy change the runner or Mac app. Web and Mac app are both ticked.

| Element | 1440 | 390 |
|---|---|---|
| Title | Deploy to main? | Deploy to main? |
| Lead | `<n>` Shipped milestones and `<count>` commits go to production from one main commit. | `<n>` milestones and `<count>` commits go to production. |
| Section label | TARGETS | TARGETS |
| Target 1 | Web | Web |
| Target 1 caption | Convex and Vercel | Convex and Vercel |
| Target 2 | Mac app | Mac app |
| Target 2 caption | Build, sign, notarize, publish | Build, sign, notarize, publish |
| Row label | MILESTONES | MILESTONES |
| Milestone line | `<milestone name>` and link `PR #<number>` with the ExportSquare icon, opening the pull request in a new tab | same; the link sits under the name |
| Row label | COMMITS | COMMITS |
| Commit range | `<deployed short sha>` → `<main short sha>` · `<count>` commits | `<deployed short sha>` → `<main short sha>`, then `<count>` commits on the next line |
| Row label | WHAT CHANGES | WHAT CHANGES |
| Parts, in order | Convex functions · Convex schema · Portal web · Runner / Mac app | same |
| Part status | Changes / No change | Changes / No change |
| Row label | MAC APP | MAC APP |
| Mac app version | Mac app `<current>` → `<new>` | same |
| Note (InfoCircle) | Deploys main as it is now. Anything merged during the run waits for the next deploy. | Deploys main as it is now. Later merges wait for the next deploy. |
| Buttons | Cancel · Deploy to main | Cancel · Deploy to main |

When a count is 1, the copy uses the singular: "1 Shipped milestone", "1 commit". With no Shipped milestone, the MILESTONES row reads "No milestone is waiting." and the lead reads "`<count>` commits go to production from one main commit."

### 1b. Ready, no Mac app changes (`confirm-no-mac`)

Same as Ready, except:

| Element | Copy |
|---|---|
| Target 2 | Mac app, unticked and greyed (cannot be ticked) |
| Target 2 caption | No Mac app changes |
| Runner / Mac app status | No change |
| Mac app version | Mac app `<current>` · stays as it is |

Peter can untick any target, and the Mac app can go on its own. Deploy to main is disabled when no target is ticked. The exact target rules are still being settled (brief).

### 2. Deploying (`running`)

The frame shows a Web-only deploy, so the Mac app steps read Skipped. A step for a target that is not ticked always reads Skipped.

| Element | 1440 | 390 |
|---|---|---|
| Title | Deploying to main | Deploying to main |
| Lead | Deploying `<n>` milestones to production. You can close this and the deploy keeps running. | Deploying `<n>` milestones. You can close this. |
| Run line (Mono 12, muted) | `<main short sha>` · Web only / Web and Mac app / Mac app only | same |
| Step labels, in order | CONVEX · VERCEL · MAC APP BUILD · SIGN · NOTARIZE · PUBLISH | same |
| Step status: done | Done, with its duration (`41s`, `1m 52s`) | same |
| Step status: running | Convex: Deploying… · Vercel: Building… · Mac app build: Building… · Sign: Signing… · Notarize: Notarizing… · Publish: Publishing… | same |
| Step status: queued | Waiting | Waiting |
| Step status: target not ticked | Skipped | Skipped |
| Link | View GitHub run (ExportSquare icon), opening the portal-deploy workflow run | same |
| Note (InfoCircle) | Another deploy cannot start until this one finishes. | same |
| Buttons | Close · Deploying… (primary, loading, disabled) | same |

### 3. Failed (`failed`)

The frame shows notarize failing after Convex, Vercel, build and sign passed.

| Element | 1440 | 390 |
|---|---|---|
| Title | Deploy failed | Deploy failed |
| Lead | `<Failed step>` failed. `<what is live>`. The frame reads: "Notarize failed. Convex and Vercel deployed, so the site is live. The Mac app was not published." | "Notarize failed. The site is live. The Mac app was not published." |
| Run line | `<main short sha>` · `<targets>` | same |
| Steps that passed | Done, with duration | same |
| The failed step | Failed, with duration, in danger red | same |
| Steps after it | Not started | Not started |
| Unticked targets | Skipped | Skipped |
| Link | View GitHub run | View GitHub run |
| Note (Refresh icon) | Retry runs again from the same commit, `<sha>`. Steps that passed stay done and are skipped. | Retry runs again from `<sha>`. Steps that passed stay done. |
| Buttons | Close · Retry | Close · Retry |

Lead for each failed step. Keep the existing copy for Convex and Vercel (`apps/portal/convex/_lib/deploy.ts`):

| Failed step | Lead |
|---|---|
| Convex | Convex did not deploy. Nothing changed in production. |
| Vercel | Convex deployed, then Vercel failed. The site is still on the last Vercel build. |
| Mac app build, Sign, Notarize or Publish | `<Step>` failed. Convex and Vercel deployed, so the site is live. The Mac app was not published. (On a Mac-app-only deploy: `<Step>` failed. The Mac app was not published.) |
| Did not start | The deploy did not start. Nothing changed in production. |

Retry runs again from the same commit. Steps that already passed show Done and do not run again.

### 4. Read-only (`read-only`)

Staff other than Peter. The content is the same as the state the deploy is in. The frame shows Ready.

| Element | Copy |
|---|---|
| Title | Deploy to main |
| Notice (Lock icon, `portal/surface-2` box, Geist Medium) | Only Peter can deploy to main |
| Targets | Shown as they are, cannot be ticked |
| Buttons | Close (no Deploy to main, no Retry) |

During a running or failed deploy, read-only shows the same steps and View GitHub run, with the notice and only Close.

## Every string

Cancel · Close · Deploy to main · Deploy to main? · Deploying to main · Deploying… · Deploy failed · Retry · TARGETS · Web · Convex and Vercel · Mac app · Build, sign, notarize, publish · No Mac app changes · MILESTONES · PR #`<n>` · No milestone is waiting. · COMMITS · `<sha>` → `<sha>` · `<n>` commits · WHAT CHANGES · Convex functions · Convex schema · Portal web · Runner / Mac app · Changes · No change · MAC APP · Mac app `<current>` → `<new>` · Mac app `<current>` · stays as it is · `<n>` Shipped milestones and `<n>` commits go to production from one main commit. · `<n>` milestones and `<n>` commits go to production. · Deploys main as it is now. Anything merged during the run waits for the next deploy. · Deploys main as it is now. Later merges wait for the next deploy. · Deploying `<n>` milestones to production. You can close this and the deploy keeps running. · Deploying `<n>` milestones. You can close this. · Web only · Web and Mac app · Mac app only · CONVEX · VERCEL · MAC APP BUILD · SIGN · NOTARIZE · PUBLISH · Done · Deploying… · Building… · Signing… · Notarizing… · Publishing… · Waiting · Skipped · Failed · Not started · View GitHub run · Another deploy cannot start until this one finishes. · Retry runs again from the same commit, `<sha>`. Steps that passed stay done and are skipped. · Retry runs again from `<sha>`. Steps that passed stay done. · Convex did not deploy. Nothing changed in production. · Convex deployed, then Vercel failed. The site is still on the last Vercel build. · `<Step>` failed. Convex and Vercel deployed, so the site is live. The Mac app was not published. · `<Step>` failed. The site is live. The Mac app was not published. · `<Step>` failed. The Mac app was not published. · The deploy did not start. Nothing changed in production. · Only Peter can deploy to main

## Open questions for Peter

1. Target rules are still open (brief). The design lets Peter untick Web, and disables Deploy to main when nothing is ticked. Should a Convex schema change force Web on?
2. The Mac app version comes from the release workflow (`apps/mac/build/release.json`). The design assumes the build task can work out the next version before the run starts.
