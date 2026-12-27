/**
 * The claim's rules for the runner job queue (ADR-0015 decisions 4 and 5).
 * Pure: the claim in `agent.ts` reads the rows and asks these.
 *
 * - Kinds in claim order: assist, deploy fix, grilling, planning, design
 *   check, build. Inside a kind, oldest `readyAt` first.
 * - At most `QUEUE_CLAIM_PER_KIND` queued jobs of a kind are read per claim.
 * - A kind the runner cannot do is never read. A job this runner cannot take
 *   (its build agent, a usage hold on that agent) is skipped. Repositories
 *   and one running job per milestone need reads, so the claim checks them.
 */

import type { JobKind } from './runQueue';
import type { RunnerUsageLimits } from './runnerHealth';

/** Queued jobs read per kind by one claim. */
export const QUEUE_CLAIM_PER_KIND = 10;

/** Claim order, by kind (ADR-0015 decision 4). */
export const QUEUE_KIND_ORDER: readonly JobKind[] = ['assist', 'deploy_resolve', 'grilling', 'planning', 'design_check', 'build'];

/** The agents a job runs on. */
export type JobTool = 'claude_code' | 'cursor';

/** What the runner said it can do on its claim. */
export type QueueRunnerAbilities = {
  assist: boolean;
  deployResolve: boolean;
  grilling: boolean;
  designChecks: boolean;
};

/** The kinds this runner can do, in claim order. A kind it cannot do is never read. */
export function claimableKinds(abilities: QueueRunnerAbilities): JobKind[] {
  return QUEUE_KIND_ORDER.filter((kind) => {
    switch (kind) {
      case 'assist':
        return abilities.assist;
      case 'deploy_resolve':
        return abilities.deployResolve;
      case 'grilling':
        return abilities.grilling;
      case 'design_check':
        return abilities.designChecks;
      case 'planning':
      case 'build':
        return true;
    }
  });
}

/** Every kind but build runs on Claude Code. A build job runs on the project's build agent. */
export function kindTools(kind: JobKind): readonly JobTool[] {
  return kind === 'build' ? ['claude_code', 'cursor'] : ['claude_code'];
}

/**
 * The agents a usage hold keeps this runner off: a plan limit its Mac
 * reported at 100% that has not reset yet. A limit with no reset time holds
 * until the next report (one at most every 5 minutes) says otherwise.
 */
export function usageHeldTools(usage: RunnerUsageLimits | null | undefined, now: number): Set<JobTool> {
  const held = new Set<JobTool>();
  if (!usage) return held;
  const pairs: [JobTool, RunnerUsageLimits['claude']][] = [
    ['claude_code', usage.claude],
    ['cursor', usage.cursor],
  ];
  for (const [tool, report] of pairs) {
    if (!('limits' in report)) continue;
    if (report.limits.some((limit) => limit.usedPercent >= 100 && (limit.resetsAt == null || limit.resetsAt > now))) held.add(tool);
  }
  return held;
}

/**
 * The agents this runner takes jobs on now: the ones it drives (absent means
 * both), less any its usage hold keeps it off.
 */
export function runnerTools(agents: readonly string[] | null | undefined, held: ReadonlySet<JobTool>): Set<JobTool> {
  const all: JobTool[] = ['claude_code', 'cursor'];
  const drives = agents ? all.filter((tool) => agents.includes(tool)) : all;
  return new Set(drives.filter((tool) => !held.has(tool)));
}

/** Whether any job of the kind could run on these agents. When none could, the kind is not read. */
export function kindRunnable(kind: JobKind, tools: ReadonlySet<JobTool>): boolean {
  return kindTools(kind).some((tool) => tools.has(tool));
}

/** Whether this runner can take one queued job on its agent. */
export function jobRunnable(job: { tool: JobTool }, tools: ReadonlySet<JobTool>): boolean {
  return tools.has(job.tool);
}

/** Whether the job is ready to claim. Queued rows always carry `readyAt`; a row without one counts from its start. */
export function jobReady(job: { readyAt?: number; startedAt: number }, now: number): boolean {
  return (job.readyAt ?? job.startedAt) <= now;
}
