'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { usePermission } from '@/context/PermissionContext';
import PageGuard from '@/components/ui/PageGuard';
import RoundList from '@/modules/rounds/RoundList';
import BookingList from '@/modules/bookings/BookingList';
import VoyageVesselList from '@/modules/voyages/VoyageVesselList';
import VoyageVesselDetail from '@/modules/voyages/VoyageVesselDetail';

const VIEWS = [
  { key: 'rounds',   label: 'Rounds',   module: 'rounds' },
  { key: 'bookings', label: 'Bookings', module: 'bookings' },
  { key: 'voyages',  label: 'Voyages',  module: 'voyages' },
];

/**
 * Analytics -> History: completed, cancelled and closed work. The Operations screens with lifecycle="history"
 * (view, search, filters, export only). ?view= picks the screen; the dropdown lists only the views you may read.
 */
export default function HistoryView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can, isHidden } = usePermission();

  const allowed = VIEWS.filter((v) => !isHidden(v.module) && can(v.module, 'read'));
  const view = allowed.find((v) => v.key === searchParams.get('view')) || allowed[0];
  const vesselId = searchParams.get('vessel') || '';
  const roundPage = Math.max(1, Number(searchParams.get('rpage')) || 1);

  const content = () => {
    if (view.key === 'rounds') return <RoundList lifecycle="history" />;
    if (view.key === 'bookings') return <BookingList lifecycle="history" />;
    return vesselId ? (
      <VoyageVesselDetail
        key={vesselId}
        vesselId={vesselId}
        lifecycle="history"
        page={roundPage}
        onPageChange={(p) => router.push(`/history?view=voyages&vessel=${vesselId}&rpage=${p}`)}
      />
    ) : <VoyageVesselList lifecycle="history" />;
  };

  return (
    // With no readable view the guard shows "Access Denied"; it also covers the time before permissions load.
    <PageGuard module={view?.module || 'rounds'}>
      {view && (
        <div className="min-w-0 w-full">
          <label className="flex items-center gap-2 mb-4 text-[13px] font-semibold text-gray-600">
            History view
            <select
              value={view.key}
              onChange={(e) => router.push(`/history?view=${e.target.value}`)}
              className="text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-700 focus:outline-none focus:border-teal-500 cursor-pointer"
            >
              {allowed.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
            </select>
          </label>
          <div key={view.key}>{content()}</div>
        </div>
      )}
    </PageGuard>
  );
}
