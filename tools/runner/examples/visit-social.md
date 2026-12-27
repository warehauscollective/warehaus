# Runner setup example: VISIT App (thevisitapp/visit-social)

A filled-in Runner setup for the VISIT App repository, with a note on every field, so staff can copy it. The rules behind it are in the runner README, "Runner setup".

The repository is a monorepo with `backend` (Bun and Hono), `admin` (Next, Bun), `website` (Next, npm) and `mobile` (Expo). The runner hosts one local preview per repository, a web app chosen by the recipe. This example picks the `website` Next app. Expo apps get no local preview.

A Runner setup has two halves:

1. The **Setup recipe**, committed in the VISIT repository as `.warehaus/runner.json`, at its root. Nothing secret. A milestone can add or fix it on its branch.
2. The **Runner secrets**, one file on each runner Mac that builds VISIT milestones: `~/warehaus-runner/setup/thevisitapp/visit-social.env`. Secret values only. Never committed, never in Convex.

## 1. Setup recipe: `.warehaus/runner.json`

JSON takes no comments, so copy the block below as it is. The notes after it say what each field does.

```json
{
  "folder": "website",
  "install": "npm install",
  "start": "npm run dev -- --port {port}",
  "url": "http://127.0.0.1:{port}/",
  "env": {
    "CONTACT_TO_EMAIL": "",
    "CONTACT_FROM_EMAIL": ""
  },
  "secrets": [],
  "designCheck": {},
  "noPreview": false
}
```

- `folder`: the app inside the repository, relative to its root. `website` is the marketing site. `install` and `start` run here.
- `install`: run once before `start`. The website has its own `package-lock.json`, so this is npm, not Bun. The runner does not use a shell: the command is split on spaces, so no `&&`, `cd` or quotes.
- `start`: serves the app. `{port}` is the port the runner picks (from 3100 for a preview, from 3200 for a design check), so parallel previews never collide. The runner also sets `PORT`.
- `url`: where the app answers. A local address with `{port}` and the root path.
- `env`: values that are not secret, passed to the app. Leave a value empty (`""`) to pass nothing. The contact form's addresses are not needed for a preview; fill them in only if the preview has to send mail, and only with test addresses.
- `secrets`: the names of the keys the Runner secrets file must fill in, never their values. Empty here: the website previews with no secret. Add `"RESEND_API_KEY"` only if a preview must send the contact form, and then the setup Ask names it until the host fills it in.
- `designCheck`: empty, so the Product Design Lead check starts the same local app on a free port and signs in as nobody (the website has no sign-in). Its fields, when needed: `port` pins a port, `signInPath` is the route that takes `{ email, password }` as JSON (default `/api/auth/sign-in/email`), `themeStorage` is the localStorage key the app reads its theme from, and `url` is used only with `noPreview` (below).
- `noPreview`: `false`, so the runner hosts the preview. Fields the runner does not know are refused, so a typo is not read as "not set".

### The admin app instead

To preview `admin` (the staff portal) instead of the website, the recipe would read as below. It needs the backend running somewhere the runner can reach, never production, and its secrets.

```json
{
  "folder": "admin",
  "install": "bun install",
  "start": "bun run next dev --port {port}",
  "url": "http://127.0.0.1:{port}/",
  "env": { "BACKEND_URL": "<a staging or local backend, never production>" },
  "secrets": ["ADMIN_SECRET", "ADMIN_PORTAL_PASSWORD", "SESSION_SECRET"],
  "noPreview": false
}
```

### No local preview

When a project cannot be previewed on the runner Mac, say so, and the tile shows "No local preview for this project" with no Ask:

```json
{
  "noPreview": true,
  "designCheck": { "url": "branch-preview" }
}
```

`designCheck.url` tells the Product Design Lead check where to look instead: `"branch-preview"` for the Vercel branch preview link the Portal stores on the milestone, or a fixed `https://` address. With neither a preview nor a URL, a visual milestone's check raises the setup Ask instead of failing.

## 2. Runner secrets: `~/warehaus-runner/setup/thevisitapp/visit-social.env`

One `KEY=value` line per key the recipe lists in `secrets`. Lines starting with `#` are comments. Make it readable by the runner's user only:

```sh
mkdir -p ~/warehaus-runner/setup/thevisitapp
touch ~/warehaus-runner/setup/thevisitapp/visit-social.env
chmod 600 ~/warehaus-runner/setup/thevisitapp/visit-social.env
```

Then open it in any editor:

```sh
# Runner secrets for thevisitapp/visit-social on this Mac.
# Secret values only. Never commit this file or paste it in chat.

# Only if the recipe lists it in "secrets": a Resend test key for the
# contact form. Leave the line out otherwise.
# RESEND_API_KEY=

# Optional: a user for the Product Design Lead check to sign in as.
# Both or neither. The website has no sign-in, so leave them out.
# DESIGN_CHECK_EMAIL=
# DESIGN_CHECK_PASSWORD=
```

## Checking it

The runner reads both files on every claim, and again before each preview and design check. It reads files only: it installs and starts nothing to check them. When the recipe is missing or invalid, a named secret is empty, or any value names the Warehaus Portal's production deployment, the runner raises the setup Ask on the staff member who hosts it, naming the repository, the runner, the file's full path and the missing keys. Fill in what it names and save. The Ask closes by itself on the next check, and the waiting preview or design check starts with no rerun. A `start` that fails later shows as a Failed preview, not a setup problem.
