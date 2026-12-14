'use client';

import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

export type Visit = components['schemas']['VideoVisitDto'];
export type Message = components['schemas']['ChatMessageDto'];

const staff = '/api/v1/orgs/{orgId}/video-sessions/{id}';
const portal = '/api/v1/portal/clinics/{clinicId}/video-sessions/{id}';

export interface VideoTarget {
  orgId: string;
  id: string;
  patient: boolean;
}

export const portalPath = (clinicId: string, id: string) =>
  `/portal/${encodeURIComponent(clinicId)}/visits/${encodeURIComponent(id)}/join`;

export const staffParams = (orgId: string, id: string) => ({ path: { orgId, id } });
export const portalParams = (clinicId: string, id: string) => ({ path: { clinicId, id } });

export async function videoToken({ orgId, id, patient }: VideoTarget) {
  return resourceData(
    patient
      ? await apiClient.POST(`${portal}/token`, { params: portalParams(orgId, id) })
      : await apiClient.POST(`${staff}/token`, { params: staffParams(orgId, id) }),
  );
}

export async function videoMessages(
  { orgId, id, patient }: VideoTarget,
  after: string | null,
  signal: AbortSignal,
) {
  const query = after ? { after } : undefined;
  return resourceData(
    patient
      ? await apiClient.GET(`${portal}/messages`, {
          params: { ...portalParams(orgId, id), query },
          signal,
        })
      : await apiClient.GET(`${staff}/messages`, {
          params: { ...staffParams(orgId, id), query },
          signal,
        }),
  );
}

export async function sendMessage({ orgId, id, patient }: VideoTarget, body: string) {
  return resourceData(
    patient
      ? await apiClient.POST(`${portal}/messages`, {
          params: portalParams(orgId, id),
          body: { body },
        })
      : await apiClient.POST(`${staff}/messages`, {
          params: staffParams(orgId, id),
          body: { body },
        }),
  );
}
