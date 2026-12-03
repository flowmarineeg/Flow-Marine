'use client';

import Badge from '@/components/ui/Badge';
import { getVoyageLabel } from '@/utils/voyageLabel';
import { estimateCells, estimateTotals, fmtTonnage } from '@/utils/estimateRow';

const fmtMoney = (n) => n != null ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—';

/**
 * Layer 1 (estimated / manual) bookings table. Columns follow the example Excel sheet (docs/booking):
 * Sr | Booking No | Vessel/Voy | Customer (the agent) | Status | Comm | Type | POL | POD | 20' | 40' | TEU | Tonnage,
 * with a totals line like the sheet's first row. Rows in, callbacks out: `selection` adds the checkbox column,
 * `onDelete` the Delete link; without them the table is read-only (View only), as on the Voyage page.
 * An Allocation shows a badge next to its number; an old row without a kind reads as Estimate.
 */
export default function ManualBookingsTable({ rows, onView, selection, onDelete }) {
  const headers = ['Sr', 'Booking No', 'Vessel/Voy', 'Customer', 'Status', 'Comm', 'Type', 'POL', 'POD', "20'", "40'", 'TEU', 'Tonnage (t)', 'Partner', 'Freight', 'Actions'];
  const num = new Set(["20'", "40'", 'TEU', 'Tonnage (t)', 'Freight']);
  const totals = estimateTotals(rows);
  const span = (selection ? 1 : 0) + 9; // up to and including POD
  // Scroll box (owner 2026-12-03): scrolls in x and y when the table is wider or taller than the screen; the header
  // row stays on top and the totals line at the bottom while scrolling.
  const foot = 'sticky bottom-0 z-10 bg-[#EAEEF3] border-t border-[#D5DCE5]';
  return (
    <div className="overflow-auto max-h-[70vh] min-w-0">
      <table className="w-full border-collapse" style={{ minWidth: 1180 }}>
        <thead className="sticky top-0 z-10">
          <tr className="table-header">
            {selection && (
              <th className="w-10 px-4 py-2.5">
                <input type="checkbox" checked={selection.selected.length === rows.length && rows.length > 0} onChange={selection.onToggleAll} className="w-3.5 h-3.5 cursor-pointer accent-teal-600" />
              </th>
            )}
            {headers.map(h => <th key={h} className={num.has(h) ? 'text-right' : ''}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((m, i) => {
            const c = estimateCells(m);
            return (
              <tr key={m._id} className="table-row">
                {selection && (
                  <td className="px-4">
                    <input type="checkbox" checked={selection.selected.includes(m._id)} onChange={() => selection.onToggle(m._id)} className="w-3.5 h-3.5 cursor-pointer accent-teal-600" />
                  </td>
                )}
                <td className="text-xs text-gray-400">{i + 1}</td>
                <td>
                  <button onClick={() => onView(m)} className="mono text-xs font-bold text-purple-600 hover:text-purple-800 transition whitespace-nowrap">
                    {m.bookingNumber}
                  </button>
                  {m.kind === 'Allocation' && <span className="ml-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ background: '#FFE8DC', color: '#8A2D08' }}>Allocation</span>}
                </td>
                <td><span className="mono text-xs font-semibold text-gray-600 whitespace-nowrap">{getVoyageLabel(m.voyageId)}</span></td>
                <td><span className="text-xs text-gray-700">{m.agentId?.agentName}</span></td>
                <td><Badge label={m.status} /></td>
                <td className="text-xs text-gray-600">{c.commodity || '—'}</td>
                <td className="text-xs text-gray-600 whitespace-nowrap" title={m.remarks || ''}>{c.type || '—'}</td>
                <td className="mono text-xs text-gray-600 whitespace-nowrap">{m.polId?.code || m.polId?.name || '—'}</td>
                <td className="mono text-xs text-gray-600 whitespace-nowrap">{m.podId?.code || m.podId?.name || '—'}</td>
                <td className="mono text-xs text-gray-600 text-right">{c.q20 || ''}</td>
                <td className="mono text-xs text-gray-600 text-right">{c.q40 || ''}</td>
                <td className="mono text-xs text-gray-700 text-right font-semibold">{c.teu.toLocaleString()}</td>
                <td className="mono text-xs text-gray-600 text-right">{fmtTonnage(c.tonnage)}</td>
                <td>{m.partnerId ? <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 whitespace-nowrap">{m.partnerId.code || m.partnerId.name}</span> : <span className="text-[11px] text-gray-300">—</span>}</td>
                <td className="text-right"><span className="mono text-xs font-semibold text-teal-700 whitespace-nowrap">{fmtMoney(m.totalFreight)}</span></td>
                <td>
                  <div className="flex items-center gap-2">
                    <button onClick={() => onView(m)} className="text-xs font-medium text-teal-600 hover:text-teal-800 transition whitespace-nowrap">View</button>
                    {onDelete && (
                      <button onClick={() => onDelete(m)} className="text-xs font-medium text-red-400 hover:text-red-600 transition">Delete</button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr className="table-header">
              <td colSpan={span} className={`${foot} text-xs font-bold text-gray-500 px-3 py-2`}>Total ({rows.length} rows on this page)</td>
              <td className={`${foot} mono text-xs font-bold text-right px-4 py-2`}>{totals.q20.toLocaleString()}</td>
              <td className={`${foot} mono text-xs font-bold text-right px-4 py-2`}>{totals.q40.toLocaleString()}</td>
              <td className={`${foot} mono text-xs font-bold text-right px-4 py-2`}>{totals.teu.toLocaleString()}</td>
              <td className={`${foot} mono text-xs font-bold text-right px-4 py-2`}>{fmtTonnage(totals.tonnage)}</td>
              <td colSpan={3} className={foot} />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
