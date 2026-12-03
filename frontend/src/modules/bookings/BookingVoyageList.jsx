'use client';

import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { bookingsService } from '@/services/bookings.service';
import Badge from '@/components/ui/Badge';
import Pagination from '@/components/ui/Pagination';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

const fmtMoney = (n) => (n != null ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—');
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const port = (code, name) => code || name || '—';

/**
 * Bookings page, second level (2026-12-03, owner: vessel -> its active voyages -> booking rows): the voyages of the opened
 * vessel. Operations: Scheduled / Departed / In Transit / Arrived voyages of its Planned / Active rounds; History: the
 * voyages that hold history rows. A row = the same totals as the vessel row (GET /bookings/vessel-voyages).
 * Mount with a `key` that changes with the section / vessel / filters so paging restarts at 1.
 */
export default function BookingVoyageList({ tab, vesselId, filters, lifecycle, onOpen }) {
  const [page, setPage] = useState(1);

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['booking-vessel-voyages', lifecycle || 'all', tab, vesselId, filters, page],
    queryFn: () => bookingsService.vesselVoyages({ tab, vesselId, ...filters, lifecycle, page, limit: 20 }).then((r) => r.data),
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
          <EmptyState
            title="No voyages to show for this vessel"
            message={lifecycle === 'history'
              ? 'This vessel has no history bookings in this section with these filters.'
              : 'This vessel has no Scheduled, Departed, In Transit or Arrived voyage with bookings of this kind. Finished work is under Analytics -> History.'}
          />
        ) : (
          <div className="overflow-x-auto" style={{ opacity: isFetching && isPlaceholderData ? 0.55 : 1, transition: 'opacity .15s' }}>
            <table className="w-full border-collapse" style={{ minWidth: 980 }}>
              <thead>
                <tr className="table-header">
                  {['Voyage', 'Direction', 'Route', 'Round', 'Status', 'ETD', 'ETA', 'Bookings', 'Total TEU', 'Total Freight', ''].map((h, i) => <th key={i}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.voyageId} className="table-row cursor-pointer" onClick={() => onOpen(r)}>
                    <td className="whitespace-nowrap">
                      <span className="mono text-xs font-semibold text-gray-800">{r.voyageNumber}</span>
                      {r.voyageName && <span className="text-xs text-gray-500"> — {r.voyageName}</span>}
                    </td>
                    <td><span className="text-xs text-gray-600">{r.direction || '—'}</span></td>
                    <td className="whitespace-nowrap"><span className="mono text-xs text-gray-700">{port(r.polCode, r.polName)} → {port(r.podCode, r.podName)}</span></td>
                    <td className="whitespace-nowrap">
                      <span className="mono text-xs text-gray-700">{r.roundNumber}</span>
                      {r.roundName && <span className="text-xs text-gray-400"> — {r.roundName}</span>}
                    </td>
                    <td><Badge label={r.voyageStatus} /></td>
                    <td className="whitespace-nowrap"><span className="text-xs text-gray-600">{fmtDate(r.etd)}</span></td>
                    <td className="whitespace-nowrap"><span className="text-xs text-gray-600">{fmtDate(r.eta)}</span></td>
                    <td><span className="mono text-xs text-gray-700">{r.bookings.toLocaleString()}</span></td>
                    <td><span className="mono text-xs text-gray-700">{r.totalTEU.toLocaleString()}</span></td>
                    <td><span className="mono text-xs font-semibold text-teal-700 whitespace-nowrap">{fmtMoney(r.totalFreight)}</span></td>
                    <td>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onOpen(r); }}
                        aria-label={`Open the bookings of voyage ${r.voyageNumber}`}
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
          <p className="text-xs text-gray-400">{pagination.total} voyage{pagination.total !== 1 ? 's' : ''}</p>
          <Pagination page={pagination.page} totalPages={pagination.totalPages} onPageChange={setPage} />
        </div>
      )}
    </>
  );
}
