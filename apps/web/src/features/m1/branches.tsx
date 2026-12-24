'use client';

import { canonicalTimeZone } from '@clinik/shared';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { apiClient } from '@/lib/api-client/client';
import { isForbiddenResponse, responseData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { clinicKey, clinicParams, useBranches } from './clinic-data';
import { canManageBranch, hasPermission } from './permissions';
import { useClinic } from './shell';
import {
  Confirm,
  Empty,
  FormDialog,
  Heading,
  ReadError,
  Timezone,
  Unavailable,
  textField,
} from './ui';

type Branch = components['schemas']['BranchDto'];
type Dialog = { kind: 'create' } | { kind: 'edit' | 'status'; branch: Branch };

export function Branches() {
  const { roles } = useClinic();
  return hasPermission(roles, 'branch.update') || hasPermission(roles, 'branch.manage') ? (
    <BranchList />
  ) : (
    <Unavailable />
  );
}

function BranchList() {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const branches = useBranches(orgId);
  const cache = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>();
  const close = () => setDialog(undefined);
  const refresh = () => cache.invalidateQueries({ queryKey: clinicKey(orgId) });
  const creating = dialog?.kind === 'create';
  const editing = dialog?.kind === 'edit' ? dialog.branch : undefined;
  const statusBranch = dialog?.kind === 'status' ? dialog.branch : undefined;
  const statusAction =
    statusBranch?.status === 'active' ? 'Deactivate branch' : 'Reactivate branch';

  if (isForbiddenResponse(branches.error)) return <Unavailable />;
  return (
    <>
      <Heading
        title="Branches"
        actions={
          canManageBranch(roles, 'branch.manage', null) && (
            <Button type="button" onClick={() => setDialog({ kind: 'create' })}>
              Create branch
            </Button>
          )
        }
      />
      {branches.isPending && <LoadingSkeleton label="Loading branches…" />}
      {branches.isError && <ReadError error={branches.error} />}
      {branches.data?.length === 0 && <Empty>This clinic has no branches.</Empty>}
      {branches.data && branches.data.length > 0 && (
        <Table stack aria-label="Branches">
          <thead>
            <TableRow>
              {['Code', 'Name', 'Time zone', 'Status', 'Actions'].map((label) => (
                <TableHead scope="col" key={label}>
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </thead>
          <tbody>
            {branches.data.map((branch) => (
              <TableRow key={branch.id}>
                <TableCell label="Code">{branch.code}</TableCell>
                <TableCell place="title" className="font-semibold">
                  {branch.name}
                </TableCell>
                <TableCell place="detail">{canonicalTimeZone(branch.timezone)}</TableCell>
                <TableCell place="value">
                  <Badge
                    className="capitalize"
                    tone={branch.status === 'active' ? 'positive' : 'neutral'}
                  >
                    {branch.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-2 stacked:pt-2 stacked:empty:hidden">
                    {canManageBranch(roles, 'branch.update', branch.id) && (
                      <Button
                        type="button"
                        tone="quiet"
                        onClick={() => setDialog({ kind: 'edit', branch })}
                      >
                        Edit
                      </Button>
                    )}
                    {canManageBranch(roles, 'branch.manage', branch.id) && (
                      <Button
                        type="button"
                        tone="quiet"
                        onClick={() => setDialog({ kind: 'status', branch })}
                      >
                        {branch.status === 'active' ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      )}
      {(creating || editing) && (
        <FormDialog
          title={creating ? 'Create branch' : 'Edit branch'}
          submit={creating ? 'Create branch' : 'Save changes'}
          onClose={close}
          action={async (data) => {
            const body = {
              name: textField(data, 'name'),
              code: textField(data, 'code'),
              timezone: textField(data, 'timezone'),
            };
            responseData(
              editing
                ? await apiClient.PATCH('/api/v1/orgs/{orgId}/branches/{id}', {
                    params: { path: { orgId, id: editing.id } },
                    body,
                  })
                : await apiClient.POST('/api/v1/orgs/{orgId}/branches', {
                    params: clinicParams(orgId),
                    body,
                  }),
            );
            await refresh();
          }}
        >
          <Label className="grid min-w-0 gap-1.5">
            Code
            <Input
              name="code"
              defaultValue={editing?.code}
              required
              pattern="[A-Z0-9\x2D]{2,16}"
              title="Use 2 to 16 uppercase letters, numbers or hyphens."
            />
          </Label>
          <Label className="grid min-w-0 gap-1.5">
            Name
            <Input name="name" defaultValue={editing?.name} required maxLength={200} />
          </Label>
          <Timezone initial={editing?.timezone} />
        </FormDialog>
      )}
      {statusBranch && (
        <Confirm
          title={statusAction}
          message={`${statusAction} for ${statusBranch.name}?`}
          submit={statusAction}
          onClose={close}
          action={async () => {
            responseData(
              await apiClient.PATCH('/api/v1/orgs/{orgId}/branches/{id}', {
                params: { path: { orgId, id: statusBranch.id } },
                body: { status: statusBranch.status === 'active' ? 'inactive' : 'active' },
              }),
            );
            await refresh();
          }}
        />
      )}
    </>
  );
}
