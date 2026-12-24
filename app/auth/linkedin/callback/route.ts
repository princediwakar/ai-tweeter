import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { sql } from '@vercel/postgres';
import { exchangeCodeForToken, getLinkedInProfile, getLinkedInProfileWithUsername } from '@/lib/linkedin';
import { connectedAccountsService } from '@/lib/connectedAccounts';

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const callbackUrl = cookieStore.get('oauth_callback_url')?.value || '/';

  const finishRedirect = (params: string) => {
    cookieStore.delete('oauth_callback_url');
    cookieStore.delete('oauth_influencer_id');
    cookieStore.delete('linkedin_oauth_state');
    const sep = callbackUrl.includes('?') ? '&' : '?';
    return NextResponse.redirect(new URL(`${callbackUrl}${sep}${params}`, request.url));
  };

  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.redirect(new URL('/auth/signin?error=unauthorized_connection', request.url));
    }

    const userResult = await sql`SELECT id FROM users WHERE email = ${session.user.email} LIMIT 1`;
    if (userResult.rows.length === 0) {
      return NextResponse.redirect(new URL('/auth/signin?error=user_not_found', request.url));
    }
    const userId = userResult.rows[0].id;

    const searchParams = request.nextUrl.searchParams;
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const error = searchParams.get('error');
    const errorDescription = searchParams.get('error_description');

    if (error) {
      return finishRedirect(`connected=error&message=${encodeURIComponent(errorDescription || error)}`);
    }
    if (!code || !state) {
      return finishRedirect(`connected=error&message=${encodeURIComponent('Missing code or state')}`);
    }

    const { accessToken, refreshToken, expiresAt } = await exchangeCodeForToken(code);
    const profile = await getLinkedInProfile(accessToken);

    let profileWithUsername = {
      id: profile.sub,
      firstName: profile.given_name || '',
      lastName: profile.family_name || '',
      profileName: profile.name || '',
      vanityName: '',
      profileUrl: '',
    };
    try {
      profileWithUsername = await getLinkedInProfileWithUsername(accessToken);
    } catch {
      // Optional v2 vanityName lookup
    }

    const linkedInUsername = profileWithUsername.vanityName || profile.sub;
    const existingConnection = await sql`
      SELECT id FROM connected_accounts
      WHERE user_id = ${userId} AND platform = 'linkedin' AND (account_username = ${profile.sub} OR platform_user_id = ${profile.sub})
      LIMIT 1
    `;
    const finalAccountId = existingConnection.rows[0]?.id || crypto.randomUUID();

    await connectedAccountsService.upsert({
      user_id: userId,
      platform: 'linkedin',
      account_username: linkedInUsername,
      id: finalAccountId,
      name: profile.name,
      platform_user_id: profile.sub,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_expires_at: expiresAt.toISOString(),
      profile_url: profileWithUsername.profileUrl,
      brand_profile_id: null,
    });

    const influencerId = cookieStore.get('oauth_influencer_id')?.value;
    if (influencerId) {
      await sql`
        UPDATE influencers
        SET linkedin_account_id = ${finalAccountId},
            linkedin_platform_id = ${profile.sub},
            updated_at = NOW()
        WHERE id = ${influencerId} AND user_id = ${userId}
      `;
    }

    return finishRedirect(`connected=success&platform=linkedin&handle=${encodeURIComponent(profile.name || 'LinkedIn')}`);
  } catch (error) {
    console.error('LinkedIn OAuth Callback Error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown technical error';
    return finishRedirect(`connected=error&message=${encodeURIComponent(errorMessage)}`);
  }
}
