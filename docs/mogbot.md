# Mogbot deep link

Mogbot is an outside app, on the desktop and on the phone (github.com/native-io-team/mogbot).
A staff member's Open in Mogbot button opens the milestone's branch in Mogbot
for more rounds of editing, and Mogbot pushes the edits back to the same
branch. The Portal hands Mogbot a deep link. It never runs Mogbot, and Mogbot
never writes to the Portal: the branch is the only channel between them.

Built by `buildMogbotLink` in `packages/logic/src/mogbot.ts`.

## The link

```
mogbot://open?repo=<owner/name>&branch=<milestone/slug>
```

- Scheme `mogbot`, host `open`. Mogbot registers the scheme on desktop and mobile.
- Two parameters, in this order. Both values are URL-encoded with
  `encodeURIComponent`, so `/` in the repo and branch reads `%2F`.
- No token, no Portal ids, no preview URLs. Mogbot handles its own sign-in.

| Parameter | Value |
| --------- | ----- |
| `repo`    | The project's GitHub repository, `owner/name` (the project's `agentRepo`). Same rule as the runner's `REPO_PATTERN`. |
| `branch`  | The milestone's one branch, `milestone/<slug>`. Same rule as the runner's `isMilestoneBranch`: lowercase letters, digits and `-`, 1 to 48 characters after `milestone/`. |

The builder returns null instead of a partial link when the repo is not
`owner/name` or the branch fails the `milestone/<slug>` rule.

## Mogbot side

Built by hand in github.com/native-io-team/mogbot, outside the runner. Its
pull request is this milestone's one allowed second pull request (Mogbot
Integration Updates only). The Portal does not depend on it to build: without
it the button is a link nothing answers.

Registering the scheme:

- Desktop (macOS): `CFBundleURLTypes` in the app's bundle config registers
  `mogbot`, and the app handles the open-URL event, also when the link starts
  the app.
- Mobile: iOS URL types register `mogbot`; Android, if it ships there, gets an
  intent filter for scheme `mogbot`, host `open`. A tap on the phone opens the
  branch in the Mogbot mobile app.

Parsing the link. The parser accepts the link only when:

- the scheme is `mogbot` and the host is `open`,
- `repo` decodes to `owner/name` (one slash, GitHub name characters, no `..`),
- `branch` decodes to a non-empty name.

Unknown parameters are ignored. Anything else is refused, and Mogbot does
nothing with it. The link carries no token, so a refused or forged link can at
most open a branch the user could already open.

The flow, on desktop:

1. The repo is missing locally: Mogbot clones it (with its own sign-in), then
   goes on.
2. Mogbot fetches from GitHub. The branch is missing there: Mogbot shows an
   error naming the repo and branch and does nothing else: no checkout, no new
   branch.
3. There are uncommitted local changes: Mogbot asks before switching. Cancel
   leaves everything as it was. It never discards, resets or stashes them
   away without the user's choice.
4. Mogbot checks out the branch, tracking `origin/<branch>`, and opens it for
   editing.

Mogbot never pushes to `main`, never force-pushes and writes nothing to the
Portal (see Pushing back from Mogbot). Tests in the Mogbot repo cover the
parser (valid link, wrong scheme or host, bad repo, empty branch, unknown
parameters) and each branch of the flow (clone, already cloned, missing
branch, uncommitted changes with confirm and with cancel).

## Connecting Mogbot

Connecting is a per-user switch on the Account page, in the staff-only
Integrations section (Add or Remove). It stores no secret: one row in
`integrationPrefs` (`contactId`, `mogbot`, `updatedAt`), kept off `contacts`,
which syncs to Notion. The switch is per person, not per device: it applies on
every computer and phone that staff member uses. The Portal does not check
whether Mogbot is installed.

- `integrationPrefs.mine` returns `{ mogbot }` for the signed-in staff member:
  one indexed read, false when there is no row.
- `integrationPrefs.setMogbot({ connected })` upserts that member's row only
  and skips a write that changes nothing.
- Both are staff only. Clients are refused.

## Where the Portal shows it

The staff milestone view carries `mogbotUrl: string | null`
(`milestoneMogbotUrl` in `apps/portal/convex/_lib/milestones.ts`). It is filled
only:

- for staff who have connected Mogbot (read once per query, not per milestone),
- while the milestone is not Shipped (Parked and Idea included),
- when the project has `agentRepo` and the milestone has `branch`. The Portal
  never creates a branch just to open Mogbot.

Otherwise it is null and the button is hidden. Removing the connection hides
it at once. Clients never get the key: it is in the client omit list and a
test reads it through the real query.

The staff view also carries `runActive: boolean`: a run is going on the
milestone (an agent run running, a planning run queued or running, or Building
work queued for the runner). While it is true the button warns that pushing
now may conflict; the click still works.

The button is `OpenInMogbotButton` (Figma Molecule/OpenInMogbot 1530:18876),
on the milestone tile and the Overview at every width ("Mogbot" at 390). On
the Overview it sits under the branch line of the milestone loop while the
milestone builds, and at the top of the Overview otherwise; the review card
has no Mogbot row. While a run is going it shows a hover tooltip, and on touch
the first tap shows a one-line warning and the next tap opens the link.

It is a normal `mogbot://` link. Its click asks `useShell().openExternal(url)`
first; that posts the bridge's `openExternal` through the shell sync module
when the Mac app offers it and the bridge takes the link. The bridge takes
https links only, so for `mogbot://` it returns false and the link opens as in
a browser: the Mac window's `LinkRouter` hands the `mogbot` scheme to the
system. The page never calls the native bridge directly.

## Pushing back from Mogbot

Mogbot commits the edits and pushes them to the same `milestone/<slug>` branch
on `repo`. It never pushes to `main`, never force-pushes, never opens a second
branch or pull request, and never merges. The milestone keeps its one pull
request. Mogbot is one more editor on the branch: no runner changes and no sync
back into the Portal. Staff record Mogbot edits as tasks or iteration tasks and
avoid editing while a run is going.

The Portal learns about the push the same way it learns about runner pushes:

1. GitHub sends `pull_request` with action `synchronize` for the milestone's
   open pull request to the Portal's GitHub webhook
   (`apps/portal/convex/sync/inbound.ts`). The branch name matches the
   milestone, and the Portal records the new head commit on it.
2. Vercel builds the branch again and its webhook updates the preview link on
   the milestone.

Before the milestone has a pull request there is no `pull_request` event, so a
push shows up once the pull request is open.

Peter still ships from the Portal: moving the milestone to Shipped merges the
pull request (ADR-0009). Mogbot deploys nothing.
