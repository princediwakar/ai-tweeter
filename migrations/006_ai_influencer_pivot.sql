-- migrations/006_ai_influencer_pivot.sql
-- Simplified industry AI influencer schema: influencers, sources, source_items, and additive posts columns.
-- Non-destructive: keeps users, connected_accounts, oauth_states, and legacy tables intact.

CREATE TABLE IF NOT EXISTS influencers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  industry_lens text NOT NULL DEFAULT '',
  voice_rules text NOT NULL DEFAULT '',
  autonomy_mode text NOT NULL DEFAULT 'review' CHECK (autonomy_mode IN ('review', 'auto')),
  posting_times jsonb NOT NULL DEFAULT '["09:00"]'::jsonb,
  days_of_week jsonb NOT NULL DEFAULT '[1,2,3,4,5]'::jsonb,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  twitter_account_id uuid,
  linkedin_account_id uuid,
  linkedin_platform_id text,
  is_active boolean NOT NULL DEFAULT true,
  last_run_id text,
  last_run_status text,
  last_run_error text,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_influencers_user_id ON influencers(user_id);

CREATE TABLE IF NOT EXISTS influencer_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  influencer_id uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('rss', 'reddit_rss', 'google_news')),
  label text NOT NULL,
  url_or_query text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_fetched_at timestamptz,
  last_item_count integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (influencer_id, type, url_or_query)
);

CREATE INDEX IF NOT EXISTS idx_influencer_sources_influencer_id ON influencer_sources(influencer_id);

CREATE TABLE IF NOT EXISTS source_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  influencer_id uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  source_id uuid REFERENCES influencer_sources(id) ON DELETE SET NULL,
  canonical_url text NOT NULL,
  original_url text NOT NULL,
  title text NOT NULL,
  snippet text NOT NULL DEFAULT '',
  enriched_text text,
  published_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT NOW(),
  score integer,
  pick_reason text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'picked', 'enriched', 'used', 'skipped', 'failed')),
  error text,
  UNIQUE (influencer_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_source_items_influencer_status ON source_items(influencer_id, status, published_at DESC);

ALTER TABLE posts ADD COLUMN IF NOT EXISTS influencer_id uuid REFERENCES influencers(id) ON DELETE SET NULL;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS source_item_id uuid REFERENCES source_items(id) ON DELETE SET NULL;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS source_url text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS source_title text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS platform text;

CREATE INDEX IF NOT EXISTS idx_posts_influencer_id ON posts(influencer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_due_publish ON posts(status, scheduled_for) WHERE status = 'ready';
