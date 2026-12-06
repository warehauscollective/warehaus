# Mogbot deep link

Mogbot is an outside app on Peter's Mac, the successor to Ship Studio. It opens
a milestone branch's live preview so Peter can review it, edit it, and push his
edits back to the same branch before the milestone moves to Shipped. The Portal
hands Mogbot a deep link. It never runs Mogbot, and Mogbot never writes to the
Portal directly: the branch is the only channel between them.

Built by `buildMogbotLink` in `packages/logic/src/mogbot.ts`.

## The link

```
mogbot://open?repo=<owner/name>&branch=<milestone/slug>&milestone=<id>[&preview=<https url>][&local=<localhost url>]
```

- Scheme `mogbot`, host `open`. Mogbot registers the scheme on macOS.
- Parameters come in the order above. Every value is URL-encoded with
  `encodeURIComponent`, so `/` in the repo and branch reads `%2F`.

| Parameter   | Required | Value |
| ----------- | -------- | ----- |
| `repo`      | yes      | The project's GitHub repository, `owner/name` (the project's `agentRepo`). Same rule as the runner's `REPO_PATTERN`. |
| `branch`    | yes      | The milestone's one branch, `milestone/<slug>`. Same rule as the runner's `isMilestoneBranch`: lowercase letters, digits and `-`, 1 to 48 characters after `milestone/`. |
| `milestone` | yes      | The Portal milestone id. Mogbot shows it and may link back to the milestone page with it. |
| `preview`   | no       | The Vercel branch preview. https only, and it has to pass the Portal's staff attach check (`assertStaffPreviewLink` in `apps/portal/convex/_lib/previewLink.ts`). |
| `local`     | no       | The local preview on Peter's Mac (`npm run preview:pr -- <branch>`), http or https on `localhost` or `127.0.0.1` only. |

Mogbot ignores parameters it does not know, so new optional ones can be added
without breaking it.

## When the link is null

The builder returns null instead of a partial link when:

- the repo is not `owner/name`,
- the branch fails the `milestone/<slug>` rule,
- the milestone id is empty or holds spaces or URL delimiters,
- either preview names production: the `unique-turtle-383` deployment, a
  `prod:` deploy key, a Convex cloud or site host, or the production alias,
- the Vercel preview is not https, or the local preview is not localhost.

Production is never reachable from Mogbot. Both previews run against shared
dev Convex `graceful-mastiff-960`.

## Where the Portal shows it

The staff milestone view carries `mogbotUrl: string | null`
(`milestoneMogbotUrl` in `apps/portal/convex/_lib/milestones.ts`). It is filled
only:

- for staff,
- while the milestone is Building or Ready to Ship,
- when the project has `agentRepo` and the milestone has `branch`.

Otherwise it is null. Clients never get the key: it is in the client omit list
and a test reads it through the real query.

## Pushing back from Mogbot

Mogbot commits Peter's edits and pushes them to the same `milestone/<slug>`
branch on `repo`. It never pushes to `main`, never force-pushes, never opens a
second branch or pull request, and never merges. The milestone keeps its one
pull request.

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
