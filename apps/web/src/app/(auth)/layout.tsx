import type { Metadata } from 'next';
import { Cross } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { referrer: 'no-referrer' };

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-svh place-items-center bg-background px-4 py-8 text-foreground sm:py-14">
      <div className="grid w-full max-w-md gap-5">
        <Link
          className="mx-auto inline-flex items-center gap-2.5 rounded-sm text-base font-bold"
          href="/"
        >
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Cross className="size-4" aria-hidden="true" />
          </span>
          Clinik OS
        </Link>
        <Card
          className="grid gap-4 p-5 text-sm leading-6 wrap-anywhere sm:p-8 [&_h1]:m-0 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-tight [&_p]:m-0 [&_a]:w-fit [&_a]:font-semibold [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_dl]:m-0 [&_dl]:grid [&_dl]:gap-3 [&_dt]:font-semibold [&_dt]:text-muted-foreground [&_dd]:m-0"
          aria-labelledby="auth-title"
        >
          {children}
        </Card>
      </div>
    </main>
  );
}
