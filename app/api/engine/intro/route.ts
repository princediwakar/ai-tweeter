import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { generatePinnedIntros } from '@/lib/brandEngine/GrowthToolsService';

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json();
    const { brandId, numberFact, twoWordRole, oddDetail, targetConnections } = body || {};

    if (!brandId) {
      return NextResponse.json({ error: 'Missing brandId' }, { status: 400 });
    }

    const intros = await generatePinnedIntros(brandId, userId, {
      numberFact,
      twoWordRole,
      oddDetail,
      targetConnections,
    });

    return NextResponse.json({ success: true, intros });
  } catch (error: any) {
    console.error('[Intro Generator API] Error:', error);
    const status = error.message?.includes('not found') ? 404 : 500;
    return NextResponse.json(
      { error: error.message || 'Failed to generate pinned intros' },
      { status }
    );
  }
}
