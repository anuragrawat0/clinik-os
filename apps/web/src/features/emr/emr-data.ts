'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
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

export function useClinicalTitle(mrn: string) {
  useEffect(() => {
    const previous = document.title;
    document.title = mrn;
    return () => {
      if (document.title === mrn) document.title = previous;
    };
  }, [mrn]);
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
