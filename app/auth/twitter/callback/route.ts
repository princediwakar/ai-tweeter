import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { sql } from '@vercel/postgres';
import { exchangeCodeForToken, getTwitterUserProfile } from '@/lib/twitter-oauth';
import { connectedAccountsService } from '@/lib/connectedAccounts';
import { platformSettings } from '@/lib/platformSettings';

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const callbackUrl = cookieStore.get('oauth_callback_url')?.value || '/';

  const finishRedirect = (params: string) => {
    cookieStore.delete('oauth_callback_url');
    cookieStore.delete('oauth_influencer_id');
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
      return finishRedirect(`connected=error&message=${encodeURIComponent('Missing authorization code or state')}`);
    }

    const codeVerifier = cookieStore.get('twitter_oauth_code_verifier')?.value;
    if (!codeVerifier) {
      return finishRedirect(`connected=error&message=${encodeURIComponent('Invalid or expired session. Please try again.')}`);
    }
    cookieStore.delete('twitter_oauth_code_verifier');

    const platformCreds = await platformSettings.getTwitterCredentials();
    const { accessToken, refreshToken, expiresAt } = await exchangeCodeForToken(
      code,
      codeVerifier,
      platformCreds.client_id,
      platformCreds.client_secret
    );

    const profile = await getTwitterUserProfile(accessToken);

    const existingConnection = await sql`
      SELECT id FROM connected_accounts
      WHERE user_id = ${userId} AND platform = 'twitter' AND account_username = ${profile.username}
      LIMIT 1
    `;
    const finalAccountId = existingConnection.rows[0]?.id || crypto.randomUUID();

    await connectedAccountsService.upsert({
      user_id: userId,
      platform: 'twitter',
      account_username: profile.username,
      id: finalAccountId,
      name: profile.name,
      platform_user_id: profile.id,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_expires_at: expiresAt.toISOString(),
      brand_profile_id: null,
    });

    const influencerId = cookieStore.get('oauth_influencer_id')?.value;
    if (influencerId) {
      await sql`
        UPDATE influencers
        SET twitter_account_id = ${finalAccountId}, updated_at = NOW()
        WHERE id = ${influencerId} AND user_id = ${userId}
      `;
    }

    return finishRedirect(`connected=success&platform=twitter&handle=${encodeURIComponent(profile.username)}`);
  } catch (error) {
    console.error('Twitter OAuth Callback Error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown technical error';
    return finishRedirect(`connected=error&message=${encodeURIComponent(errorMessage)}`);
  }
}
