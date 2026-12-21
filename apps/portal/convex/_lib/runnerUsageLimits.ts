/**
 * The usage limits on a runner row (`agentRunners.usageLimits`, ADR-0012).
 * The ping body is cleaned by `usageLimitsReport` in packages/runner-protocol
 * before it gets here. The write rule, `runnerUsagePatch`, is in runnerHealth.ts.
 */
import { v, type Infer } from 'convex/values';
import type { RunnerUsageLimits } from './runnerHealth';

const usageLimitValidator = v.object({
  window: v.union(v.literal('five_hour'), v.literal('seven_day')),
  /** 0 to 100. */
  usedPercent: v.number(),
  /** Epoch ms, or null when the source printed no reset time it could read. */
  resetsAt: v.union(v.number(), v.null()),
});

/** One tool's usage: the limits its source printed, or unavailable with why. Never an estimate. */
const usageToolValidator = v.union(
  v.object({ limits: v.array(usageLimitValidator) }),
  v.object({ unavailable: v.literal(true), reason: v.optional(v.string()) }),
);

export const runnerUsageLimitsValidator = v.object({
  claude: usageToolValidator,
  cursor: usageToolValidator,
});
export type StoredRunnerUsageLimits = Infer<typeof runnerUsageLimitsValidator>;

// The stored shape and the pure view type stay the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const usageShapesMatch: Same<StoredRunnerUsageLimits, RunnerUsageLimits> = true;
