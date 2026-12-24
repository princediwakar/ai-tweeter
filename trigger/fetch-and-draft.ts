import { task, schedules, logger } from '@trigger.dev/sdk';
import { sql } from '@vercel/postgres';
import { runFetchAndDraftPipeline } from '@/lib/influencer/pipeline';
import { isWithinDraftWindow } from '@/lib/influencer/schedule';
import { listActiveInfluencers } from '@/lib/influencer/service';

export const fetchAndDraftInfluencer = task({
  id: 'fetch-and-draft-influencer',
  maxDuration: 180,
  retry: { maxAttempts: 1 },
  run: async (payload: { influencerId: string; skipFetch?: boolean }, { ctx }) => {
    logger.info(`Running fetch-and-draft for influencer ${payload.influencerId}`);
    const result = await runFetchAndDraftPipeline(payload.influencerId, {
      runId: ctx.run.id,
      skipFetch: payload.skipFetch,
    });
    if (!result.success) {
      logger.error(`fetch-and-draft failed: ${result.error}`);
      throw new Error(result.error || 'fetch-and-draft failed');
    }
    logger.info(`Drafted ${result.createdPosts.length} post(s) from "${result.pickedItem?.title}"`);
    return result;
  },
});

export const scheduledFetchAndDraft = schedules.task({
  id: 'scheduled-fetch-and-draft',
  cron: '0 * * * *',
  retry: { maxAttempts: 1 },
  run: async (payload) => {
    logger.info('Checking influencers due for drafting', { timestamp: payload.timestamp });
    const influencers = await listActiveInfluencers();
    let triggered = 0;

    for (const inf of influencers) {
      const { due, nextSlot } = isWithinDraftWindow(inf, new Date(), 180);
      if (!due) continue;

      // Avoid double-drafting if a post is already queued for this slot (±2h window).
      const existing = await sql`
        SELECT id FROM posts
        WHERE influencer_id = ${inf.id}
          AND status IN ('draft', 'ready', 'posting', 'posted')
          AND scheduled_for BETWEEN ${new Date(nextSlot.getTime() - 2 * 3600 * 1000).toISOString()}
                                AND ${new Date(nextSlot.getTime() + 2 * 3600 * 1000).toISOString()}
        LIMIT 1
      `;
      if (existing.rows.length > 0) continue;

      await fetchAndDraftInfluencer.trigger({ influencerId: inf.id });
      triggered++;
    }

    return { checked: influencers.length, triggered };
  },
});
