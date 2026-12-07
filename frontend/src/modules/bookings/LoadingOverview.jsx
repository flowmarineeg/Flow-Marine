'use client';

import { useQuery } from '@tanstack/react-query';
import { bookingsService } from '@/services/bookings.service';

const n = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d }));

function Stat({ label, value, tone }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 min-w-[110px]">
      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="text-sm font-bold mt-0.5" style={{ color: tone || 'var(--navy)' }}>{value}</p>
    </div>
  );
}

/**
 * Overview above the operational rows (the loading list's Summary tab, 2026-12-07): bookings, units, TEU and weight of the
 * rows below (same filters, one server query), the audit-flag counts and a table per Line_Code. TEU = container size.
 */
export default function LoadingOverview({ params, enabled = true }) {
  const q = useQuery({
    queryKey: ['loading-overview', params],
    queryFn: () => bookingsService.loadingOverview(params).then((r) => r.data.data),
    enabled,
  });
  const d = q.data;
  if (!enabled || q.isLoading || !d || !d.totals.bookings) return null;
  const { totals, byLine, audit } = d;

  return (
    <div className="card px-4 py-3 mb-4">
      <div className="flex flex-wrap items-stretch gap-2">
        <Stat label="Bookings" value={n(totals.bookings)} />
        <Stat label="20' units" value={n(totals.units20)} />
        <Stat label="40' units" value={n(totals.units40)} />
        <Stat label="Total TEU" value={n(totals.teu)} />
        <Stat label="Weight (MT)" value={n(totals.weightMT, 2)} />
        <div className="flex flex-wrap items-stretch gap-2 ml-auto" title="Loading list audit flags (set at import)">
          <Stat label="Audit critical" value={n(audit.critical)} tone={audit.critical ? '#8E1C1C' : undefined} />
          <Stat label="Audit check" value={n(audit.check)} tone={audit.check ? '#7A4A06' : undefined} />
          <Stat label="Audit OK" value={n(audit.ok)} tone={audit.ok ? '#1F7A45' : undefined} />
        </div>
      </div>

      {byLine.length > 0 && !(byLine.length === 1 && byLine[0].lineCode === '—') && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-[12px]" style={{ minWidth: 520 }}>
            <thead>
              <tr className="table-header">
                {['Line code (operator)', "20' units", "40' units", 'Total units', 'TEU', 'Weight (MT)'].map((h) => <th key={h} className="!py-1.5 whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {byLine.map((l) => (
                <tr key={l.lineCode} className="table-row">
                  <td className="font-semibold text-gray-700">{l.lineCode}</td>
                  <td>{n(l.units20)}</td><td>{n(l.units40)}</td><td>{n(l.units)}</td><td className="font-semibold">{n(l.teu)}</td><td>{n(l.weightMT, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
