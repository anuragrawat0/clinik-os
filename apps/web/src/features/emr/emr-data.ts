'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { clinicKey } from '@/features/m1/clinic-data';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

type Schemas = components['schemas'];
export type Visit = Schemas['WorkspaceDto'];
export type Note = Schemas['SoapNoteDto'];
export type SoapFields = Schemas['SoapFieldsDto'];
export type Diagnosis = Schemas['DiagnosisDto'];
export type Allergy = Schemas['AllergyDto'];
export type Prescription = Schemas['PrescriptionDto'];
export type PrescriptionInput = Schemas['PrescriptionInputDto'];
export type Chart = Schemas['ChartDto'];

export const encounterPath = '/api/v1/orgs/{orgId}/encounters/{id}';
export const appointmentEncounterPath = '/api/v1/orgs/{orgId}/appointments/{id}/encounter';
export const patientPath = '/api/v1/orgs/{orgId}/patients/{id}';
const videoSessionPath = '/api/v1/orgs/{orgId}/video-sessions/{id}';
export const emrKey = (orgId: string) => [...clinicKey(orgId), 'emr'] as const;
export const clinicalParams = (orgId: string, id: string) => ({ path: { orgId, id } });

export function useVisit(orgId: string, id: string, fromAppointment: boolean) {
  return useQuery({
    queryKey: [...emrKey(orgId), fromAppointment ? 'appointment' : 'visit', id],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(fromAppointment ? appointmentEncounterPath : encounterPath, {
          params: clinicalParams(orgId, id),
          signal,
        }),
      ),
  });
}

export function clinicalTime(instant: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(instant));
}

export function useChart(orgId: string, id: string) {
  return useQuery({
    queryKey: [...emrKey(orgId), 'chart', id],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(`${patientPath}/chart`, {
          params: clinicalParams(orgId, id),
          signal,
        }),
      ),
  });
}

/** The chart is read through the patient, or in a call through the video session. */
export type ChartSource =
  { patientId: string; sessionId?: undefined } | { sessionId: string; patientId?: undefined };
type OlderPage<T> = { items: T[]; nextCursor: string | null };

/** The chart that older records continue. `revision` changes with every successful chart read. */
type ChartPosition = { firstCursor: string | null; revision: number };

/**
 * Reads older records only when asked, because every page is an audited clinical read. The key holds
 * the chart's own cursor and its revision: after every successful chart refresh the older pages are
 * gone and start again from that chart, so none is stale, skipped or repeated.
 */
function useOlderRecords<T>(
  orgId: string,
  { patientId, sessionId }: ChartSource,
  list: string,
  { firstCursor, revision }: ChartPosition,
  read: (cursor: string, signal: AbortSignal) => Promise<OlderPage<T>>,
) {
  const chartKey =
    sessionId === undefined
      ? [...emrKey(orgId), 'chart', patientId]
      : ['video-chart', orgId, sessionId];
  const query = useInfiniteQuery({
    queryKey: [...chartKey, list, firstCursor, revision],
    enabled: false,
    gcTime: 0,
    retry: false,
    initialPageParam: firstCursor ?? '',
    queryFn: ({ pageParam, signal }) => read(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return {
    items: query.data?.pages.flatMap((page) => page.items) ?? [],
    paged: !!firstCursor,
    hasMore: query.data ? query.hasNextPage : !!firstCursor,
    busy: query.isFetching,
    error: query.error,
    load: () => void query.fetchNextPage({ cancelRefetch: false }),
  };
}

export function useOlderLabs(orgId: string, source: ChartSource, position: ChartPosition) {
  return useOlderRecords(orgId, source, 'older-labs', position, async (cursor, signal) => {
    const query = { cursor };
    return resourceData(
      source.sessionId === undefined
        ? await apiClient.GET(`${patientPath}/chart/lab-results`, {
            params: { ...clinicalParams(orgId, source.patientId), query },
            signal,
          })
        : await apiClient.GET(`${videoSessionPath}/chart/lab-results`, {
            params: { ...clinicalParams(orgId, source.sessionId), query },
            signal,
          }),
    );
  });
}

export function useOlderVisits(orgId: string, source: ChartSource, position: ChartPosition) {
  return useOlderRecords(orgId, source, 'older-visits', position, async (cursor, signal) => {
    const query = { cursor };
    return resourceData(
      source.sessionId === undefined
        ? await apiClient.GET(`${patientPath}/chart/visits`, {
            params: { ...clinicalParams(orgId, source.patientId), query },
            signal,
          })
        : await apiClient.GET(`${videoSessionPath}/chart/visits`, {
            params: { ...clinicalParams(orgId, source.sessionId), query },
            signal,
          }),
    );
  });
}
