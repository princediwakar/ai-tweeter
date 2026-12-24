import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@vercel/postgres';
import { getUserIdFromRequest } from '@/lib/auth';
import { runFetchAndDraftPipeline } from '@/lib/influencer/pipeline';
import type { SocialPlatform } from '@/lib/influencer/types';

export const maxDuration = 60;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { postId } = await params;

    const existing = await sql`
      SELECT p.id, p.influencer_id, p.source_item_id, p.platform
      FROM posts p
      JOIN influencers i ON p.influencer_id = i.id
      WHERE p.id = ${postId} AND i.user_id = ${userId}
      LIMIT 1
    `;
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const row = existing.rows[0];
    const platform: SocialPlatform = row.platform === 'linkedin' ? 'linkedin' : 'twitter';

    await sql`DELETE FROM posts WHERE id = ${postId}`;

    const result = await runFetchAndDraftPipeline(String(row.influencer_id), {
      skipFetch: true,
      excludeSourceItemId: row.source_item_id ? String(row.source_item_id) : undefined,
      platforms: [platform],
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 500 });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error('[POST /api/influencer/posts/[postId]/next-topic]', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to swap topic' },
      { status: 500 }
    );
  }
}
