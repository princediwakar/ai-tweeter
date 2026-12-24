import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { createInfluencer, getDashboardPayload } from '@/lib/influencer/service';
import { refreshAllSources } from '@/lib/influencer/pipeline';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const id = new URL(request.url).searchParams.get('id');
    const payload = await getDashboardPayload(userId, id);
    return NextResponse.json(payload);
  } catch (err) {
    console.error('[GET /api/influencer]', err);
    return NextResponse.json({ error: 'Failed to load dashboard data' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const body = await request.json();
    const name = String(body.name || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    const influencer = await createInfluencer({
      user_id: userId,
      name,
      industry_lens: typeof body.industry_lens === 'string' ? body.industry_lens : undefined,
      voice_rules: typeof body.voice_rules === 'string' ? body.voice_rules : undefined,
      autonomy_mode: body.autonomy_mode === 'auto' ? 'auto' : 'review',
      posting_times: Array.isArray(body.posting_times) ? body.posting_times : undefined,
      days_of_week: Array.isArray(body.days_of_week) ? body.days_of_week : undefined,
      timezone: typeof body.timezone === 'string' ? body.timezone : 'Asia/Kolkata',
      seedStarterFeeds: body.seedStarterFeeds === true,
    });

    if (body.seedStarterFeeds === true) {
      // Prime source health counts without blocking on LLM calls.
      await refreshAllSources(influencer.id).catch((e) =>
        console.warn('[POST /api/influencer] Initial feed refresh warning:', e)
      );
    }

    return NextResponse.json({ influencer }, { status: 201 });
  } catch (err) {
    console.error('[POST /api/influencer]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create influencer' },
      { status: 500 }
    );
  }
}
