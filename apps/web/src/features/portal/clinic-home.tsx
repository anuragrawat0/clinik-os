'use client';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Heading, ReadError } from '@/features/m1/ui';
import { useDirectory } from './common';

export function ClinicHome({ slug }: { slug: string }) {
  const clinic = useDirectory(slug);
  return (
    <main className="mx-auto grid max-w-lg gap-4 px-4 py-8">
      <Card className="grid gap-5 wrap-anywhere sm:p-8">
        <p className="m-0 font-semibold text-primary">Clinik OS · Patient portal</p>
        {clinic.isPending && <LoadingSkeleton label="Loading clinic" rows={3} />}
        {clinic.error && <ReadError error={clinic.error} />}
        {clinic.data && (
          <>
            <Heading title={clinic.data.name} />
            <section aria-label="Branches">
              <h2 className="text-lg font-semibold">Branches</h2>
              {clinic.data.branches.length ? (
                <ul className="divide-y divide-border">
                  {clinic.data.branches.map((branch) => (
                    <li className="flex flex-wrap justify-between gap-2 py-3" key={branch.id}>
                      <strong>{branch.name}</strong>
                      <span className="text-muted-foreground">{branch.timezone}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No branches currently available.</p>
              )}
            </section>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button asChild>
                <Link href={'/portal/' + encodeURIComponent(slug) + '/register'}>Register</Link>
              </Button>
              <Button asChild tone="quiet">
                <Link href="/login">Sign in</Link>
              </Button>
            </div>
          </>
        )}
      </Card>
    </main>
  );
}
