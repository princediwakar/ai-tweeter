export type SourceType = 'rss' | 'reddit_rss' | 'google_news';
export type AutonomyMode = 'review' | 'auto';
export type SocialPlatform = 'twitter' | 'linkedin';
export type SourceItemStatus = 'new' | 'picked' | 'enriched' | 'used' | 'skipped' | 'failed';
export type PostStatus = 'draft' | 'ready' | 'posting' | 'posted' | 'failed';

export interface Influencer {
  id: string;
  user_id: string;
  name: string;
  industry_lens: string;
  voice_rules: string;
  autonomy_mode: AutonomyMode;
  posting_times: string[];
  days_of_week: number[]; // 0=Sun..6=Sat
  timezone: string;
  twitter_account_id: string | null;
  linkedin_account_id: string | null;
  linkedin_platform_id: string | null;
  is_active: boolean;
  last_run_id: string | null;
  last_run_status: string | null;
  last_run_error: string | null;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InfluencerSource {
  id: string;
  influencer_id: string;
  type: SourceType;
  label: string;
  url_or_query: string;
  is_active: boolean;
  last_fetched_at: string | null;
  last_item_count: number;
  last_error: string | null;
  created_at: string;
}

export interface SourceItem {
  id: string;
  influencer_id: string;
  source_id: string | null;
  canonical_url: string;
  original_url: string;
  title: string;
  snippet: string;
  enriched_text: string | null;
  published_at: string | null;
  fetched_at: string;
  score: number | null;
  pick_reason: string | null;
  status: SourceItemStatus;
  error: string | null;
}

export interface InfluencerPost {
  id: string;
  influencer_id: string | null;
  connected_account_id: string | null;
  source_item_id: string | null;
  source_url: string | null;
  source_title: string | null;
  platform: SocialPlatform | null;
  content: string;
  status: PostStatus;
  error_message: string | null;
  scheduled_for: string | null;
  published_at: string | null;
  platform_post_id: string | null;
  created_at: string;
  updated_at: string;
  pick_reason?: string | null;
  source_label?: string | null;
  account_username?: string | null;
}

export interface ParsedFeedItem {
  title: string;
  url: string;
  canonicalUrl: string;
  snippet: string;
  fullText: string;
  publishedAt: Date | null;
}

export interface FetchFeedResult {
  items: ParsedFeedItem[];
  error?: string;
}

export interface PipelineRunResult {
  success: boolean;
  fetchedSources: number;
  failedSources: { label: string; error: string }[];
  newItemsInserted: number;
  pickedItem?: { id: string; title: string; url: string; reason: string };
  createdPosts: { id: string; platform: SocialPlatform; status: PostStatus }[];
  error?: string;
}
