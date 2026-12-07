'use client';

import { Avatar as ShadcnAvatar, AvatarImage, AvatarFallback, AvatarBadge } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl';

interface AvatarProps {
  src?: string | null;
  alt: string;
  size?: AvatarSize;
  ring?: boolean;
  online?: boolean;
  className?: string;
}

// Size classes for extended sizes (shadcn handles sm/default/lg natively)
const SIZE_CLS: Record<AvatarSize, string> = {
  xs:  'size-6 text-[9px]',
  sm:  'size-8 text-xs',
  md:  'size-10 text-sm',
  lg:  'size-14 text-xl',
  xl:  'size-20 text-[28px]',
  xxl: 'size-28 text-4xl',
};

function getInitials(alt: string): string {
  return alt
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

export function Avatar({
  src,
  alt,
  size = 'md',
  ring = false,
  online = false,
  className,
}: AvatarProps) {
  return (
    <ShadcnAvatar
      className={cn(
        SIZE_CLS[size],
        ring && 'shadow-[0_0_0_2px_var(--bg-base),0_0_0_4px_var(--brand-primary)]',
        className,
      )}
    >
      {src && (
        <AvatarImage
          src={src}
          alt={alt}
          className="object-cover"
        />
      )}
      <AvatarFallback
        className="bg-linear-to-br from-primary to-secondary text-white font-semibold"
      >
        {getInitials(alt)}
      </AvatarFallback>

      {online && (
        <AvatarBadge className="bg-success border-2 border-bg-base" />
      )}
    </ShadcnAvatar>
  );
}
