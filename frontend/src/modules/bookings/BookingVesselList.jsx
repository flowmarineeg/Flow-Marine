'use client';

import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { bookingsService } from '@/services/bookings.service';
import Badge from '@/components/ui/Badge';
import Pagination from '@/components/ui/Pagination';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

const fmtMoney = (n) => (n != null ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—');

const EMPTY = {
  estimated:   { title: 'No vessels with open rounds', message: 'A vessel appears here when it has a Planned or Active round with a Scheduled, Departed, In Transit or Arrived voyage.' },
  operational: { title: 'No vessels with open rounds', message: 'A vessel appears here when it has a Planned or Active round with a Scheduled, Departed, In Transit or Arrived voyage.' },
  discharged:  { title: 'No vessels with discharged bookings', message: 'Vessels appear here once a Discharge import matches their containers.' },
  remaining:   { title: 'No vessels with remaining bookings', message: 'Vessels appear here when a Discharge import did not find containers Final Loading expected.' },
};

const HISTORY_EMPTY = { title: 'No vessels in history', message: 'Vessels appear here when this section has bookings that are cancelled, or on completed or cancelled voyages and finished or closed rounds.' };

/**
 * Bookings page, first level of every section: one row per vessel (its rounds by name and status, bookings, total TEU,
 * total freight; owner 2026-12-03: the round / voyage counts were replaced by the Active and Planned rounds).
 * Estimated / Operational also list vessels with 0 bookings (so booking can start there); Discharged / Remaining only
 * vessels that have such bookings. Mount with a `key` that changes with the section / filters so paging restarts at 1.
 */
export default function BookingVesselList({ tab, filters, includeClosed, lifecycle, onOpen }) {
  const empty = lifecycle === 'history' ? HISTORY_EMPTY : EMPTY[tab];
  const [page, setPage] = useState(1);

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['booking-vessel-summary', lifecycle || 'all', tab, filters, includeClosed, page],
    queryFn: () => bookingsService.vesselSummary({ tab, ...filters, includeClosed: includeClosed ? 1 : 0, lifecycle, page, limit: 20 }).then((r) => r.data),
    placeholderData: keepPreviousData,
  });

  const rows = data?.data || [];
  const pagination = data?.pagination;

  return (
    <>
      <div className="card overflow-hidden min-w-0">
        {isLoading ? (
          <LoadingSpinner fullPage />
        ) : !rows.length ? (
          <EmptyState title={empty.title} message={empty.message} />
        ) : (
          <div className="overflow-x-auto" style={{ opacity: isFetching && isPlaceholderData ? 0.55 : 1, transition: 'opacity .15s' }}>
            <table className="w-full border-collapse" style={{ minWidth: 760 }}>
              <thead>
                <tr className="table-header">
                  {['Vessel', 'Rounds', 'Bookings', 'Total TEU', 'Total Freight', ''].map((h, i) => <th key={i}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.vesselId} className="table-row cursor-pointer" onClick={() => onOpen(r)}>
                    <td>
                      <span className="text-sm font-semibold text-gray-800">{r.vesselName}</span>
                      <span className="ml-1.5 mono text-[10px] text-gray-400">{r.vesselCode}</span>
                    </td>
                    <td>
                      <div className="flex flex-col gap-1">
                        {(r.roundList || []).map((x) => (
                          <div key={x.roundId} className="flex items-center gap-2 whitespace-nowrap">
                            <span className="mono text-xs font-semibold text-gray-700">{x.roundNumber}</span>
                            {x.roundName && <span className="text-xs text-gray-500">{x.roundName}</span>}
                            <Badge label={x.status} />
                          </div>
                        ))}
                      </div>
                    </td>
                    <td><span className="mono text-xs text-gray-700">{r.bookings.toLocaleString()}</span></td>
                    <td><span className="mono text-xs text-gray-700">{r.totalTEU.toLocaleString()}</span></td>
                    <td><span className="mono text-xs font-semibold text-teal-700 whitespace-nowrap">{fmtMoney(r.totalFreight)}</span></td>
                    <td>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onOpen(r); }}
                        aria-label={`Open the voyages of ${r.vesselName}`}
                        className="text-xs font-medium text-teal-600 hover:text-teal-800 transition whitespace-nowrap"
                      >
                        Open →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pagination?.total > 0 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-xs text-gray-400">{pagination.total} vessel{pagination.total !== 1 ? 's' : ''}</p>
          <Pagination page={pagination.page} totalPages={pagination.totalPages} onPageChange={setPage} />
        </div>
      )}
    </>
  );
}
