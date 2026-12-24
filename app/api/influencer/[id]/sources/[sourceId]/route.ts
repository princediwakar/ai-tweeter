import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { deleteSource, getInfluencerById } from '@/lib/influencer/service';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> }
) {
  const userId = await getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id, sourceId } = await params;
  const influencer = await getInfluencerById(id, userId);
  if (!influencer) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ok = await deleteSource(sourceId, id);
  if (!ok) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
