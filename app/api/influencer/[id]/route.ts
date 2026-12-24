import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { deleteInfluencer, getInfluencerById, updateInfluencer } from '@/lib/influencer/service';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = await getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const influencer = await getInfluencerById(id, userId);
  if (!influencer) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ influencer });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    const body = await request.json();

    const updated = await updateInfluencer(id, userId, {
      name: typeof body.name === 'string' ? body.name : undefined,
      industry_lens: typeof body.industry_lens === 'string' ? body.industry_lens : undefined,
      voice_rules: typeof body.voice_rules === 'string' ? body.voice_rules : undefined,
      autonomy_mode:
        body.autonomy_mode === 'auto' || body.autonomy_mode === 'review'
          ? body.autonomy_mode
          : undefined,
      posting_times: Array.isArray(body.posting_times) ? body.posting_times.map(String) : undefined,
      days_of_week: Array.isArray(body.days_of_week) ? body.days_of_week.map(Number) : undefined,
      timezone: typeof body.timezone === 'string' ? body.timezone : undefined,
      twitter_account_id:
        body.twitter_account_id === null || typeof body.twitter_account_id === 'string'
          ? body.twitter_account_id
          : undefined,
      linkedin_account_id:
        body.linkedin_account_id === null || typeof body.linkedin_account_id === 'string'
          ? body.linkedin_account_id
          : undefined,
      linkedin_platform_id:
        body.linkedin_platform_id === null || typeof body.linkedin_platform_id === 'string'
          ? body.linkedin_platform_id
          : undefined,
      is_active: typeof body.is_active === 'boolean' ? body.is_active : undefined,
    });

    if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ influencer: updated });
  } catch (err) {
    console.error('[PATCH /api/influencer/[id]]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update influencer' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = await getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const deleted = await deleteInfluencer(id, userId);
  if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
