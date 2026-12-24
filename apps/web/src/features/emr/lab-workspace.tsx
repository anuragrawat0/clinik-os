'use client';

import { labTests } from '@clinik/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { BackLink, Heading, LoadError, ReadError, Unavailable } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { clinicalParams, clinicalTime, emrKey, encounterPath } from './emr-data';
import { TestResults } from './lab-results';

const labels: Record<string, string> = {
  ordered: 'Ordered',
  specimen_collected: 'Specimen collected',
  pending: 'Pending',
  resulted: 'Resulted',
  cancelled: 'Cancelled',
};
const orderTone = (status: string) =>
  status === 'ordered' ? 'info' : status === 'resulted' ? 'positive' : 'neutral';
type Order = components['schemas']['LabOrderDto'];

function LabOrderForm({
  orgId,
  id,
  reload,
}: {
  orgId: string;
  id: string;
  reload: () => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [priority, setPriority] = useState<'routine' | 'urgent'>('routine');
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const save = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST(`${encounterPath}/lab-orders`, {
          params: clinicalParams(orgId, id),
          body: {
            priority,
            tests: labTests
              .filter(({ code }) => selected.includes(code))
              .map(({ code, name }) => ({ loincCode: code, testName: name })),
          },
        }),
      ),
    onSuccess: async () => {
      setSelected([]);
      setPriority('routine');
      await reload();
    },
  });

  return (
    <form
      method="post"
      autoComplete="off"
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (hydrated && selected.length) void run(() => save.mutateAsync());
      }}
    >
      <fieldset disabled={save.isPending} className="grid">
        <legend className="mb-1 font-semibold">Tests to order</legend>
        {labTests.map(({ code, name }) => (
          <label key={code} className="flex min-h-11 items-center gap-2.5">
            <Checkbox
              checked={selected.includes(code)}
              onChange={({ target }) =>
                setSelected((previous) =>
                  target.checked ? [...previous, code] : previous.filter((value) => value !== code),
                )
              }
            />{' '}
            {name}
          </label>
        ))}
      </fieldset>
      <FormField label="Priority">
        {(props) => (
          <Select
            {...props}
            value={priority}
            disabled={save.isPending}
            onChange={({ target }) => setPriority(target.value === 'urgent' ? 'urgent' : 'routine')}
          >
            <option value="routine">Routine</option>
            <option value="urgent">Urgent</option>
          </Select>
        )}
      </FormField>
      {save.isError && <LoadError error={save.error} />}
      <Button
        className="justify-self-start"
        tone="quiet"
        type="submit"
        disabled={!hydrated || !selected.length || save.isPending}
      >
        Order tests
      </Button>
    </form>
  );
}

function OrderDetails({
  order,
  orgId,
  id,
  writable,
  timezone,
  reload,
}: {
  order: Order;
  orgId: string;
  id: string;
  writable: boolean;
  timezone: string;
  reload: () => Promise<unknown>;
}) {
  const run = useSingleFlightSubmit();
  const change = useMutation({
    gcTime: 0,
    mutationFn: async (action: 'cancel' | 'collect') =>
      resourceData(
        await apiClient.POST(`${encounterPath}/lab-orders/{orderId}/${action}`, {
          params: { path: { orgId, id, orderId: order.id } },
        }),
      ),
    onSuccess: reload,
  });
  const canCancel =
    writable &&
    (order.status === 'ordered' || order.status === 'specimen_collected') &&
    order.tests.every((test) => test.status === 'pending');
  return (
    <li className="grid gap-3 rounded-lg bg-panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={orderTone(order.status)}>{labels[order.status]}</Badge>
        {order.priority === 'urgent' && <Badge tone="warning">Urgent</Badge>}
        <span className="text-muted-foreground">{clinicalTime(order.orderedAt, timezone)}</span>
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {writable && order.status === 'ordered' && (
          <Button
            type="button"
            tone="quiet"
            disabled={change.isPending}
            onClick={() => void run(() => change.mutateAsync('collect'))}
          >
            Mark specimen collected
          </Button>
        )}
        {canCancel && (
          <Button
            type="button"
            tone="quiet"
            disabled={change.isPending}
            onClick={() => void run(() => change.mutateAsync('cancel'))}
          >
            Cancel order
          </Button>
        )}
      </div>
      {order.clinicalNotes && <p>{order.clinicalNotes}</p>}
      {change.isError && <LoadError error={change.error} />}
      <ul className="grid gap-3">
        {order.tests.map((test) => (
          <li key={test.id} className="grid gap-2 border-t border-border pt-3">
            <strong>
              {test.testName} · {labels[test.status]}
            </strong>
            <TestResults
              orgId={orgId}
              id={id}
              orderId={order.id}
              testId={test.id}
              results={test.results}
              pending={test.status === 'pending'}
              writable={writable && order.status !== 'cancelled'}
              timezone={timezone}
              reload={reload}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}

export function LabWorkspace({
  orgId,
  id,
  open,
  writable,
  timezone,
}: {
  orgId: string;
  id: string;
  open: boolean;
  writable: boolean;
  timezone: string;
}) {
  const cache = useQueryClient();
  const orders = useQuery({
    queryKey: [...emrKey(orgId), id, 'labs'],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(`${encounterPath}/lab-orders`, {
          params: clinicalParams(orgId, id),
          signal,
        }),
      ),
  });
  const reload = async () => {
    await orders.refetch();
    await cache.invalidateQueries({ queryKey: [...emrKey(orgId), 'chart'] });
  };
  return (
    <Card className="grid gap-3" aria-label="Lab orders">
      <CardTitle>Lab orders</CardTitle>
      {orders.isPending && <LoadingSkeleton label="Loading lab orders" />}
      {orders.isError && <ReadError error={orders.error} />}
      {writable && open && orders.isSuccess && (
        <LabOrderForm orgId={orgId} id={id} reload={reload} />
      )}
      {orders.data?.length ? (
        <ul className="grid gap-3">
          {orders.data.map((order) => (
            <OrderDetails key={order.id} {...{ order, orgId, id, writable, timezone, reload }} />
          ))}
        </ul>
      ) : (
        orders.isSuccess && <p className="text-muted-foreground">No lab orders.</p>
      )}
    </Card>
  );
}

function StatusList({ orgId, id }: { orgId: string; id: string }) {
  const status = useQuery({
    queryKey: [...emrKey(orgId), 'lab-status', id],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/appointments/{id}/lab-status', {
          params: clinicalParams(orgId, id),
          signal,
        }),
      ),
  });
  if (status.isPending) return <LoadingSkeleton label="Loading lab status" />;
  if (status.isError) return <ReadError error={status.error} />;
  return status.data.length ? (
    <ul className="grid gap-3">
      {status.data.map((order) => (
        <li key={order.id} className="grid justify-items-start gap-2 rounded-lg bg-panel p-4">
          <Badge tone={orderTone(order.status)}>{labels[order.status]}</Badge>
          <ul className="grid gap-1">
            {order.tests.map((test) => (
              <li key={test.id}>{labels[test.status]}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-muted-foreground">No lab orders.</p>
  );
}

export function ReceptionLabStatus({ id }: { id: string }) {
  const { roles, user, membership } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'lab.order.read')) return <Unavailable />;
  return (
    <>
      <BackLink href={`${clinicPath(membership.organizationSlug)}/today`}>Today</BackLink>
      <Heading title="Lab status" />
      <Card>
        <StatusList orgId={membership.organizationId} id={id} />
      </Card>
    </>
  );
}

export function MyOpenVisits() {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const visits = useQuery({
    queryKey: [...emrKey(orgId), 'my-open-visits'],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/my-open-visits', {
          params: { path: { orgId } },
          signal,
        }),
      ),
  });
  return (
    <Card className="mb-4 grid gap-2" aria-label="My open visits">
      <CardTitle>My open visits</CardTitle>
      {visits.isPending && <LoadingSkeleton label="Loading open visits" />}
      {visits.isError && <ReadError error={visits.error} />}
      {visits.isSuccess && !visits.data.length && (
        <p className="m-0 text-muted-foreground">No open visits.</p>
      )}
      {!!visits.data?.length && (
        <ul className="m-0 list-none p-0">
          {visits.data.map((visit) => (
            <li
              key={visit.id}
              className="flex flex-wrap items-center justify-between gap-x-3 border-b border-border last:border-b-0"
            >
              <Link
                className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
                href={`${clinicPath(membership.organizationSlug)}/encounters/${visit.id}`}
              >
                {visit.mrn} · {clinicalTime(visit.startedAt, visit.timezone)}
              </Link>
              {visit.unsigned && <Badge tone="warning">Unsigned note</Badge>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
