/**
 * The Mogbot deep link. Mogbot is an outside app on Peter's Mac that opens a
 * milestone branch's live preview so he can review it, edit it, and push back
 * to the same branch. Contract: docs/mogbot.md.
 *
 *   mogbot://open?repo=<owner/name>&branch=<milestone/slug>&milestone=<id>[&preview=<https url>][&local=<localhost url>]
 *
 * Every value is URL-encoded. The builder returns null rather than a link
 * that names a bad repo, a non-milestone branch, or a production preview.
 */

export const MOGBOT_SCHEME = 'mogbot';

/** Same rule as the runner's REPO_PATTERN (tools/runner/src/lib.mjs). */
const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** Same rule as the runner's isMilestoneBranch (packages/runner-protocol/index.mjs). */
export const MOGBOT_MILESTONE_BRANCH = /^milestone\/[a-z0-9][a-z0-9-]{0,47}$/;

/** A document id: letters, digits, `_`, `-` and `:`. No spaces or URL delimiters. */
const MILESTONE_ID_PATTERN = /^[A-Za-z0-9_:-]{1,128}$/;

const PRODUCTION_DEPLOYMENT = 'unique-turtle-383';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type MogbotLinkInput = {
  /** GitHub `owner/name`. */
  repo: string;
  /** The milestone's one branch, `milestone/<slug>`. */
  branch: string;
  milestoneId: string;
  /** The Vercel branch preview. https only, never production. */
  previewUrl?: string | null;
  /** The local preview on Peter's Mac. localhost only. */
  localPreviewUrl?: string | null;
};

export function isMogbotRepo(value: unknown): value is string {
  if (typeof value !== 'string' || !REPO_PATTERN.test(value)) return false;
  const name = value.slice(value.indexOf('/') + 1);
  return name !== '.' && name !== '..';
}

export function isMogbotMilestoneBranch(value: unknown): value is string {
  return typeof value === 'string' && MOGBOT_MILESTONE_BRANCH.test(value);
}

/** Production by name, anywhere in the text: the deployment or a `prod:` deploy key. */
function namesProduction(raw: string): boolean {
  const lower = raw.toLowerCase();
  return lower.includes(PRODUCTION_DEPLOYMENT) || /(^|[^a-z])prod:/.test(lower);
}

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** The Vercel preview: https, no credentials, not a local host, not production. */
function checkPreview(value: string): string | null {
  const raw = value.trim();
  if (namesProduction(raw)) return null;
  const url = parse(raw);
  if (!url || url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host) || host.endsWith('.localhost')) return null;
  if (host.endsWith('.convex.cloud') || host.endsWith('.convex.site')) return null;
  return raw;
}

/** The local preview: http or https on localhost, nothing else. */
function checkLocal(value: string): string | null {
  const raw = value.trim();
  if (namesProduction(raw)) return null;
  const url = parse(raw);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  if (url.username || url.password) return null;
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) return null;
  return raw;
}

/** The `mogbot://open` link, or null when any part fails its rule. */
export function buildMogbotLink(input: MogbotLinkInput): string | null {
  const repo = typeof input.repo === 'string' ? input.repo.trim() : '';
  const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
  const milestoneId = typeof input.milestoneId === 'string' ? input.milestoneId.trim() : '';
  if (!isMogbotRepo(repo)) return null;
  if (!isMogbotMilestoneBranch(branch)) return null;
  if (!MILESTONE_ID_PATTERN.test(milestoneId)) return null;
  const params: [string, string][] = [
    ['repo', repo],
    ['branch', branch],
    ['milestone', milestoneId],
  ];
  const preview = input.previewUrl?.trim();
  if (preview) {
    const checked = checkPreview(preview);
    if (!checked) return null;
    params.push(['preview', checked]);
  }
  const local = input.localPreviewUrl?.trim();
  if (local) {
    const checked = checkLocal(local);
    if (!checked) return null;
    params.push(['local', checked]);
  }
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return `${MOGBOT_SCHEME}://open?${query}`;
}
