'use client';

import { canonicalTimeZone } from '@clinik/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api-client/client';
import { isForbiddenResponse, responseData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { clinicKey, clinicParams, useMembers } from './clinic-data';
import { hasPermission } from './permissions';
import { KeptRows } from './kept-rows';
import { useRowScope } from './row-scope';
import { useClinic } from './shell';
import { Empty, Heading, LoadMore, Unavailable, textField } from './ui';

type Filters = { actorId?: string; action?: string; from?: string; to?: string };
const asInstant = (value: string) => (value ? new Date(value).toISOString() : undefined);
export const auditTimestampOptions: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
};
const eventTime = new Intl.DateTimeFormat(undefined, auditTimestampOptions);
const eventTimeZone = canonicalTimeZone(eventTime.resolvedOptions().timeZone);

function actorDisplay({ actorType, actorLabel, actorName }: components['schemas']['AuditLogDto']) {
  if (actorType === 'system') return 'System';
  if (actorType === 'webhook') return 'Webhook';
  switch (actorLabel) {
    case 'Patient (self)':
      return actorLabel;
    case 'platform_admin':
      return 'Platform administrator';
    case 'member':
      return actorName ?? 'Clinic member';
    case 'former_member':
      return `${actorName ?? 'Clinic member'} (removed)`;
    default:
      return 'Unknown actor';
  }
}

export function AuditLog() {
  const { roles } = useClinic();
  return hasPermission(roles, 'audit.read') ? <Events /> : <Unavailable />;
}

function Events() {
  const orgId = useClinic().membership.organizationId;
  const [filters, setFilters] = useState<Filters>({});
  const members = useMembers(orgId);
  const scope = useRowScope();
  const audit = useInfiniteQuery({
    queryKey: [...clinicKey(orgId), 'audit', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      responseData(
        await apiClient.GET('/api/v1/orgs/{orgId}/audit-logs', {
          params: { ...clinicParams(orgId), query: { ...filters, cursor: pageParam } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = audit.data?.pages.flatMap(({ items }) => items) ?? [];
  if (isForbiddenResponse(audit.error) || isForbiddenResponse(members.error)) {
    return <Unavailable />;
  }
  return (
    <>
      <Heading title="Audit log" />
      <form
        className="mb-4 flex flex-wrap items-end gap-3 max-sm:[&>label]:w-full rounded-xl bg-card p-4 sm:p-[22px]"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setFilters({
            actorId: textField(data, 'actor') || undefined,
            action: textField(data, 'action') || undefined,
            from: asInstant(textField(data, 'from')),
            to: asInstant(textField(data, 'to')),
          });
        }}
        onReset={() => setFilters({})}
      >
        <Label className="grid min-w-0 gap-1.5">
          Actor ID
          <Input
            name="actor"
            list="audit-actors"
            pattern="[0-9a-fA-F]{8}\x2D[0-9a-fA-F]{4}\x2D[0-9a-fA-F]{4}\x2D[0-9a-fA-F]{4}\x2D[0-9a-fA-F]{12}"
          />
        </Label>
        <datalist id="audit-actors">
          {members.data?.map(({ userId, fullName }) => (
            <option key={userId} value={userId} label={fullName} />
          ))}
        </datalist>
        <Label className="grid min-w-0 gap-1.5">
          Action
          <Input name="action" maxLength={128} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          From
          <Input type="datetime-local" name="from" />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          To
          <Input type="datetime-local" name="to" />
        </Label>
        <Button type="submit">Apply filters</Button>
        <Button type="reset" tone="quiet">
          Clear
        </Button>
      </form>
      <KeptRows scope={scope} queries={[audit]} loading="Loading audit events…">
        {audit.data && (
          <>
            {audit.isSuccess && !items.length && (
              <Empty>No audit events match these filters.</Empty>
            )}
            {items.length > 0 && (
              <Table stack aria-label="Audit events">
                <thead>
                  <TableRow>
                    {['Time', 'Action', 'Actor', 'Resource', 'Outcome', 'Changed fields'].map(
                      (name) => (
                        <TableHead key={name} scope="col">
                          {name}
                        </TableHead>
                      ),
                    )}
                  </TableRow>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell place="detail">
                        <time dateTime={item.occurredAt}>
                          {eventTime
                            .formatToParts(new Date(item.occurredAt))
                            .map(({ type, value }) =>
                              type === 'timeZoneName' ? eventTimeZone : value,
                            )
                            .join('')}
                        </time>
                      </TableCell>
                      <TableCell place="title" className="font-semibold wrap-anywhere">
                        {item.action}
                      </TableCell>
                      <TableCell label="Actor">{actorDisplay(item)}</TableCell>
                      <TableCell label="Resource">
                        {item.resourceType}
                        {item.resourceId && (
                          <div className="text-muted-foreground wrap-anywhere">
                            {item.resourceId}
                          </div>
                        )}
                      </TableCell>
                      <TableCell place="value">
                        <Badge className="capitalize">{item.outcome}</Badge>
                      </TableCell>
                      <TableCell label="Changed fields" className="wrap-anywhere">
                        {item.changedFields?.join(', ') || '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            )}
            {audit.hasNextPage && (
              <LoadMore
                load={() => void audit.fetchNextPage()}
                busy={audit.isFetchingNextPage}
                error={audit.isFetchNextPageError ? audit.error : null}
              />
            )}
          </>
        )}
      </KeptRows>
    </>
  );
}
