'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { clinicKey, clinicParams, useBranches } from '@/features/m1/clinic-data';
import { canManageBranch, hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadMore, ReadError, Unavailable } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';

export const doctorsPath = '/api/v1/orgs/{orgId}/doctors';
export const doctorsKey = (orgId: string) => [...clinicKey(orgId), 'doctors'] as const;

function DoctorList() {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const branches = useBranches(orgId);
  const [branch, setBranch] = useState('');
  const [active, setActive] = useState('');
  const branchId = canManageBranch(roles, 'schedule.read', branch || null) ? branch : '';
  const doctors = useInfiniteQuery({
    queryKey: [...doctorsKey(orgId), 'list', branchId, active],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.GET(doctorsPath, {
          params: {
            ...clinicParams(orgId),
            query: {
              branchId: branchId || undefined,
              active: active ? active === 'true' : undefined,
              cursor: pageParam,
            },
          },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = doctors.data?.pages.flatMap(({ items }) => items) ?? [];

  if (isProblem(doctors.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      <Heading title="Doctors" />
      <Card className="mb-4 grid gap-4 sm:grid-cols-2" aria-label="Doctor filters">
        <FormField label="Branch">
          {(props) => (
            <Select {...props} value={branchId} onChange={(event) => setBranch(event.target.value)}>
              <option value="">All accessible branches</option>
              {branches.data
                ?.filter(({ id }) => canManageBranch(roles, 'schedule.read', id))
                .map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
            </Select>
          )}
        </FormField>
        <FormField label="Status">
          {(props) => (
            <Select {...props} value={active} onChange={(event) => setActive(event.target.value)}>
              <option value="">Any status</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </Select>
          )}
        </FormField>
      </Card>
      {branches.isError && <ReadError error={branches.error} />}
      {doctors.isPending && <LoadingSkeleton label="Loading doctors." />}
      {doctors.isError && !doctors.isFetchNextPageError && <ReadError error={doctors.error} />}
      {doctors.data && (!doctors.isError || doctors.isFetchNextPageError) && (
        <>
          {items.length === 0 ? (
            doctors.isSuccess && (
              <p className="text-sm text-muted-foreground">No matching doctors.</p>
            )
          ) : (
            <Table aria-label="Doctors">
              <thead>
                <TableRow>
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Specialty</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col">Default slot length</TableHead>
                </TableRow>
              </thead>
              <tbody>
                {items.map((doctor) => (
                  <TableRow key={doctor.id}>
                    <th scope="row" className="px-3 py-3 text-left align-top font-semibold">
                      <Link
                        className="text-primary underline underline-offset-4"
                        href={`${clinic}/doctors/${encodeURIComponent(doctor.id)}`}
                      >
                        {doctor.displayName}
                      </Link>
                    </th>
                    <TableCell>{doctor.specialty ?? '—'}</TableCell>
                    <TableCell>
                      <Badge tone={doctor.isActive ? 'positive' : 'negative'}>
                        {doctor.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell>{doctor.defaultSlotMinutes} minutes</TableCell>
                  </TableRow>
                ))}
              </tbody>
            </Table>
          )}
          {doctors.hasNextPage && (
            <LoadMore
              load={() => void doctors.fetchNextPage()}
              busy={doctors.isFetching}
              error={doctors.isFetchNextPageError ? doctors.error : null}
            />
          )}
        </>
      )}
    </>
  );
}

export function Doctors() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'schedule.read')) return <Unavailable />;
  return <DoctorList key={membership.organizationId} />;
}
