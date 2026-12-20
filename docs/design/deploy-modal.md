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

## Troubleshoot & fix

Drawn on 2026-12-20 for the Portal milestone "Deployment Troubleshooting Flow", task 01. It replaces the Resolve with Claude card (milestone "Resolve deployment issue with Claude", approved 2026-12-15) and changes its frames in place. Nothing was moved or archived, so `figma-id-map.md` has no new rows. The library is not published. Peter has not approved this design yet. No build task starts until he presses Approve designs.

Scope is Deploy to main only: the portal-deploy workflow, Convex then Vercel, from one main commit. A failed Mac app release (`failed-mac`) is out of scope: its body still shows the Resolve with Claude offer, and the code keeps that card as built (`DeployClaudeCard.tsx`). Since the Resolve with Claude state frames were changed in place, the Mac release card states are no longer drawn. Any staff member can press Troubleshoot & fix, approve the plan and press Retry on a transient outage. The flow has two presses: the first starts a diagnosis, the second (Approve fix) approves the plan.

The states show in two places: the Deploy to main area on the project page (`Organism/DeployToMain`, which gains a panel under the counter) and the Deploy modal (`Organism/ConfirmFrame`, `Kind=deploy-main`, where the CLAUDE card becomes the TROUBLESHOOT & FIX card).

### What changed in Figma

| What | Node | Where |
|---|---|---|
| `Organism/DeployToMain`: `State=failed` edited in place (a panel under the row). New `State` values `partly-deployed`, `diagnosing`, `plan-ready`, `transient`, `needs-peter`, `fix-open`, `diagnose-failed`, each with `Is Peter=true` and `false` | failed `1333:23565`, `1333:23571`; partly-deployed `1507:76900`, `1507:76905`; diagnosing `1507:76909`, `1507:76914`; plan-ready `1507:76918`, `1507:76923`; transient `1507:76927`, `1507:76932`; needs-peter `1507:76936`, `1507:76941`; fix-open `1507:76945`, `1507:76950`; diagnose-failed `1507:76954`, `1507:76959` | Projects / Local components, set `1333:23575` |
| `Organism/ConfirmFrame/Body`, `Kind=deploy-main`: `failed` now shows a Convex failure with the offer card; `resolving`, `diagnosed`, `diagnosed-transient`, `fix-pr` rebuilt on the Partly deployed run with the new card (edited in place) | center `1472:15244`, `1500:16477`, `1500:16588`, `1500:17117`, `1500:16690`; bottom `1472:15315`, `1500:16797`, `1500:16908`, `1500:17218`, `1500:17010` | Component Library / Organisms, set [`785:5528`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=785-5528) |
| `Organism/ConfirmFrame/Body`: new `State=partly-deployed`, `plan-ready`, `diagnose-failed` | center `1507:66207`, `1507:66433`, `1507:66814`; bottom `1507:67818`, `1507:68044`, `1507:68425` | same set |
| `Organism/ConfirmFrame`, `Kind=deploy-main`: `resolving`, `diagnosed`, `diagnosed-transient`, `fix-pr` now titled Partly deployed (edited in place); new `State=partly-deployed`, `plan-ready`, `diagnose-failed` | edited: `1500:24094`, `1500:24184`, `1500:24276`, `1500:24366`, `1500:24458`, `1500:24538`, `1500:24620`, `1500:24713`; new center `1507:69629`, `1507:69951`, `1507:70283`, bottom `1507:69789`, `1507:70116`, `1507:70440` | Component Library / Organisms, set [`721:10343`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=721-10343) |
| Deploy fix milestone header with the back-link (new frames) | `1507:78205` (1440 Dark), `1507:78235` (390 Dark), Light `1507:78206`, `1507:78236` | Projects / P03 · Milestone overview, OVERLAYS |
| Changelog lines | `1507:78248` (P02), `1507:78249` (P03) | P02 Changelog `1164:30808`, P03 Changelog `1159:42247` |

The Resolve overlay frames were renamed from "Resolve investigating", "Resolve operator action", "Resolve transient" and "Resolve fix PR open" to the Troubleshoot names below. Their node IDs did not change.

`State` values: the existing code values stay where they map (`resolving`, `diagnosed`, `diagnosed-transient`, `fix-pr` in the modal). The new names are open (see Open questions).

### Frames

Every Dark frame is a component and every Light frame is an instance of it in Light mode. All are in Projects / P02 · Project page, OVERLAYS row.

Deploy to main area on the project page (an `Organism/DeployToMain` instance, `Is Peter=true`, 560 wide at 1440 and 358 at 390):

| State | `State` value | 1440 Dark | 1440 Light | 390 Dark | 390 Light |
|---|---|---|---|---|---|
| Failed | `failed` | `1507:77365` | `1507:77366` | `1507:77412` | `1507:77413` |
| Partly deployed | `partly-deployed` | `1507:77460` | `1507:77461` | `1507:77509` | `1507:77510` |
| Diagnosing | `diagnosing` | `1507:77560` | `1507:77561` | `1507:77613` | `1507:77614` |
| Plan ready | `plan-ready` | `1507:77670` | `1507:77671` | `1507:77731` | `1507:77732` |
| Transient | `transient` | `1507:77788` | `1507:77789` | `1507:77841` | `1507:77842` |
| Needs Peter | `needs-peter` | `1507:77893` | `1507:77894` | `1507:77944` | `1507:77945` |
| Deploy fix open | `fix-open` | `1507:77996` | `1507:77997` | `1507:78049` | `1507:78050` |
| Diagnosis did not finish | `diagnose-failed` | `1507:78098` | `1507:78099` | `1507:78143` | `1507:78144` |

Deploy modal:

| State | `State` value | 1440 Dark | 1440 Light | 390 Dark | 390 Light | Footer primary |
|---|---|---|---|---|---|---|
| Failed | `failed` | `1472:58289` | `1472:58462` | `1472:58545` | `1472:58722` | Retry |
| Partly deployed | `partly-deployed` | `1507:70749` | `1507:70850` | `1507:71018` | `1507:71121` | Retry |
| Diagnosing | `resolving` | `1500:64852` | `1500:65057` | `1500:65161` | `1500:65370` | Retry |
| Plan ready | `plan-ready` | `1507:71293` | `1507:71388` | `1507:71566` | `1507:71663` | Approve fix |
| Transient | `diagnosed-transient` | `1500:66052` | `1500:66232` | `1500:66317` | `1500:66501` | Retry |
| Needs Peter | `diagnosed` | `1500:65476` | `1500:65666` | `1500:65761` | `1500:65955` | Retry |
| Deploy fix open | `fix-pr` | `1500:66588` | `1500:66784` | `1500:66880` | `1500:67080` | Open Deploy fix |
| Diagnosis did not finish | `diagnose-failed` | `1507:71845` | `1507:71940` | `1507:72102` | `1507:72199` | Retry |

### Layout

- Project page: the Deploy to main row (counter and, for Peter, Retry) stays as it was. Under it, a panel 560 wide at 1440 and full width at 390: the TROUBLESHOOT & FIX card style (1px `portal/border`, radius 14, padding 14 / 16 / 16, gap 12). The panel opens with the cause line (Geist 14, `portal/fg`), then the run line (Geist Mono 12, `portal/muted`) with View GitHub run beside it.
- Counter per state: a 6px dot in `portal/danger` (Deploy failed, Partly deployed), `portal/accent` (Plan ready, Deploy fix open) or `portal/warning` (Transient outage, Needs Peter). Diagnosing uses `Atom/Indicator/Building` in place of the dot.
- The row's Retry shows for Peter on Failed, Partly deployed, Transient and Needs Peter. It hides while diagnosing, on Plan ready, Deploy fix open and Diagnosis did not finish.
- Modal: the card sits under the note, where the CLAUDE card was. Its header is TROUBLESHOOT & FIX (Mono 12 muted) with the state pill on the right, as before.
- The run in the modal frames is the Partly deployed run (Convex Done, Vercel Failed), except Failed, which is a Convex failure (Convex Failed, Vercel Not started). The Mac app rows read Not released.
- Deploy fix milestone header: under the summary line, a 6px `portal/danger` dot, the failure line in Mono 12 muted and the link View the failed deploy, which opens the project page with the Deploy to main panel. At 390 the link sits under the line.

### Copy

Sample values: commit `a41e0c2`, runner `peteroqs-laptop-prod`, PR #275. Placeholders in `<angle brackets>`.

Project page panel, first two lines in every state:

| Element | Failed | Every other state |
|---|---|---|
| Cause line | Convex did not deploy. Nothing changed in production. | Convex deployed, then Vercel failed. The site runs on the last Vercel build. |
| Run line | `<sha>` · Convex failed | `<sha>` · Vercel failed |
| Link | View GitHub run | View GitHub run |

Then, in the panel and in the modal card (390 copy where it differs):

| State | Counter / pill | Content | Buttons |
|---|---|---|---|
| Failed | Deploy failed / no pill | The runner reads this run's failure and the full workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix. (390: The runner reads the failure and the workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix.) Fine print: Any staff member can start this. The runner never pushes to main, deploys, or changes production settings, secrets or data. (390: Any staff member can start this. The runner never pushes to main or deploys.) | Troubleshoot & fix |
| Partly deployed | Partly deployed / Urgent | As Failed. The panel adds "Urgent · Ask on Peter opened" in danger under the run line. | Troubleshoot & fix |
| Diagnosing | Diagnosing / Diagnosing, with the Building indicator | `<time>` Runner `<runner>` started the diagnosis. Fine print: Reading only. The diagnosis makes no branch, commit or settings change. (390: Reading only. No branch, commit or settings change.) | Stop run |
| Plan ready | Plan ready / Code fix | `<cause>`. PLAN: `<plan>`. FILES IT EXPECTS TO CHANGE: one path per line, Mono. Fine print: Diagnosed in `<duration>` · Approve fix opens the milestone Deploy fix: `<sha>` at Building. The runner fixes it on a branch and opens a pull request. Nothing deploys. (390: Approve fix opens Deploy fix: `<sha>` at Building. Nothing deploys.) | Approve fix |
| Transient | Transient outage / Transient | `<cause>`. NEXT: Press Retry. It deploys Convex and Vercel again from `<sha>`. No runner is needed. (390 drops the last sentence.) Fine print: Diagnosed in `<duration>` · Nothing was changed. | Retry (any staff) |
| Needs Peter | Needs Peter / Needs Peter | `<cause>`. STEPS FOR PETER: numbered steps, one per line. Fine print: Diagnosed in `<duration>` · Ask on Peter opened | Retry (Peter, in the row) |
| Deploy fix open | Deploy fix open / Deploy fix open | The plan was approved. The runner is fixing it on a branch. Link: Deploy fix: `<sha>`. PR #`<n>` open · `<status>`. Fine print: Once the fix merges, the Portal redeploys by itself if main holds nothing new except the fix. Otherwise press Deploy to main. (390 drops the last sentence.) | Open Deploy fix (modal footer) |
| Diagnosis did not finish | Deploy failed / no pill | The diagnosis did not finish: `<reason>`. (danger) Fine print: Press again to start a new diagnosis. Nothing was changed. | Troubleshoot & fix |

The frames' sample causes: Plan ready "The build now writes to apps/portal/out, but vercel.json still points Vercel at apps/portal/.next. Vercel finds no output and stops, so Retry would fail the same way." with the plan "Point vercel.json at the folder the build writes, and stop the build step early when that folder is missing." and files `vercel.json`, `apps/portal/next.config.ts`, `.github/workflows/portal-deploy.yml`. Transient "Vercel returned 503 while uploading the build. Nothing in the code or the workflow is wrong." Needs Peter "The Vercel token the workflow uses has expired, so the deploy cannot reach Vercel. The runner cannot change secrets, so Peter replaces it by hand." with steps "1. In Vercel, Account settings, Tokens, create a token for the Warehaus team. 2. In GitHub, Settings, Secrets and variables, Actions, set VERCEL_TOKEN to it. 3. Press Retry." Diagnosis did not finish "the runner went offline". These come from the runner's diagnosis; only the labels and fixed lines are product copy.

Modal, for every state on a Partly deployed run:

| Element | 1440 | 390 |
|---|---|---|
| Title | Partly deployed | Partly deployed |
| Lead | Convex deployed, then Vercel failed. Production runs the new Convex functions with the last Vercel build. The Mac app was not released. | Convex deployed, Vercel failed. The site runs on the last Vercel build. The Mac app was not released. |
| Note (Refresh icon) | Retry deploys Convex and Vercel again from `<sha>`. Nothing is rolled back. | Retry deploys Convex and Vercel again from `<sha>`. |

On a Failed run (Convex failed) the title stays Deploy failed, the lead is "Convex did not deploy. Nothing changed in production. The Mac app was not released.", Vercel reads Not started, and the note is "Retry deploys Convex and Vercel again from `<sha>`."

Deploy fix milestone header:

| Element | Copy |
|---|---|
| Title | Deploy fix: `<short sha>` |
| Back-link line | Fixes the failed deploy of `<short sha>` · `<Failed or Partly deployed>` · `<date>` |
| Link | View the failed deploy |

The Ask on Peter in the Attention feed is not drawn here; it uses the existing Ask row, marked urgent when Partly deployed.

### Open questions

1. The names of the new terms are still open (brief, round 3): Troubleshoot & fix, Partly deployed, Deploy fix (the milestone), Diagnosing, Plan ready, Transient outage, Needs Peter and Diagnosis did not finish. The frames use these names until Peter settles them, and the `State` values (`partly-deployed`, `diagnosing`, `plan-ready`, `transient`, `needs-peter`, `fix-open`, `diagnose-failed` on the project page; `plan-ready`, `partly-deployed`, `diagnose-failed` added in the modal) follow whatever he picks.
2. Retry by any staff member on a transient outage versus the Peter-only deploy rule is open (ADR-0009 amendment). The frames show the panel's Retry to any staff on Transient, and the row's Retry to Peter only.
3. Also open after round 3, and not drawn: which commit Retry deploys, a Deploy to main press while a failure is open, rejecting a plan, no runner available, and who is told the outcome.

## Every string

Cancel · Close · Deploy to main · Deploy to main? · Deploying to main · Deploying… · Deploy failed · Retry · TARGETS · Web · Convex and Vercel · Mac app · Build, sign, notarize, publish · No Mac app changes · MILESTONES · PR #`<n>` · No milestone is waiting. · COMMITS · `<sha>` → `<sha>` · `<n>` commits · WHAT CHANGES · Convex functions · Convex schema · Portal web · Runner / Mac app · Changes · No change · MAC APP · Mac app `<current>` → `<new>` · Mac app `<current>` · stays as it is · `<n>` Shipped milestones and `<n>` commits go to production from one main commit. · `<n>` milestones and `<n>` commits go to production. · Deploys main as it is now. Anything merged during the run waits for the next deploy. · Deploys main as it is now. Later merges wait for the next deploy. · Deploying `<n>` milestones to production. You can close this and the deploy keeps running. · Deploying `<n>` milestones. You can close this. · Web only · Web and Mac app · Mac app only · CONVEX · VERCEL · MAC APP BUILD · SIGN · NOTARIZE · PUBLISH · Done · Deploying… · Building… · Signing… · Notarizing… · Publishing… · Waiting · Skipped · Failed · Not started · View GitHub run · Another deploy cannot start until this one finishes. · Retry runs again from the same commit, `<sha>`. Steps that passed stay done and are skipped. · Retry runs again from `<sha>`. Steps that passed stay done. · Convex did not deploy. Nothing changed in production. · Convex deployed, then Vercel failed. The site is still on the last Vercel build. · `<Step>` failed. Convex and Vercel deployed, so the site is live. The Mac app was not published. · `<Step>` failed. The site is live. The Mac app was not published. · `<Step>` failed. The Mac app was not published. · The deploy did not start. Nothing changed in production. · Only Peter can deploy to main

Added by Mac App Updates, task 02: MAC APP RELEASE · Also release the Mac app · Runner or Mac app code changed since `<version>` · No Mac app changes since `<version>`. Tick to release it anyway. · Releases only the Mac app. Web stays as deployed. · VERSION · Mac app `<last>` → `<next>` · Mac app `<last>` · stays as it is · Nothing new to deploy. This releases only the Mac app, built from the deployed main commit `<sha>`. · Nothing new to deploy. This releases only the Mac app from `<sha>`. · `<sha>` · deployed main, no new commits · Deployed main, no new commits · Web is not deployed again. Only the Mac app changes; the site stays as it is. · Web is not deployed again. Only the Mac app changes. · `<sha>` · Web, then Mac app `<next>` · Waiting for web · Not released · The Mac app was not released. · Vercel failed. The site is still on the last build. The Mac app was not released. · Mac app release failed · The Mac app release failed. Web deployed, so the site is live. Mac app `<next>` was not released. · The Mac app release failed. The site is live. Mac app `<next>` was not released. · Reason: `<reason>` · Retry Mac release · Retry Mac release rebuilds the Mac app from the same main commit, `<sha>`. Web stays as deployed. Nothing is rolled back. · Retry Mac release rebuilds from `<sha>`. Web stays as deployed. · Mac app failed · Web and Mac app `<next>` · Mac app failed at `<Step>` · Web deployed, so the site is live. Mac app `<next>` was not released. · Failed at `<Step>` · Released `<version>` `<time>`

Added by Deployment Troubleshooting Flow, task 01: TROUBLESHOOT & FIX · Troubleshoot & fix · Partly deployed · Urgent · Urgent · Ask on Peter opened · Convex did not deploy. Nothing changed in production. · Convex deployed, then Vercel failed. The site runs on the last Vercel build. · `<sha>` · Convex failed · `<sha>` · Vercel failed · Convex did not deploy. Nothing changed in production. The Mac app was not released. · Convex deployed, then Vercel failed. Production runs the new Convex functions with the last Vercel build. The Mac app was not released. · Convex deployed, Vercel failed. The site runs on the last Vercel build. The Mac app was not released. · Retry deploys Convex and Vercel again from `<sha>`. Nothing is rolled back. · Retry deploys Convex and Vercel again from `<sha>`. · The runner reads this run's failure and the full workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix. · The runner reads the failure and the workflow log, then shows the cause and its plan. Nothing changes until someone approves the fix. · Any staff member can start this. The runner never pushes to main, deploys, or changes production settings, secrets or data. · Any staff member can start this. The runner never pushes to main or deploys. · Diagnosing · `<time>` · Runner `<runner>` started the diagnosis · Stop run · Reading only. The diagnosis makes no branch, commit or settings change. · Reading only. No branch, commit or settings change. · Plan ready · Code fix · PLAN · FILES IT EXPECTS TO CHANGE · Diagnosed in `<duration>` · Approve fix opens the milestone Deploy fix: `<sha>` at Building. The runner fixes it on a branch and opens a pull request. Nothing deploys. · Approve fix opens Deploy fix: `<sha>` at Building. Nothing deploys. · Approve fix · Transient outage · Transient · NEXT · Press Retry. It deploys Convex and Vercel again from `<sha>`. No runner is needed. · Press Retry. It deploys Convex and Vercel again from `<sha>`. · Diagnosed in `<duration>` · Nothing was changed. · Needs Peter · STEPS FOR PETER · Diagnosed in `<duration>` · Ask on Peter opened · Deploy fix open · The plan was approved. The runner is fixing it on a branch. · Deploy fix: `<sha>` · PR #`<n>` open · `<status>` · Once the fix merges, the Portal redeploys by itself if main holds nothing new except the fix. Otherwise press Deploy to main. · Once the fix merges, the Portal redeploys by itself if main holds nothing new except the fix. · Open Deploy fix · The diagnosis did not finish: `<reason>`. · Press again to start a new diagnosis. Nothing was changed. · Fixes the failed deploy of `<sha>` · `<Failed or Partly deployed>` · `<date>` · View the failed deploy

## Open questions for Peter

1. Settled by the Mac App Updates brief: Web always deploys (except Mac app only), and the Mac app is one checkbox. Web can no longer be unticked.
2. Settled by the Mac App Updates brief: the Portal stores the latest release and the server works out the next number (for example 1.4, then 1.5), so the modal can show it before the run starts.
3. The frames show a Mac app only deploy as "Deploy to main?" with the Deploy to main button. Should the title or the button say Release Mac app instead?
