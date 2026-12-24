'use client';

import { useMutation } from '@tanstack/react-query';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';

export function PortalInvitation({
  orgId,
  patientId,
  email,
}: {
  orgId: string;
  patientId: string;
  email: string | null;
}) {
  const hydrated = useHydrated();
  const run = useSingleFlightSubmit();
  const invite = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/portal-invitations', {
          params: { path: { orgId } },
          body: { patientId },
        }),
      ),
  });
  const revoke = useMutation({
    gcTime: 0,
    mutationFn: async (id: string) => {
      const { response, error } = await apiClient.DELETE(
        '/api/v1/orgs/{orgId}/portal-invitations/{id}',
        {
          params: { path: { orgId, id } },
        },
      );
      checkResponse(response, error);
    },
    onSuccess: () => invite.reset(),
  });
  const invitation = invite.data;
  if (!email)
    return (
      <p className="mb-4 rounded-xl bg-card p-4 text-muted-foreground sm:px-[22px]">
        Add an email address to invite this patient to the portal.
      </p>
    );
  return (
    <div className="mb-4 grid justify-items-start gap-2 rounded-xl bg-card p-4 sm:px-[22px]">
      {invitation ? (
        <>
          <p role="status">
            {invitation.emailDelivery === 'sent'
              ? 'Portal invitation sent.'
              : 'The invitation email could not be sent. Revoke the invitation to try again.'}
          </p>
          <Button
            type="button"
            tone="quiet"
            disabled={!hydrated || revoke.isPending}
            onClick={() => void run(() => revoke.mutateAsync(invitation.id))}
          >
            Revoke portal invitation
          </Button>
        </>
      ) : (
        <Button
          type="button"
          tone="quiet"
          disabled={!hydrated || invite.isPending}
          onClick={() => void run(() => invite.mutateAsync())}
        >
          Invite to portal
        </Button>
      )}
      {invite.isError && <LoadError error={invite.error} />}
      {revoke.isError && <LoadError error={revoke.error} />}
    </div>
  );
}
