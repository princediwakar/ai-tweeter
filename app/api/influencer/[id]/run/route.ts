import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { runFetchAndDraftPipeline } from '@/lib/influencer/pipeline';
import { getInfluencerById } from '@/lib/influencer/service';

export const maxDuration = 60;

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

    const body = await request.json().catch(() => ({}));
    const result = await runFetchAndDraftPipeline(id, {
      skipFetch: body?.skipFetch === true,
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 500 });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error('[POST /api/influencer/[id]/run]', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Run failed' },
      { status: 500 }
    );
  }
}
