'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DeactivatePatientInput, MarkDuplicateInput } from '@clinik/shared';
import { clinicKey } from '@/features/m1/clinic-data';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

type Schemas = components['schemas'];
export type Patient = Schemas['PatientDto'];
export type DuplicateMatch = Schemas['DuplicateMatchDto'];
export type PatientCreate = Schemas['PatientCreateDto'];
export type Demographics = Omit<PatientCreate, 'acknowledgeDuplicates'>;
export type SearchFilters = Omit<Schemas['PatientSearchDto'], 'limit' | 'cursor'>;

const patientsPath = '/api/v1/orgs/{orgId}/patients';
const patientPath = '/api/v1/orgs/{orgId}/patients/{patientId}';
const patientKey = (orgId: string) => [...clinicKey(orgId), 'patients'] as const;
const searchKey = (orgId: string) => [...patientKey(orgId), 'search'] as const;
const duplicatesKey = (orgId: string) => [...patientKey(orgId), 'duplicates'] as const;
const detailKey = (orgId: string, patientId: string) =>
  [...patientKey(orgId), 'detail', patientId] as const;

export function patientParams(orgId: string, patientId: string) {
  return { path: { orgId, patientId } };
}

export function usePatientSearch(orgId: string, scope: string, filters: SearchFilters | null) {
  return useInfiniteQuery({
    queryKey: [...searchKey(orgId), scope],
    enabled: filters !== null,
    gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/patients/search', {
          params: { path: { orgId } },
          body: { ...filters, cursor: pageParam, limit: 50 },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function usePatient(orgId: string, patientId: string) {
  return useQuery({
    queryKey: detailKey(orgId, patientId),
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(patientPath, { params: patientParams(orgId, patientId), signal }),
      ),
  });
}

export function usePossibleDuplicates(orgId: string, patientId: string) {
  return useInfiniteQuery({
    queryKey: [...duplicatesKey(orgId), patientId],
    gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/patients/{patientId}/possible-duplicates', {
          params: { ...patientParams(orgId, patientId), query: { cursor: pageParam } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export async function registerPatient(orgId: string, body: PatientCreate) {
  const result = await apiClient.POST(patientsPath, { params: { path: { orgId } }, body });
  if (result.response.status === 409 && result.error?.code === 'POSSIBLE_DUPLICATE') {
    return { duplicate: result.error, body } as const;
  }
  return { patient: resourceData(result) } as const;
}

export type PatientAction =
  | { kind: 'edit'; body: Schemas['PatientPatchDto'] }
  | { kind: 'verify' }
  | { kind: 'markDuplicate'; body: MarkDuplicateInput }
  | { kind: 'deactivate'; body: DeactivatePatientInput }
  | { kind: 'reactivate' };

export async function updatePatient(orgId: string, patientId: string, action: PatientAction) {
  const params = patientParams(orgId, patientId);
  switch (action.kind) {
    case 'edit':
      return resourceData(await apiClient.PATCH(patientPath, { params, body: action.body }));
    case 'verify':
      return resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/patients/{patientId}/verify', { params }),
      );
    case 'markDuplicate':
      return resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/patients/{patientId}/mark-duplicate', {
          params,
          body: action.body,
        }),
      );
    case 'deactivate':
      return resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/patients/{patientId}/deactivate', {
          params,
          body: action.body,
        }),
      );
    case 'reactivate':
      return resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/patients/{patientId}/reactivate', { params }),
      );
  }
}

export function usePatientAction(orgId: string, patientId: string, onResolved?: () => void) {
  const cache = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (action: PatientAction) => updatePatient(orgId, patientId, action),
    onSuccess: async (patient) => {
      const key = detailKey(orgId, patientId);
      if (cache.getQueryData(key)) cache.setQueryData(key, patient);
      await Promise.all([
        cache.invalidateQueries({ queryKey: searchKey(orgId) }),
        cache.invalidateQueries({ queryKey: duplicatesKey(orgId) }),
      ]);
    },
    onError: async (error) => {
      if (!isProblem(error, 'PATIENT_STATE_CHANGED')) return;
      onResolved?.();
      await Promise.all([
        cache.invalidateQueries({ queryKey: detailKey(orgId, patientId) }),
        cache.invalidateQueries({ queryKey: searchKey(orgId) }),
      ]);
    },
  });
}

export function useCancellationPreview(orgId: string, patientId: string, enabled = true) {
  return useQuery({
    queryKey: [...detailKey(orgId, patientId), 'preview'],
    enabled,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(patientPath, {
          params: { ...patientParams(orgId, patientId), query: { previewCancellation: 'true' } },
          signal,
        }),
      ),
  });
}
