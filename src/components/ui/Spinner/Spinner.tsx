'use client';

interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}

const SIZE_CLS = {
  sm: 'w-4 h-4 border-2',
  md: 'w-6 h-6 border-2',
  lg: 'w-10 h-10 border-[3px]',
} as const;

export function Spinner({ size = 'md', label = 'Loading...' }: SpinnerProps) {
  return (
    <span
      className={`inline-block rounded-full border-border border-t-primary animate-spin shrink-0 ${SIZE_CLS[size]}`}
      role="status"
      aria-label={label}
    />
  );
}

export function PageSpinner() {
  return (
    <div className="flex items-center justify-center min-h-[50vh] w-full">
      <Spinner size="lg" />
    </div>
  );
}
