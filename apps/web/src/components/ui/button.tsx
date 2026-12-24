import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex min-w-0 items-center justify-center gap-2 rounded-md border border-transparent px-4 py-2 text-center font-sans text-sm font-semibold leading-5 no-underline motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        primary:
          'bg-primary text-primary-foreground hover:bg-primary-hover disabled:bg-disabled disabled:text-muted-foreground',
        quiet: 'border-outline bg-card text-primary hover:bg-muted disabled:opacity-60',
        ghost: 'bg-transparent text-foreground hover:bg-muted disabled:opacity-60',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60',
      },
      size: {
        default: 'min-h-11',
        sm: 'min-h-11 px-3 py-1',
        icon: 'size-11 p-0',
      },
    },
    defaultVariants: { tone: 'primary', size: 'default' },
  },
);

type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ asChild, className, tone, size, ...props }: ButtonProps) {
  const Component = asChild ? Slot.Root : 'button';
  return <Component className={cn(buttonVariants({ tone, size }), className)} {...props} />;
}
