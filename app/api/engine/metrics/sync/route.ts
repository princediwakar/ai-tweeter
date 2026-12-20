import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { sql } from '@vercel/postgres';
import { growthInsightsService } from '@/lib/brandEngine/GrowthInsightsService';

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { brandId } = await request.json();
    if (!brandId) {
      return NextResponse.json({ error: 'Missing brandId' }, { status: 400 });
    }

    const check = await sql`
      SELECT id FROM brand_profiles WHERE id = ${brandId} AND user_id = ${userId} LIMIT 1
    `;
    if (check.rows.length === 0) {
      return NextResponse.json({ error: 'Brand not found' }, { status: 404 });
    }

    const result = await growthInsightsService.syncBrandTwitterMetrics(brandId, userId);
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error('[Metrics Sync API] Error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to sync X metrics' },
      { status: 500 }
    );
  }
}
