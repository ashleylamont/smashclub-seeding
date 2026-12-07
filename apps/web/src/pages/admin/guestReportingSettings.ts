import { useQuery } from '@tanstack/react-query';
import { trpc } from '../../lib/trpc';

export const guestReportingSettingsKey = (planId: string) => ['guestSettings', planId] as const;

export const guestReportingControlId = 'guest-score-reporting';

export function useGuestReportingSettings(planId: string, enabled = true) {
  return useQuery({
    queryKey: guestReportingSettingsKey(planId),
    queryFn: () => trpc.eventOps.guests.settings.query({ planId }),
    refetchInterval: 5000,
    enabled,
  });
}
