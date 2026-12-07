/**
 * Button — re-exports shadcn/ui button with Imemory custom variants
 * Import: import { Button } from '@/components/ui/Button/Button'
 */

import { Button as ShadcnButton, buttonVariants } from '@/components/ui/button';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'link';
export type ButtonSize = 'xs' | 'sm' | 'default' | 'lg' | 'icon';

interface ButtonProps extends Omit<ComponentProps<typeof ShadcnButton>, 'variant' | 'size'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
}

/** Map our legacy variant names to shadcn variant names */
function mapVariant(v: ButtonVariant): ComponentProps<typeof ShadcnButton>['variant'] {
  switch (v) {
    case 'primary':   return 'default';
    case 'secondary': return 'secondary';
    case 'ghost':     return 'ghost';
    case 'danger':    return 'destructive';
    case 'outline':   return 'outline';
    case 'link':      return 'link';
    default:          return 'default';
  }
}

function mapSize(s: ButtonSize): ComponentProps<typeof ShadcnButton>['size'] {
  switch (s) {
    case 'xs':      return 'xs';
    case 'sm':      return 'sm';
    case 'default': return 'default';
    case 'lg':      return 'lg';
    case 'icon':    return 'icon';
    default:        return 'default';
  }
}

export function Button({
  variant = 'primary',
  size = 'default',
  loading = false,
  fullWidth = false,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <ShadcnButton
      variant={mapVariant(variant)}
      size={mapSize(size)}
      disabled={disabled || loading}
      aria-busy={loading}
      className={cn(
        fullWidth && 'w-full',
        // Override primary to use our gradient
        variant === 'primary' && [
          'bg-linear-to-r from-primary to-secondary text-white border-transparent',
          'hover:opacity-90 hover:shadow-[0_4px_20px_oklch(0.58_0.22_248/0.4)]',
          'shadow-[0_2px_12px_oklch(0.58_0.22_248/0.3)]',
        ],
        className,
      )}
      {...props}
    >
      {loading && (
        <span
          className="border-2 border-current border-t-transparent rounded-full animate-spin shrink-0 size-3.5"
          aria-hidden="true"
        />
      )}
      {children}
    </ShadcnButton>
  );
}

export { buttonVariants };
