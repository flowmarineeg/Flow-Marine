import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { voyagesService } from '@/services/voyages.service';

/** Operations / History page: one page of vessels (+ `pagination.summary` for the card row). */
export const useVoyageVessels = ({ page, search, lifecycle }) => useQuery({
  queryKey: ['voyage-vessels', lifecycle || 'current', page, search],
  queryFn:  () => voyagesService.vesselOverview({ page, limit: 20, search, lifecycle }).then(r => r.data),
  placeholderData: keepPreviousData, // keep the previous page on screen while the next one loads
});

/** The rounds and voyages of one vessel. History is paged by round (`pagination`). */
export const useVoyageVesselDetail = (vesselId, { lifecycle, page } = {}) => useQuery({
  queryKey: ['voyage-vessel', vesselId, lifecycle || 'current', page || 1],
  queryFn:  () => voyagesService.vesselOverviewDetail(vesselId, { lifecycle, page }).then(r => ({ ...r.data.data, pagination: r.data.pagination })),
  enabled:  !!vesselId,
});
