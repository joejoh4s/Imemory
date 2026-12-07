import { redirect } from 'next/navigation';
import { nip19 } from 'nostr-tools';
import { readIndexDb } from '@/lib/read-index/db';
import { getSessionPubkey } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

interface ProfileIndexProps {
  params: Promise<{ locale: string }>;
}

export default async function ProfilePage({ params }: ProfileIndexProps) {
  const { locale } = await params;

  // Signed session only; redirect() must stay outside try/catch (it throws)
  const pubkey = await getSessionPubkey();
  if (!pubkey) redirect(`/${locale}/login`);

  const user = await readIndexDb().nostrUser.findUnique({
    where: { pubkey },
    select: { npub: true },
  });
  redirect(`/${locale}/profile/${user?.npub ?? nip19.npubEncode(pubkey)}`);
}
