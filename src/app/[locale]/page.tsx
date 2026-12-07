import { redirect } from 'next/navigation';
import { getSessionPubkey } from '@/lib/auth/session';

interface PageProps {
  params: Promise<{ locale: string }>;
}

// Root locale page: the feed for a signed-in session, else Explore. The feed is personal and
// loads only in the browser, so visitors and search engines start on the server-rendered Explore.
// A session that expired goes to Explore too; AppShell renews it there.
export default async function LocaleRootPage({ params }: PageProps) {
  const { locale } = await params;
  const pubkey = await getSessionPubkey();
  redirect(`/${locale}/${pubkey ? 'feed' : 'explore'}`);
}
