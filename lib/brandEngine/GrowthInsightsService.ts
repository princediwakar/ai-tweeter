// lib/brandEngine/GrowthInsightsService.ts
// Syncs X post metrics into posts.analytics JSONB and computes "batch of 30"
// outlier insights so NextPostPlanner & the dashboard learn from real performance.

import { sql } from '@vercel/postgres';
import { connectedAccountsService } from '../connectedAccounts';
import { buildTwitterCredentialsFromAccount, getTweetsMetrics } from '../twitter';
import { refreshTokenIfNeeded } from '../postingService';

export interface PostMetricsSnapshot {
  impressions: number;
  likes: number;
  replies: number;
  retweets: number;
  quotes: number;
  bookmarks: number;
  score: number;
  synced_at: string;
}

export interface BatchPostSummary {
  id: string;
  content: string;
  pillar_name: string | null;
  platform_post_id: string | null;
  metrics: PostMetricsSnapshot | null;
  is_outlier: boolean;
  published_at: string | null;
}

export interface BatchInsights {
  batch_size: number;
  synced_count: number;
  median_impressions: number;
  median_score: number;
  outlier_count: number;
  outlier_ids: string[];
  top_pillar: string | null;
  top_posts: BatchPostSummary[];
  draft_backlog_count: number;
  stale_draft_count: number;
  last_synced_at: string | null;
}

/**
 * Weighted engagement/shareability score reflecting X's signal hierarchy:
 * quotes, bookmarks, retweets, and replies carry much more weight than passive likes.
 */
export function computeSignalScore(m: {
  likes?: number;
  replies?: number;
  retweets?: number;
  quotes?: number;
  bookmarks?: number;
}): number {
  const likes = Number(m.likes || 0);
  const replies = Number(m.replies || 0);
  const retweets = Number(m.retweets || 0);
  const quotes = Number(m.quotes || 0);
  const bookmarks = Number(m.bookmarks || 0);
  return likes + replies * 3 + retweets * 5 + quotes * 8 + bookmarks * 6;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

export function extractMetrics(analytics: any): PostMetricsSnapshot | null {
  if (!analytics || typeof analytics !== 'object') return null;
  const m = analytics.metrics;
  if (!m || typeof m !== 'object') return null;
  return {
    impressions: Number(m.impressions || 0),
    likes: Number(m.likes || 0),
    replies: Number(m.replies || 0),
    retweets: Number(m.retweets || 0),
    quotes: Number(m.quotes || 0),
    bookmarks: Number(m.bookmarks || 0),
    score: typeof m.score === 'number' ? m.score : computeSignalScore(m),
    synced_at: typeof m.synced_at === 'string' ? m.synced_at : '',
  };
}

export function computeBatchInsights(
  posts: any[],
  draftBacklogCount: number = 0,
  staleDraftCount: number = 0
): BatchInsights {
  const batch = posts.slice(0, 30);
  const withMetrics = batch
    .map(p => ({ post: p, metrics: extractMetrics(p.analytics) }))
    .filter((x): x is { post: any; metrics: PostMetricsSnapshot } => x.metrics !== null);

  const scores = withMetrics.map(x => x.metrics.score);
  const impressions = withMetrics.map(x => x.metrics.impressions);
  const medScore = median(scores);
  const medImpressions = median(impressions);

  // Flag outliers: >= 2x median score (when median > 0) or top 10% (min 1) with score > 0
  const positiveSorted = [...withMetrics]
    .filter(x => x.metrics.score > 0 || x.metrics.impressions > 0)
    .sort((a, b) => {
      if (b.metrics.score !== a.metrics.score) return b.metrics.score - a.metrics.score;
      return b.metrics.impressions - a.metrics.impressions;
    });

  const outlierIdSet = new Set<string>();
  const topN = Math.max(1, Math.min(3, Math.ceil(withMetrics.length * 0.1)));

  if (medScore > 0) {
    for (const item of positiveSorted) {
      if (item.metrics.score >= medScore * 2 && item.metrics.score > 0) {
        outlierIdSet.add(item.post.id);
      }
    }
  }
  if (outlierIdSet.size === 0 && positiveSorted.length >= 2) {
    for (const item of positiveSorted.slice(0, topN)) {
      outlierIdSet.add(item.post.id);
    }
  } else if (outlierIdSet.size === 0 && positiveSorted.length === 1 && withMetrics.length === 1) {
    // Only 1 synced post so far: not enough data to call an outlier
  }

  // Top performing pillar by average signal score
  const pillarStats = new Map<string, { total: number; count: number }>();
  for (const item of withMetrics) {
    const name = item.post.pillar_name;
    if (!name) continue;
    const prev = pillarStats.get(name) || { total: 0, count: 0 };
    pillarStats.set(name, { total: prev.total + item.metrics.score, count: prev.count + 1 });
  }
  let topPillar: string | null = null;
  let bestAvg = -1;
  for (const [name, stat] of pillarStats.entries()) {
    const avg = stat.total / stat.count;
    if (avg > bestAvg && stat.total > 0) {
      bestAvg = avg;
      topPillar = name;
    }
  }

  const lastSyncedAt = withMetrics
    .map(x => x.metrics.synced_at)
    .filter(Boolean)
    .sort()
    .pop() || null;

  const topPosts: BatchPostSummary[] = positiveSorted.slice(0, 3).map(item => ({
    id: item.post.id,
    content: item.post.content || '',
    pillar_name: item.post.pillar_name || null,
    platform_post_id: item.post.platform_post_id || null,
    metrics: item.metrics,
    is_outlier: outlierIdSet.has(item.post.id),
    published_at: item.post.published_at || item.post.created_at || null,
  }));

  return {
    batch_size: batch.length,
    synced_count: withMetrics.length,
    median_impressions: medImpressions,
    median_score: medScore,
    outlier_count: outlierIdSet.size,
    outlier_ids: Array.from(outlierIdSet),
    top_pillar: topPillar,
    top_posts: topPosts,
    draft_backlog_count: draftBacklogCount,
    stale_draft_count: staleDraftCount,
    last_synced_at: lastSyncedAt,
  };
}

class GrowthInsightsService {
  async getInsightsForBrand(brandProfileId: string): Promise<BatchInsights> {
    const [postsRes, backlogRes] = await Promise.all([
      sql`
        SELECT p.id, p.content, p.analytics, p.platform_post_id, p.published_at, p.created_at,
               cp.name as pillar_name
        FROM posts p
        LEFT JOIN content_pillars cp ON p.pillar_id = cp.id
        WHERE p.brand_profile_id = ${brandProfileId}
          AND p.status = 'posted'
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
        LIMIT 30
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE status IN ('draft', 'ready'))::int AS backlog_count,
          COUNT(*) FILTER (WHERE status = 'draft' AND created_at < NOW() - INTERVAL '3 days')::int AS stale_count
        FROM posts
        WHERE brand_profile_id = ${brandProfileId}
      `,
    ]);

    const backlogRow = backlogRes.rows[0] || { backlog_count: 0, stale_count: 0 };
    return computeBatchInsights(
      postsRes.rows,
      Number(backlogRow.backlog_count || 0),
      Number(backlogRow.stale_count || 0)
    );
  }

  /**
   * Produces a concise text block summarizing outlier hooks & winning pillars
   * from the last 30 published posts, ready to inject into BrandPromptBuilder.
   */
  async getPerformanceContext(brandProfileId: string): Promise<string> {
    try {
      const insights = await this.getInsightsForBrand(brandProfileId);
      if (insights.synced_count < 3 || insights.top_posts.length === 0) {
        return '';
      }

      const lines: string[] = [
        `Batch of last ${insights.batch_size} published posts (${insights.synced_count} synced): median signal score ${insights.median_score}, median views ${insights.median_impressions}.`,
      ];
      if (insights.top_pillar) {
        lines.push(`Strongest pillar so far: "${insights.top_pillar}".`);
      }
      lines.push('Outlier posts (study their opening line & framing, do not repeat word-for-word):');
      for (const tp of insights.top_posts) {
        const firstLine = tp.content.split('\n')[0].slice(0, 140);
        const m = tp.metrics!;
        lines.push(
          `- "${firstLine}" (views: ${m.impressions}, bookmarks: ${m.bookmarks}, reposts: ${m.retweets}, quotes: ${m.quotes}, replies: ${m.replies}, likes: ${m.likes})`
        );
      }
      return lines.join('\n');
    } catch (err) {
      console.warn('[GrowthInsights] Failed to build performance context:', err);
      return '';
    }
  }

  /**
   * Pulls fresh Twitter public_metrics for up to the latest 30 posted tweets of a brand
   * and merges them into posts.analytics JSONB (preserving hook_options & remix metadata).
   */
  async syncBrandTwitterMetrics(
    brandProfileId: string,
    userId?: string
  ): Promise<{ synced: number; skipped: number; insights: BatchInsights; warning?: string }> {
    const postsRes = userId
      ? await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics
          FROM posts p
          JOIN brand_profiles b ON p.brand_profile_id = b.id
          WHERE p.brand_profile_id = ${brandProfileId}
            AND b.user_id = ${userId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `
      : await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics
          FROM posts p
          WHERE p.brand_profile_id = ${brandProfileId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `;

    if (postsRes.rows.length === 0) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped: 0,
        insights,
        warning: 'No published tweets with a platform_post_id found yet.',
      };
    }

    // Group posts by connected Twitter account
    const accountIds = Array.from(
      new Set(postsRes.rows.map(r => r.connected_account_id).filter(Boolean))
    ) as string[];

    let twitterAccount = null;
    for (const accId of accountIds) {
      const candidate = await connectedAccountsService.getByIdWithCredentials(accId);
      if (candidate && candidate.platform === 'twitter') {
        twitterAccount = candidate;
        break;
      }
    }

    if (!twitterAccount) {
      // Fallback: look up active Twitter account linked to this brand
      const fallbackRes = await sql`
        SELECT id FROM connected_accounts
        WHERE brand_profile_id = ${brandProfileId}
          AND platform = 'twitter'
          AND is_active = true
        LIMIT 1
      `;
      if (fallbackRes.rows[0]?.id) {
        twitterAccount = await connectedAccountsService.getByIdWithCredentials(fallbackRes.rows[0].id);
      }
    }

    if (!twitterAccount) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped: postsRes.rows.length,
        insights,
        warning: 'No active Twitter account found to sync metrics.',
      };
    }

    await refreshTokenIfNeeded(twitterAccount, 'twitter');
    const credentials = buildTwitterCredentialsFromAccount(twitterAccount);

    // Filter to numeric Twitter IDs (skip LinkedIn URNs)
    const tweetPosts = postsRes.rows.filter(r => /^\d+$/.test(String(r.platform_post_id || '')));
    const skipped = postsRes.rows.length - tweetPosts.length;
    if (tweetPosts.length === 0) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped,
        insights,
        warning: 'No published X/Twitter post IDs found in this batch.',
      };
    }

    const tweetIds = tweetPosts.map(r => String(r.platform_post_id));
    const fetched = await getTweetsMetrics(tweetIds, credentials);
    const byTweetId = new Map(fetched.map(t => [t.id, t]));
    const syncedAt = new Date().toISOString();

    let synced = 0;
    for (const row of tweetPosts) {
      const tweet = byTweetId.get(String(row.platform_post_id));
      if (!tweet?.public_metrics) continue;
      const pm = tweet.public_metrics;
      const metrics: PostMetricsSnapshot = {
        impressions: Number(pm.impression_count || 0),
        likes: Number(pm.like_count || 0),
        replies: Number(pm.reply_count || 0),
        retweets: Number(pm.retweet_count || 0),
        quotes: Number(pm.quote_count || 0),
        bookmarks: Number(pm.bookmark_count || 0),
        score: computeSignalScore({
          likes: pm.like_count,
          replies: pm.reply_count,
          retweets: pm.retweet_count,
          quotes: pm.quote_count,
          bookmarks: pm.bookmark_count,
        }),
        synced_at: syncedAt,
      };

      const existing =
        row.analytics && typeof row.analytics === 'object' ? row.analytics : {};
      const merged = { ...existing, metrics };

      await sql`
        UPDATE posts
        SET analytics = ${JSON.stringify(merged)}::jsonb,
            updated_at = NOW()
        WHERE id = ${row.id}
      `;
      synced++;
    }

    const insights = await this.getInsightsForBrand(brandProfileId);
    return { synced, skipped, insights };
  }
}

export const growthInsightsService = new GrowthInsightsService();
