import { useQuery } from '@tanstack/react-query';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { checkInKeys } from '@/api/keys/checkin';
import { fetchRecentStandardMeasurements } from '@/api/CheckIn/checkInService';

/**
 * The check-in measurements behind the weight shown on the modeled levels chart, read only while
 * weight is switched on. Kept under the check-in keys, so saving or clearing a weight refreshes it.
 */
export const useLevelsWeight = (
  startDate: string,
  endDate: string,
  enabled: boolean
) => {
  const { activeUserId } = useActiveUser();
  return useQuery({
    queryKey: [
      ...checkInKeys.recentStandard(startDate, endDate),
      'levelsWeight',
      activeUserId ?? null,
    ],
    queryFn: () => fetchRecentStandardMeasurements(startDate, endDate),
    enabled,
    staleTime: 5 * 60_000,
  });
};
