# ADR-0012: Runner usage limits

Status: Accepted for the sources (spike, 2026-12-20, Portal milestone "Runner indicator usage", task 02). The two items under "Proposed for Peter" are not decided.

## Context

The Runner chip on the project page gets a staff-only usage hover: one bar per runner, showing the Claude and Cursor plan limits used by the tools signed in on that runner's Mac. The brief requires a reliable source per tool, "Not available" where there is none, and never an estimate. The runner must not read, print or store a token, cookie or credential.

This spike checked each tool's CLI commands and public docs on a runner Mac (Claude Code 2.1.353, Cursor CLI 2026.04.17).

## Decisions

### Claude: Reliable, from Claude Code's `/usage`

- **Source.** `claude -p --output-format json --no-session-persistence --strict-mcp-config --setting-sources "" --tools ""`, with `/usage` on stdin, in an empty temp folder. Claude Code answers `/usage` as a local command: the JSON result has `local_command: "usage"`, `num_turns: 0`, `total_cost_usd: 0` and zero tokens. It takes about 1.4 seconds.
- **Limits it gives.** The text result carries one line per window, for example:
  - `Current session: 59% used · 3h 47m of 5h · resets Dec 20 at 5pm (America/New_York)`, read as window `five_hour`.
  - `Current week (all models): 23% used · day 4 of 7 · resets Dec 23 at 8pm (America/New_York)`, read as window `seven_day`.
  - Per-model weekly lines (`Current week (Fable): ...`) are not read. The brief allows no separate bar per limit.
- **Values.** `usedPercent` is the printed percent (0 to 100). `resetsAt` is the printed reset time in its named IANA zone, as an ISO time. The year is the one that puts the reset nearest after now. A reset phrase that does not parse gives `resetsAt: null`, not a guess.
- **No secret.** Claude Code uses its own sign-in. The runner reads only the text it prints. Stderr is ignored, and no output is logged. The result JSON also has a `credential_expires_at` field. It is not read or passed on.
- **Who counts.** The Claude account signed in to Claude Code on that Mac, whatever agent a project uses. That is the account the runner's builds, planning and assist already use.
- **What fails it.** The account is not signed in, or uses an API key or a plan without limits (no limit lines are printed). The CLI is missing or does not answer within 30 seconds. Claude Code changes the wording of `/usage`. Every one of these gives `{ unavailable: true }`. A wording change shows up as Not available, never as a wrong figure.
- **Considered and not used.** The status line's stdin `rate_limits` (`five_hour` and `seven_day`, each with `used_percentage` and `resets_at` in epoch seconds) is documented and structured. It only reaches a status line script in an interactive session after its first API response, so the runner would have to install a status line in the user's settings and could still have no figures. The `api/oauth/usage` endpoint Claude Code calls needs the OAuth token from the keychain, which the runner must not handle.

### Cursor: Not available

- The Cursor CLI (`agent`, also `cursor-agent`) has no usage command. `agent about --format json` gives the CLI version and a subscription tier, which showed "Unknown" while signed in, and no usage or reset time. `agent status` gives the sign-in state only.
- The figures on the Cursor dashboard come from web endpoints that need the account's session cookie. They are not documented and the runner must not read the cookie. Cursor's Admin API needs a team admin API key, which is also a secret and covers team plans only.
- So the runner always reports Cursor `{ unavailable: true }`, and the hover shows "Cursor: not available". If Cursor adds a CLI usage command or a documented local source, a later milestone can add it behind the same shape.

### The collector

`tools/runner/src/usageLimits.mjs` exports `collectUsageLimits({ now })`. It resolves to:

```js
{
  claude: { limits: [{ window: 'five_hour' | 'seven_day', usedPercent, resetsAt }] } | { unavailable: true, reason },
  cursor: { limits: [...] } | { unavailable: true, reason },
  collectedAt, // ISO time
}
```

It never throws or rejects: any failure becomes `unavailable`. One collection runs at most once every 5 minutes, and calls inside that window, including calls made while one is running, share the cached result. Tests use recorded and hand-written fixtures (`usageLimits.test.mjs`).

## Proposed for Peter (not decided)

These items are open in the brief. They are proposals only, and the build follows Peter's answer.

1. **Does Claude's 5-hour limit count toward "shortest reset window"?** Proposed: yes. It is the limit that stops a runner mid-milestone, and `/usage` reports it as reliably as the weekly one. If Peter says no, the bar shows the weekly limit (`seven_day`), and the 5-hour figure stays in the report.
2. **Tie-break when Claude and Cursor both have figures.** Proposed: the limit with the earliest `resetsAt` wins. If both reset at the same time, the one with the higher `usedPercent` wins. Until Cursor has a source this never comes up.

## Consequences

- Only Claude figures appear for now. Cursor shows "Cursor: not available" on every runner.
- A Claude Code release that rewords `/usage` makes Claude Not available until the parser is updated. The figures never go wrong.
- Each collection starts one short `claude` process, at most once every 5 minutes per runner, with no model call and no token cost.
