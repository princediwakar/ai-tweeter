import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { refreshSource } from '@/lib/influencer/pipeline';
import { addSource, getInfluencerById } from '@/lib/influencer/service';
import type { SourceType } from '@/lib/influencer/types';

export const maxDuration = 30;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;

    const influencer = await getInfluencerById(id, userId);
    if (!influencer) return NextResponse.json({ error: 'Influencer not found' }, { status: 404 });

    const body = await request.json();
    const type: SourceType =
      body.type === 'reddit_rss' || body.type === 'google_news' ? body.type : 'rss';
    const urlOrQuery = String(body.url_or_query || '').trim();
    const label = String(body.label || urlOrQuery).trim();

    if (!urlOrQuery) {
      return NextResponse.json({ error: 'Feed URL or search query is required' }, { status: 400 });
    }

    const source = await addSource({
      influencer_id: id,
      type,
      label,
      url_or_query: urlOrQuery,
    });

    const testResult = await refreshSource(source);
    return NextResponse.json({
      source: {
        ...source,
        last_fetched_at: new Date().toISOString(),
        last_item_count: testResult.fetched,
        last_error: testResult.error || null,
      },
      testResult,
    });
  } catch (err) {
    console.error('[POST /api/influencer/[id]/sources]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to add source' },
      { status: 500 }
    );
  }
}
