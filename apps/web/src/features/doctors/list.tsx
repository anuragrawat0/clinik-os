'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { clinicKey, clinicParams, useBranches } from '@/features/m1/clinic-data';
import { canManageBranch, hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, LoadMore, Notice, PermissionDenied } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';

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

  return (
    <>
      <Heading title="Doctors" />
      <div className="m1-inline-form" role="group" aria-label="Doctor filters">
        <label className="m1-field">
          Branch
          <select value={branchId} onChange={(event) => setBranch(event.target.value)}>
            <option value="">All accessible branches</option>
            {branches.data
              ?.filter(({ id }) => canManageBranch(roles, 'schedule.read', id))
              .map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="m1-field">
          Status
          <select value={active} onChange={(event) => setActive(event.target.value)}>
            <option value="">Any status</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
      </div>
      {branches.isError && <LoadError error={branches.error} />}
      {doctors.isPending && <Notice>Loading doctors…</Notice>}
      {doctors.isError && !doctors.isFetchNextPageError && <LoadError error={doctors.error} />}
      {doctors.data && (!doctors.isError || doctors.isFetchNextPageError) && (
        <>
          {items.length === 0 ? (
            <p className="m1-empty">No matching doctors.</p>
          ) : (
            <div className="m1-table-region">
              <table className="m1-table" aria-label="Doctors">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Specialty</th>
                    <th scope="col">Status</th>
                    <th scope="col">Default slot length</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((doctor) => (
                    <tr key={doctor.id}>
                      <th scope="row">
                        <Link href={`${clinic}/doctors/${encodeURIComponent(doctor.id)}`}>
                          {doctor.displayName}
                        </Link>
                      </th>
                      <td>{doctor.specialty ?? '—'}</td>
                      <td>{doctor.isActive ? 'Active' : 'Inactive'}</td>
                      <td>{doctor.defaultSlotMinutes} minutes</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
  if (user.isPlatformAdmin || !hasPermission(roles, 'schedule.read')) return <PermissionDenied />;
  return <DoctorList key={membership.organizationId} />;
}
