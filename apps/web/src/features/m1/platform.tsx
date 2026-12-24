'use client';

import { canonicalTimeZone } from '@clinik/shared';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { rowLink, Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api-client/client';
import { isForbiddenResponse, responseData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import {
  BackLink,
  Confirm,
  Empty,
  FormDialog,
  Heading,
  LoadMore,
  Notice,
  ReadError,
  Timezone,
  Unavailable,
  textField,
} from './ui';

const organizationsKey = ['platform', 'organizations'] as const;
const adminPath = '/admin/organizations';
type OrganizationStatus = components['schemas']['OrganizationDto']['status'];

function OrganizationStatusBadge({ status }: { status: OrganizationStatus }) {
  const suspended = status === 'suspended';
  return (
    <Badge tone={suspended ? 'negative' : 'positive'}>{suspended ? 'Suspended' : 'Active'}</Badge>
  );
}
type Provisioned = components['schemas']['ProvisionedOrganizationDto'];

function OwnerFields({ optional = false }: { optional?: boolean }) {
  const [email, setEmail] = useState('');
  return (
    <>
      <Label className="grid min-w-0 gap-1.5">
        Owner email{optional ? ' (optional)' : ''}
        <Input
          type="email"
          name="ownerEmail"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          maxLength={254}
          required={!optional}
        />
      </Label>
      <Label className="grid min-w-0 gap-1.5">
        Owner full name (optional)
        <Input name="ownerName" maxLength={200} disabled={!email.trim()} />
      </Label>
    </>
  );
}

export function PlatformOrganizations() {
  const cache = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Provisioned>();
  const list = useInfiniteQuery({
    queryKey: organizationsKey,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      responseData(
        await apiClient.GET('/api/v1/admin/organizations', {
          params: { query: { cursor: pageParam } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const organizations = list.data?.pages.flatMap(({ items }) => items) ?? [];

  if (isForbiddenResponse(list.error)) return <Unavailable />;
  return (
    <>
      <Heading
        title="Organizations"
        detail={<p className="text-muted-foreground">Clinics using Clinik OS</p>}
        actions={
          <Button type="button" onClick={() => setCreating(true)}>
            Create organization
          </Button>
        }
      />
      {created && (
        <Notice alert={created.ownerInvitation?.emailDelivery === 'failed'}>
          <Link className={rowLink} href={`${adminPath}/${created.id}`}>
            {created.name}
          </Link>{' '}
          was created.
          {created.ownerInvitation?.emailDelivery === 'failed' &&
            ' The owner invitation email could not be delivered. Open the organization to resend it.'}
        </Notice>
      )}
      {list.isPending && <LoadingSkeleton label="Loading organizations…" />}
      {list.isError && !list.data && <ReadError error={list.error} />}
      {list.isSuccess && organizations.length === 0 && (
        <Empty>No organizations have been created.</Empty>
      )}
      {organizations.length > 0 && (
        <Table aria-label="Organizations">
          <thead>
            <TableRow>
              <TableHead scope="col" className="w-[76%]">
                Name
              </TableHead>
              <TableHead scope="col">Status</TableHead>
            </TableRow>
          </thead>
          <tbody>
            {organizations.map((org) => (
              <TableRow key={org.id}>
                <TableCell>
                  <Link className={`${rowLink} text-base`} href={`${adminPath}/${org.id}`}>
                    {org.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <OrganizationStatusBadge status={org.status} />
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <LoadMore
          load={() => void list.fetchNextPage()}
          busy={list.isFetchingNextPage}
          error={list.isFetchNextPageError ? list.error : null}
        />
      )}
      {list.isSuccess && (
        <p className="mt-4 text-sm text-muted-foreground md:px-2">
          Platform administrators manage clinics only. Patient records aren’t visible here.
        </p>
      )}
      {creating && (
        <FormDialog
          title="Create organization"
          submit="Create organization"
          onClose={() => setCreating(false)}
          action={async (values) => {
            const ownerEmail = textField(values, 'ownerEmail');
            const ownerFullName = textField(values, 'ownerName');
            const result = responseData(
              await apiClient.POST('/api/v1/admin/organizations', {
                body: {
                  name: textField(values, 'name'),
                  slug: textField(values, 'slug'),
                  defaultTimezone: textField(values, 'timezone'),
                  ownerEmail: ownerEmail || undefined,
                  ownerFullName: ownerEmail && ownerFullName ? ownerFullName : undefined,
                },
              }),
            );
            setCreated(result);
            await cache.invalidateQueries({ queryKey: organizationsKey });
          }}
        >
          <Label className="grid min-w-0 gap-1.5">
            Name
            <Input name="name" required maxLength={200} />
          </Label>
          <Label className="grid min-w-0 gap-1.5">
            Slug
            <Input
              name="slug"
              required
              pattern="[a-z0-9][a-z0-9\x2D]{2,62}"
              title="Use 3 to 63 lowercase letters, numbers or hyphens."
            />
          </Label>
          <Timezone />
          <OwnerFields optional />
        </FormDialog>
      )}
    </>
  );
}

export function PlatformOrganization({ id }: { id: string }) {
  const cache = useQueryClient();
  const [dialog, setDialog] = useState<'edit' | 'status' | 'invite'>();
  const [delivery, setDelivery] = useState<'sent' | 'failed'>();
  const params = { path: { id } };
  const orgKey = [...organizationsKey, id] as const;
  const query = useQuery({
    queryKey: orgKey,
    queryFn: async ({ signal }) =>
      responseData(await apiClient.GET('/api/v1/admin/organizations/{id}', { params, signal })),
  });
  const close = () => setDialog(undefined);
  if (query.isPending) return <LoadingSkeleton label="Loading organization…" />;
  if (isForbiddenResponse(query.error)) return <Unavailable />;
  if (query.isError) return <ReadError error={query.error} />;
  const org = query.data;
  const suspended = org.status === 'suspended';
  const statusLabel = suspended ? 'Reactivate organization' : 'Suspend organization';

  return (
    <>
      <BackLink href={adminPath}>All organizations</BackLink>
      <Heading title={org.name} />
      <Card className="mb-4 grid gap-4" aria-label="Organization details">
        <dl className="m-0 grid gap-4 sm:grid-cols-3 [&_dd]:mt-1 [&_dd]:font-medium [&_dd]:wrap-anywhere [&_dt]:text-sm [&_dt]:text-subtle-foreground">
          <div>
            <dt>Slug</dt>
            <dd>{org.slug}</dd>
          </div>
          <div>
            <dt>Time zone</dt>
            <dd>{canonicalTimeZone(org.defaultTimezone)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <OrganizationStatusBadge status={org.status} />
            </dd>
          </div>
        </dl>
      </Card>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => setDialog('edit')}>
          Edit organization
        </Button>
        <Button type="button" tone="quiet" onClick={() => setDialog('status')}>
          {statusLabel}
        </Button>
        <Button type="button" tone="quiet" disabled={suspended} onClick={() => setDialog('invite')}>
          Send owner invitation
        </Button>
      </div>
      {delivery && (
        <Notice alert={delivery === 'failed'}>
          {delivery === 'failed'
            ? 'The owner invitation email could not be delivered. You can resend it.'
            : 'The owner invitation was sent.'}
        </Notice>
      )}
      {dialog === 'edit' && (
        <FormDialog
          title="Edit organization"
          submit="Save changes"
          onClose={close}
          action={async (values) => {
            responseData(
              await apiClient.PATCH('/api/v1/admin/organizations/{id}', {
                params,
                body: {
                  name: textField(values, 'name'),
                  defaultTimezone: textField(values, 'timezone'),
                },
              }),
            );
            await cache.invalidateQueries({ queryKey: organizationsKey });
          }}
        >
          <Label className="grid min-w-0 gap-1.5">
            Name
            <Input name="name" defaultValue={org.name} required maxLength={200} />
          </Label>
          <Timezone initial={org.defaultTimezone} />
        </FormDialog>
      )}
      {dialog === 'status' && (
        <Confirm
          title={statusLabel}
          submit={statusLabel}
          onClose={close}
          message={
            suspended
              ? 'Staff will regain access to this clinic.'
              : 'Staff will lose access to this clinic until it is reactivated.'
          }
          action={async () => {
            responseData(
              suspended
                ? await apiClient.POST('/api/v1/admin/organizations/{id}/reactivate', { params })
                : await apiClient.POST('/api/v1/admin/organizations/{id}/suspend', { params }),
            );
            await cache.invalidateQueries({ queryKey: organizationsKey });
          }}
        />
      )}
      {dialog === 'invite' && (
        <FormDialog
          title="Send owner invitation"
          submit="Send invitation"
          onClose={close}
          action={async (values) => {
            const result = responseData(
              await apiClient.POST('/api/v1/admin/organizations/{id}/owner-invitation', {
                params,
                body: {
                  email: textField(values, 'ownerEmail'),
                  fullName: textField(values, 'ownerName') || undefined,
                },
              }),
            );
            setDelivery(result.emailDelivery);
          }}
        >
          <OwnerFields />
        </FormDialog>
      )}
    </>
  );
}
