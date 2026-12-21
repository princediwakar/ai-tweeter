// lib/linkedin.ts
// LinkedIn API implementation using OAuth 2.0
import crypto from 'crypto';
import { platformSettings } from './platformSettings';

export interface LinkedInCredentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  userId?: string;
  orgId?: string;
}

export interface LinkedInPostResponse {
  id: string;
  url?: string;
}

interface LinkedInTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

interface LinkedInProfileResponse {
  sub: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  email?: string;
}

interface LinkedInProfileV2Response {
  id: string;
  localizedFirstName: string;
  localizedLastName: string;
  localizedProfileName?: string;
  vanityName?: string;
}

/**
 * Get redirect URI based on environment
 */
function getRedirectUri(): string {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return `${baseUrl}/auth/linkedin/callback`; // CORRECT!
}

/**
 * Get LinkedIn OAuth authorization URL
 */
export async function getLinkedInAuthUrl(state: string): Promise<string> {
  let clientId = process.env.LINKEDIN_CLIENT_ID;
  
  if (!clientId) {
    try {
      const creds = await platformSettings.getLinkedInCredentials();
      clientId = creds.client_id;
    } catch (e) {
      // Fallback
    }
  }

  const redirectUri = getRedirectUri();

  if (!clientId) {
    throw new Error('LinkedIn OAuth credentials not configured');
  }

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    scope: 'r_basicprofile w_member_social w_organization_social r_organization_social',
  });

  return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
}

/**
 * Generate OAuth initiation URL for LinkedIn OAuth 2.0 flow
 */
export async function initiateLinkedInOAuth(accountId: string): Promise<{ authUrl: string; state: string }> {
  // Create state parameter: "accountId:${accountId}:${randomNonce}"
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = `accountId:${accountId}:${nonce}`;

  const authUrl = await getLinkedInAuthUrl(state);
  return { authUrl, state };
}

/**
 * Exchange authorization code for access token
 */
export async function exchangeCodeForToken(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}> {
  let clientId = process.env.LINKEDIN_CLIENT_ID;
  let clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  
  if (!clientId || !clientSecret) {
    try {
      const creds = await platformSettings.getLinkedInCredentials();
      clientId = creds.client_id;
      clientSecret = creds.client_secret;
    } catch (e) {
      // Fallback
    }
  }

  const redirectUri = getRedirectUri();

  if (!clientId || !clientSecret) {
    throw new Error('LinkedIn OAuth credentials not configured');
  }

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
  });

  try {
    const response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LinkedIn token exchange failed:', errorText);
      throw new Error(`LinkedIn token exchange failed: ${response.statusText}`);
    }

    const data: LinkedInTokenResponse = await response.json();

    // Calculate expiration date
    const expiresAt = new Date(Date.now() + data.expires_in * 1000);

    console.log('✅ LinkedIn token exchange successful');
    console.log(`⏰ Token expires at: ${expiresAt.toISOString()}`);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresAt,
    };
  } catch (error) {
    console.error('Error exchanging LinkedIn code for token:', error);
    throw error;
  }
}

/**
 * Refresh LinkedIn access token
 */
export async function refreshAccessToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}> {
  let clientId = process.env.LINKEDIN_CLIENT_ID;
  let clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  
  if (!clientId || !clientSecret) {
    try {
      const creds = await platformSettings.getLinkedInCredentials();
      clientId = creds.client_id;
      clientSecret = creds.client_secret;
    } catch (e) {
      throw new Error('LinkedIn OAuth credentials not configured');
    }
  }

  if (!clientId || !clientSecret) {
    throw new Error('LinkedIn OAuth credentials not configured');
  }

  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  try {
    const response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LinkedIn token refresh failed:', errorText);
      throw new Error(`LinkedIn token refresh failed: ${response.statusText}`);
    }

    const data: LinkedInTokenResponse = await response.json();
    const expiresAt = new Date(Date.now() + data.expires_in * 1000);

    console.log('✅ LinkedIn token refreshed successfully');
    console.log(`⏰ New token expires at: ${expiresAt.toISOString()}`);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken, // Use old refresh token if not provided
      expiresAt,
    };
  } catch (error) {
    console.error('Error refreshing LinkedIn token:', error);
    throw error;
  }
}

/**
 * Get LinkedIn user profile (OpenID Connect)
 */
export async function getLinkedInProfile(accessToken: string): Promise<LinkedInProfileResponse> {
  // 1. Try v2/me endpoint (supported by Community Management API & r_basicprofile)
  try {
    const response = await fetch('https://api.linkedin.com/v2/me', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });

    if (response.ok) {
      const v2Data = await response.json();
      const fullName = `${v2Data.localizedFirstName || ''} ${v2Data.localizedLastName || ''}`.trim();
      console.log(`✅ LinkedIn profile fetched via v2/me: ${fullName || v2Data.id}`);
      return {
        sub: v2Data.id,
        name: fullName || v2Data.id,
        given_name: v2Data.localizedFirstName,
        family_name: v2Data.localizedLastName,
      };
    }
  } catch (e) {
    console.warn('LinkedIn /v2/me fetch error, attempting userinfo fallback:', e);
  }

  // 2. Fallback to OpenID userinfo
  try {
    const response = await fetch('https://api.linkedin.com/v2/userinfo', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LinkedIn profile fetch failed:', errorText);
      throw new Error(`LinkedIn profile fetch failed: ${response.statusText}`);
    }

    const profile: LinkedInProfileResponse = await response.json();
    console.log(`✅ LinkedIn profile fetched: ${profile.name || profile.sub}`);

    return profile;
  } catch (error) {
    console.error('Error fetching LinkedIn profile:', error);
    throw error;
  }
}

/**
 * Get LinkedIn user profile with vanityName (username) using Profile API v2
 */
export async function getLinkedInProfileWithUsername(accessToken: string): Promise<{
  id: string;
  firstName: string;
  lastName: string;
  profileName: string;
  vanityName: string;
  profileUrl: string;
}> {
  try {
    const response = await fetch('https://api.linkedin.com/v2/me', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LinkedIn profile v2 fetch failed:', errorText);
      throw new Error(`LinkedIn profile v2 fetch failed: ${response.statusText}`);
    }

    const profile: LinkedInProfileV2Response = await response.json();
    const vanityName = profile.vanityName || '';
    const profileUrl = vanityName 
      ? `https://linkedin.com/in/${vanityName}`
      : '';

    console.log(`✅ LinkedIn profile v2 fetched: ${profile.vanityName || profile.id}`);

    return {
      id: profile.id,
      firstName: profile.localizedFirstName,
      lastName: profile.localizedLastName,
      profileName: profile.localizedProfileName || '',
      vanityName,
      profileUrl,
    };
  } catch (error) {
    console.error('Error fetching LinkedIn profile with username:', error);
    throw error;
  }
}

/**
 * Post content to LinkedIn
 */
export async function postToLinkedIn(
  content: string,
  credentials: LinkedInCredentials,
  imageUrl?: string,
  explicitAuthorUrn?: string
): Promise<LinkedInPostResponse> {
  try {
    // Ensure we have a valid access token
    if (!credentials.accessToken) {
      throw new Error('LinkedIn access token is required');
    }

    let authorUrn = explicitAuthorUrn;
    if (!authorUrn) {
      // Get user profile to get the author URN
      const profile = await getLinkedInProfile(credentials.accessToken);
      authorUrn = `urn:li:person:${profile.sub}`;
    }

    // Prepare post payload
    const payload: {
      author: string;
      lifecycleState: string;
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: { text: string };
          shareMediaCategory: string;
          media?: Array<{
            status: string;
            originalUrl: string;
          }>;
        };
      };
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': string;
      };
    } = {
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: {
            text: content,
          },
          shareMediaCategory: imageUrl ? 'IMAGE' : 'NONE',
        },
      },
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
      },
    };

    // Add image if provided
    if (imageUrl) {
      payload.specificContent['com.linkedin.ugc.ShareContent'].media = [
        {
          status: 'READY',
          originalUrl: imageUrl,
        },
      ];
    }

    const response = await fetch('https://api.linkedin.com/v2/ugcPosts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials.accessToken}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LinkedIn post failed:', errorText);

      // Handle specific errors
      if (response.status === 401) {
        throw new Error('🔐 UNAUTHORIZED: LinkedIn token expired or invalid. Please re-authenticate.');
      }

      if (response.status === 429) {
        throw new Error('⏰ RATE LIMIT: Too many LinkedIn posts. Please wait before trying again.');
      }

      throw new Error(`LinkedIn API error: ${response.status} ${response.statusText}`);
    }

    const result = await response.json();
    const postId = result.id;

    console.log('✅ Post published successfully to LinkedIn!');
    console.log(`📝 Content: ${content.substring(0, 100)}${content.length > 100 ? '...' : ''}`);
    console.log(`🆔 Post ID: ${postId}`);
    console.log(`📊 Length: ${content.length} characters`);

    return {
      id: postId,
      url: `https://www.linkedin.com/feed/update/${postId}`,
    };
  } catch (error) {
    console.error('❌ Error posting to LinkedIn:', error);
    throw error;
  }
}

/**
 * Fetch post engagement metrics from LinkedIn socialActions (and share statistics
 * when an organization URN is supplied). Gracefully reports permission denials (403)
 * because personal member analytics require restricted LinkedIn scopes.
 */
export interface LinkedInPostMetrics {
  impressions: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
}

export async function getLinkedInPostMetrics(
  postUrn: string,
  credentials: LinkedInCredentials
): Promise<{ metrics: LinkedInPostMetrics | null; permissionDenied?: boolean; status?: number }> {
  if (!credentials.accessToken || !postUrn) {
    return { metrics: null };
  }

  const encodedUrn = encodeURIComponent(postUrn);
  const url = `https://api.linkedin.com/v2/socialActions/${encodedUrn}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });

    if (response.status === 403 || response.status === 401) {
      return { metrics: null, permissionDenied: response.status === 403, status: response.status };
    }

    if (!response.ok) {
      return { metrics: null, status: response.status };
    }

    const data = await response.json();
    const likes = Number(data?.likesSummary?.totalLikes ?? 0);
    const comments = Number(data?.commentsSummary?.totalFirstLevelComments ?? 0);

    return {
      metrics: {
        impressions: 0,
        likes,
        comments,
        shares: 0,
        clicks: 0,
      },
      status: response.status,
    };
  } catch {
    return { metrics: null };
  }
}

/**
 * Fetch impressions, clicks, and shares for an organization's published posts
 * via organizationalEntityShareStatistics (covered by r_organization_social).
 * Returns a map keyed by share/ugcPost URN.
 */
export async function getLinkedInOrgShareStats(
  orgUrn: string,
  postUrns: string[],
  credentials: LinkedInCredentials
): Promise<Map<string, Partial<LinkedInPostMetrics>>> {
  const statsMap = new Map<string, Partial<LinkedInPostMetrics>>();
  if (!credentials.accessToken || !orgUrn.startsWith('urn:li:organization:') || postUrns.length === 0) {
    return statsMap;
  }

  // Group into ugcPosts vs shares as LinkedIn expects separate query parameters
  const ugcUrns = postUrns.filter(u => u.includes(':ugcPost:'));
  const shareUrns = postUrns.filter(u => u.includes(':share:'));

  const fetchBatch = async (paramKey: 'ugcPosts' | 'shares', urns: string[]) => {
    for (let i = 0; i < urns.length; i += 20) {
      const chunk = urns.slice(i, i + 20);
      const listValue = `List(${chunk.map(u => encodeURIComponent(u)).join(',')})`;
      const url =
        `https://api.linkedin.com/v2/organizationalEntityShareStatistics` +
        `?q=organizationalEntity&organizationalEntity=${encodeURIComponent(orgUrn)}` +
        `&${paramKey}=${listValue}`;

      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${credentials.accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });
        if (!res.ok) continue;
        const json = await res.json();
        const elements = Array.isArray(json?.elements) ? json.elements : [];
        for (const el of elements) {
          const urn = el.ugcPost || el.share;
          const total = el.totalShareStatistics;
          if (!urn || !total) continue;
          statsMap.set(urn, {
            impressions: Number(total.impressionCount ?? 0),
            likes: Number(total.likeCount ?? 0),
            comments: Number(total.commentCount ?? 0),
            shares: Number(total.shareCount ?? 0),
            clicks: Number(total.clickCount ?? 0),
          });
        }
      } catch {
        // Best-effort enrichment
      }
    }
  };

  if (ugcUrns.length > 0) await fetchBatch('ugcPosts', ugcUrns);
  if (shareUrns.length > 0) await fetchBatch('shares', shareUrns);
  return statsMap;
}

/**
 * Best-effort lookup of recent comments on a LinkedIn post (for Remix V2 context).
 * Returns [] if the token lacks comment-read permissions or the request fails.
 */
export async function getLinkedInPostComments(
  postUrn: string,
  credentials: LinkedInCredentials,
  maxResults: number = 15
): Promise<string[]> {
  if (!credentials.accessToken || !postUrn) return [];
  try {
    const encodedUrn = encodeURIComponent(postUrn);
    const url = `https://api.linkedin.com/v2/socialActions/${encodedUrn}/comments?count=${Math.min(50, Math.max(1, maxResults))}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });
    if (!response.ok) return [];
    const data = await response.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];
    return elements
      .map((el: any) => String(el?.message?.text || '').trim())
      .filter(Boolean)
      .slice(0, 10);
  } catch {
    return [];
  }
}

/**
 * Validate LinkedIn credentials
 */
export async function validateLinkedInCredentials(
  credentials: LinkedInCredentials
): Promise<{ valid: boolean; profile?: LinkedInProfileResponse; error?: string }> {
  try {
    if (!credentials.accessToken) {
      return { valid: false, error: 'Access token is missing' };
    }

    const profile = await getLinkedInProfile(credentials.accessToken);

    console.log('✅ LinkedIn credentials validated');
    console.log(`👤 Connected as: ${profile.name || profile.sub}`);

    return {
      valid: true,
      profile,
    };
  } catch (error) {
    console.error('❌ LinkedIn credentials validation failed:', error);
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Check if token needs refresh (within 7 days of expiration)
 */
export function shouldRefreshToken(expiresAt?: Date): boolean {
  if (!expiresAt) return false;

  const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return expiresAt < sevenDaysFromNow;
}

/**
 * Extract LinkedIn username from profile URL
 * @param profileUrl - e.g., "https://linkedin.com/in/princediwakar"
 * @returns username without path - e.g., "princediwakar"
 */
export function extractLinkedInUsername(profileUrl: string | null | undefined): string {
  if (!profileUrl) return '';
  
  try {
    const url = new URL(profileUrl);
    const pathParts = url.pathname.split('/').filter(Boolean);
    return pathParts[0] || '';
  } catch {
    return '';
  }
}

/**
 * Get display username for an account
 * For LinkedIn: prefers profile_url, falls back to name, then account_username
 * For Twitter: uses account_username directly
 */
export function getDisplayUsername(params: {
  platform: 'twitter' | 'linkedin';
  account_username: string;
  name: string | null;
  profile_url?: string | null;
}): string {
  if (params.platform === 'linkedin') {
    const linkedInUsername = extractLinkedInUsername(params.profile_url);
    if (linkedInUsername) return linkedInUsername;
    if (params.name) return params.name;
    return params.account_username;
  }
  
  // Twitter uses account_username as-is
  return params.account_username;
}
