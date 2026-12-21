import { schedules, logger } from "@trigger.dev/sdk";
import { sql } from '@vercel/postgres';
import { generateAccountContent } from './generate-content';

export const scheduledGenerator = schedules.task({
  id: "scheduled-generator",
  // Run hourly instead of every 5 minutes so Neon can scale to zero between checks
  cron: "0 * * * *",
  retry: { maxAttempts: 1 },
  run: async (payload, { ctx }) => {
    logger.info("Running scheduled generator", { timestamp: payload.timestamp });

    const accountsWithSchedules = await sql`
      WITH current_local AS (
        SELECT 
          a.id,
          s.id as schedule_id,
          s.posting_times,
          s.days_of_week,
          TO_CHAR(NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata'), 'YYYY-MM-DD') as local_date,
          (EXTRACT(HOUR FROM (NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata'))) * 60 + EXTRACT(MINUTE FROM (NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata')))) as local_minutes,
          EXTRACT(DOW FROM (NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata'))) as local_dow
        FROM connected_accounts a
        JOIN account_schedules s ON (
          s.connected_account_id = a.id 
          OR s.brand_profile_id IN (
            SELECT id FROM brand_profiles 
            WHERE twitter_account_id = a.id OR linkedin_account_id = a.id
          )
        )
        WHERE a.is_active = true AND s.is_active = true
      ),
      expanded_times AS (
        SELECT 
          cl.id,
          cl.schedule_id,
          cl.local_date,
          cl.local_minutes,
          cl.local_dow,
          cl.days_of_week,
          jsonb_array_elements_text(CASE WHEN jsonb_typeof(cl.posting_times) = 'array' THEN cl.posting_times ELSE '["08:00"]'::jsonb END) as posting_time_str
        FROM current_local cl
      ),
      parsed_times AS (
        SELECT
          id,
          schedule_id,
          local_date,
          local_minutes,
          local_dow,
          days_of_week,
          (split_part(posting_time_str, ':', 1)::int * 60 + split_part(posting_time_str, ':', 2)::int) as start_time
        FROM expanded_times
      )
      SELECT pt.id
      FROM parsed_times pt
      LEFT JOIN generation_slots gs 
        ON gs.connected_account_id = pt.id 
        AND gs.schedule_id = pt.schedule_id 
        AND gs.slot_date = pt.local_date
      WHERE pt.days_of_week @> to_jsonb(pt.local_dow::int)
        AND (
          (pt.start_time - pt.local_minutes + 1440) % 1440 <= 60 
        )
        AND COALESCE(gs.generation_count, 0) = 0
      GROUP BY pt.id
    `;

    if (accountsWithSchedules.rows.length === 0) {
      logger.info("No accounts due for generation");
      return { success: true, message: 'No accounts due.' };
    }

    logger.info(`Found ${accountsWithSchedules.rows.length} accounts due for generation`);

    for (const account of accountsWithSchedules.rows) {
      await generateAccountContent.trigger({ accountId: account.id });
    }

    return { 
      success: true, 
      message: `Dispatched ${accountsWithSchedules.rows.length} jobs to Trigger.dev.` 
    };
  },
});