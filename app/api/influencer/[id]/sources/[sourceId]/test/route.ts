import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { refreshSource } from '@/lib/influencer/pipeline';
import { getInfluencerById, getSourceById } from '@/lib/influencer/service';

export const maxDuration = 30;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> }
) {
  const userId = await getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id, sourceId } = await params;
  const influencer = await getInfluencerById(id, userId);
  if (!influencer) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const source = await getSourceById(sourceId, id);
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

  const result = await refreshSource(source);
  return NextResponse.json({ success: !result.error || result.fetched > 0, ...result });
}
