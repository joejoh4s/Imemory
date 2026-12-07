import type { ReactNode } from 'react';
import { ToastRegion } from '@/components/ui/Toast/Toast';
import { privatePageMetadata } from '@/lib/seo/private-layout';

// Sign-in pages are not public: noindex
export const metadata = privatePageMetadata;

interface AuthLayoutProps {
  children: ReactNode;
}

// Toasts reach the login page too (e.g. the sign-out hint for NIP-46 users)
export default function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <>
      {children}
      <ToastRegion />
    </>
  );
}
