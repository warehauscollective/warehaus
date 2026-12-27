/**
 * The in-memory fake of the Workflow run GitHub seam (`workflowGithub.ts`).
 * It records every dispatch and answers `readRun` from runs a test sets.
 * Convex skips this file: its name has more than one dot.
 */

import type { DispatchRequest, GithubRunView, WorkflowGithub } from './workflowGithub';

export type FakeWorkflowGithub = WorkflowGithub & {
  dispatched: DispatchRequest[];
  reads: { repo: string; runId: number }[];
  /** Next dispatches fail with this reason until cleared with null. */
  failDispatch(reason: string | null): void;
  /** What `readRun` returns for a run id. A run never set reads as "GitHub answered 404". */
  setRun(runId: number, run: GithubRunView): void;
  /** Every read fails with this reason until cleared with null. */
  failReads(reason: string | null): void;
};

export function fakeWorkflowGithub(): FakeWorkflowGithub {
  const runs = new Map<number, GithubRunView>();
  const dispatched: DispatchRequest[] = [];
  const reads: { repo: string; runId: number }[] = [];
  let dispatchFailure: string | null = null;
  let readFailure: string | null = null;
  return {
    dispatched,
    reads,
    failDispatch(reason) {
      dispatchFailure = reason;
    },
    setRun(runId, run) {
      runs.set(runId, run);
    },
    failReads(reason) {
      readFailure = reason;
    },
    async dispatch(request) {
      if (dispatchFailure) return { ok: false, reason: dispatchFailure };
      dispatched.push(structuredClone(request));
      return { ok: true };
    },
    async readRun(request) {
      reads.push({ ...request });
      if (readFailure) return { ok: false, reason: readFailure };
      const run = runs.get(request.runId);
      return run ? { ok: true, run: { ...run } } : { ok: false, reason: 'GitHub answered 404' };
    },
  };
}
