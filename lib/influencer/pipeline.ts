import { sql } from '@vercel/postgres';
import { enrichArticleContent, fetchFeed } from './feedFetcher';
import { callDeepSeekJson } from './llm';
import { getNextScheduledFor } from './schedule';
import { getInfluencerById, listSources } from './service';
import type {
  Influencer,
  InfluencerSource,
  PipelineRunResult,
  PostStatus,
  SocialPlatform,
} from './types';

interface CandidatePickResponse {
  candidates: { idx: number; score: number; reason: string }[];
}

interface DraftResponse {
  twitter_post?: string;
  linkedin_post?: string;
}

const MAX_NEW_ITEMS_FOR_PICKER = 25;

/**
 * Fetches one source, records its health metadata, and inserts deduped items into source_items.
 */
export async function refreshSource(source: InfluencerSource): Promise<{
  fetched: number;
  inserted: number;
  error?: string;
}> {
  const result = await fetchFeed(source.type, source.url_or_query, 25);

  if (result.error && result.items.length === 0) {
    await sql`
      UPDATE influencer_sources
      SET last_fetched_at = NOW(), last_item_count = 0, last_error = ${result.error}
      WHERE id = ${source.id}
    `;
    return { fetched: 0, inserted: 0, error: result.error };
  }

  let inserted = 0;
  for (const item of result.items) {
    const pubIso = item.publishedAt ? item.publishedAt.toISOString() : null;
    const inlineText = item.fullText.length >= 600 ? item.fullText.slice(0, 8000) : null;
    const ins = await sql`
      INSERT INTO source_items (
        influencer_id, source_id, canonical_url, original_url,
        title, snippet, enriched_text, published_at, status
      ) VALUES (
        ${source.influencer_id},
        ${source.id},
        ${item.canonicalUrl},
        ${item.url},
        ${item.title.slice(0, 400)},
        ${item.snippet.slice(0, 600)},
        ${inlineText},
        ${pubIso},
        'new'
      )
      ON CONFLICT (influencer_id, canonical_url) DO NOTHING
      RETURNING id
    `;
    if (ins.rows.length > 0) inserted++;
  }

  await sql`
    UPDATE influencer_sources
    SET last_fetched_at = NOW(),
        last_item_count = ${result.items.length},
        last_error = ${result.error || null}
    WHERE id = ${source.id}
  `;

  return { fetched: result.items.length, inserted, error: result.error };
}

export async function refreshAllSources(influencerId: string): Promise<{
  fetchedSources: number;
  failedSources: { label: string; error: string }[];
  newItemsInserted: number;
}> {
  const sources = (await listSources(influencerId)).filter((s) => s.is_active);
  if (sources.length === 0) {
    return { fetchedSources: 0, failedSources: [], newItemsInserted: 0 };
  }

  const settled = await Promise.all(
    sources.map(async (source) => ({
      source,
      res: await refreshSource(source),
    }))
  );

  let newItemsInserted = 0;
  const failedSources: { label: string; error: string }[] = [];
  for (const { source, res } of settled) {
    newItemsInserted += res.inserted;
    if (res.error) {
      failedSources.push({ label: source.label, error: res.error });
    }
  }

  return { fetchedSources: sources.length, failedSources, newItemsInserted };
}

function validateDraft(content: string, platform: SocialPlatform): string[] {
  const issues: string[] = [];
  const trimmed = content.trim();
  if (!trimmed) {
    issues.push('Post content is empty.');
    return issues;
  }
  if (platform === 'twitter' && trimmed.length > 280) {
    issues.push(`X post is ${trimmed.length} chars (must be <= 280).`);
  }
  if (platform === 'linkedin' && trimmed.length < 180) {
    issues.push(`LinkedIn post is too short (${trimmed.length} chars).`);
  }
  if (platform === 'linkedin' && trimmed.length > 2500) {
    issues.push(`LinkedIn post is too long (${trimmed.length} chars).`);
  }
  if (/\b(takeaway:|lesson:|here is why:|agree\?|thoughts\?)/i.test(trimmed)) {
    issues.push('Contains banned filler phrasing (Takeaway:/Lesson:/Thoughts?/Agree?).');
  }
  if (/\bin my \d+\+? years\b|\bi built a\b|\bi remember when i\b/i.test(trimmed)) {
    issues.push('Contains fabricated first-person experience claim.');
  }
  return issues;
}

function targetPlatformsFor(influencer: Influencer): SocialPlatform[] {
  const list: SocialPlatform[] = [];
  if (influencer.twitter_account_id) list.push('twitter');
  if (influencer.linkedin_account_id) list.push('linkedin');
  // If no social accounts are connected yet, still generate both so the user can preview drafts.
  return list.length > 0 ? list : ['twitter', 'linkedin'];
}

export async function pickAndDraft(
  influencer: Influencer,
  opts?: { excludeSourceItemId?: string; platforms?: SocialPlatform[] }
): Promise<{
  pickedItem: { id: string; title: string; url: string; reason: string };
  createdPosts: { id: string; platform: SocialPlatform; status: PostStatus }[];
}> {
  if (opts?.excludeSourceItemId) {
    await sql`
      UPDATE source_items SET status = 'skipped'
      WHERE id = ${opts.excludeSourceItemId} AND influencer_id = ${influencer.id}
    `;
  }

  // Prefer fresh items from the last 72h; widen to 14 days if fewer than 3 exist.
  let candidatesRes = await sql`
    SELECT si.id, si.canonical_url, si.original_url, si.title, si.snippet, si.enriched_text,
           si.published_at, src.label as source_label
    FROM source_items si
    LEFT JOIN influencer_sources src ON si.source_id = src.id
    WHERE si.influencer_id = ${influencer.id}
      AND si.status = 'new'
      AND COALESCE(si.published_at, si.fetched_at) >= NOW() - INTERVAL '72 hours'
      AND NOT EXISTS (
        SELECT 1 FROM posts p
        WHERE p.influencer_id = ${influencer.id}
          AND p.source_url = si.original_url
      )
    ORDER BY COALESCE(si.published_at, si.fetched_at) DESC
    LIMIT ${MAX_NEW_ITEMS_FOR_PICKER}
  `;

  if (candidatesRes.rows.length < 3) {
    candidatesRes = await sql`
      SELECT si.id, si.canonical_url, si.original_url, si.title, si.snippet, si.enriched_text,
             si.published_at, src.label as source_label
      FROM source_items si
      LEFT JOIN influencer_sources src ON si.source_id = src.id
      WHERE si.influencer_id = ${influencer.id}
        AND si.status = 'new'
        AND COALESCE(si.published_at, si.fetched_at) >= NOW() - INTERVAL '14 days'
        AND NOT EXISTS (
          SELECT 1 FROM posts p
          WHERE p.influencer_id = ${influencer.id}
            AND p.source_url = si.original_url
        )
      ORDER BY COALESCE(si.published_at, si.fetched_at) DESC
      LIMIT ${MAX_NEW_ITEMS_FOR_PICKER}
    `;
  }

  if (candidatesRes.rows.length === 0) {
    throw new Error('No fresh unused articles found across active sources. Add feeds or wait for new posts.');
  }

  const candidates = candidatesRes.rows;

  // Give the picker recent post titles so it avoids repeating the same story angle.
  const recentPostsRes = await sql`
    SELECT source_title, LEFT(content, 120) as preview
    FROM posts
    WHERE influencer_id = ${influencer.id}
    ORDER BY created_at DESC
    LIMIT 10
  `;
  const recentBlock = recentPostsRes.rows.length
    ? recentPostsRes.rows.map((r) => `- ${r.source_title || r.preview}`).join('\n')
    : 'None yet.';

  const listText = candidates
    .map(
      (c, idx) =>
        `[${idx}] (${c.source_label || 'RSS'}) ${c.title}\n    ${String(c.snippet || '').slice(0, 220)}`
    )
    .join('\n');

  const { data: pickData } = await callDeepSeekJson<CandidatePickResponse>({
    temperature: 0.25,
    maxTokens: 500,
    system: `You are the editor for an industry commentary account.
EDITORIAL LENS:
${influencer.industry_lens}

Select the TOP 3 distinct stories ranked best-to-worst (indices from the list). Prefer specific product builds, real numbers, operator decisions, and industry tension. Skip PR fluff, routine funding announcements, awards, and topics already covered recently.
Return ONLY JSON: { "candidates": [{ "idx": number, "score": number (1-100), "reason": "1 concise sentence" }] }`,
    user: `ALREADY COVERED RECENTLY:\n${recentBlock}\n\nFRESH ARTICLES:\n${listText}`,
  });

  const ranked = (pickData.candidates || [])
    .filter((c) => Number.isInteger(c.idx) && c.idx >= 0 && c.idx < candidates.length)
    .slice(0, 3);

  if (ranked.length === 0) {
    ranked.push({ idx: 0, score: 50, reason: 'Fallback to newest unused item.' });
  }

  // Enrich top winner; fall back to #2, #3 if content is completely thin/blocked.
  let chosen = candidates[ranked[0].idx];
  let chosenPick = ranked[0];
  let articleText = '';

  for (const r of ranked) {
    const row = candidates[r.idx];
    const enriched = await enrichArticleContent(
      String(row.original_url),
      String(row.enriched_text || row.snippet || '')
    );
    if (enriched.text && enriched.text.length >= 200) {
      chosen = row;
      chosenPick = r;
      articleText = enriched.text;
      await sql`
        UPDATE source_items
        SET enriched_text = ${enriched.text},
            score = ${Math.round(Number(r.score) || 70)},
            pick_reason = ${String(r.reason || '').slice(0, 400)},
            status = 'enriched'
        WHERE id = ${row.id}
      `;
      break;
    }
    if (!articleText && enriched.text) {
      chosen = row;
      chosenPick = r;
      articleText = enriched.text;
    }
  }

  if (!articleText || articleText.trim().length < 60) {
    await sql`
      UPDATE source_items SET status = 'failed', error = 'Could not extract readable text'
      WHERE id = ${chosen.id}
    `;
    throw new Error(`Could not extract readable article text from "${chosen.title}".`);
  }

  const platforms = opts?.platforms?.length ? opts.platforms : targetPlatformsFor(influencer);
  const wantX = platforms.includes('twitter');
  const wantLi = platforms.includes('linkedin');

  const schemaKeys: string[] = [];
  if (wantX) schemaKeys.push('"twitter_post": "string (<= 260 chars, crisp, factual, no emojis/hashtags)"');
  if (wantLi) schemaKeys.push('"linkedin_post": "string (450-1000 chars, short paragraphs, sharp POV, no emojis/hashtags)"');

  const buildDraftPrompt = (feedback?: string) => `SOURCE TITLE: ${chosen.title}
SOURCE PUBLICATION: ${chosen.source_label || 'Source'}
SOURCE URL: ${chosen.original_url}

ARTICLE TEXT:
${articleText.slice(0, 6500)}
${feedback ? `\nFIX THESE ISSUES FROM YOUR PREVIOUS ATTEMPT:\n${feedback}` : ''}`;

  const systemPrompt = `You run "${influencer.name}", an industry commentary account.
EDITORIAL LENS:
${influencer.industry_lens}

VOICE & HARD GROUNDING RULES:
${influencer.voice_rules}

Return ONLY valid JSON: { ${schemaKeys.join(', ')} }`;

  let draft: DraftResponse = {};
  let validationIssues: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    const feedback = attempt > 0 ? validationIssues.join('\n') : undefined;
    const { data } = await callDeepSeekJson<DraftResponse>({
      temperature: attempt === 0 ? 0.55 : 0.35,
      maxTokens: 900,
      system: systemPrompt,
      user: buildDraftPrompt(feedback),
    });
    draft = data;
    validationIssues = [];
    if (wantX) validationIssues.push(...validateDraft(String(draft.twitter_post || ''), 'twitter'));
    if (wantLi) validationIssues.push(...validateDraft(String(draft.linkedin_post || ''), 'linkedin'));
    if (validationIssues.length === 0) break;
  }

  const nextSlot = getNextScheduledFor(
    influencer.posting_times,
    influencer.days_of_week,
    influencer.timezone
  );
  const postStatus: PostStatus = influencer.autonomy_mode === 'auto' ? 'ready' : 'draft';
  const createdPosts: { id: string; platform: SocialPlatform; status: PostStatus }[] = [];

  for (const platform of platforms) {
    let content = String(platform === 'twitter' ? draft.twitter_post || '' : draft.linkedin_post || '').trim();
    if (!content) continue;
    if (platform === 'twitter' && content.length > 280) {
      content = `${content.slice(0, 277).trimEnd()}...`;
    }

    const connectedAccountId =
      platform === 'twitter' ? influencer.twitter_account_id : influencer.linkedin_account_id;
    const postId = crypto.randomUUID();
    await sql`
      INSERT INTO posts (
        id, user_id, connected_account_id, influencer_id, source_item_id,
        source_url, source_title, platform, content, status,
        scheduled_for, theme_summary, created_at, updated_at
      ) VALUES (
        ${postId},
        ${influencer.user_id},
        ${connectedAccountId},
        ${influencer.id},
        ${chosen.id},
        ${String(chosen.original_url)},
        ${String(chosen.title)},
        ${platform},
        ${content},
        ${postStatus},
        ${nextSlot.toISOString()},
        ${String(chosenPick.reason || '').slice(0, 300)},
        NOW(),
        NOW()
      )
    `;
    createdPosts.push({ id: postId, platform, status: postStatus });
  }

  if (createdPosts.length === 0) {
    throw new Error('LLM returned empty post content.');
  }

  await sql`
    UPDATE source_items
    SET status = 'used',
        score = ${Math.round(Number(chosenPick.score) || 70)},
        pick_reason = ${String(chosenPick.reason || '').slice(0, 400)}
    WHERE id = ${chosen.id}
  `;

  return {
    pickedItem: {
      id: String(chosen.id),
      title: String(chosen.title),
      url: String(chosen.original_url),
      reason: String(chosenPick.reason || ''),
    },
    createdPosts,
  };
}

/**
 * Full end-to-end run: mark running -> fetch sources -> pick 1 -> enrich -> draft -> record real status/error.
 */
export async function runFetchAndDraftPipeline(
  influencerId: string,
  opts?: { runId?: string; skipFetch?: boolean; excludeSourceItemId?: string; platforms?: SocialPlatform[] }
): Promise<PipelineRunResult> {
  const influencer = await getInfluencerById(influencerId);
  if (!influencer) {
    throw new Error('Influencer not found');
  }

  await sql`
    UPDATE influencers
    SET last_run_id = ${opts?.runId || null},
        last_run_status = 'running',
        last_run_error = NULL,
        last_run_at = NOW(),
        updated_at = NOW()
    WHERE id = ${influencerId}
  `;

  let fetchedSources = 0;
  let failedSources: { label: string; error: string }[] = [];
  let newItemsInserted = 0;

  try {
    if (!opts?.skipFetch) {
      const fetchStats = await refreshAllSources(influencerId);
      fetchedSources = fetchStats.fetchedSources;
      failedSources = fetchStats.failedSources;
      newItemsInserted = fetchStats.newItemsInserted;
    }

    const { pickedItem, createdPosts } = await pickAndDraft(influencer, {
      excludeSourceItemId: opts?.excludeSourceItemId,
      platforms: opts?.platforms,
    });

    await sql`
      UPDATE influencers
      SET last_run_status = 'completed',
          last_run_error = ${failedSources.length > 0 ? `${failedSources.length} feed(s) had errors: ${failedSources.map((f) => `${f.label}: ${f.error}`).join('; ')}` : null},
          last_run_at = NOW(),
          updated_at = NOW()
      WHERE id = ${influencerId}
    `;

    return {
      success: true,
      fetchedSources,
      failedSources,
      newItemsInserted,
      pickedItem,
      createdPosts,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await sql`
      UPDATE influencers
      SET last_run_status = 'failed',
          last_run_error = ${errorMsg.slice(0, 1000)},
          last_run_at = NOW(),
          updated_at = NOW()
      WHERE id = ${influencerId}
    `;
    return {
      success: false,
      fetchedSources,
      failedSources,
      newItemsInserted,
      createdPosts: [],
      error: errorMsg,
    };
  }
}
