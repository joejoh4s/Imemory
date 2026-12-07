'use client';

import { useTheme } from 'next-themes';
import { Sun, Moon, Monitor } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';

interface ThemeToggleProps {
  className?: string;
  /** 'icon' = single button cycles through themes, 'full' = three-button row */
  variant?: 'icon' | 'full';
}

const subscribeNoop = () => () => {};

export function ThemeToggle({ className, variant = 'icon' }: ThemeToggleProps) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  // next-themes: avoid SSR mismatch — only render after mount (false on the server and during hydration)
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  if (!mounted) {
    return (
      <div className={cn('rounded-full bg-bg-card animate-pulse size-9', className)} />
    );
  }

  if (variant === 'full') {
    const options = [
      { value: 'light', icon: Sun,     label: 'Light' },
      { value: 'system', icon: Monitor, label: 'System' },
      { value: 'dark',  icon: Moon,    label: 'Dark' },
    ] as const;

    return (
      <div
        className={cn(
          'flex items-center gap-1 p-1 rounded-full bg-bg-elevated border border-border',
          className,
        )}
        role="group"
        aria-label="Theme selector"
      >
        {options.map(({ value, icon: Icon, label }) => (
          <button
            key={value}
            type="button"
            aria-label={`Switch to ${label} mode`}
            aria-pressed={theme === value}
            title={`${label} mode`}
            onClick={() => setTheme(value)}
            className={cn(
              'flex items-center justify-center rounded-full transition-all duration-150 cursor-pointer border-none size-8',
              theme === value
                ? 'bg-primary text-white shadow-sm'
                : 'text-text-muted hover:text-text-primary hover:bg-bg-card',
            )}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
    );
  }

  // Compact icon-only — cycles dark → light → system
  const isDark = resolvedTheme === 'dark';
  return (
    <button
      type="button"
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Light mode' : 'Dark mode'}
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className={cn(
        'flex items-center justify-center rounded-full border-none cursor-pointer size-9',
        'text-text-muted hover:text-text-primary hover:bg-bg-card transition-all duration-150',
        className,
      )}
    >
      {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
    </button>
  );
}
