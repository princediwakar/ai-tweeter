import { sql } from '@vercel/postgres';
import { connectedAccountsService } from '../connectedAccounts';
import { getCredentialsForAccount, postToPlatform, refreshTokenIfNeeded } from '../postingService';
import type { Post } from '../types';
import type { SocialPlatform } from './types';

interface ClaimedPostRow {
  id: string;
  influencer_id: string | null;
  connected_account_id: string | null;
  platform: string | null;
  content: string;
}

async function publishClaimedRow(row: ClaimedPostRow): Promise<{
  ok: boolean;
  platformPostId?: string;
  error?: string;
}> {
  const platform: SocialPlatform = row.platform === 'linkedin' ? 'linkedin' : 'twitter';

  try {
    let accountId = row.connected_account_id;
    // Fallback: resolve current account from influencer row if post was drafted before connecting.
    if (!accountId && row.influencer_id) {
      const infRes = await sql`
        SELECT twitter_account_id, linkedin_account_id
        FROM influencers
        WHERE id = ${row.influencer_id}
        LIMIT 1
      `;
      const inf = infRes.rows[0];
      accountId = platform === 'linkedin' ? inf?.linkedin_account_id : inf?.twitter_account_id;
      if (accountId) {
        await sql`UPDATE posts SET connected_account_id = ${accountId} WHERE id = ${row.id}`;
      }
    }

    if (!accountId) {
      const msg = `No ${platform} account connected for this influencer.`;
      await sql`
        UPDATE posts SET status = 'failed', error_message = ${msg}, updated_at = NOW()
        WHERE id = ${row.id}
      `;
      return { ok: false, error: msg };
    }

    const account = await connectedAccountsService.getByIdWithCredentials(accountId);
    if (!account) {
      const msg = `Connected ${platform} account not found.`;
      await sql`
        UPDATE posts SET status = 'failed', error_message = ${msg}, updated_at = NOW()
        WHERE id = ${row.id}
      `;
      return { ok: false, error: msg };
    }

    const refreshed = await refreshTokenIfNeeded(account, platform);
    if (!refreshed) {
      const msg = `Failed to refresh ${platform} OAuth token. Please reconnect the account.`;
      await sql`
        UPDATE posts SET status = 'failed', error_message = ${msg}, updated_at = NOW()
        WHERE id = ${row.id}
      `;
      return { ok: false, error: msg };
    }

    const credentials = await getCredentialsForAccount(account);
    const postObj = {
      id: row.id,
      connected_account_id: accountId,
      influencer_id: row.influencer_id,
      content: row.content,
      hashtags: [],
      status: 'posting',
      created_at: new Date(),
    } as unknown as Post;

    const maxLen = platform === 'twitter' ? 280 : 3000;
    if (!row.content?.trim() || row.content.length > maxLen) {
      const msg = `Invalid content length (${row.content?.length || 0}/${maxLen}) for ${platform}.`;
      await sql`
        UPDATE posts SET status = 'failed', error_message = ${msg}, updated_at = NOW()
        WHERE id = ${row.id}
      `;
      return { ok: false, error: msg };
    }

    const res = await postToPlatform(postObj, account, platform, credentials);
    if (!res.success) {
      const msg = res.error || `Failed to publish to ${platform}`;
      await sql`
        UPDATE posts SET status = 'failed', error_message = ${msg}, updated_at = NOW()
        WHERE id = ${row.id}
      `;
      return { ok: false, error: msg };
    }

    const platformPostId = res.twitterId || res.linkedinId || null;
    await sql`
      UPDATE posts
      SET status = 'posted',
          platform_post_id = ${platformPostId},
          published_at = NOW(),
          error_message = NULL,
          updated_at = NOW()
      WHERE id = ${row.id}
    `;
    return { ok: true, platformPostId: platformPostId || undefined };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await sql`
      UPDATE posts SET status = 'failed', error_message = ${msg.slice(0, 1000)}, updated_at = NOW()
      WHERE id = ${row.id}
    `;
    return { ok: false, error: msg };
  }
}

export async function publishDuePosts(limit = 20): Promise<{
  claimed: number;
  posted: number;
  failed: number;
  errors: string[];
}> {
  // Release any posts stuck in 'posting' for > 15 minutes
  await sql`
    UPDATE posts
    SET status = 'failed',
        error_message = 'Timed out while publishing (stuck in posting state)',
        updated_at = NOW()
    WHERE influencer_id IS NOT NULL
      AND status = 'posting'
      AND updated_at < NOW() - INTERVAL '15 minutes'
  `;

  const claimedRes = await sql`
    UPDATE posts
    SET status = 'posting', updated_at = NOW()
    WHERE id IN (
      SELECT id FROM posts
      WHERE influencer_id IS NOT NULL
        AND status = 'ready'
        AND scheduled_for IS NOT NULL
        AND scheduled_for <= NOW()
      ORDER BY scheduled_for ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, influencer_id, connected_account_id, platform, content
  `;

  let posted = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const row of claimedRes.rows as ClaimedPostRow[]) {
    const r = await publishClaimedRow(row);
    if (r.ok) {
      posted++;
    } else {
      failed++;
      errors.push(`${row.id}: ${r.error}`);
    }
  }

  return { claimed: claimedRes.rows.length, posted, failed, errors };
}

export async function publishPostNow(postId: string, userId: string): Promise<{
  ok: boolean;
  platformPostId?: string;
  error?: string;
}> {
  const claimedRes = await sql`
    UPDATE posts p
    SET status = 'posting', updated_at = NOW()
    FROM influencers i
    WHERE p.id = ${postId}
      AND p.influencer_id = i.id
      AND i.user_id = ${userId}
      AND p.status IN ('draft', 'ready', 'failed')
    RETURNING p.id, p.influencer_id, p.connected_account_id, p.platform, p.content
  `;

  if (claimedRes.rows.length === 0) {
    return { ok: false, error: 'Post not found, unauthorized, or already posted.' };
  }

  return publishClaimedRow(claimedRes.rows[0] as ClaimedPostRow);
}
