'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useVoyageVessels } from '@/hooks/useVoyageVessels';
import PageHeader from '@/components/ui/PageHeader';
import SearchBar from '@/components/ui/SearchBar';
import Pagination from '@/components/ui/Pagination';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import LoadBadge from '@/components/ui/LoadBadge';
import Badge from '@/components/ui/Badge';

const fmt = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : null;
const n = (v) => (v == null ? '—' : Number(v).toLocaleString());

function Card({ label, value, hint, tone }) {
  return (
    <div className="card px-4 py-3 min-w-[150px] flex-1" title={hint}>
      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="text-2xl font-bold mt-0.5" style={{ color: tone || 'var(--navy)' }}>{value ?? '—'}</p>
    </div>
  );
}

/**
 * Operations page (2026-12-07, owner): every vessel with an Active or Planned round, a card row on top, one row per vessel.
 * Row click opens the vessel page (/operations/<id>). lifecycle="history": the same layout for finished work (/history).
 * Numbers: counts from the rounds / voyages, TEU and % from the capacity engine, booking counts from the booking summary rules.
 */
export default function OperationsOverview({ lifecycle }) {
  const isHistory = lifecycle === 'history';
  const base = isHistory ? '/history' : '/operations';
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const { data, isLoading, isFetching, isPlaceholderData } = useVoyageVessels({ page, search, lifecycle });

  const rows = data?.data || [];
  const pagination = data?.pagination;
  const s = pagination?.summary || {};
  const open = (r) => router.push(`${base}/${r.vesselId}`);

  const headers = isHistory
    ? ['Vessel', 'Rounds', 'Voyages', 'Completed', 'Cancelled', 'Bookings estimated', 'Bookings final', '']
    : ['Vessel', 'Round', 'Voyages open / scheduled', 'Booked TEU', 'Vessel TEU', 'Peak load', 'Bookings estimated', 'Bookings final', ''];

  return (
    <div className="animate-fadeIn min-w-0 w-full">
      <PageHeader
        title={isHistory ? 'History' : 'Operations'}
        subtitle={isHistory
          ? 'Vessels with completed, cancelled or closed work — pick a vessel to see its history'
          : 'Vessels with an Active or Planned round — pick a vessel to work on its rounds, voyages, bookings and tracking'}
      />

      <div className="flex flex-wrap gap-3 mb-5">
        {isHistory ? (<>
          <Card label="Vessels" value={s.vessels} />
          <Card label="Rounds" value={s.rounds} />
          <Card label="Voyages" value={s.voyages} />
          <Card label="Completed" value={s.completed} />
          <Card label="Cancelled" value={s.cancelled} />
        </>) : (<>
          <Card label="Vessels active" value={s.vessels} hint="Vessels with an Active or Planned round" />
          <Card label="Active rounds" value={s.activeRounds} />
          <Card label="Planned rounds" value={s.plannedRounds} />
          <Card label="Open voyages" value={s.openVoyages} hint="Scheduled + Departed + In Transit + Arrived" />
          <Card label="Scheduled voyages" value={s.scheduledVoyages} />
          <Card label="Under way" value={s.underWayVoyages} hint="Departed + In Transit + Arrived" />
        </>)}
      </div>

      <div className="flex flex-wrap items-center gap-2.5 mb-4">
        <div className="flex-1 min-w-[200px]">
          <SearchBar value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search vessel name or code…" />
        </div>
      </div>

      <div className="card overflow-hidden min-w-0">
        {isLoading ? (
          <LoadingSpinner fullPage />
        ) : !rows.length ? (
          <EmptyState
            title={search ? 'No vessels match your search' : isHistory ? 'Nothing in history yet' : 'No vessels with an Active or Planned round'}
            message={search ? 'Try another name or code.' : isHistory ? 'A vessel appears here when one of its voyages is completed or cancelled, or its round is finished or closed.' : 'Create a round for a vessel (Master data → Vessels → its page, or the Rounds tab of a vessel) and it appears here.'}
          />
        ) : (
          <div className="overflow-x-auto" style={{ opacity: isFetching && isPlaceholderData ? 0.55 : 1, transition: 'opacity .15s' }}>
            <table className="w-full border-collapse" style={{ minWidth: isHistory ? 760 : 1080 }}>
              <thead>
                <tr className="table-header">{headers.map((h, i) => <th key={i}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.vesselId} className="table-row cursor-pointer" onClick={() => open(r)}>
                    <td>
                      <span className="text-sm font-semibold text-gray-800">{r.vesselName}</span>
                      <span className="ml-1.5 mono text-[10px] text-gray-400">{r.vesselCode}</span>
                    </td>
                    {isHistory ? (<>
                      {[r.rounds, r.voyages, r.completed, r.cancelled, r.estimatedBookings, r.finalBookings].map((v, i) => <td key={i}><span className="mono text-xs text-gray-700">{n(v)}</span></td>)}
                    </>) : (<>
                      <td title={r.rounds.map((x) => `${x.roundNumber}${x.roundName ? ` — ${x.roundName}` : ''} (${x.status})`).join('\n')}>
                        {r.primaryRound ? (<>
                          <span className="mono text-xs font-semibold text-gray-700">{r.primaryRound.roundNumber}</span>
                          {r.primaryRound.roundName && <span className="text-xs text-gray-400"> — {r.primaryRound.roundName}</span>}
                          <span className="ml-1.5 align-middle"><Badge label={r.primaryRound.status} /></span>
                          {r.extraRounds > 0 && <span className="ml-1.5 text-[11px] text-gray-400">+{r.extraRounds} more</span>}
                        </>) : '—'}
                      </td>
                      <td title={r.nextVoyage ? `Next: ${r.nextVoyage.label}${fmt(r.nextVoyage.etd) ? ` · ETD ${fmt(r.nextVoyage.etd)}` : ''}` : 'No open voyage yet'}>
                        <span className="mono text-xs font-bold text-teal-600">{r.openVoyages}</span>
                        <span className="mono text-xs text-gray-400"> / {r.scheduledVoyages}</span>
                      </td>
                      <td><span className="mono text-xs text-gray-700">{n(r.bookedTEU)}</span></td>
                      <td><span className="mono text-xs text-gray-700">{n(r.capacity)}</span></td>
                      <td><LoadBadge pct={r.peakUtilisationPct} /></td>
                      <td><span className="mono text-xs text-gray-700">{n(r.estimatedBookings)}</span></td>
                      <td><span className="mono text-xs text-gray-700">{n(r.finalBookings)}</span></td>
                    </>)}
                    <td>
                      <button type="button" onClick={(e) => { e.stopPropagation(); open(r); }} aria-label={`Open ${r.vesselName}`}
                        className="text-xs font-medium text-teal-600 hover:text-teal-800 transition whitespace-nowrap">Open →</button>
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
    </div>
  );
}
