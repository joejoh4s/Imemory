import { redirect } from 'next/navigation';

interface SettingsIndexProps {
  params: Promise<{ locale: string }>;
}

/**
 * /settings opens its first section. Outside the sections' route group: under their layout the
 * redirect would come after the layout started streaming (HTTP 200 and a client-side redirect).
 */
export default async function SettingsIndex({ params }: SettingsIndexProps) {
  const { locale } = await params;
  redirect(`/${locale}/settings/name`);
}
