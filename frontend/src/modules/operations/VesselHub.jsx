'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { usePermission } from '@/context/PermissionContext';
import PageGuard from '@/components/ui/PageGuard';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RoundList from '@/modules/rounds/RoundList';
import VoyageVesselDetail from '@/modules/voyages/VoyageVesselDetail';
import BookingList from '@/modules/bookings/BookingList';
import VesselTracking from '@/modules/tracking/VesselTracking';
import { useVoyageVesselDetail } from '@/hooks/useVoyageVessels';

const TABS = [
  { key: 'rounds',   label: 'Rounds',   module: 'rounds' },
  { key: 'voyages',  label: 'Voyages',  module: 'voyages' },
  { key: 'bookings', label: 'Bookings', module: 'bookings' },
  { key: 'tracking', label: 'Tracking', module: 'tracking' },
];

/**
 * The vessel page (2026-12-07, owner): top-bar style tabs Rounds | Voyages | Bookings | Tracking for ONE vessel.
 * lifecycle="history" = /history/<vesselId>: the same tabs over finished work (view only). The tab lives in the URL (?view=),
 * so Back / refresh keep it; detail pages opened from a tab return to it through ?back=.
 */
export default function VesselHub({ vesselId, lifecycle }) {
  const isHistory = lifecycle === 'history';
  const base = `${isHistory ? '/history' : '/operations'}/${vesselId}`;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can, isHidden } = usePermission();

  const allowed = TABS.filter((t) => !isHidden(t.module) && can(t.module, 'read'));
  const view = allowed.find((t) => t.key === searchParams.get('view')) || allowed[0];

  // the vessel head comes from the same request as the Voyages tab (needs voyages read, not vessels read; React Query shares it)
  const q = useVoyageVesselDetail(vesselId, { lifecycle, page: 1 });
  const vessel = q.data?.vessel;

  const roundPage = Math.max(1, Number(searchParams.get('rpage')) || 1);

  const content = () => {
    if (view.key === 'rounds') return <RoundList lifecycle={lifecycle || 'current'} vesselId={vesselId} backTo={`${base}?view=rounds`} />;
    if (view.key === 'voyages') {
      return (
        <VoyageVesselDetail
          key={`${vesselId}|${roundPage}`}
          vesselId={vesselId}
          lifecycle={lifecycle}
          hub
          page={roundPage}
          backTo={`${base}?view=voyages${roundPage > 1 ? `&rpage=${roundPage}` : ''}`}
          onPageChange={(p) => router.push(`${base}?view=voyages&rpage=${p}`)}
        />
      );
    }
    if (view.key === 'bookings') return <BookingList lifecycle={lifecycle} fixedVesselId={vesselId} hubPath={base} />;
    return <VesselTracking vesselId={vesselId} lifecycle={lifecycle} />;
  };

  return (
    <PageGuard module={view?.module || 'rounds'}>
      <div className="min-w-0 w-full">
        {!q.isLoading && !q.isError && vessel && (<>
            {/* Top-bar tabs: the first thing under the nav bar, and sticky (full bleed over the page padding) */}
            <div className="sticky top-0 z-30 flex items-stretch h-11 shrink-0 border-b border-gray-200 overflow-x-auto -mx-3 sm:-mx-5 lg:-mx-6 px-3 sm:px-5 lg:px-6" style={{ background: 'var(--surface)', boxShadow: '0 1px 0 var(--surface)' }} role="tablist" data-flush-top>
              {allowed.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={view?.key === t.key}
                  onClick={() => router.push(`${base}?view=${t.key}`)}
                  className={`px-5 py-2.5 text-[13px] font-semibold border-b-2 transition whitespace-nowrap ${
                    view?.key === t.key ? 'border-teal-500 text-teal-600' : 'border-transparent text-gray-400 hover:text-gray-700'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
        </>)}
        <div className="flex flex-wrap items-center gap-2 mt-4 mb-3 text-[13px]">
          <button type="button" onClick={() => router.push(isHistory ? '/history' : '/operations')} className="font-semibold text-teal-600 hover:text-teal-800 transition">
            ← {isHistory ? 'History' : 'Operations'}
          </button>
        </div>

        {q.isLoading ? <LoadingSpinner fullPage /> : q.isError || !vessel ? (
          <EmptyState title="Vessel not found" message={q.error?.response?.data?.message || 'This vessel does not exist.'} />
        ) : (<>
          <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h1 className="page-title">{vessel.vesselName}{isHistory && <span className="ml-2 text-[13px] font-semibold text-gray-400">history</span>}</h1>
              <p className="page-subtitle">
                <span className="mono">{vessel.vesselCode}</span>
                {vessel.capacity != null && <> · {Number(vessel.capacity).toLocaleString()} TEU</>}
                {can('vessels', 'read') && !isHidden('vessels') && (
                  <> · <button type="button" onClick={() => router.push(`/vessels/${vesselId}`)} className="text-teal-600 hover:text-teal-800 font-semibold transition">Vessel details</button></>
                )}
              </p>
            </div>
          </div>

          {view && <div key={view.key} className="pt-4">{content()}</div>}
        </>)}
      </div>
    </PageGuard>
  );
}
