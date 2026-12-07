'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { bookingsService } from '@/services/bookings.service';
import { useBookingLookups } from '@/hooks/useBookingLookups';
import { showErrorToast } from '@/utils/errorToast';
import { getVoyageLabel } from '@/utils/voyageLabel';
import { fmtTonnage } from '@/utils/estimateRow';
import PageHeader from '@/components/ui/PageHeader';
import { exportService } from '@/services/export.service';
import { downloadFile } from '@/utils/exportHelper';

// Import of ESTIMATED bookings (Layer 1) from an Excel sheet in the layout of the example sheet (docs/booking):
// The AGENT is chosen on this screen (all rows belong to it); Customer (master data) | status | Comm | Type | POL | POD | 20' | 40' | Tonnage. The file is read in the browser as a
// plain matrix and sent as it is; the server finds the columns, matches customers / ports / the voyage and computes the TEU
// (20' = 1, 40' = 2; the sheet's own TEU column is ignored). Save re-reads the rows on the server (nothing is trusted).

const ROW = {
  valid:      { bg: 'bg-green-50',  badge: 'bg-green-100 text-green-700',   label: 'Valid' },
  unresolved: { bg: 'bg-orange-50', badge: 'bg-orange-100 text-orange-700', label: 'No Voyage' },
  ambiguous:  { bg: 'bg-orange-50', badge: 'bg-orange-100 text-orange-700', label: 'Confirm Voyage' },
  invalid:    { bg: 'bg-red-50',    badge: 'bg-red-100 text-red-600',       label: 'Invalid' },
};

// The fields of a parsed row that go back to the server on save / re-preview.
const SEND = ['sheetRow', 'sr', 'customer', 'status', 'commodity', 'type', 'pol', 'pod', 'qty20', 'qty40', 'tonnage', 'voyageOverrideId'];
const toSend = (r) => SEND.reduce((o, k) => ({ ...o, [k]: r[k] ?? '' }), {});

const readMatrix = (buffer) => {
  const wb = XLSX.read(buffer, { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
};

function Chip({ label, count, color }) {
  return <span className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-full ${color}`}>{count} {label}</span>;
}

export default function EstimateImport() {
  const router = useRouter();
  const sp = useSearchParams();
  const fileRef = useRef(null);
  const { rounds, agents, partners, isPartnerUser } = useBookingLookups();

  const [roundId, setRoundId] = useState(sp.get('round') || '');
  const [agentId, setAgentId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [fileName, setFileName] = useState('');
  const [matrix, setMatrix] = useState(null);
  const [data, setData] = useState(null); // { rows, summary } from the server
  const [confirmed, setConfirmed] = useState(false);

  const previewMutation = useMutation({
    mutationFn: (payload) => bookingsService.estimateImportPreview(payload),
    onSuccess: (res) => { setData(res.data.data); setConfirmed(false); },
    onError: (e) => { setData(null); showErrorToast(e); },
  });
  const saveMutation = useMutation({
    mutationFn: (payload) => bookingsService.estimateImportSave(payload),
    onSuccess: (res) => toast.success(res.data.message || 'Import complete'),
    onError: (e) => showErrorToast(e),
  });

  const runPreview = (over = {}) => {
    const body = { roundId, agentId, ...over };
    if (!body.roundId || !body.agentId) return;
    if (!body.rows && !matrix) return;
    previewMutation.mutate(body.rows ? body : { ...body, matrix });
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name); setData(null); saveMutation.reset();
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const m = readMatrix(ev.target.result);
        setMatrix(m);
        if (roundId && agentId) previewMutation.mutate({ roundId, agentId, matrix: m });
        else toast('Choose a round and an agent to preview the file');
      } catch { toast.error('Could not read the file'); }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  // Blank template in the example sheet's layout; with a round chosen its ports are in the drop-downs and file name
  const [downloading, setDownloading] = useState(false);
  const downloadTemplate = async () => {
    setDownloading(true);
    try {
      const res = await bookingsService.estimateImportTemplate(roundId || undefined);
      const round = rounds.find(r => r._id === roundId);
      downloadFile(res.data, `estimate-import-template${round ? `-${round.roundNumber}` : ''}.xlsx`);
    } catch (e) {
      const msg = await exportService.readBlobError(e);
      toast.error(msg || 'Failed to download the template');
    } finally { setDownloading(false); }
  };

  const pickVoyage = (idx, voyageId) => {
    const rows = data.rows.map((r, i) => toSend(i === idx ? { ...r, voyageOverrideId: voyageId } : r));
    runPreview({ rows });
  };

  const rows = data?.rows || [];
  const s = data?.summary;
  const counts = rows.reduce((c, r) => ({ ...c, [r._rowStatus]: (c[r._rowStatus] || 0) + 1 }), {});
  const saveable = counts.valid || 0;
  const result = saveMutation.data?.data?.data;

  const doSave = () => saveMutation.mutate({ roundId, agentId, rows: rows.map(toSend), ...(partnerId && !isPartnerUser ? { partnerId } : {}) });

  const sc = 'w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition cursor-pointer';
  const lc = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
  const th = 'px-2 py-2 text-left text-[11px] font-semibold text-gray-500 whitespace-nowrap bg-gray-50';
  const tf = 'sticky bottom-0 bg-gray-50 border-t border-gray-200';

  return (
    <div className="animate-fadeIn min-w-0 w-full">
      <div className="flex items-center gap-2 mb-5">
        <button onClick={() => router.push('/bookings')} className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-700 transition">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M15 19l-7-7 7-7" /></svg>
          Bookings
        </button>
        <span className="text-gray-200">/</span>
        <span className="text-sm font-medium text-gray-700">Import Estimated Bookings</span>
      </div>

      <PageHeader
        title="Import Estimated Bookings"
        subtitle="Choose the Round and the Agent, then upload the estimate sheet (Customer, status, Comm, Type, POL, POD, 20', 40', tonnage). Every row is assigned to the chosen agent; the Customer column is matched to the Agents/Customers master data; the voyage is found from each row's POL and POD; TEU is counted by the system (20' = 1, 40' = 2)."
      />

      <div className="card p-6 mb-5">
        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-4">Import Settings</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className={lc}>Round <span className="text-red-400">*</span></label>
            <DropSelect value={roundId} onChange={e => { setRoundId(e.target.value); setData(null); if (e.target.value && agentId && matrix) previewMutation.mutate({ roundId: e.target.value, agentId, matrix }); }} className={sc}>
              <option value="">Select round…</option>
              {rounds.map(r => <option key={r._id} value={r._id}>{r.roundNumber} — {r.roundName || '(unnamed)'}</option>)}
            </DropSelect>
          </div>
          <div>
            <label className={lc}>Agent <span className="text-red-400">*</span></label>
            <DropSelect value={agentId} onChange={e => { setAgentId(e.target.value); setData(null); if (e.target.value && roundId && matrix) previewMutation.mutate({ roundId, agentId: e.target.value, matrix }); }} className={sc}>
              <option value="">Select agent…</option>
              {agents.map(a => <option key={a._id} value={a._id}>{a.agentCode ? `${a.agentCode} — ` : ''}{a.agentName}</option>)}
            </DropSelect>
          </div>
          {!isPartnerUser && (
            <div>
              <label className={lc}>Partner</label>
              <DropSelect value={partnerId} onChange={e => setPartnerId(e.target.value)} className={sc}>
                <option value="">No partner</option>
                {partners.map(p => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
              </DropSelect>
            </div>
          )}
          <div>
            <label className={lc}>Excel File <span className="text-red-400">*</span></label>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
            <button type="button" onClick={() => fileRef.current?.click()}
              className="w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-600 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-700 transition text-left truncate">
              {fileName || 'Choose file…'}
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
          <button type="button" onClick={downloadTemplate} disabled={downloading} className="btn btn-secondary btn-md flex items-center gap-1.5 disabled:opacity-50">
            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" /></svg>
            {downloading ? 'Preparing…' : 'Download template'}
          </button>
          <span className="text-[12px] text-gray-400">
            Same layout as the estimate sheet, with a &quot;How to fill&quot; sheet and the lists of customers{roundId ? ' and of this round’s ports' : ' (choose a round first to also list its ports)'}. Grey columns are not read.
          </span>
        </div>
        {isPartnerUser && <p className="mt-3 text-[12px] text-gray-400">Your estimates are saved as Pending under your partner.</p>}
      </div>

      {previewMutation.isPending && <p className="text-sm text-gray-400 mb-4">Reading the file…</p>}

      {data && !result && (
        <div className="card p-0 mb-5">
          <div className="px-5 py-4 flex flex-wrap items-center gap-2 border-b border-gray-100">
            <Chip label="rows" count={s.rows} color="bg-gray-100 text-gray-700" />
            <Chip label="valid" count={s.valid} color="bg-green-100 text-green-700" />
            {s.invalid > 0 && <Chip label="invalid" count={s.invalid} color="bg-red-100 text-red-600" />}
            <span className="ml-auto text-[12px] text-gray-500">
              Valid rows: <b>{s.units20.toLocaleString()}</b> × 20&apos; · <b>{s.units40.toLocaleString()}</b> × 40&apos; · <b>{s.teu.toLocaleString()}</b> TEU · <b>{fmtTonnage(s.tonnage)}</b> t
            </span>
          </div>

          {(s.unknownCustomers || []).length > 0 && (
            <div className="px-5 py-3 bg-amber-50 border-b border-amber-100 text-[12px] text-amber-700">
              <b>{s.unknownCustomers.length} customer name(s) are not in the master data</b> — those rows are still saved (to the chosen agent) without a customer; the sheet name is kept in the remarks: {s.unknownCustomers.join(', ')}
            </div>
          )}
          {s.unknownPorts.length > 0 && (
            <div className="px-5 py-3 bg-red-50 border-b border-red-100 text-[12px] text-red-700">
              Ports not found: {s.unknownPorts.join(', ')}
            </div>
          )}

          <div className="overflow-auto max-h-[70vh] min-w-0">{/* scrolls in x and y; header and totals stay visible */}
            <table className="w-full border-collapse" style={{ minWidth: 1100 }}>
              <thead className="sticky top-0 z-10">
                <tr className="bg-gray-50">
                  {['Sr', 'Customer', 'Status', 'Comm', 'Type', 'POL', 'POD', "20'", "40'", 'TEU', 'Tonnage (t)', 'Voyage', 'Result'].map(h => (
                    <th key={h} className={`${th} ${["20'", "40'", 'TEU', 'Tonnage (t)'].includes(h) ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const st = ROW[r._rowStatus] || ROW.invalid;
                  const msgs = [...(r._errors || []), ...(r._warnings || [])];
                  return (
                    <tr key={i} className={`${st.bg} border-b border-white`}>
                      <td className="px-2 py-1.5 text-xs text-gray-400" title={`Sheet row ${r.sheetRow}`}>{r.sr || r.sheetRow}</td>
                      <td className="px-2 py-1.5 text-xs text-gray-800">
                        {r.customer}
                        {r._resolvedCustomer && r._resolvedCustomer.customerName !== r.customer && <div className="text-[10px] text-gray-400">→ {r._resolvedCustomer.customerName}</div>}
                      </td>
                      <td className="px-2 py-1.5 text-xs text-gray-600">{r._status}</td>
                      <td className="px-2 py-1.5 text-xs text-gray-600">{r.commodity}</td>
                      <td className="px-2 py-1.5 text-xs text-gray-600 whitespace-nowrap">{r.type}</td>
                      <td className="px-2 py-1.5 mono text-xs text-gray-700 whitespace-nowrap">{r._resolvedPol?.code || r.pol}</td>
                      <td className="px-2 py-1.5 mono text-xs text-gray-700 whitespace-nowrap">{r._resolvedPod?.code || r.pod}</td>
                      <td className="px-2 py-1.5 mono text-xs text-right">{r.qty20 || ''}</td>
                      <td className="px-2 py-1.5 mono text-xs text-right">{r.qty40 || ''}</td>
                      <td className="px-2 py-1.5 mono text-xs text-right font-semibold">{r._teu || ''}</td>
                      <td className="px-2 py-1.5 mono text-xs text-right">{r.tonnage ? fmtTonnage(Number(r.tonnage)) : ''}</td>
                      <td className="px-2 py-1.5 text-xs">
                        {r._rowStatus === 'ambiguous' ? (
                          <DropSelect value={r.voyageOverrideId || ''} onChange={e => pickVoyage(i, e.target.value)} className="text-[12px] border border-gray-200 rounded px-1.5 py-0.5 bg-white">
                            <option value="">Choose voyage…</option>
                            {(r._voyageCandidates || []).map(v => <option key={v._id} value={v._id}>{getVoyageLabel(v)}</option>)}
                          </DropSelect>
                        ) : r._resolvedVoyage ? <span className="mono text-gray-600">{getVoyageLabel(r._resolvedVoyage)}</span> : <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-2 py-1.5 text-xs">
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${st.badge}`}>{st.label}</span>
                        {msgs.map((m, k) => <div key={k} className={`text-[11px] mt-0.5 ${r._errors?.includes(m) ? 'text-red-600' : 'text-amber-600'}`}>{m}</div>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <td colSpan={7} className={`${tf} px-2 py-2 text-xs text-gray-500`}>Total (valid rows)</td>
                  <td className={`${tf} px-2 py-2 mono text-xs text-right`}>{s.units20.toLocaleString()}</td>
                  <td className={`${tf} px-2 py-2 mono text-xs text-right`}>{s.units40.toLocaleString()}</td>
                  <td className={`${tf} px-2 py-2 mono text-xs text-right`}>{s.teu.toLocaleString()}</td>
                  <td className={`${tf} px-2 py-2 mono text-xs text-right`}>{fmtTonnage(s.tonnage)}</td>
                  <td colSpan={2} className={tf} />
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="px-5 py-4 flex flex-wrap items-center gap-4 border-t border-gray-100">
            <label className="flex items-center gap-2 text-[13px] text-gray-600 cursor-pointer">
              <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="accent-teal-600" />
              I checked the preview. Rows that are not valid are skipped.
            </label>
            <button onClick={doSave} disabled={!confirmed || !saveable || saveMutation.isPending} className="btn btn-primary btn-md ml-auto disabled:opacity-50">
              {saveMutation.isPending ? 'Saving…' : `Create ${saveable} estimated booking${saveable === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="card p-6 mb-5">
          <p className="text-sm font-semibold text-green-700 mb-2">{result.createdCount} estimated bookings created · {result.totalTEU.toLocaleString()} TEU</p>
          {result.failed.length > 0 && (
            <div className="text-[12px] text-red-600 mb-3">
              {result.failed.length} row(s) skipped:
              <ul className="list-disc ml-5">{result.failed.map((f, i) => <li key={i}>Sheet row {f.sheetRow} — {f.customer}: {f.reason}</li>)}</ul>
            </div>
          )}
          <button onClick={() => router.push('/bookings')} className="btn btn-primary btn-md">Go to Bookings</button>
        </div>
      )}
    </div>
  );
}
