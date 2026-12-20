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

    // 1. Get All Brand Profiles for Switcher
    const allBrandsRes = await sql`
      SELECT id, name, industry FROM brand_profiles
      WHERE user_id = ${userId}
      ORDER BY created_at DESC
    `;
    const allBrands = allBrandsRes.rows;

    let brandProfileRes;
    if (brandId) {
      brandProfileRes = await sql`
        SELECT * FROM brand_profiles
        WHERE user_id = ${userId} AND id = ${brandId}
        LIMIT 1
      `;
    } else {
      brandProfileRes = await sql`
        SELECT * FROM brand_profiles
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
        LIMIT 1
      `;
    }
    const brandProfile = brandProfileRes.rows[0] || null;

    let pillars: any[] = [];
    let recentPosts: any[] = [];
    let upcomingPosts: any[] = [];
    let accounts: any[] = [];
    let schedule = null;
    let sources: any[] = [];
    let insights = null;

    if (brandProfile) {
      // 2. Get Content Pillars
      const pillarsRes = await sql`
        SELECT * FROM content_pillars
        WHERE brand_profile_id = ${brandProfile.id}
        ORDER BY proportion DESC
      `;
      pillars = pillarsRes.rows;

      // 3. Get Recent Posts (batch of 30)
      const recentPostsRes = await sql`
        SELECT p.*, cp.name as pillar_name, ca.platform as planned_platform
        FROM posts p
        LEFT JOIN content_pillars cp ON p.pillar_id = cp.id
        LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
        WHERE p.brand_profile_id = ${brandProfile.id} AND p.status = 'posted'
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
        LIMIT 30
      `;
      recentPosts = recentPostsRes.rows;

      // 4. Get Upcoming Calendar Posts (include analytics for hook_options / remix badge)
      const upcomingPostsRes = await sql`
        SELECT c.*, p.id as post_id, p.content, p.status as post_status, p.analytics, cp.name as pillar_name
        FROM content_calendar c
        LEFT JOIN posts p ON p.calendar_id = c.id
        LEFT JOIN content_pillars cp ON c.pillar_id = cp.id
        WHERE c.brand_profile_id = ${brandProfile.id} AND c.planned_date >= CURRENT_DATE
        ORDER BY c.planned_date ASC
        LIMIT 10
      `;
      upcomingPosts = upcomingPostsRes.rows;

      // 4b. Compute Batch-of-30 Growth Insights
      try {
        insights = await growthInsightsService.getInsightsForBrand(brandProfile.id);
      } catch (err) {
        console.warn('[Dashboard API] Insights calculation skipped:', err);
      }
      
      // 5. Get Connected Accounts & Schedules for this brand
      const accountsRes = await sql`
        SELECT * FROM connected_accounts 
        WHERE user_id = ${userId} AND (brand_profile_id = ${brandProfile.id} OR brand_profile_id IS NULL)
      `;
      accounts = accountsRes.rows;

      const schedulesRes = await sql`
        SELECT * FROM account_schedules
        WHERE user_id = ${userId} AND (brand_profile_id = ${brandProfile.id} OR brand_profile_id IS NULL)
        LIMIT 1
      `;
      schedule = schedulesRes.rows[0] || null;

      // 6. Get Knowledge Sources
      const sourcesRes = await sql`
        SELECT * FROM brand_knowledge_sources
        WHERE brand_profile_id = ${brandProfile.id} AND is_active = true
      `;
      sources = sourcesRes.rows;
    }

    return NextResponse.json({
      brandProfile,
      allBrands,
      pillars,
      recentPosts,
      upcomingPosts,
      accounts,
      schedule,
      sources,
      insights
    });
  } catch (error) {
    console.error('[Dashboard API] Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch dashboard data' },
      { status: 500 }
    );
  }
}