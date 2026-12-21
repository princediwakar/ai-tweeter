import { schedules, logger } from "@trigger.dev/sdk";
import { sql } from "@vercel/postgres";
import { growthInsightsService } from "@/lib/brandEngine/GrowthInsightsService";

export const syncBrandMetricsDaily = schedules.task({
  id: "sync-brand-metrics-daily",
  cron: "0 4 * * *",
  run: async (payload) => {
    logger.info("Running daily X & LinkedIn metrics sync", { timestamp: payload.timestamp });

    const brandsRes = await sql`
      SELECT DISTINCT brand_profile_id
      FROM posts
      WHERE status = 'posted'
        AND platform_post_id IS NOT NULL
        AND brand_profile_id IS NOT NULL
        AND COALESCE(published_at, created_at) > NOW() - INTERVAL '30 days'
    `;

    let totalSynced = 0;
    const errors: string[] = [];

    for (const row of brandsRes.rows) {
      const brandId = row.brand_profile_id as string;
      try {
        const res = await growthInsightsService.syncAllBrandMetrics(brandId, undefined, 'all');
        totalSynced += res.synced;
        logger.info(`Synced ${res.synced} post(s) for brand ${brandId}`, {
          twitter: res.twitter,
          linkedin: res.linkedin,
          warning: res.warning,
        });
      } catch (err: any) {
        const msg = err?.message || String(err);
        errors.push(`${brandId}: ${msg}`);
        logger.error(`Failed syncing metrics for brand ${brandId}: ${msg}`);
      }
    }

    return {
      success: errors.length === 0,
      brandsChecked: brandsRes.rows.length,
      totalSynced,
      errors,
    };
  },
});
