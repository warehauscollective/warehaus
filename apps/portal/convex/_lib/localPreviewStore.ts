/**
 * Reads and writes for automatic local previews. The decisions are in
 * `localPreview.ts`; each write here happens only on a non-null patch. Every
 * read is indexed and limited.
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import {
  LOCAL_PREVIEW_HOST_SCAN,
  LOCAL_PREVIEW_LISTED_STATES,
  hostedPreview,
  localPreviewStopPatch,
  type HostedPreview,
} from './localPreview';

/** A runner's Starting, Live and None previews: three indexed reads, each limited. */
async function activeFor(ctx: QueryCtx | MutationCtx, runnerId: string): Promise<Doc<'milestones'>[]> {
  const rows: Doc<'milestones'>[] = [];
  for (const state of LOCAL_PREVIEW_LISTED_STATES) {
    rows.push(
      ...(await ctx.db
        .query('milestones')
        .withIndex('by_localPreviewRunner', (q) => q.eq('localPreviewRunnerId', runnerId).eq('localPreviewState', state))
        .take(LOCAL_PREVIEW_HOST_SCAN)),
    );
  }
  return rows;
}

/** The previews this runner should host now, for its claim or ping answer. */
export async function hostedPreviews(ctx: QueryCtx | MutationCtx, runnerId: string): Promise<HostedPreview[]> {
  const rows = await activeFor(ctx, runnerId);
  return rows
    .filter((row) => row.archivedAt == null)
    .map((row) => hostedPreview(row))
    .filter((preview): preview is HostedPreview => preview != null);
}

/** The runner was paused or removed: each Starting, Live or None preview it hosts stops, with the reason. */
export async function stopRunnerPreviews(ctx: MutationCtx, runnerId: string, reason: string): Promise<number> {
  let stopped = 0;
  for (const row of await activeFor(ctx, runnerId)) {
    const patch = localPreviewStopPatch(row, reason);
    if (!patch) continue;
    await ctx.db.patch(row._id, patch);
    stopped += 1;
  }
  return stopped;
}
