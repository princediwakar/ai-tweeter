import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { getDashboardPayload } from '@/lib/influencer/service';
import DashboardClient from './DashboardClient';

export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; connected?: string; platform?: string; handle?: string; message?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/auth/signin');
  }

  const params = await searchParams;
  const initialData = await getDashboardPayload(user.id, params.id || null);

  return (
    <DashboardClient
      initialData={initialData}
      oauthNotice={
        params.connected
          ? {
              status: params.connected,
              platform: params.platform || '',
              handle: params.handle || '',
              message: params.message || '',
            }
          : null
      }
    />
  );
}
