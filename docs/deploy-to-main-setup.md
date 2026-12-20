# Deploy to main: setup

One-time setup for the Deploy to main button on the Warehaus Portal project (ADR-0009). Peter does these steps himself. No agent creates, reads or pastes any of these values, and none of them goes in the repo, a doc or chat.

Until every step is done, staff see the "to deploy" counter and nobody sees the button.

## What gets set

| Name | Where it lives | What it is for |
|---|---|---|
| `CONVEX_DEPLOY_KEY` | GitHub, `production` environment | Lets the deploy workflow deploy production Convex `unique-turtle-383`. |
| `VERCEL_TOKEN` | GitHub, `production` environment | Lets the deploy workflow deploy the Vercel project `warehaus-portal`. |
| `DEPLOY_REPORT_SECRET` | GitHub, `production` environment, and production Convex | Signs the workflow's step reports to the Portal. The same value in both places. |
| `DEPLOY_GITHUB_TOKEN` | Production Convex | Lets the Portal start the deploy workflow and read which commits are on `main`. It cannot write to the repository and cannot deploy. |
| `MAC_DEVELOPER_ID_P12_BASE64`, `MAC_DEVELOPER_ID_P12_PASSWORD` | GitHub, repository secrets or the `production` environment | The Warehaus LLC Developer ID certificate that signs the Mac app. |
| `ASC_API_KEY_P8_BASE64`, `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID` | GitHub, repository secrets or the `production` environment | The App Store Connect API key that notarizes the Mac app. |
| `RUNNER_APP_PUBLISH_TOKEN` | GitHub, repository secrets or the `production` environment | Publishes the notarized Mac app to the Portal's runner app release check. |

The six Mac secrets are the ones the Runner app release workflow already uses (`apps/mac/README.md`). A job in the `production` environment reads repository secrets too, so if they are set on the repository, the Mac app deploy needs nothing more. A secret set on the environment wins over the repository one of the same name.

## 1. Make the report secret

In Terminal:

```bash
openssl rand -hex 32
```

Keep the output for steps 2 and 4. It is used twice.

## 2. GitHub: the `production` environment

In the `warehauscollective/warehaus` repository on GitHub:

1. Settings, then Environments, then New environment. Name it `production`.
2. Deployment branches and tags: choose Selected branches and tags, and add `main`. Leave Required reviewers off: pressing the button in the Portal is the approval.
3. Under Environment secrets, add three secrets:
   - `CONVEX_DEPLOY_KEY`: in the Convex dashboard open the production deployment `unique-turtle-383`, then Settings, then Deploy keys, and generate a production deploy key. It starts with `prod:`. The workflow refuses any other kind.
   - `VERCEL_TOKEN`: in Vercel, Account Settings, then Tokens. Create a token scoped to the Warehaus team.
   - `DEPLOY_REPORT_SECRET`: the value from step 1.
4. Only if the six Mac secrets are not repository secrets yet: add them to the `production` environment, as `apps/mac/README.md` describes. Without them a deploy with the Mac app fails at its build step and nothing is published.

## 3. GitHub: the token for the Portal

1. Your GitHub Settings, then Developer settings, then Personal access tokens, then Fine-grained tokens, then Generate new token.
2. Resource owner: `warehauscollective`. Repository access: Only select repositories, `warehaus`.
3. Repository permissions:
   - Actions: Read and write (starts the workflow).
   - Contents: Read-only (lists the commits on `main`).
   - Metadata: Read-only (added by GitHub).
4. Generate it and keep the value for step 4.

This token is wider than the "can only start workflows" token ADR-0009 describes, by one permission: it can also read the repository. The confirm step needs that to list the commits that go out. It still cannot write to the repository.

## 4. Convex: production environment variables

In the Convex dashboard, production deployment `unique-turtle-383`, Settings, then Environment Variables. Add:

- `DEPLOY_GITHUB_TOKEN`: the token from step 3.
- `DEPLOY_REPORT_SECRET`: the value from step 1.

Do not set either on shared dev `graceful-mastiff-960`.

## 5. Check it

1. Open the Warehaus Portal project page in production. When `main` holds commits production does not run, the counter and the Deploy to main button show between the runner chip and New milestone.
2. Press Deploy to main. The confirm step lists the milestones and commits that go out.
3. Confirm. The dialog shows Convex, then Vercel. When both finish, the counter clears and each milestone reads Shipped · Deployed.

## What the workflow takes

The Portal starts `portal-deploy` with four inputs. Each is checked against a fixed list before anything runs; anything else fails the run at Dispatch, before anything deploys.

| Input | Values | Meaning |
|---|---|---|
| `sha` | a full commit sha on `main` | The commit every target deploys from. |
| `run_id` | the Portal's deploy run id | Where the step reports go. |
| `targets` | `web`, `mac`, or `web,mac`. Empty means `web`. | `web` deploys Convex, then Vercel. `mac` builds, signs, notarizes and publishes the Mac app. With both, the Mac app runs after the web job and only if it succeeded. |
| `skip` | any of `convex`, `vercel`, `mac_build`, `mac_sign`, `mac_notarize`, `mac_publish`, comma separated | Steps that already succeeded on this commit. A retry passes them and they do not run again. |

The Mac app's build output does not outlive a run, so a retry builds, signs and notarizes the Mac app again unless its publish already succeeded. The Portal keeps those steps as done.

The Portal that starts a run is the one in production, built from an earlier `main` than the workflow file. So a new input is optional, and the job that needs it checks it, never the plan job. Portal CI fails a change that breaks this: `apps/portal/convex/_lib/portalDeploySkew.test.ts` runs the previous `main`'s dispatch code and puts its inputs through the plan job's check.

## When paired Macs update

A Mac app release is ticked by default only when `apps/mac`, `tools/runner` or `packages/native-bridge/swift` changed since the last Mac app release (ADR-0005, `deployParts` in `apps/portal/convex/_lib/deploy.ts`). Peter can tick it by hand to force one.

Once a release publishes, every paired Mac updates itself with no click and no terminal (`apps/mac/README.md`, Self-update):

- An idle Mac within 15 minutes of publish.
- A Mac that slept through the publish within a minute of waking.
- A Mac in the middle of a run after the run ends, never during it.

Installed Macs on the 2026-12-06 build already self-update, so they need no manual download for the first fixed release. They pick it up on the 15-minute check; checking on wake starts with that release. A Mac that has not updated an hour after publish takes one download from Set up runner in the Portal, replacing the installed app, without pairing again.

## If a deploy fails

The counter reads Deploy failed and an Ask opens on you when a milestone was in the run. Open the dialog for the workflow log; it names the step that failed. Retry runs the deploy again from the same commit and skips the steps that already succeeded. Every step is safe to repeat.

## Turning it off

Delete `DEPLOY_GITHUB_TOKEN` from production Convex. The button hides at once and no run can start.
