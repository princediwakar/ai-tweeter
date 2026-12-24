import { schedules, logger } from '@trigger.dev/sdk';
import { publishDuePosts } from '@/lib/influencer/publisher';

export const publishDuePostsTask = schedules.task({
  id: 'publish-due-posts',
  cron: '*/15 * * * *',
  retry: { maxAttempts: 1 },
  run: async (payload) => {
    logger.info('Checking due ready posts to publish', { timestamp: payload.timestamp });
    const result = await publishDuePosts(20);
    logger.info('Publish check finished', result);
    if (result.failed > 0 && result.posted === 0) {
      throw new Error(`All ${result.failed} due post(s) failed: ${result.errors.join('; ')}`);
    }
    return result;
  },
});
