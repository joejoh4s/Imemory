import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/AppShell/AppShell';
import { ToastRegion } from '@/components/ui/Toast/Toast';

interface AppLayoutProps {
  children: ReactNode;
}

export default function AppLayout({ children }: AppLayoutProps) {
  return (
    <>
      <AppShell>{children}</AppShell>
      <ToastRegion />
    </>
  );
}
