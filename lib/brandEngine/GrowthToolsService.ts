// lib/brandEngine/GrowthToolsService.ts
// Human-in-the-loop growth tools inspired by iterative outlier workflows:
// 1. V2 Winner Remix (uses replies when available, saves as draft for human approval)
// 2. 4-Line Pinned Intro Generator (fact with number, 2-word identity, odd detail, who to meet)

import { sql } from '@vercel/postgres';
import { getDeepseekClientAsync } from '../generationService';
import { GENERATION_CONFIG } from '../generation/config';
import { connectedAccountsService } from '../connectedAccounts';
import { buildTwitterCredentialsFromAccount, getTweetReplies } from '../twitter';
import { getLinkedInPostComments } from '../linkedin';
import { refreshTokenIfNeeded } from '../postingService';
import { generatePostId, savePost } from '../db';
import { brandProfileService } from './BrandProfileService';

export interface IntroInputs {
  numberFact?: string;
  twoWordRole?: string;
  oddDetail?: string;
  targetConnections?: string;
}

export interface LinkedInProfileInputs {
  proofPoint?: string;
  whoYouHelp?: string;
  uniqueAngle?: string;
  featuredGoal?: string;
}

export interface LinkedInProfileKit {
  headlines: string[];
  about: string;
  featured_ideas: { title: string; angle: string }[];
}

export interface RemixResult {
  calendar_id: string;
  post_id: string;
  content: string;
  hook_options: string[];
  replies_used: number;
  platform: 'twitter' | 'linkedin';
}

function cleanJson(raw: string): any {
  return JSON.parse(raw.replace(/```json\n?|\n?```/g, '').trim());
}

export async function remixWinningPost(postId: string, userId: string): Promise<RemixResult> {
  const postRes = await sql`
    SELECT p.*, cp.name as pillar_name, cp.description as pillar_description,
           ca.platform as account_platform
    FROM posts p
    JOIN brand_profiles b ON p.brand_profile_id = b.id
    LEFT JOIN content_pillars cp ON p.pillar_id = cp.id
    LEFT JOIN connected_accounts ca ON p.connected_account_id = ca.id
    WHERE p.id = ${postId}
      AND b.user_id = ${userId}
    LIMIT 1
  `;

  if (postRes.rows.length === 0) {
    throw new Error('Post not found or unauthorized');
  }

  const sourcePost = postRes.rows[0];
  const brand = await brandProfileService.getById(sourcePost.brand_profile_id);
  if (!brand) {
    throw new Error('Brand profile not found');
  }

  const platform: 'twitter' | 'linkedin' =
    sourcePost.account_platform === 'linkedin' ? 'linkedin' : 'twitter';

  // Best-effort fetch of recent replies/comments to fuel the V2 with commenter gaps / "you forgot"
  let replies: string[] = [];
  if (platform === 'twitter' && sourcePost.connected_account_id && sourcePost.platform_post_id && /^\d+$/.test(String(sourcePost.platform_post_id))) {
    try {
      const account = await connectedAccountsService.getByIdWithCredentials(
        sourcePost.connected_account_id
      );
      if (account && account.platform === 'twitter') {
        await refreshTokenIfNeeded(account, 'twitter');
        const creds = buildTwitterCredentialsFromAccount(account);
        replies = await getTweetReplies(String(sourcePost.platform_post_id), creds, 15);
      }
    } catch (err) {
      console.warn('[GrowthTools] Could not fetch tweet replies for remix:', err);
    }
  } else if (
    platform === 'linkedin' &&
    sourcePost.connected_account_id &&
    sourcePost.platform_post_id &&
    String(sourcePost.platform_post_id).startsWith('urn:li:')
  ) {
    try {
      const account = await connectedAccountsService.getByIdWithCredentials(
        sourcePost.connected_account_id
      );
      if (account && account.platform === 'linkedin') {
        await refreshTokenIfNeeded(account, 'linkedin');
        const oauth2Cred = account.credentials.find(c => c.auth_type === 'oauth2' && c.is_active);
        if (oauth2Cred?.access_token) {
          replies = await getLinkedInPostComments(String(sourcePost.platform_post_id), {
            accessToken: oauth2Cred.access_token,
            refreshToken: oauth2Cred.refresh_token || undefined,
            expiresAt: oauth2Cred.token_expires_at || undefined,
          });
        }
      }
    } catch (err) {
      console.warn('[GrowthTools] Could not fetch LinkedIn comments for remix:', err);
    }
  }

  const repliesBlock =
    replies.length > 0
      ? `REPLIES / COMMENTS ON THE ORIGINAL (address gaps, pushback, or "you forgot" items):\n${replies.map(r => `- ${r}`).join('\n')}`
      : 'No recent replies/comments fetched. Sharpen the opening hook, add concrete specificity, and keep the same winning structure.';

  const platformConstraints =
    platform === 'twitter'
      ? 'Twitter: 1 to 3 crisp sentences, strictly under 240 characters.'
      : 'LinkedIn (400 to 1,200 characters): Lines 1–2 under ~180 chars must earn "See more". Use 1–3 sentence paragraphs with clean spacing (NO single-sentence broetry), a saveable concrete takeaway or workflow breakdown, and a grounded peer-experience closing question (never "Agree?" or "Thoughts?").';

  const prompt = `You are revising a strong social post into a sharper V2.
Keep the structural shape and core resonance of the original, but make it tighter, more specific, and better aimed at strangers on the timeline.

BRAND: ${brand.brand_name}
${brand.primary_stakeholder_persona ? `PRIMARY STAKEHOLDER: ${brand.primary_stakeholder_persona}` : ''}
${brand.operating_geography ? `GEOGRAPHY: ${brand.operating_geography}` : ''}
VOICE: ${brand.brand_voice || 'Grounded, authentic practitioner. Direct, plain English. Zero corporate fluff.'}
PILLAR: ${sourcePost.pillar_name || 'Core'}

ORIGINAL POST (V1):
"""
${sourcePost.content}
"""

${repliesBlock}

RULES:
- Do NOT copy V1 verbatim; produce a genuinely upgraded V2 with a fresher hook and tighter detail.
- Make the reader/stakeholder the main character.
- Zero emojis, zero hashtags, zero sitcom setups, zero guru broetry ("It's not about A. It's about B.").
- Never ask the audience for product roadmap or backlog advice.
- NEVER SAY: ${brand.never_say.join(', ')}
- NEVER DISCUSS: ${brand.never_topics.join(', ')}
- ${platformConstraints}

Also generate 5 distinct alternative first-line hooks ("hook_options") covering:
1. Uncomfortable or specific number
2. Mirror question
3. Unfair / sharp ranking or comparison
4. Counterintuitive rule
5. Blunt frontline observation

Return ONLY valid JSON:
{
  "content": "Upgraded V2 post text",
  "hook_options": ["hook 1", "hook 2", "hook 3", "hook 4", "hook 5"],
  "theme_summary": "One-line summary of the V2 angle"
}`;

  const client = await getDeepseekClientAsync();
  const response = await client.chat.completions.create({
    model: GENERATION_CONFIG.ai.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.7,
    response_format: { type: 'json_object' },
  });

  const raw = response.choices[0]?.message?.content;
  if (!raw) throw new Error('AI returned empty remix response');

  const parsed = cleanJson(raw);
  const content = String(parsed.content || '').trim();
  if (!content) throw new Error('AI returned empty V2 post content');

  const hookOptions: string[] = Array.isArray(parsed.hook_options)
    ? parsed.hook_options.map((h: unknown) => String(h).trim()).filter(Boolean).slice(0, 5)
    : [];

  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const calRes = await sql`
    INSERT INTO content_calendar (
      brand_profile_id,
      planned_date,
      planned_platform,
      pillar_id,
      angle,
      target_audience,
      builds_on_post_id,
      narrative_note,
      status,
      created_at,
      updated_at
    ) VALUES (
      ${brand.id},
      ${todayIst},
      ${platform},
      ${sourcePost.pillar_id || null},
      ${String(parsed.theme_summary || 'V2 remix of top-performing post').slice(0, 240)},
      ${sourcePost.target_audience || null},
      ${sourcePost.id},
      ${`V2 remix of post ${sourcePost.id}${replies.length ? ` informed by ${replies.length} replies` : ''}`},
      'planned',
      NOW(),
      NOW()
    )
    RETURNING id
  `;

  const calendarId = calRes.rows[0].id as string;
  const newPostId = generatePostId();

  // Always save as draft so a human reviews before publishing
  await savePost({
    id: newPostId,
    user_id: userId,
    connected_account_id: sourcePost.connected_account_id,
    brand_profile_id: brand.id,
    pillar_id: sourcePost.pillar_id || null,
    calendar_id: calendarId,
    content,
    status: 'draft',
    narrative_tags: Array.isArray(sourcePost.narrative_tags)
      ? [...sourcePost.narrative_tags, 'v2-remix']
      : ['v2-remix'],
    theme_summary: String(parsed.theme_summary || 'V2 remix'),
    analytics: {
      hook_options: hookOptions,
      remixed_from_post_id: sourcePost.id,
    },
  });

  await sql`
    UPDATE content_calendar
    SET generated_post_id = ${newPostId}, updated_at = NOW()
    WHERE id = ${calendarId}
  `;

  return {
    calendar_id: calendarId,
    post_id: newPostId,
    content,
    hook_options: hookOptions,
    replies_used: replies.length,
    platform,
  };
}

export async function generatePinnedIntros(
  brandProfileId: string,
  userId: string,
  inputs: IntroInputs = {}
): Promise<string[]> {
  const brand = await brandProfileService.getById(brandProfileId);
  if (!brand || brand.user_id !== userId) {
    throw new Error('Brand not found or unauthorized');
  }

  const prompt = `Write 3 variants of a punchy 4-line pinned X (Twitter) introduction post for this brand/founder.

BRAND: ${brand.brand_name}
DESCRIPTION: ${brand.brand_description || ''}
PRIMARY STAKEHOLDER: ${brand.primary_stakeholder_persona || ''}
ECOSYSTEM DYNAMICS: ${brand.ecosystem_dynamics || ''}
OPERATING GEOGRAPHY: ${brand.operating_geography || ''}
VOICE: ${brand.brand_voice || 'Direct, plain English, zero fluff.'}

OPTIONAL USER-PROVIDED ANCHORS (prioritize these if non-empty):
- Fact with a number: ${inputs.numberFact || '(infer a grounded, honest placeholder or concrete fact from brand context)'}
- Two-word identity: ${inputs.twoWordRole || '(infer from brand context)'}
- Odd / specific detail ("splinter left in"): ${inputs.oddDetail || '(keep the most unusual, memorable detail)'}
- Who they want to meet: ${inputs.targetConnections || '(specific audience/peer group)'}

EXACT 4-LINE FORMAT FOR EACH VARIANT:
Line 1: A concrete fact with a number
Line 2: What you are, in 2–4 words
Line 3: What you are building/doing, keeping one specific unusual detail
Line 4: Who you want to connect with (specific enough that the right person feels called out)

STRICT RULES:
- No emojis, no hashtags, no "Excited to share", no hype, no corporate buzzwords.
- Under 240 characters per variant.
- Never invent fake revenue/follower numbers; if no number is provided, use an honest bracketed placeholder like [X years] or [N customers].
- NEVER SAY: ${brand.never_say.join(', ')}

Return ONLY valid JSON:
{
  "intros": [
    "line 1\\nline 2\\nline 3\\nline 4",
    "line 1\\nline 2\\nline 3\\nline 4",
    "line 1\\nline 2\\nline 3\\nline 4"
  ]
}`;

  const client = await getDeepseekClientAsync();
  const response = await client.chat.completions.create({
    model: GENERATION_CONFIG.ai.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.7,
    response_format: { type: 'json_object' },
  });

  const raw = response.choices[0]?.message?.content;
  if (!raw) throw new Error('AI returned no intros');

  const parsed = cleanJson(raw);
  return Array.isArray(parsed.intros)
    ? parsed.intros.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 3)
    : [];
}

export async function generateLinkedInProfileKit(
  brandProfileId: string,
  userId: string,
  inputs: LinkedInProfileInputs = {}
): Promise<LinkedInProfileKit> {
  const brand = await brandProfileService.getById(brandProfileId);
  if (!brand || brand.user_id !== userId) {
    throw new Error('Brand not found or unauthorized');
  }

  const prompt = `Create a crisp, high-converting LinkedIn profile kit for this brand/founder.

BRAND: ${brand.brand_name}
DESCRIPTION: ${brand.brand_description || ''}
PRIMARY STAKEHOLDER: ${brand.primary_stakeholder_persona || ''}
ECOSYSTEM DYNAMICS: ${brand.ecosystem_dynamics || ''}
OPERATING GEOGRAPHY: ${brand.operating_geography || ''}
VOICE: ${brand.brand_voice || 'Direct, plain English, grounded practitioner. Zero corporate buzzwords.'}

OPTIONAL USER ANCHORS (prioritize if provided):
- Concrete proof point / number: ${inputs.proofPoint || '(use an honest bracketed placeholder like [N teams] if unknown — never invent metrics)'}
- Who you help: ${inputs.whoYouHelp || '(infer from primary stakeholder)'}
- Unique contrarian/specific angle: ${inputs.uniqueAngle || '(infer from ecosystem dynamics)'}
- Featured section goal: ${inputs.featuredGoal || '(convert profile visitors into followers or relevant conversations)'}

DELIVERABLES:
1. "headlines": 3 LinkedIn headline variants (each strictly <= 220 characters). Formula: clear identity + who you help + concrete workflow/outcome. No buzzwords ("disrupting", "passionate", "visionary", "guru", "helping X scale Y").
2. "about": 1 LinkedIn About section (500 to 1,000 characters).
   - Lines 1–2 (under ~180 chars) must hook before the "See more" fold.
   - Short 1–3 sentence paragraphs explaining the real frontline problem, what you're building/noticing, and who should connect or DM.
   - No emojis, no hashtags, no fake humility, no buzzwords.
3. "featured_ideas": 2 concrete ideas for the LinkedIn Featured section (what post/resource/link to pin to turn profile visits into qualified followers or inbound conversations).

NEVER SAY: ${brand.never_say.join(', ')}

Return ONLY valid JSON:
{
  "headlines": ["headline 1", "headline 2", "headline 3"],
  "about": "Full About text with \\n\\n paragraph breaks",
  "featured_ideas": [
    { "title": "Short title", "angle": "1-2 sentence description of what to pin and why it converts" },
    { "title": "Short title", "angle": "1-2 sentence description of what to pin and why it converts" }
  ]
}`;

  const client = await getDeepseekClientAsync();
  const response = await client.chat.completions.create({
    model: GENERATION_CONFIG.ai.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.7,
    response_format: { type: 'json_object' },
  });

  const raw = response.choices[0]?.message?.content;
  if (!raw) throw new Error('AI returned no LinkedIn profile kit');

  const parsed = cleanJson(raw);
  return {
    headlines: Array.isArray(parsed.headlines)
      ? parsed.headlines.map((h: unknown) => String(h).trim()).filter(Boolean).slice(0, 3)
      : [],
    about: String(parsed.about || '').trim(),
    featured_ideas: Array.isArray(parsed.featured_ideas)
      ? parsed.featured_ideas
          .map((item: any) => ({
            title: String(item?.title || '').trim(),
            angle: String(item?.angle || '').trim(),
          }))
          .filter((item: { title: string; angle: string }) => item.title && item.angle)
          .slice(0, 2)
      : [],
  };
}
