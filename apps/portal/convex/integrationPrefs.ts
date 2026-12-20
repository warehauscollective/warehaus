import type { Id } from './_generated/dataModel';
import { v } from 'convex/values';
import type { QueryCtx } from './_generated/server';
import { adminMutation, adminQuery } from './_lib/wrappers';

/**
 * Whether one contact has connected Mogbot. One indexed read; false when the
 * contact has no row. Exported for the milestone queries, which read it once
 * per query for the staff viewer.
 */
export async function mogbotConnected(ctx: Pick<QueryCtx, 'db'>, contactId: Id<'contacts'>): Promise<boolean> {
  const row = await ctx.db
    .query('integrationPrefs')
    .withIndex('by_contactId', (q) => q.eq('contactId', contactId))
    .unique();
  return row?.mogbot === true;
}

/**
 * The signed-in staff member's integrations (docs/mogbot.md). Staff only:
 * clients are refused. No secret is stored; the switch applies on every device.
 */
export const mine = adminQuery({
  args: {},
  handler: async (ctx): Promise<{ mogbot: boolean }> => {
    return { mogbot: await mogbotConnected(ctx, ctx.identity.contactId as Id<'contacts'>) };
  },
});

/**
 * Add or Remove Mogbot for the signed-in staff member only. There is no
 * contact argument. A save that matches what is stored writes nothing.
 * Portal only: no Notion outbox row and no scheduled call.
 */
export const setMogbot = adminMutation({
  args: { connected: v.boolean() },
  handler: async (ctx, { connected }): Promise<{ mogbot: boolean }> => {
    const contactId = ctx.identity.contactId as Id<'contacts'>;
    const existing = await ctx.db
      .query('integrationPrefs')
      .withIndex('by_contactId', (q) => q.eq('contactId', contactId))
      .unique();
    if (existing) {
      if (existing.mogbot !== connected) await ctx.db.patch(existing._id, { mogbot: connected, updatedAt: Date.now() });
      return { mogbot: connected };
    }
    // No row reads as not connected, so Remove with no row writes nothing.
    if (connected) await ctx.db.insert('integrationPrefs', { contactId, mogbot: true, updatedAt: Date.now() });
    return { mogbot: connected };
  },
});
