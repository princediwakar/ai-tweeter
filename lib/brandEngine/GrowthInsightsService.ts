// lib/brandEngine/GrowthInsightsService.ts
// Syncs X and LinkedIn post metrics into posts.analytics JSONB and computes
// per-platform "batch of 30" outlier insights so NextPostPlanner & the dashboard
// learn from each platform's own performance without cross-platform skew.

import { sql } from '@vercel/postgres';
import { connectedAccountsService } from '../connectedAccounts';
import { buildTwitterCredentialsFromAccount, getTweetsMetrics } from '../twitter';
import { getLinkedInOrgShareStats, getLinkedInPostMetrics } from '../linkedin';
import { refreshTokenIfNeeded } from '../postingService';

export type SocialPlatform = 'twitter' | 'linkedin';

export interface PostMetricsSnapshot {
  impressions: number;
  likes: number;
  replies: number;
  retweets: number;
  quotes: number;
  bookmarks: number;
  clicks?: number;
  score: number;
  synced_at: string;
}

export interface BatchPostSummary {
  id: string;
  content: string;
  platform: SocialPlatform;
  pillar_name: string | null;
  platform_post_id: string | null;
  metrics: PostMetricsSnapshot | null;
  is_outlier: boolean;
  published_at: string | null;
}

export interface BatchInsights {
  platform?: SocialPlatform | 'all';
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
  by_platform?: {
    twitter: Omit<BatchInsights, 'by_platform'>;
    linkedin: Omit<BatchInsights, 'by_platform'>;
  };
}

/**
 * Weighted engagement/shareability score:
 * - X: quotes, bookmarks, retweets, and replies carry much more weight than passive likes.
 * - LinkedIn: substantive comments, reposts, and link/post clicks outweigh passive reactions.
 */
export function computeSignalScore(
  m: {
    likes?: number;
    replies?: number;
    retweets?: number;
    quotes?: number;
    bookmarks?: number;
    clicks?: number;
  },
  platform: SocialPlatform = 'twitter'
): number {
  const likes = Number(m.likes || 0);
  const replies = Number(m.replies || 0);
  const retweets = Number(m.retweets || 0);
  const quotes = Number(m.quotes || 0);
  const bookmarks = Number(m.bookmarks || 0);
  const clicks = Number(m.clicks || 0);

  if (platform === 'linkedin') {
    return likes + replies * 4 + retweets * 6 + clicks * 2 + bookmarks * 5;
  }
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

function resolvePlatform(row: any): SocialPlatform {
  if (row?.planned_platform === 'linkedin' || row?.account_platform === 'linkedin') {
    return 'linkedin';
  }
  if (String(row?.platform_post_id || '').startsWith('urn:li:')) {
    return 'linkedin';
  }
  return 'twitter';
}

export function extractMetrics(analytics: any, platform: SocialPlatform = 'twitter'): PostMetricsSnapshot | null {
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
    clicks: m.clicks !== undefined ? Number(m.clicks || 0) : undefined,
    score: typeof m.score === 'number' ? m.score : computeSignalScore(m, platform),
    synced_at: typeof m.synced_at === 'string' ? m.synced_at : '',
  };
}

export function computeBatchInsights(
  posts: any[],
  draftBacklogCount: number = 0,
  staleDraftCount: number = 0,
  platform: SocialPlatform | 'all' = 'all'
): Omit<BatchInsights, 'by_platform'> {
  const batch = posts.slice(0, 30);
  const withMetrics = batch
    .map(p => {
      const postPlatform = resolvePlatform(p);
      return {
        post: p,
        platform: postPlatform,
        metrics: extractMetrics(p.analytics, postPlatform),
      };
    })
    .filter((x): x is { post: any; platform: SocialPlatform; metrics: PostMetricsSnapshot } => x.metrics !== null);

  const scores = withMetrics.map(x => x.metrics.score);
  const impressions = withMetrics.map(x => x.metrics.impressions);
  const medScore = median(scores);
  const medImpressions = median(impressions);

  // Flag outliers: >= 2x median score (when median > 0) or top 10% (min 1, max 3) with engagement > 0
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
    platform: item.platform,
    pillar_name: item.post.pillar_name || null,
    platform_post_id: item.post.platform_post_id || null,
    metrics: item.metrics,
    is_outlier: outlierIdSet.has(item.post.id),
    published_at: item.post.published_at || item.post.created_at || null,
  }));

  return {
    platform,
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

export interface PlatformSyncSummary {
  synced: number;
  skipped: number;
  warning?: string;
}

class GrowthInsightsService {
  async getInsightsForBrand(
    brandProfileId: string,
    platform?: SocialPlatform
  ): Promise<BatchInsights> {
    const [postsRes, backlogRes] = await Promise.all([
      sql`
        SELECT p.id, p.content, p.analytics, p.platform_post_id, p.published_at, p.created_at,
               cp.name as pillar_name, ca.platform as planned_platform
        FROM posts p
        LEFT JOIN content_pillars cp ON p.pillar_id = cp.id
        LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
        WHERE p.brand_profile_id = ${brandProfileId}
          AND p.status = 'posted'
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
        LIMIT 60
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
    const backlogCount = Number(backlogRow.backlog_count || 0);
    const staleCount = Number(backlogRow.stale_count || 0);

    const twitterRows = postsRes.rows.filter(r => resolvePlatform(r) === 'twitter').slice(0, 30);
    const linkedinRows = postsRes.rows.filter(r => resolvePlatform(r) === 'linkedin').slice(0, 30);

    const twitterInsights = computeBatchInsights(twitterRows, backlogCount, staleCount, 'twitter');
    const linkedinInsights = computeBatchInsights(linkedinRows, backlogCount, staleCount, 'linkedin');

    if (platform === 'twitter') {
      return { ...twitterInsights, by_platform: { twitter: twitterInsights, linkedin: linkedinInsights } };
    }
    if (platform === 'linkedin') {
      return { ...linkedinInsights, by_platform: { twitter: twitterInsights, linkedin: linkedinInsights } };
    }

    const combined = computeBatchInsights(postsRes.rows.slice(0, 30), backlogCount, staleCount, 'all');
    const combinedOutliers = Array.from(
      new Set([...twitterInsights.outlier_ids, ...linkedinInsights.outlier_ids])
    );

    return {
      ...combined,
      outlier_ids: combinedOutliers,
      outlier_count: combinedOutliers.length,
      by_platform: {
        twitter: twitterInsights,
        linkedin: linkedinInsights,
      },
    };
  }

  /**
   * Produces a platform-isolated text block summarizing outlier hooks & winning pillars
   * from that platform's last 30 published posts, ready for BrandPromptBuilder.
   */
  async getPerformanceContext(
    brandProfileId: string,
    platform?: SocialPlatform
  ): Promise<string> {
    try {
      const insights = await this.getInsightsForBrand(brandProfileId, platform);
      if (insights.synced_count < 3 || insights.top_posts.length === 0) {
        return '';
      }

      const label =
        platform === 'linkedin' ? 'LinkedIn' : platform === 'twitter' ? 'X/Twitter' : 'recent';
      const lines: string[] = [
        `Batch of last ${insights.batch_size} published ${label} posts (${insights.synced_count} synced): median signal score ${insights.median_score}, median views ${insights.median_impressions}.`,
      ];
      if (insights.top_pillar) {
        lines.push(`Strongest ${label} pillar so far: "${insights.top_pillar}".`);
      }
      lines.push(`Top ${label} outlier posts (study their opening line & structure, do not copy verbatim):`);
      for (const tp of insights.top_posts) {
        const firstLine = tp.content.split('\n')[0].slice(0, 140);
        const m = tp.metrics!;
        if (tp.platform === 'linkedin') {
          lines.push(
            `- "${firstLine}" (impressions: ${m.impressions}, comments: ${m.replies}, reposts: ${m.retweets}, reactions: ${m.likes}${m.clicks !== undefined ? `, clicks: ${m.clicks}` : ''})`
          );
        } else {
          lines.push(
            `- "${firstLine}" (views: ${m.impressions}, bookmarks: ${m.bookmarks}, reposts: ${m.retweets}, quotes: ${m.quotes}, replies: ${m.replies}, likes: ${m.likes})`
          );
        }
      }
      return lines.join('\n');
    } catch (err) {
      console.warn('[GrowthInsights] Failed to build performance context:', err);
      return '';
    }
  }

  /**
   * Pulls fresh X/Twitter public_metrics for up to the latest 30 posted tweets of a brand
   * and merges them into posts.analytics JSONB (preserving hook_options & remix metadata).
   */
  async syncBrandTwitterMetrics(
    brandProfileId: string,
    userId?: string
  ): Promise<PlatformSyncSummary & { insights: BatchInsights }> {
    const postsRes = userId
      ? await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics
          FROM posts p
          JOIN brand_profiles b ON p.brand_profile_id = b.id
          LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
          WHERE p.brand_profile_id = ${brandProfileId}
            AND b.user_id = ${userId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
            AND (ca.platform = 'twitter' OR ca.platform IS NULL)
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `
      : await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics
          FROM posts p
          LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
          WHERE p.brand_profile_id = ${brandProfileId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
            AND (ca.platform = 'twitter' OR ca.platform IS NULL)
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `;

    const tweetPosts = postsRes.rows.filter(r => /^\d+$/.test(String(r.platform_post_id || '')));
    const skipped = postsRes.rows.length - tweetPosts.length;

    if (tweetPosts.length === 0) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped,
        insights,
        warning: 'No published X/Twitter posts with tweet IDs found yet.',
      };
    }

    const accountIds = Array.from(
      new Set(tweetPosts.map(r => r.connected_account_id).filter(Boolean))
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
        skipped: tweetPosts.length + skipped,
        insights,
        warning: 'No active X/Twitter account found to sync metrics.',
      };
    }

    await refreshTokenIfNeeded(twitterAccount, 'twitter');
    const credentials = buildTwitterCredentialsFromAccount(twitterAccount);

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
        score: computeSignalScore(
          {
            likes: pm.like_count,
            replies: pm.reply_count,
            retweets: pm.retweet_count,
            quotes: pm.quote_count,
            bookmarks: pm.bookmark_count,
          },
          'twitter'
        ),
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

  /**
   * Pulls LinkedIn engagement metrics for up to the latest 30 posted LinkedIn updates.
   * Uses r_organization_social share statistics for Company Pages when available, and
   * socialActions for reactions/comments. Personal profiles lacking member analytics scopes
   * degrade gracefully with a clear warning instead of failing.
   */
  async syncBrandLinkedInMetrics(
    brandProfileId: string,
    userId?: string
  ): Promise<PlatformSyncSummary & { insights: BatchInsights }> {
    const postsRes = userId
      ? await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics,
                 b.linkedin_platform_id
          FROM posts p
          JOIN brand_profiles b ON p.brand_profile_id = b.id
          LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
          WHERE p.brand_profile_id = ${brandProfileId}
            AND b.user_id = ${userId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
            AND (ca.platform = 'linkedin' OR p.platform_post_id LIKE 'urn:li:%')
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `
      : await sql`
          SELECT p.id, p.connected_account_id, p.platform_post_id, p.analytics,
                 b.linkedin_platform_id
          FROM posts p
          JOIN brand_profiles b ON p.brand_profile_id = b.id
          LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
          WHERE p.brand_profile_id = ${brandProfileId}
            AND p.status = 'posted'
            AND p.platform_post_id IS NOT NULL
            AND (ca.platform = 'linkedin' OR p.platform_post_id LIKE 'urn:li:%')
          ORDER BY COALESCE(p.published_at, p.created_at) DESC
          LIMIT 30
        `;

    const liPosts = postsRes.rows.filter(r => String(r.platform_post_id || '').startsWith('urn:li:'));
    const skipped = postsRes.rows.length - liPosts.length;

    if (liPosts.length === 0) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped,
        insights,
        warning: 'No published LinkedIn posts with URNs found yet.',
      };
    }

    const accountIds = Array.from(
      new Set(liPosts.map(r => r.connected_account_id).filter(Boolean))
    ) as string[];

    let liAccount = null;
    for (const accId of accountIds) {
      const candidate = await connectedAccountsService.getByIdWithCredentials(accId);
      if (candidate && candidate.platform === 'linkedin') {
        liAccount = candidate;
        break;
      }
    }

    if (!liAccount) {
      const fallbackRes = await sql`
        SELECT id FROM connected_accounts
        WHERE brand_profile_id = ${brandProfileId}
          AND platform = 'linkedin'
          AND is_active = true
        LIMIT 1
      `;
      if (fallbackRes.rows[0]?.id) {
        liAccount = await connectedAccountsService.getByIdWithCredentials(fallbackRes.rows[0].id);
      }
    }

    if (!liAccount) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped: liPosts.length + skipped,
        insights,
        warning: 'No active LinkedIn account found to sync metrics.',
      };
    }

    await refreshTokenIfNeeded(liAccount, 'linkedin');
    const oauth2Cred = liAccount.credentials.find(c => c.auth_type === 'oauth2' && c.is_active);
    if (!oauth2Cred?.access_token) {
      const insights = await this.getInsightsForBrand(brandProfileId);
      return {
        synced: 0,
        skipped: liPosts.length + skipped,
        insights,
        warning: 'LinkedIn access token is missing or inactive.',
      };
    }

    const credentials = {
      accessToken: oauth2Cred.access_token,
      refreshToken: oauth2Cred.refresh_token || undefined,
      expiresAt: oauth2Cred.token_expires_at || undefined,
    };

    const orgUrn = String(liPosts[0]?.linkedin_platform_id || '');
    const orgStatsMap = orgUrn.startsWith('urn:li:organization:')
      ? await getLinkedInOrgShareStats(
          orgUrn,
          liPosts.map(r => String(r.platform_post_id)),
          credentials
        )
      : new Map();

    const syncedAt = new Date().toISOString();
    let synced = 0;
    let permissionDenied = 0;

    for (const row of liPosts) {
      const urn = String(row.platform_post_id);
      const orgStats = orgStatsMap.get(urn);
      const socialRes = await getLinkedInPostMetrics(urn, credentials);

      if (socialRes.permissionDenied && !orgStats) {
        permissionDenied++;
        continue;
      }

      if (!orgStats && !socialRes.metrics) {
        continue;
      }

      const impressions = Number(orgStats?.impressions ?? socialRes.metrics?.impressions ?? 0);
      const likes = Number(orgStats?.likes ?? socialRes.metrics?.likes ?? 0);
      const replies = Number(orgStats?.comments ?? socialRes.metrics?.comments ?? 0);
      const retweets = Number(orgStats?.shares ?? socialRes.metrics?.shares ?? 0);
      const clicks = Number(orgStats?.clicks ?? socialRes.metrics?.clicks ?? 0);

      const metrics: PostMetricsSnapshot = {
        impressions,
        likes,
        replies,
        retweets,
        quotes: 0,
        bookmarks: 0,
        clicks,
        score: computeSignalScore({ likes, replies, retweets, clicks }, 'linkedin'),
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
    let warning: string | undefined;
    if (permissionDenied > 0 && synced === 0) {
      warning =
        'LinkedIn denied analytics read access (403). Personal profile post analytics require approved member analytics scopes; Company Pages work with r_organization_social.';
    } else if (permissionDenied > 0) {
      warning = `Synced ${synced} LinkedIn post(s); ${permissionDenied} skipped due to LinkedIn scope permissions.`;
    }

    return { synced, skipped: skipped + permissionDenied, insights, warning };
  }

  /**
   * Syncs X/Twitter and/or LinkedIn metrics cleanly so a permission limit on one
   * platform never blocks syncing the other.
   */
  async syncAllBrandMetrics(
    brandProfileId: string,
    userId?: string,
    target: SocialPlatform | 'all' = 'all'
  ): Promise<{
    synced: number;
    skipped: number;
    twitter?: PlatformSyncSummary;
    linkedin?: PlatformSyncSummary;
    warning?: string;
    insights: BatchInsights;
  }> {
    let twitter: PlatformSyncSummary | undefined;
    let linkedin: PlatformSyncSummary | undefined;
    const warnings: string[] = [];

    if (target === 'all' || target === 'twitter') {
      try {
        const res = await this.syncBrandTwitterMetrics(brandProfileId, userId);
        twitter = { synced: res.synced, skipped: res.skipped, warning: res.warning };
        if (res.warning && target === 'twitter') warnings.push(res.warning);
      } catch (err: any) {
        const msg = `X sync error: ${err?.message || String(err)}`;
        twitter = { synced: 0, skipped: 0, warning: msg };
        warnings.push(msg);
      }
    }

    if (target === 'all' || target === 'linkedin') {
      try {
        const res = await this.syncBrandLinkedInMetrics(brandProfileId, userId);
        linkedin = { synced: res.synced, skipped: res.skipped, warning: res.warning };
        if (res.warning && (target === 'linkedin' || res.warning.includes('403'))) {
          warnings.push(res.warning);
        }
      } catch (err: any) {
        const msg = `LinkedIn sync error: ${err?.message || String(err)}`;
        linkedin = { synced: 0, skipped: 0, warning: msg };
        warnings.push(msg);
      }
    }

    const insights = await this.getInsightsForBrand(
      brandProfileId,
      target === 'all' ? undefined : target
    );

    return {
      synced: (twitter?.synced || 0) + (linkedin?.synced || 0),
      skipped: (twitter?.skipped || 0) + (linkedin?.skipped || 0),
      twitter,
      linkedin,
      warning: warnings.length > 0 ? warnings.join(' ') : undefined,
      insights,
    };
  }
}

export const growthInsightsService = new GrowthInsightsService();
