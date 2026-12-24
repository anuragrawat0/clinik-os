import { cn } from '@/lib/utils';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 30 30" aria-hidden="true" className={cn('size-7 shrink-0', className)}>
      <rect width="30" height="30" rx="8" className="fill-primary" />
      <path
        d="M15 8v14M8 15h14"
        strokeWidth="3.4"
        strokeLinecap="round"
        className="stroke-primary-foreground"
      />
    </svg>
  );
}
