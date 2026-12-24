import { sql } from '@vercel/postgres';
import { STARTER_FEEDS, STARTER_INFLUENCER_DEFAULTS } from './starterSeeds';
import type {
  AutonomyMode,
  Influencer,
  InfluencerPost,
  InfluencerSource,
  SocialPlatform,
  SourceItem,
  SourceType,
} from './types';

function mapInfluencer(row: Record<string, unknown>): Influencer {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    industry_lens: String(row.industry_lens || ''),
    voice_rules: String(row.voice_rules || ''),
    autonomy_mode: row.autonomy_mode === 'auto' ? 'auto' : 'review',
    posting_times: Array.isArray(row.posting_times) ? row.posting_times.map(String) : ['09:00'],
    days_of_week: Array.isArray(row.days_of_week) ? row.days_of_week.map(Number) : [1, 2, 3, 4, 5],
    timezone: String(row.timezone || 'Asia/Kolkata'),
    twitter_account_id: (row.twitter_account_id as string) || null,
    linkedin_account_id: (row.linkedin_account_id as string) || null,
    linkedin_platform_id: (row.linkedin_platform_id as string) || null,
    is_active: row.is_active !== false,
    last_run_id: (row.last_run_id as string) || null,
    last_run_status: (row.last_run_status as string) || null,
    last_run_error: (row.last_run_error as string) || null,
    last_run_at: row.last_run_at ? new Date(String(row.last_run_at)).toISOString() : null,
    created_at: new Date(String(row.created_at)).toISOString(),
    updated_at: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapSource(row: Record<string, unknown>): InfluencerSource {
  return {
    id: String(row.id),
    influencer_id: String(row.influencer_id),
    type: row.type as SourceType,
    label: String(row.label),
    url_or_query: String(row.url_or_query),
    is_active: row.is_active !== false,
    last_fetched_at: row.last_fetched_at ? new Date(String(row.last_fetched_at)).toISOString() : null,
    last_item_count: Number(row.last_item_count || 0),
    last_error: (row.last_error as string) || null,
    created_at: new Date(String(row.created_at)).toISOString(),
  };
}

function mapPost(row: Record<string, unknown>): InfluencerPost {
  return {
    id: String(row.id),
    influencer_id: (row.influencer_id as string) || null,
    connected_account_id: (row.connected_account_id as string) || null,
    source_item_id: (row.source_item_id as string) || null,
    source_url: (row.source_url as string) || null,
    source_title: (row.source_title as string) || null,
    platform: (row.platform === 'linkedin' || row.platform === 'twitter' ? row.platform : null) as SocialPlatform | null,
    content: String(row.content || ''),
    status: row.status as InfluencerPost['status'],
    error_message: (row.error_message as string) || null,
    scheduled_for: row.scheduled_for ? new Date(String(row.scheduled_for)).toISOString() : null,
    published_at: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
    platform_post_id: (row.platform_post_id as string) || null,
    created_at: new Date(String(row.created_at)).toISOString(),
    updated_at: new Date(String(row.updated_at)).toISOString(),
    pick_reason: (row.pick_reason as string) || null,
    source_label: (row.source_label as string) || null,
    account_username: (row.account_username as string) || null,
  };
}

export async function listInfluencersByUser(userId: string): Promise<Influencer[]> {
  const res = await sql`
    SELECT * FROM influencers
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
  `;
  return res.rows.map(mapInfluencer);
}

export async function getInfluencerById(id: string, userId?: string): Promise<Influencer | null> {
  const res = userId
    ? await sql`SELECT * FROM influencers WHERE id = ${id} AND user_id = ${userId} LIMIT 1`
    : await sql`SELECT * FROM influencers WHERE id = ${id} LIMIT 1`;
  return res.rows[0] ? mapInfluencer(res.rows[0]) : null;
}

export async function listActiveInfluencers(): Promise<Influencer[]> {
  const res = await sql`SELECT * FROM influencers WHERE is_active = true ORDER BY updated_at DESC`;
  return res.rows.map(mapInfluencer);
}

export async function createInfluencer(input: {
  user_id: string;
  name: string;
  industry_lens?: string;
  voice_rules?: string;
  autonomy_mode?: AutonomyMode;
  posting_times?: string[];
  days_of_week?: number[];
  timezone?: string;
  twitter_account_id?: string | null;
  linkedin_account_id?: string | null;
  linkedin_platform_id?: string | null;
  seedStarterFeeds?: boolean;
}): Promise<Influencer> {
  const res = await sql`
    INSERT INTO influencers (
      user_id, name, industry_lens, voice_rules, autonomy_mode,
      posting_times, days_of_week, timezone,
      twitter_account_id, linkedin_account_id, linkedin_platform_id
    ) VALUES (
      ${input.user_id},
      ${input.name.trim()},
      ${input.industry_lens ?? STARTER_INFLUENCER_DEFAULTS.industry_lens},
      ${input.voice_rules ?? STARTER_INFLUENCER_DEFAULTS.voice_rules},
      ${input.autonomy_mode ?? 'review'},
      ${JSON.stringify(input.posting_times ?? ['09:00'])}::jsonb,
      ${JSON.stringify(input.days_of_week ?? [1, 2, 3, 4, 5])}::jsonb,
      ${input.timezone ?? 'Asia/Kolkata'},
      ${input.twitter_account_id ?? null},
      ${input.linkedin_account_id ?? null},
      ${input.linkedin_platform_id ?? null}
    )
    RETURNING *
  `;
  const influencer = mapInfluencer(res.rows[0]);

  if (input.seedStarterFeeds) {
    for (const feed of STARTER_FEEDS) {
      await sql`
        INSERT INTO influencer_sources (influencer_id, type, label, url_or_query)
        VALUES (${influencer.id}, ${feed.type}, ${feed.label}, ${feed.url_or_query})
        ON CONFLICT (influencer_id, type, url_or_query) DO NOTHING
      `;
    }
  }

  return influencer;
}

export async function updateInfluencer(
  id: string,
  userId: string,
  updates: Partial<{
    name: string;
    industry_lens: string;
    voice_rules: string;
    autonomy_mode: AutonomyMode;
    posting_times: string[];
    days_of_week: number[];
    timezone: string;
    twitter_account_id: string | null;
    linkedin_account_id: string | null;
    linkedin_platform_id: string | null;
    is_active: boolean;
  }>
): Promise<Influencer | null> {
  const fields: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  const set = (col: string, val: unknown, cast = '') => {
    fields.push(`${col} = $${i++}${cast}`);
    values.push(val);
  };

  if (updates.name !== undefined) set('name', updates.name.trim());
  if (updates.industry_lens !== undefined) set('industry_lens', updates.industry_lens);
  if (updates.voice_rules !== undefined) set('voice_rules', updates.voice_rules);
  if (updates.autonomy_mode !== undefined) set('autonomy_mode', updates.autonomy_mode === 'auto' ? 'auto' : 'review');
  if (updates.posting_times !== undefined) set('posting_times', JSON.stringify(updates.posting_times), '::jsonb');
  if (updates.days_of_week !== undefined) set('days_of_week', JSON.stringify(updates.days_of_week), '::jsonb');
  if (updates.timezone !== undefined) set('timezone', updates.timezone);
  if (updates.twitter_account_id !== undefined) set('twitter_account_id', updates.twitter_account_id);
  if (updates.linkedin_account_id !== undefined) set('linkedin_account_id', updates.linkedin_account_id);
  if (updates.linkedin_platform_id !== undefined) set('linkedin_platform_id', updates.linkedin_platform_id);
  if (updates.is_active !== undefined) set('is_active', updates.is_active);

  if (fields.length === 0) return getInfluencerById(id, userId);

  fields.push('updated_at = NOW()');
  values.push(id, userId);

  const res = await sql.query(
    `UPDATE influencers SET ${fields.join(', ')} WHERE id = $${i++} AND user_id = $${i} RETURNING *`,
    values as any[]
  );
  return res.rows[0] ? mapInfluencer(res.rows[0]) : null;
}

export async function deleteInfluencer(id: string, userId: string): Promise<boolean> {
  const res = await sql`DELETE FROM influencers WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
  return res.rows.length > 0;
}

export async function listSources(influencerId: string): Promise<InfluencerSource[]> {
  const res = await sql`
    SELECT * FROM influencer_sources
    WHERE influencer_id = ${influencerId}
    ORDER BY created_at ASC
  `;
  return res.rows.map(mapSource);
}

export async function getSourceById(sourceId: string, influencerId: string): Promise<InfluencerSource | null> {
  const res = await sql`
    SELECT * FROM influencer_sources
    WHERE id = ${sourceId} AND influencer_id = ${influencerId}
    LIMIT 1
  `;
  return res.rows[0] ? mapSource(res.rows[0]) : null;
}

export async function addSource(input: {
  influencer_id: string;
  type: SourceType;
  label: string;
  url_or_query: string;
}): Promise<InfluencerSource> {
  const res = await sql`
    INSERT INTO influencer_sources (influencer_id, type, label, url_or_query)
    VALUES (${input.influencer_id}, ${input.type}, ${input.label.trim()}, ${input.url_or_query.trim()})
    ON CONFLICT (influencer_id, type, url_or_query)
    DO UPDATE SET label = EXCLUDED.label, is_active = true
    RETURNING *
  `;
  return mapSource(res.rows[0]);
}

export async function deleteSource(sourceId: string, influencerId: string): Promise<boolean> {
  const res = await sql`
    DELETE FROM influencer_sources WHERE id = ${sourceId} AND influencer_id = ${influencerId} RETURNING id
  `;
  return res.rows.length > 0;
}

export async function listPostsForInfluencer(influencerId: string): Promise<{
  queue: InfluencerPost[];
  posted: InfluencerPost[];
}> {
  const [queueRes, postedRes] = await Promise.all([
    sql`
      SELECT p.*, si.pick_reason, src.label as source_label, ca.account_username
      FROM posts p
      LEFT JOIN source_items si ON p.source_item_id = si.id
      LEFT JOIN influencer_sources src ON si.source_id = src.id
      LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
      WHERE p.influencer_id = ${influencerId}
        AND p.status IN ('draft', 'ready', 'posting', 'failed')
      ORDER BY
        CASE p.status WHEN 'failed' THEN 0 WHEN 'draft' THEN 1 WHEN 'ready' THEN 2 ELSE 3 END,
        COALESCE(p.scheduled_for, p.created_at) ASC
      LIMIT 40
    `,
    sql`
      SELECT p.*, si.pick_reason, src.label as source_label, ca.account_username
      FROM posts p
      LEFT JOIN source_items si ON p.source_item_id = si.id
      LEFT JOIN influencer_sources src ON si.source_id = src.id
      LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
      WHERE p.influencer_id = ${influencerId}
        AND p.status = 'posted'
      ORDER BY COALESCE(p.published_at, p.created_at) DESC
      LIMIT 40
    `,
  ]);
  return {
    queue: queueRes.rows.map(mapPost),
    posted: postedRes.rows.map(mapPost),
  };
}

export async function getRecentSourceItems(influencerId: string, limit = 15): Promise<SourceItem[]> {
  const res = await sql`
    SELECT * FROM source_items
    WHERE influencer_id = ${influencerId}
    ORDER BY COALESCE(published_at, fetched_at) DESC
    LIMIT ${limit}
  `;
  return res.rows.map((r) => ({
    id: String(r.id),
    influencer_id: String(r.influencer_id),
    source_id: (r.source_id as string) || null,
    canonical_url: String(r.canonical_url),
    original_url: String(r.original_url),
    title: String(r.title),
    snippet: String(r.snippet || ''),
    enriched_text: (r.enriched_text as string) || null,
    published_at: r.published_at ? new Date(String(r.published_at)).toISOString() : null,
    fetched_at: new Date(String(r.fetched_at)).toISOString(),
    score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
    pick_reason: (r.pick_reason as string) || null,
    status: r.status as SourceItem['status'],
    error: (r.error as string) || null,
  }));
}

export async function getDashboardPayload(userId: string, selectedInfluencerId?: string | null) {
  const influencers = await listInfluencersByUser(userId);
  const active =
    (selectedInfluencerId && influencers.find((i) => i.id === selectedInfluencerId)) ||
    influencers[0] ||
    null;

  if (!active) {
    return {
      influencers: [],
      influencer: null,
      sources: [],
      queue: [],
      posted: [],
      accounts: { twitter: [], linkedin: [] },
    };
  }

  const [sources, posts, accountsRes] = await Promise.all([
    listSources(active.id),
    listPostsForInfluencer(active.id),
    sql`
      SELECT id, platform, name, account_username, platform_user_id, is_active
      FROM connected_accounts
      WHERE user_id = ${userId} AND is_active = true
      ORDER BY updated_at DESC
    `,
  ]);

  const mappedAccounts = accountsRes.rows.map((a) => ({
    id: String(a.id),
    platform: (a.platform === 'linkedin' ? 'linkedin' : 'twitter') as SocialPlatform,
    name: String(a.name || ''),
    account_username: String(a.account_username || ''),
    platform_user_id: (a.platform_user_id as string) || null,
  }));

  const accounts = {
    twitter: mappedAccounts.filter((a) => a.platform === 'twitter'),
    linkedin: mappedAccounts.filter((a) => a.platform === 'linkedin'),
  };

  return {
    influencers,
    influencer: active,
    sources,
    queue: posts.queue,
    posted: posts.posted,
    accounts,
  };
}
