import type { SourceType } from './types';

export interface StarterFeed {
  type: SourceType;
  label: string;
  url_or_query: string;
}

export const STARTER_INFLUENCER_DEFAULTS = {
  name: 'Indian Startups Desk',
  industry_lens:
    'Cover concrete product builds, operator lessons, unit economics, market shifts, and regulatory changes in Indian startups and tech. Favor real numbers, sharp trade-offs, and builders shipping real products. Skip routine funding PR, event promos, award announcements, and fluff listicles.',
  voice_rules: [
    'Sound like a sharp, skeptical observer who reads primary reporting carefully — NOT a wire-service summary.',
    'Lead with the single most surprising number, tension, or product decision.',
    'Use ONLY facts, names, dates, and numbers present in the source article. Never invent metrics or claims.',
    'Never pretend to have personal first-hand experience ("I built", "we tested", "in my 10 years").',
    'Never use labels like "Takeaway:", "Lesson:", or "Here is why:".',
    'Never use emojis, hashtags, LinkedIn broetry ("It is not about X. It is about Y."), or lazy closers like "Thoughts?" or "Agree?".',
    'Credit the publication naturally once (e.g. "per YourStory" or "via Inc42").',
    'X post: 1 to 3 crisp sentences, strictly under 260 characters.',
    'LinkedIn post: 450 to 1,000 characters, short natural paragraphs, one clear point of view.',
  ].join('\n'),
  autonomy_mode: 'review' as const,
  posting_times: ['09:00'],
  days_of_week: [1, 2, 3, 4, 5],
  timezone: 'Asia/Kolkata',
};

// All 5 verified live on 2026-12-25.
// Note: The Ken returned 403 and direct Reddit .rss returned 429 from this host;
// Reddit RSS is still supported in the UI for users whose feeds/proxy allow it.
export const STARTER_FEEDS: StarterFeed[] = [
  { type: 'rss', label: 'YourStory', url_or_query: 'https://yourstory.com/feed' },
  { type: 'rss', label: 'Inc42', url_or_query: 'https://inc42.com/feed/' },
  { type: 'rss', label: 'Finshots', url_or_query: 'https://finshots.in/archive/rss/' },
  { type: 'rss', label: 'Entrackr', url_or_query: 'https://entrackr.com/rss' },
  { type: 'google_news', label: 'Google News: Indian startups', url_or_query: 'Indian startups product launch' },
];
