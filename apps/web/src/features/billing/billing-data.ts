'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { clinicKey } from '@/features/m1/clinic-data';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

type Schemas = components['schemas'];
export type ServiceCode = Schemas['ServiceCodeDto'];
export type ServiceCodeInput = Schemas['ServiceCodeInputDto'];
export type ServiceCodePatch = Schemas['ServiceCodePatchDto'];
export type InvoiceSummary = Schemas['InvoiceSummaryDto'];
export type Invoice = Schemas['InvoiceDto'];
export type InvoiceInput = Schemas['InvoiceInputDto'];
export type InvoicePatch = Schemas['InvoicePatchDto'];
export type InvoiceItemInput = Schemas['InvoiceItemInputDto'];
export type ManualPayment = Schemas['ManualPaymentInputDto'];
export type PaymentResult = Schemas['PaymentResultDto'];
export type ClaimSummary = Schemas['ClaimSummaryDto'];
export type Claim = Schemas['ClaimDto'];
export type ClaimInput = Schemas['ClaimInputDto'];
export type ClaimDecision = Schemas['ClaimDecisionInputDto'];
export type PortalInvoice = Schemas['PortalInvoiceDto'];
export type InvoiceStatus = InvoiceSummary['status'];
export type ClaimStatus = ClaimSummary['status'];

export const orgParams = (orgId: string) => ({ path: { orgId } });
export const idParams = (orgId: string, id: string) => ({ path: { orgId, id } });

export const billingKey = (orgId: string) => [...clinicKey(orgId), 'billing'] as const;
export const serviceCodesKey = (orgId: string) => [...billingKey(orgId), 'service-codes'] as const;
export const invoicesKey = (orgId: string) => [...billingKey(orgId), 'invoices'] as const;
export const invoiceKey = (orgId: string, id: string) => [...invoicesKey(orgId), id] as const;
export const claimsKey = (orgId: string) => [...billingKey(orgId), 'claims'] as const;
export const portalInvoicesKey = ['portal', 'invoices'] as const;

export const invoiceStatusLabel: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  void: 'Void',
};

export const claimStatusLabel: Record<ClaimStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  in_review: 'In review',
  approved: 'Approved',
  partially_approved: 'Partially approved',
  rejected: 'Rejected',
  paid: 'Paid',
};

export const paymentMethodLabel: Record<ManualPayment['method'] | 'stripe' | 'insurance', string> =
  {
    cash: 'Cash',
    card_terminal: 'Card terminal',
    bank_transfer: 'Bank transfer or UPI',
    stripe: 'Online (Stripe)',
    insurance: 'Insurance',
  };

export function useServiceCodes(orgId: string, includeInactive = false, enabled = true) {
  return useQuery({
    queryKey: [...serviceCodesKey(orgId), includeInactive],
    enabled,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/service-codes', {
          params: {
            ...orgParams(orgId),
            query: includeInactive ? { includeInactive: 'true' } : undefined,
          },
          signal,
        }),
      ),
  });
}

export interface InvoiceFilters {
  status?: InvoiceStatus;
  unpaid?: boolean;
  limit?: number;
}

export function useInvoices(orgId: string, filters: InvoiceFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...invoicesKey(orgId), 'list', filters],
    enabled,
    gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/invoices', {
          params: {
            ...orgParams(orgId),
            query: {
              status: filters.status,
              unpaid: filters.unpaid ? 'true' : undefined,
              limit: filters.limit,
              cursor: pageParam,
            },
          },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useInvoice(orgId: string, id: string) {
  return useQuery({
    queryKey: invoiceKey(orgId, id),
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/invoices/{id}', {
          params: idParams(orgId, id),
          signal,
        }),
      ),
  });
}

export function useClaims(orgId: string, status?: ClaimStatus) {
  return useQuery({
    queryKey: [...claimsKey(orgId), 'list', status ?? 'all'],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/insurance-claims', {
          params: { ...orgParams(orgId), query: status ? { status } : undefined },
          signal,
        }),
      ),
  });
}

export function useClaim(orgId: string, id: string) {
  return useQuery({
    queryKey: [...claimsKey(orgId), id],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/insurance-claims/{id}', {
          params: idParams(orgId, id),
          signal,
        }),
      ),
  });
}

export function useRefreshBilling(orgId: string) {
  const cache = useQueryClient();
  return () => cache.invalidateQueries({ queryKey: billingKey(orgId) });
}

/** A fresh Idempotency-Key per checkout attempt (D60). Never stored in browser storage. */
export function newIdempotencyKey(): string {
  return crypto.getRandomValues(new Uint32Array(4)).join('-');
}
