/**
 * Skeleton — re-exports shadcn Skeleton with our radius styling
 */
import { Skeleton as ShadcnSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { ComponentProps } from 'react';

export function Skeleton({ className, ...props }: ComponentProps<typeof ShadcnSkeleton>) {
  return (
    <ShadcnSkeleton
      className={cn('rounded-lg', className)}
      {...props}
    />
  );
}
