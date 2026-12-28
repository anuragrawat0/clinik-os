'use client';

import { MAX_UNIT_PRICE_MINOR, minorToInput } from '@clinik/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { hasPermission } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { useClinic } from '@/features/m1/shell';
import { Dialog, Empty, Heading, LoadError, Unavailable, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import {
  isForbiddenResponse,
  problemFieldErrors,
  problemMessage,
  resourceData,
} from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  idParams,
  orgParams,
  serviceCodesKey,
  useServiceCodes,
  type ServiceCode,
  type ServiceCodeInput,
} from './billing-data';
import { AmountField, Money, readAmount } from './billing-ui';

const categories = ['consultation', 'procedure', 'lab', 'other'] as const;
const codePattern = /^[A-Za-z0-9._-]{1,32}$/;

function ServiceCodeForm({
  orgId,
  code,
  onClose,
}: {
  orgId: string;
  code?: ServiceCode;
  onClose: () => void;
}) {
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: ServiceCodeInput) =>
      resourceData(
        code
          ? await apiClient.PATCH('/api/v1/orgs/{orgId}/service-codes/{id}', {
              params: idParams(orgId, code.id),
              body: {
                name: body.name,
                description: body.description,
                category: body.category,
                unitPriceMinor: body.unitPriceMinor,
              },
            })
          : await apiClient.POST('/api/v1/orgs/{orgId}/service-codes', {
              params: orgParams(orgId),
              body,
            }),
      ),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: serviceCodesKey(orgId) });
      onClose();
    },
  });
  const serverErrors = problemFieldErrors(save.error);
  const fieldError = (name: string) => {
    const value = errors[name] ?? serverErrors[name];
    return value ? problemMessage({ code: value }) : undefined;
  };
  return (
    <Dialog title={code ? 'Edit service' : 'Add service'} onClose={onClose} busy={save.isPending}>
      <form
        className="grid gap-4"
        method="post"
        aria-label={code ? 'Edit service' : 'Add service'}
        aria-busy={save.isPending}
        autoComplete="off"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!hydrated || save.isPending) return;
          const data = new FormData(event.currentTarget);
          const next: Record<string, string> = {};
          const serviceCode = code?.code ?? textField(data, 'code');
          const name = textField(data, 'name');
          const price = readAmount(data.get('price'), {
            allowZero: true,
            max: MAX_UNIT_PRICE_MINOR,
          });
          if (!codePattern.test(serviceCode)) next.code = 'INVALID_SERVICE_CODE';
          if (!name || name.length > 200) next.name = 'INVALID_NAME';
          if ('error' in price) next.unitPriceMinor = price.error;
          setErrors(next);
          // The form keeps every value on failure; nothing is cleared.
          if (Object.keys(next).length || 'error' in price) return;
          const category = categories.find((value) => value === data.get('category')) ?? null;
          void runSubmit(() =>
            save.mutateAsync({
              code: serviceCode,
              name,
              description: textField(data, 'description') || null,
              category,
              unitPriceMinor: price.minor,
            }),
          );
        }}
      >
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
          <FormField label="Code" error={fieldError('code')} hint="Letters, digits, . _ -">
            {(props) => (
              <Input
                {...props}
                name="code"
                maxLength={32}
                defaultValue={code?.code}
                readOnly={Boolean(code)}
                required
              />
            )}
          </FormField>
          <FormField label="Name" error={fieldError('name')}>
            {(props) => (
              <Input {...props} name="name" maxLength={200} defaultValue={code?.name} required />
            )}
          </FormField>
          <FormField label="Description" error={fieldError('description')}>
            {(props) => (
              <Input
                {...props}
                name="description"
                maxLength={1000}
                defaultValue={code?.description ?? ''}
              />
            )}
          </FormField>
          <FormField label="Category">
            {(props) => (
              <Select {...props} name="category" defaultValue={code?.category ?? ''}>
                <option value="">None</option>
                {categories.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <AmountField
            name="price"
            label="Unit price"
            error={errors.unitPriceMinor ?? serverErrors.unitPriceMinor}
            defaultValue={code ? minorToInput(code.unitPriceMinor) : undefined}
          />
        </fieldset>
        {save.isError && <LoadError error={save.error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={!hydrated || save.isPending}>
            {code ? 'Save service' : 'Add service'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ServiceCodes() {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const canManage = hasPermission(roles, 'service_code.manage');
  const [showInactive, setShowInactive] = useState(false);
  const [editor, setEditor] = useState<{ code?: ServiceCode }>();
  const cache = useQueryClient();
  const runSubmit = useSingleFlightSubmit();
  const codes = useServiceCodes(orgId, showInactive && canManage);
  const scope = useRowScope();
  const toggle = useMutation({
    gcTime: 0,
    mutationFn: async (code: ServiceCode) =>
      resourceData(
        await apiClient.PATCH('/api/v1/orgs/{orgId}/service-codes/{id}', {
          params: idParams(orgId, code.id),
          body: { isActive: !code.isActive },
        }),
      ),
    onSuccess: () => cache.invalidateQueries({ queryKey: serviceCodesKey(orgId) }),
  });
  if (!hasPermission(roles, 'service_code.read') || isForbiddenResponse(codes.error))
    return <Unavailable />;
  return (
    <>
      <Heading
        title="Services"
        actions={
          canManage && (
            <Button type="button" onClick={() => setEditor({})}>
              Add service
            </Button>
          )
        }
      />
      {canManage && (
        <label className="mb-1 flex min-h-11 w-fit items-center gap-2.5 md:px-2">
          <Checkbox
            checked={showInactive}
            onChange={(event) => setShowInactive(event.currentTarget.checked)}
          />
          Show inactive services
        </label>
      )}
      {toggle.isError && <LoadError error={toggle.error} />}
      <KeptRows scope={scope} queries={[codes]} loading="Loading services">
        {codes.data &&
          (codes.data.length === 0 ? (
            <Empty>No services yet.</Empty>
          ) : (
            <Table stack aria-label="Services">
              <thead>
                <TableRow>
                  <TableHead scope="col">Code</TableHead>
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Category</TableHead>
                  <TableHead scope="col" className="pr-8 text-right">
                    Unit price
                  </TableHead>
                  <TableHead scope="col">Status</TableHead>
                  {canManage && <TableHead scope="col">Actions</TableHead>}
                </TableRow>
              </thead>
              <tbody>
                {codes.data.map((code) => (
                  <TableRow key={code.id}>
                    <TableHead scope="row" place="title">
                      {code.code}
                    </TableHead>
                    <TableCell place="detail">{code.name}</TableCell>
                    <TableCell label="Category">{code.category ?? '—'}</TableCell>
                    <TableCell place="value" className="pr-8 text-right font-semibold">
                      <Money minor={code.unitPriceMinor} />
                    </TableCell>
                    <TableCell place="status">
                      <Badge tone={code.isActive ? 'positive' : 'neutral'}>
                        {code.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    {canManage && (
                      <TableCell>
                        <div className="flex flex-wrap gap-2 stacked:pt-2">
                          <Button
                            type="button"
                            tone="quiet"
                            size="sm"
                            onClick={() => setEditor({ code })}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            tone="quiet"
                            size="sm"
                            disabled={toggle.isPending}
                            onClick={() => void runSubmit(() => toggle.mutateAsync(code))}
                          >
                            {code.isActive ? 'Deactivate' : 'Reactivate'}
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </tbody>
            </Table>
          ))}
      </KeptRows>
      {editor && (
        <ServiceCodeForm orgId={orgId} code={editor.code} onClose={() => setEditor(undefined)} />
      )}
    </>
  );
}
