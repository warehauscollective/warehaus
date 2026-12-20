/**
 * The Mogbot deep link. Mogbot is an outside app (desktop and mobile) that
 * opens a milestone's branch so staff can edit it and push back to the same
 * branch. Contract: docs/mogbot.md.
 *
 *   mogbot://open?repo=<owner/name>&branch=<milestone/slug>
 *
 * Both values are URL-encoded. No token and no Portal ids. The builder returns
 * null rather than a link that names a bad repo or a non-milestone branch.
 */

export const MOGBOT_SCHEME = 'mogbot';

/** Same rule as the runner's REPO_PATTERN (tools/runner/src/lib.mjs). */
const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** Same rule as the runner's isMilestoneBranch (packages/runner-protocol/index.mjs). */
export const MOGBOT_MILESTONE_BRANCH = /^milestone\/[a-z0-9][a-z0-9-]{0,47}$/;

export type MogbotLinkInput = {
  /** GitHub `owner/name`: the project's `agentRepo`. */
  repo: string;
  /** The milestone's one branch, `milestone/<slug>`. */
  branch: string;
};

export function isMogbotRepo(value: unknown): value is string {
  if (typeof value !== 'string' || !REPO_PATTERN.test(value)) return false;
  const name = value.slice(value.indexOf('/') + 1);
  return name !== '.' && name !== '..';
}

export function isMogbotMilestoneBranch(value: unknown): value is string {
  return typeof value === 'string' && MOGBOT_MILESTONE_BRANCH.test(value);
}

/** The `mogbot://open` link, or null when the repo or the branch fails its rule. */
export function buildMogbotLink(input: MogbotLinkInput): string | null {
  const repo = typeof input.repo === 'string' ? input.repo.trim() : '';
  const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
  if (!isMogbotRepo(repo)) return null;
  if (!isMogbotMilestoneBranch(branch)) return null;
  return `${MOGBOT_SCHEME}://open?repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(branch)}`;
}
