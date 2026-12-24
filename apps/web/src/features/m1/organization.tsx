'use client';

import { canonicalTimeZone } from '@clinik/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import {
  calendarToday,
  displayLongDay,
  useAppointmentBranches,
  useNow,
} from '@/features/appointments/appointment-data';
import { BranchPicker } from '@/features/appointments/appointment-ui';
import { AppointmentSummary } from '@/features/appointments/dashboard';
import { UnpaidInvoices } from '@/features/billing/invoices';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, isForbiddenResponse, responseData } from '@/lib/api-client/problems';
import { clinicKey, clinicParams, useMembers, useOrganization } from './clinic-data';
import { hasPermission } from './permissions';
import { meKey } from './session';
import { clinicPath, useClinic } from './shell';
import {
  FormDialog,
  Heading,
  LoadError,
  Notice,
  ReadError,
  Timezone,
  Unavailable,
  textField,
  useSingleFlightSubmit,
} from './ui';

export function Dashboard() {
  const { membership, roles, user } = useClinic();
  const orgId = membership.organizationId;
  // A platform administrator's memberships never open tenant data, so nothing is requested.
  const mayRead = !user.isPlatformAdmin && hasPermission(roles, 'appointment.read');
  const { branches, options } = useAppointmentBranches(orgId, roles, mayRead);
  const [selected, select] = useState<string>();
  const now = useNow(mayRead);
  const branch = options.find(({ id }) => id === selected) ?? options[0];
  const timezone = branch && canonicalTimeZone(branch.timezone);
  if (mayRead && isForbiddenResponse(branches.error)) return <Unavailable />;
  const invoices = !user.isPlatformAdmin && <UnpaidInvoices allBranches={options.length > 0} />;
  return (
    <>
      <Heading
        title={membership.organizationName}
        detail={
          timezone && (
            <p className="m-0 text-muted-foreground">
              {displayLongDay(calendarToday(timezone, now))}
            </p>
          )
        }
        actions={
          mayRead && (
            <div className="flex flex-wrap items-center gap-3">
              <BranchPicker options={options} value={branch?.id} onChange={select} />
              <Button asChild>
                <Link href={`${clinicPath(membership.organizationSlug)}/calendar`}>
                  Open calendar
                </Link>
              </Button>
            </div>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {branch && timezone ? (
          <AppointmentSummary orgId={orgId} branchId={branch.id} timezone={timezone} now={now}>
            {invoices}
          </AppointmentSummary>
        ) : (
          <>
            {mayRead && branches.isPending && <LoadingSkeleton label="Loading branches" />}
            {mayRead && branches.isError && <ReadError error={branches.error} />}
            {mayRead && branches.isSuccess && (
              <Card>
                <p className="m-0 text-muted-foreground">No active branches are available.</p>
              </Card>
            )}
            {invoices}
          </>
        )}
      </div>
    </>
  );
}

export function OrganizationSettings() {
  const { roles } = useClinic();
  return hasPermission(roles, 'org.update') ? <Settings /> : <Unavailable />;
}

function Settings() {
  const { membership, roles, user } = useClinic();
  const orgId = membership.organizationId;
  const cache = useQueryClient();
  const [transfer, setTransfer] = useState(false);
  const [transferred, setTransferred] = useState(false);
  const runSubmit = useSingleFlightSubmit();
  const canTransfer = hasPermission(roles, 'org.ownership.transfer');
  const members = useMembers(orgId, canTransfer);
  const org = useOrganization(orgId);
  const save = useMutation({
    mutationFn: async (data: FormData) =>
      responseData(
        await apiClient.PATCH('/api/v1/orgs/{orgId}', {
          params: clinicParams(orgId),
          body: { name: textField(data, 'name'), defaultTimezone: textField(data, 'timezone') },
        }),
      ),
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({ queryKey: clinicKey(orgId) }),
        cache.invalidateQueries({ queryKey: meKey }),
      ]);
    },
  });
  const candidates = members.data?.filter(({ userId }) => userId !== user.id) ?? [];

  if (isForbiddenResponse(org.error) || (canTransfer && isForbiddenResponse(members.error))) {
    return <Unavailable />;
  }
  return (
    <>
      <Heading title="Settings" />
      {org.isPending && <LoadingSkeleton label="Loading settings…" />}
      {org.isError && <ReadError error={org.error} />}
      {org.data && (
        <Card className="mb-4 grid gap-4">
          <CardTitle>Clinic details</CardTitle>
          <form
            className="grid max-w-xl gap-4"
            key={org.data.updatedAt}
            onSubmit={(event) => {
              event.preventDefault();
              void runSubmit(() => save.mutateAsync(new FormData(event.currentTarget)));
            }}
          >
            <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
              <Label className="grid min-w-0 gap-1.5">
                Name
                <Input name="name" defaultValue={org.data.name} required maxLength={200} />
              </Label>
              <Timezone initial={org.data.defaultTimezone} />
            </fieldset>
            {save.isError && <LoadError error={save.error} />}
            {save.isSuccess && <Notice>Settings saved.</Notice>}
            <div>
              <Button type="submit" disabled={save.isPending}>
                Save settings
              </Button>
            </div>
          </form>
        </Card>
      )}
      {org.data && <RegistrationLink slug={membership.organizationSlug} />}
      {transferred && <Notice>Ownership transferred.</Notice>}
      {canTransfer && (
        <Card className="mb-4 grid gap-4">
          <CardTitle>Ownership</CardTitle>
          {members.isPending && <LoadingSkeleton label="Loading active members…" rows={1} />}
          {members.isError && <ReadError error={members.error} />}
          {members.isSuccess && !candidates.length && (
            <p className="text-muted-foreground">
              Invite another active member before transferring ownership.
            </p>
          )}
          <div>
            <Button
              type="button"
              tone="quiet"
              disabled={!candidates.length}
              onClick={() => setTransfer(true)}
            >
              Transfer ownership
            </Button>
          </div>
        </Card>
      )}
      {canTransfer && transfer && (
        <FormDialog
          title="Transfer ownership"
          submit="Confirm transfer"
          onClose={() => setTransfer(false)}
          action={async (data) => {
            const { response, error } = await apiClient.POST(
              '/api/v1/orgs/{orgId}/ownership-transfer',
              {
                params: clinicParams(orgId),
                body: {
                  newOwnerUserId: textField(data, 'member'),
                  currentPassword: String(data.get('password') ?? ''),
                },
              },
            );
            checkResponse(response, error);
            setTransfer(false);
            setTransferred(true);
            await Promise.all([
              cache.invalidateQueries({ queryKey: clinicKey(orgId) }),
              cache.invalidateQueries({ queryKey: meKey }),
            ]);
          }}
        >
          <p>The selected member will become the clinic owner.</p>
          <Label className="grid min-w-0 gap-1.5">
            New owner
            <Select aria-label="New owner" name="member" defaultValue="" required>
              <option value="" disabled>
                Choose an active member
              </option>
              {candidates.map(({ userId, fullName, email }) => (
                <option key={userId} value={userId}>
                  {fullName} ({email})
                </option>
              ))}
            </Select>
          </Label>
          <Label className="grid min-w-0 gap-1.5">
            Current password
            <Input name="password" type="password" autoComplete="current-password" required />
          </Label>
        </FormDialog>
      )}
    </>
  );
}

export function RegistrationLink({ slug }: { slug: string }) {
  const hydrated = useHydrated();
  const [notice, setNotice] = useState('');
  const url = hydrated
    ? new URL('/portal/' + encodeURIComponent(slug), window.location.origin).href
    : '';
  return (
    <Card className="mb-4 grid gap-4">
      <CardTitle>Patient registration link</CardTitle>
      {url && (
        <div className="flex flex-wrap items-center gap-5">
          <QRCodeSVG
            value={url}
            size={144}
            marginSize={4}
            title="Scan to register at this clinic"
            role="img"
          />
          <div className="grid min-w-0 flex-1 gap-3">
            <a
              className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4 wrap-anywhere"
              href={url}
            >
              {url}
            </a>
            <Button
              className="w-fit"
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setNotice('Link copied.');
                } catch {
                  setNotice('Select the link above and copy it manually.');
                }
              }}
            >
              Copy
            </Button>
            <span aria-live="polite">{notice}</span>
          </div>
        </div>
      )}
    </Card>
  );
}
