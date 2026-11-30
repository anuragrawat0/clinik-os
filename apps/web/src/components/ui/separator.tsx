import { cn } from '@/lib/utils';

export function Separator({ className }: { className?: string }) {
  return <hr className={cn('m-0 border-0 border-t border-solid border-border', className)} />;
}
