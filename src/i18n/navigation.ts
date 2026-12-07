/**
 * next-intl type-safe navigation helpers
 *
 * Wraps Next.js navigation primitives (Link, useRouter, redirect, etc.)
 * with locale awareness. Use these instead of the built-in next/navigation
 * versions so that locale prefix is automatically added/stripped.
 *
 * Usage:
 *   import { Link, useRouter, redirect } from '@/i18n/navigation';
 */

import { createNavigation } from 'next-intl/navigation';
import { routing } from './routing';

export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
