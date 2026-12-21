import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { generateLinkedInProfileKit } from '@/lib/brandEngine/GrowthToolsService';

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json();
    const { brandId, proofPoint, whoYouHelp, uniqueAngle, featuredGoal } = body || {};

    if (!brandId) {
      return NextResponse.json({ error: 'Missing brandId' }, { status: 400 });
    }

    const kit = await generateLinkedInProfileKit(brandId, userId, {
      proofPoint,
      whoYouHelp,
      uniqueAngle,
      featuredGoal,
    });

    return NextResponse.json({ success: true, ...kit });
  } catch (error: any) {
    console.error('[LinkedIn Profile Kit API] Error:', error);
    const status = error.message?.includes('not found') ? 404 : 500;
    return NextResponse.json(
      { error: error.message || 'Failed to generate LinkedIn profile kit' },
      { status }
    );
  }
}
