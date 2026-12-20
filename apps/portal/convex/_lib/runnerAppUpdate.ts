/**
 * The Mac app's self-update phase on a runner row (`agentRunners.appUpdate`).
 * Pure: the validator and the no-op-skipping patch. The ping body is cleaned
 * by `appUpdatePhase` in packages/runner-protocol before it gets here.
 */
import { v, type Infer } from 'convex/values';

export const runnerAppUpdateValidator = v.object({
  phase: v.union(
    v.literal('up-to-date'),
    v.literal('downloading'),
    v.literal('ready'),
    v.literal('installing'),
    v.literal('failed'),
    v.literal('not-writable'),
  ),
  version: v.optional(v.string()),
  reason: v.optional(v.string()),
});
export type StoredRunnerAppUpdate = Infer<typeof runnerAppUpdateValidator>;

/** The `agentRunners` patch for an update phase from a ping, or null when nothing changes. */
export function runnerAppUpdatePatch(
  stored: StoredRunnerAppUpdate | undefined,
  update: StoredRunnerAppUpdate | undefined,
): { appUpdate: StoredRunnerAppUpdate } | null {
  if (!update) return null;
  const same =
    stored != null &&
    stored.phase === update.phase &&
    (stored.version ?? null) === (update.version ?? null) &&
    (stored.reason ?? null) === (update.reason ?? null);
  return same ? null : { appUpdate: update };
}
