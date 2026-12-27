/**
 * The GitHub seam of the Workflow run module (ADR-0014). Two calls, nothing
 * else: start a workflow, and read one run by id. The real adapter talks to
 * the GitHub REST API with `DEPLOY_GITHUB_TOKEN`, which can start workflows
 * and read runs, never write to the repository. Tests use the in-memory fake
 * in `workflowGithub.testkit.ts` through `useWorkflowGithub`.
 *
 * Neither call throws. A network error, a missing token or an unexpected
 * status comes back as `{ ok: false, reason }`.
 */

import { DEPLOY_GITHUB_TOKEN_ENV } from './deploy';

export type DispatchRequest = {
  repo: string;
  workflow: string;
  ref: string;
  inputs: Record<string, string>;
};

/** What GitHub says about one run. `over` is true only when GitHub reports it completed. */
export type GithubRunView = {
  over: boolean;
  /** GitHub's own status (`queued`, `in_progress`, `completed`, ...). */
  status: string;
  /** GitHub's conclusion once over (`success`, `failure`, `cancelled`, ...). */
  conclusion?: string;
  url?: string;
};

export type GithubResult<T> = ({ ok: true } & T) | { ok: false; reason: string };

export interface WorkflowGithub {
  dispatch(request: DispatchRequest): Promise<GithubResult<object>>;
  readRun(request: { repo: string; runId: number }): Promise<GithubResult<{ run: GithubRunView }>>;
}

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

function cleanUrl(url: unknown): string | undefined {
  return typeof url === 'string' && /^https:\/\/github\.com\//.test(url) ? url.slice(0, 300) : undefined;
}

/** The real adapter. `fetchImpl` is for tests of the adapter itself. */
export function realWorkflowGithub(token: string | undefined, fetchImpl: typeof fetch = fetch): WorkflowGithub {
  const key = token?.trim();
  return {
    async dispatch(request) {
      if (!key) return { ok: false, reason: `${DEPLOY_GITHUB_TOKEN_ENV} is not set` };
      try {
        const response = await fetchImpl(`${API}/repos/${request.repo}/actions/workflows/${request.workflow}/dispatches`, {
          method: 'POST',
          headers: headers(key),
          body: JSON.stringify({ ref: request.ref, inputs: request.inputs }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        return response.status === 204 ? { ok: true } : { ok: false, reason: `GitHub answered ${response.status}` };
      } catch {
        return { ok: false, reason: 'GitHub could not be reached' };
      }
    },
    async readRun(request) {
      if (!key) return { ok: false, reason: `${DEPLOY_GITHUB_TOKEN_ENV} is not set` };
      try {
        const response = await fetchImpl(`${API}/repos/${request.repo}/actions/runs/${request.runId}`, {
          method: 'GET',
          headers: headers(key),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status !== 200) return { ok: false, reason: `GitHub answered ${response.status}` };
        const body = (await response.json()) as { status?: unknown; conclusion?: unknown; html_url?: unknown };
        const status = typeof body.status === 'string' ? body.status : 'unknown';
        const conclusion = typeof body.conclusion === 'string' ? body.conclusion : undefined;
        return { ok: true, run: { over: status === 'completed', status, conclusion, url: cleanUrl(body.html_url) } };
      } catch {
        return { ok: false, reason: 'GitHub could not be reached' };
      }
    },
  };
}

let override: WorkflowGithub | null = null;

/** The adapter Convex functions use: the real one, unless a test swapped it. */
export function workflowGithub(): WorkflowGithub {
  return override ?? realWorkflowGithub(process.env[DEPLOY_GITHUB_TOKEN_ENV]);
}

/** Swaps the adapter for a test. Returns the function that puts the real one back. */
export function useWorkflowGithub(github: WorkflowGithub): () => void {
  override = github;
  return () => {
    override = null;
  };
}
