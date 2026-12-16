# Detailed Deploy modal: design

Design for the Portal milestone "More deploy options", task 01. Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-06 under `docs/design/figma-protocol.md`. Nothing was moved or archived, so `figma-id-map.md` has no new rows. Existing node IDs were kept: the overlay frames were edited in place, not remade as components. The library is not published.

Peter has not approved this design yet. No build task starts until he presses Approve designs.

**Updated 2026-12-08 for the milestone "Mac App Updates", task 02.** The two target boxes are replaced by one "Also release the Mac app" checkbox, and the modal gains the Mac-only and failed Mac release states. See [Mac app release](#mac-app-release-mac-app-updates-task-02) below. Where that section differs from the sections above it, that section wins. Peter has not approved it yet.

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

## Mac app release (Mac App Updates, task 02)

Drawn on 2026-12-08 for the milestone "Mac App Updates", following the milestone brief (Releasing, Release order, Failed Mac release, Mac-only release, Version numbers). Bodies were edited in place and two states were added. Nothing was moved or archived, so `figma-id-map.md` has no new rows. The library is not published.

### What changed in Figma

| What | Node | Where |
|---|---|---|
| `Organism/ConfirmFrame/Body`, `Kind=deploy-main`, edited in place: `confirm`, `confirm-no-mac`, `read-only` (the checkbox and the VERSION row), `running` (web first, then the Mac app waiting), `failed` (now a web failure) | same IDs as above | Component Library / Organisms, set [`785:5528`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=785-5528) |
| `Organism/ConfirmFrame/Body`: new `State=mac-only` | `1482:57902` (center), `1482:57965` (bottom) | same set |
| `Organism/ConfirmFrame/Body`: new `State=failed-mac` | `1482:57804` (center), `1482:57853` (bottom) | same set |
| `Organism/ConfirmFrame`, `Kind=deploy-main`: new `State=mac-only` and `State=failed-mac` | `1483:21605`, `1483:21983` (center); `1483:21793`, `1483:22133` (bottom) | Component Library / Organisms, set [`721:10343`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=721-10343) |
| `Molecule/Row/Deploy`: new `State=mac-failed` | `1483:59381` (1440 closed), `1483:59398` (1440 open), `1483:59415` (390) | Projects / Local components, set `1393:11093` |
| `Organism/DeployDetail`: new `State=mac-failed` | `1483:59437` (1440), `1483:59488` (390) | Projects / Local components, set `1395:28425` |
| `DeployLog`, `State=default`: the list now starts with an open Mac release failed run; the Nov 30 run is closed | `1395:28426` (1440), `1395:28675` (390) | Projects / Local components, set `1395:28864` |
| Changelog lines | `1483:63603` (P02), `1483:63604` (P10) | P02 Changelog `1164:30808`, P10 Changelog `1396:30105` |

New overlay frames. Each Dark frame is a component and each Light frame is an instance of it in Light mode. The existing overlay frames in the table above follow the edited bodies, so all four frames of Ready, Ready with no Mac app changes, Deploying, Failed and Read-only show the new design.

| State | `State` value | 1440 Dark | 1440 Light | 390 Dark | 390 Light | Section |
|---|---|---|---|---|---|---|
| Mac app only | `mac-only` | `1483:58398` | `1483:58549` | `1483:58604` | `1483:58759` | P02 OVERLAYS |
| Mac release failed | `failed-mac` | `1483:58816` | `1483:58978` | `1483:59062` | `1483:59228` | P02 OVERLAYS |
| Deploys tab, Mac release failed run | `mac-failed` | in the screen `1396:28563` | `1396:29531` | detail overlay `1483:59916` (row in `1396:29057`) | `1483:59977` | P10 |

### The checkbox replaces the targets

- Web always deploys, except in the Mac-only state. The two target boxes are gone. In their place, under the label MAC APP RELEASE, one full-width option box holds `Atom/Checkbox` and the line "Also release the Mac app", with a Mono 12 muted caption.
- Ticked by default when the commits since the last Mac app release change `apps/mac` or `tools/runner`. Caption: "Runner or Mac app code changed since `<last version>`".
- Unticked by default when they do not. It is not greyed: Peter can tick it to force a release. Caption: "No Mac app changes since `<last version>`. Tick to release it anyway."
- Peter only, and from main only. Other staff see the box as it is, at 70% opacity, and cannot tick it (read-only).
- The summary row that was MAC APP is now VERSION. Ticked: "Mac app `<last>` → `<next>`", for example "Mac app 1.4 → 1.5". Unticked: "Mac app `<last>` · stays as it is". The server fills in both numbers. No one types a version.

### Mac app only (`mac-only`)

Shown when the counter is "0 to deploy" (nothing Shipped and no new commits on main). Deploy to main is enabled only while the Mac app is ticked, and the box starts ticked. Unticked, the button is disabled.

| Element | 1440 | 390 |
|---|---|---|
| Title | Deploy to main? | Deploy to main? |
| Lead | Nothing new to deploy. This releases only the Mac app, built from the deployed main commit `<deployed sha>`. | Nothing new to deploy. This releases only the Mac app from `<deployed sha>`. |
| Checkbox caption | Releases only the Mac app. Web stays as deployed. | same |
| MILESTONES | No milestone is waiting. | same |
| COMMITS | `<deployed sha>` · deployed main, no new commits | `<deployed sha>`, then "Deployed main, no new commits" on the next line |
| WHAT CHANGES | not shown | not shown |
| VERSION | Mac app `<last>` → `<next>` | same |
| Note (InfoCircle) | Web is not deployed again. Only the Mac app changes; the site stays as it is. | Web is not deployed again. Only the Mac app changes. |
| Buttons | Cancel · Deploy to main | Cancel · Deploy to main |

The steps during the run are the same as Deploying, with CONVEX and VERCEL reading Skipped and the run line `<sha>` · Mac app only.

### Running order (`running`)

Web runs first, Convex then Vercel. The Mac app starts only after both have deployed.

| Element | Copy |
|---|---|
| Run line | `<main sha>` · Web, then Mac app `<next>` (Web only and Mac app only as before) |
| MAC APP BUILD while web runs | Waiting for web |
| SIGN, NOTARIZE, PUBLISH while web runs | Waiting |

Once Vercel is done, the Mac app steps use the running copy above (Building…, Signing…, Notarizing…, Publishing…).

### Web failed (`failed`)

If Convex or Vercel fails, no Mac app is released.

| Element | 1440 | 390 |
|---|---|---|
| Title | Deploy failed | Deploy failed |
| Lead (Vercel) | Convex deployed, then Vercel failed. The site is still on the last Vercel build. The Mac app was not released. | Vercel failed. The site is still on the last build. The Mac app was not released. |
| Lead (Convex) | Convex did not deploy. Nothing changed in production. The Mac app was not released. | same |
| Mac app steps | Not released | Not released |
| Note, buttons | as in 3. Failed: Retry runs the whole deploy again from the same commit | same |

### Mac release failed (`failed-mac`)

Web deployed and stands. There is no rollback.

| Element | 1440 | 390 |
|---|---|---|
| Title | Mac app release failed | Mac app release failed |
| Lead | The Mac app release failed. Web deployed, so the site is live. Mac app `<next>` was not released. | The Mac app release failed. The site is live. Mac app `<next>` was not released. |
| Run line | `<main sha>` · Web, then Mac app `<next>` | same |
| Steps | CONVEX and VERCEL Done; Mac app steps Done up to the failed one, which reads Failed in danger red; later steps Not started | same |
| Reason (Mono 12, `portal/danger`, under the steps) | Reason: `<reason from the workflow>`. The frame reads "Reason: Apple notarization rejected the build. The app is not signed with a valid Developer ID." | same |
| Link | View GitHub run | View GitHub run |
| Note (Refresh icon) | Retry Mac release rebuilds the Mac app from the same main commit, `<sha>`. Web stays as deployed. Nothing is rolled back. | Retry Mac release rebuilds from `<sha>`. Web stays as deployed. |
| Buttons | Close · Retry Mac release (Peter only) | Close · Retry Mac release |

Other staff see the same content with the read-only notice and only Close.

### Deploys tab row (`DeployLog.tsx`)

A run whose web deploy passed and whose Mac app release failed.

| Element | Copy |
|---|---|
| Status (danger dot) | Mac app failed |
| Title | `<sha>` · `<n>` milestones · Web and Mac app `<next>` (390: `<sha>` · `<n>` milestones · Mac app `<next>`) |
| Failure line (danger) | Mac app failed at `<Step>` · Web deployed, so the site is live. Mac app `<next>` was not released. |
| Detail, STEPS | Dispatch, Convex and Vercel as today, then **Mac app** with a danger dot and "Failed at `<Step>`" |
| Detail, reason (Mono 12, danger, under the steps) | `<reason>` |
| Detail, RUN | Attempt, Commit, Started by, Workflow link as today, then the button **Retry Mac release** (secondary, Peter only; other staff do not see it) |
| 390 detail overlay header | Deploy `<sha>`, then "Mac app failed · `<date>` · `<time>` · took `<duration>`" with the danger dot |

A run with the Mac app released reads Done like any other run, and its STEPS list the Mac app step with "Released `<version>` `<time>`" (not drawn: the same layout as the other steps).

## Resolve with Claude

Drawn on 2026-12-14 for the milestone "Resolve deployment issue with Claude", task 01, and approved by Peter in the Portal on 2026-12-15. A failed run (`failed`, `failed-mac`) gains a CLAUDE card under the note. Code: `DeployClaudeCard.tsx`, with the words in `apps/portal/convex/_lib/deployClaude.ts`.

| State | 1440 Dark | 390 Dark | Pill | Footer primary |
|---|---|---|---|---|
| Offer, with Resolve with Claude (Peter only) | in `failed` and `failed-mac` | same | none | Retry or Retry Mac release |
| `resolving` | `1500:64852` | `1500:65161` | Investigating | Retry or Retry Mac release |
| `diagnosed` | `1500:65476` | `1500:65761` | Operator action | Retry or Retry Mac release |
| `diagnosed-transient` | `1500:66052` | `1500:66317` | Transient | Retry or Retry Mac release |
| `fix-pr` | `1500:66588` | `1500:66880` | Code fix | Open fix milestone |

Only Retry (`deploys.retry`) and Retry Mac release (`deploys.retryMac`) act on a deploy. The card asks for a diagnosis (`deployResolutions.request`) and opens the fix milestone.

Where the build differs from the frames, or fills a state they do not draw:

- `resolving` shows only the line for the runner starting. The frame also draws "Read the NOTARIZE job log" and "Comparing the workflow and deploy code"; the runner does not report those steps.
- Waiting for a runner: pill "Queued", line "Waiting for a runner".
- A diagnosis that ended without a result: the offer again, with "The last diagnosis did not finish: `<reason>`" in danger.
- A code fix with no pull request yet: "No pull request yet · `<status>`".
- Once the fix milestone is Shipped or Parked, the footer goes back to Retry or Retry Mac release.
- A diagnosis of an earlier attempt is not shown after a retry fails again.

## Every string

Cancel · Close · Deploy to main · Deploy to main? · Deploying to main · Deploying… · Deploy failed · Retry · TARGETS · Web · Convex and Vercel · Mac app · Build, sign, notarize, publish · No Mac app changes · MILESTONES · PR #`<n>` · No milestone is waiting. · COMMITS · `<sha>` → `<sha>` · `<n>` commits · WHAT CHANGES · Convex functions · Convex schema · Portal web · Runner / Mac app · Changes · No change · MAC APP · Mac app `<current>` → `<new>` · Mac app `<current>` · stays as it is · `<n>` Shipped milestones and `<n>` commits go to production from one main commit. · `<n>` milestones and `<n>` commits go to production. · Deploys main as it is now. Anything merged during the run waits for the next deploy. · Deploys main as it is now. Later merges wait for the next deploy. · Deploying `<n>` milestones to production. You can close this and the deploy keeps running. · Deploying `<n>` milestones. You can close this. · Web only · Web and Mac app · Mac app only · CONVEX · VERCEL · MAC APP BUILD · SIGN · NOTARIZE · PUBLISH · Done · Deploying… · Building… · Signing… · Notarizing… · Publishing… · Waiting · Skipped · Failed · Not started · View GitHub run · Another deploy cannot start until this one finishes. · Retry runs again from the same commit, `<sha>`. Steps that passed stay done and are skipped. · Retry runs again from `<sha>`. Steps that passed stay done. · Convex did not deploy. Nothing changed in production. · Convex deployed, then Vercel failed. The site is still on the last Vercel build. · `<Step>` failed. Convex and Vercel deployed, so the site is live. The Mac app was not published. · `<Step>` failed. The site is live. The Mac app was not published. · `<Step>` failed. The Mac app was not published. · The deploy did not start. Nothing changed in production. · Only Peter can deploy to main

Added by Mac App Updates, task 02: MAC APP RELEASE · Also release the Mac app · Runner or Mac app code changed since `<version>` · No Mac app changes since `<version>`. Tick to release it anyway. · Releases only the Mac app. Web stays as deployed. · VERSION · Mac app `<last>` → `<next>` · Mac app `<last>` · stays as it is · Nothing new to deploy. This releases only the Mac app, built from the deployed main commit `<sha>`. · Nothing new to deploy. This releases only the Mac app from `<sha>`. · `<sha>` · deployed main, no new commits · Deployed main, no new commits · Web is not deployed again. Only the Mac app changes; the site stays as it is. · Web is not deployed again. Only the Mac app changes. · `<sha>` · Web, then Mac app `<next>` · Waiting for web · Not released · The Mac app was not released. · Vercel failed. The site is still on the last build. The Mac app was not released. · Mac app release failed · The Mac app release failed. Web deployed, so the site is live. Mac app `<next>` was not released. · The Mac app release failed. The site is live. Mac app `<next>` was not released. · Reason: `<reason>` · Retry Mac release · Retry Mac release rebuilds the Mac app from the same main commit, `<sha>`. Web stays as deployed. Nothing is rolled back. · Retry Mac release rebuilds from `<sha>`. Web stays as deployed. · Mac app failed · Web and Mac app `<next>` · Mac app failed at `<Step>` · Web deployed, so the site is live. Mac app `<next>` was not released. · Failed at `<Step>` · Released `<version>` `<time>`

## Open questions for Peter

1. Settled by the Mac App Updates brief: Web always deploys (except Mac app only), and the Mac app is one checkbox. Web can no longer be unticked.
2. Settled by the Mac App Updates brief: the Portal stores the latest release and the server works out the next number (for example 1.4, then 1.5), so the modal can show it before the run starts.
3. The frames show a Mac app only deploy as "Deploy to main?" with the Deploy to main button. Should the title or the button say Release Mac app instead?
