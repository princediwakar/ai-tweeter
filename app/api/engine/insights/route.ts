import { NextRequest, NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/lib/auth';
import { sql } from '@vercel/postgres';
import { growthInsightsService } from '@/lib/brandEngine/GrowthInsightsService';

export async function GET(request: NextRequest) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const brandId = searchParams.get('brandId');
    const platformParam = searchParams.get('platform');
    const platform =
      platformParam === 'twitter' || platformParam === 'linkedin'
        ? platformParam
        : undefined;
    if (!brandId) {
      return NextResponse.json({ error: 'Missing brandId' }, { status: 400 });
    }

    const check = await sql`
      SELECT id FROM brand_profiles WHERE id = ${brandId} AND user_id = ${userId} LIMIT 1
    `;
    if (check.rows.length === 0) {
      return NextResponse.json({ error: 'Brand not found' }, { status: 404 });
    }

    const insights = await growthInsightsService.getInsightsForBrand(brandId, platform);
    return NextResponse.json({ success: true, insights });
  } catch (error: any) {
    console.error('[Insights API] Error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to load insights' },
      { status: 500 }
    );
  }
}
