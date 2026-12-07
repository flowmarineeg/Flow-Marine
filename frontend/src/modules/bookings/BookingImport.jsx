'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState, useRef, useCallback } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { bookingsService } from '@/services/bookings.service';
import { useBookingLookups } from '@/hooks/useBookingLookups';
import { exportService } from '@/services/export.service';
import { downloadFile } from '@/utils/exportHelper';
import { showErrorToast } from '@/utils/errorToast';
import { getVoyageLabel } from '@/utils/voyageLabel';
import PageHeader from '@/components/ui/PageHeader';

// ─── Row status → visual style ───────────────────────────────────────────────
// Sprint 031: 'unresolved'/'ambiguous' are fixable-in-place (pick a Voyage
// below), distinct from 'invalid' (red, always skipped on save).
const ROW_STYLES = {
  valid:      { bg: 'bg-green-50',  badge: 'bg-green-100 text-green-700',   label: 'Valid' },
  new:        { bg: 'bg-green-50',  badge: 'bg-green-100 text-green-700',   label: 'New' },
  update:     { bg: 'bg-amber-50',  badge: 'bg-amber-100 text-amber-700',   label: 'Will Update' },
  unchanged:  { bg: 'bg-gray-50',   badge: 'bg-gray-100 text-gray-600',     label: 'Unchanged' }, // already Final Loading / invoiced: stays in the manifest
  unresolved: { bg: 'bg-orange-50', badge: 'bg-orange-100 text-orange-700', label: 'No Voyage' },
  ambiguous:  { bg: 'bg-orange-50', badge: 'bg-orange-100 text-orange-700', label: 'Confirm Voyage' },
  duplicate:  { bg: 'bg-red-50',    badge: 'bg-red-100 text-red-600',       label: 'Duplicate' },
  invalid:    { bg: 'bg-red-50',    badge: 'bg-red-100 text-red-600',       label: 'Invalid' },
  match:      { bg: 'bg-green-50',  badge: 'bg-green-100 text-green-700',   label: 'Match' }, // Sprint 045 — Discharge rows
};

// ─── Excel column header → internal field ────────────────────────────────────
// Sprint 026: aliases expanded; currency removed; dg/dangerous goods restored;
//             hazardous added as alias for dg; imdg code added; size/length added
const EXCEL_COLUMN_MAP = {
  'booking number': 'bookingNumber',
  'booking no': 'bookingNumber',
  'bk no': 'bookingNumber',
  'container number': 'containerNumber',
  'container no': 'containerNumber',
  'cntr no': 'containerNumber',
  'container type': 'containerType',
  'cntr type': 'containerType',
  'type': 'containerType',
  'container size': 'containerSize',
  'cntr size': 'containerSize',
  'size': 'containerSize',         // new alias
  'length': 'containerSize',       // new alias
  'pol': 'pol',
  'port of loading': 'pol',
  'pod': 'pod',
  'port of discharge': 'pod',
  'rate': 'rate',
  'freight rate': 'rate',
  // currency removed in Sprint 026
  'shipper': 'shipper',
  'consignee': 'consignee',
  'carrier name': 'carrierName',
  'carrier': 'carrierName',        // alias
  'commodity': 'commodity',
  'vgm': 'vgm',
  'verified gross mass': 'vgm',
  'hazardous': 'dg',               // new alias — Excel header maps to internal dg field
  'dg': 'dg',                      // restored (removed in Sprint 025, back in Sprint 026)
  'dangerous goods': 'dg',         // restored
  // dg % / dg percent removed in Sprint 026 — replaced by imdg code
  'imdg code': 'imdgCode',         // new
  'imdg': 'imdgCode',              // new alias
  'container status': 'containerStatus',
  'cntr status': 'containerStatus',
  // bare 'status' NOT mapped — conflicts with booking status field (except in a loading list, see parseExcel)
  // FLOW MARINE loading list (2026-12-07); headers are read with _ and [AUTO] removed
  'iso code': 'isoCode',
  'line code': 'lineCode',
  'box operator': 'boxOperator',
  'move type': 'moveType',
  'terminal status': 'terminalStatus',
  'vgm kg': 'vgm',
  'fpod': 'fpod',
  'dg imo un': 'imdgCode',
  'oog dim': 'oogDim',
  'pod agent details': 'podAgentDetails',
};
// Columns the system computes itself: never read from the file.
const IGNORED_HEADERS = new Set(['seq', 'teu', 'audit flag']);
const normHeader = (h) => String(h ?? '').replace(/\[auto\]/gi, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

// ─── Column guide / template — Sprint 042: the backend is now the single
// source of truth for BOTH the "Expected Excel Columns" reference card below
// AND the downloadable blank template (colored required/optional headers),
// via GET /bookings/import/template-columns and GET /bookings/import/template
// — no local hardcoded copy here anymore, so the two can never drift apart.
// Deliberately NOT copied from export.service.js#COLUMNS.bookings — that
// column set is for record export, not import (see bookingImport.service.js
// TEMPLATE_FIELDS comment for the full list of mismatches).

// ─── Parse Excel ─────────────────────────────────────────────────────────────
const parseExcel = (buffer) => {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  if (raw.length < 2) return [];
  // The header row is the first of the top rows that names the container column (a loading list has title rows above it).
  let hi = raw.slice(0, 15).findIndex((row) => row.some((c) => ['container number', 'container no', 'cntr no'].includes(normHeader(c))));
  if (hi < 0) hi = 0;
  const headers = raw[hi].map(normHeader);
  const loadingList = headers.includes('iso code') || headers.includes('line code');
  // Loading list: Vessel Name / Voyage No. sit in the rows above the header (label cell, then its value)
  const meta = {};
  raw.slice(0, hi).forEach((row) => row.forEach((c, i) => {
    const k = normHeader(c);
    if (k === 'vessel name' || k === 'voyage no' || k === 'voyage no.') {
      const v = row.slice(i + 1).find((x) => String(x ?? '').trim() && normHeader(x) !== 'vessel name' && !normHeader(x).startsWith('voyage no'));
      if (v !== undefined) meta[k.startsWith('vessel') ? 'vessel' : 'voyage'] = String(v).trim();
    }
  }));
  const rows = raw.slice(hi + 1).reduce((acc, rowArr) => {
    if (rowArr.every(c => c === '' || c == null)) return acc;
    const obj = {};
    headers.forEach((h, i) => {
      if (IGNORED_HEADERS.has(h)) return;
      const field = (loadingList && h === 'status') ? 'containerStatus' : EXCEL_COLUMN_MAP[h];
      if (field) obj[field] = String(rowArr[i] ?? '').trim();
    });
    // Loading list: DG_IMO_UN holds the UN / IMO class ('-' or blank = not dangerous)
    if (loadingList) {
      const un = obj.imdgCode;
      if (!un || un === '-') { obj.imdgCode = ''; obj.dg = ''; } else obj.dg = 'Yes';
      if (obj.oogDim === '-') obj.oogDim = '';
      if (obj.fpod === '-') obj.fpod = '';
    }
    if (!obj.containerNumber && !obj.pol && !obj.pod) return acc; // a template row with only formulas
    acc.push(obj);
    return acc;
  }, []);
  rows.meta = loadingList ? meta : null;
  rows.loadingList = loadingList;
  return rows;
};

// ─── Editable cell ────────────────────────────────────────────────────────────
function EditableCell({ value, onChange, hasError }) {
  return (
    <input
      value={value ?? ''}
      onChange={e => onChange(e.target.value)}
      className={`w-full text-[12px] border rounded px-1.5 py-0.5 bg-white focus:outline-none focus:ring-1 transition min-w-[60px] ${hasError
        ? 'border-red-300 focus:ring-red-400/30'
        : 'border-gray-200 focus:border-teal-400 focus:ring-teal-400/20'
        }`}
    />
  );
}

function SummaryBadge({ label, count, color }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-full ${color}`}>
      {count} {label}
    </span>
  );
}

const fmt = (d) => d
  ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  : null;

// ─── Main ────────────────────────────────────────────────────────────────────
export default function BookingImport({ mode = 'operational' }) {
  const router = useRouter();
  const fileRef = useRef(null);

  const [agentId, setAgentId] = useState('');
  const [roundId, setRoundId] = useState('');  // Sprint 031: replaces the single-Voyage selector
  // Discharge scope (2026-11-10): the port where the discharge happened (POD, required), optional POL / voyage
  const [polId, setPolId] = useState('');
  const [podId, setPodId] = useState('');
  const [voyageId, setVoyageId] = useState('');
  const [partnerId, setPartnerId] = useState(''); // staff only: label the whole file with a partner
  const [sheetMeta, setSheetMeta] = useState(null); // loading list: { vessel, voyage } read from the sheet header
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  // Agents, open rounds, the round's ports, partners (also for partner users)
  const { agents, rounds, ports, partners, isPartnerUser } = useBookingLookups(roundId);
  // 2026-12-07 (owner): one screen per import, no "Import Type" select. Operational = the loading list (Final Loading);
  // a partner user may only import plain bookings, so theirs stays the booking import. Discharge is its own screen.
  const importType = mode === 'discharge' ? 'discharge' : (isPartnerUser ? 'booking' : 'finalLoading');

  // Sprint 042 — the backend is the single source of truth for the import's
  // recognized column list (name + required/optional), used by both the
  // guide card below and the colored downloadable template.
  const { data: templateColumns } = useQuery({
    queryKey: ['booking-import-template-columns'],
    queryFn: () => bookingsService.importTemplateColumns().then(r => r.data.data),
    staleTime: 10 * 60 * 1000,
  });

  const handleDownloadTemplate = async () => {
    try {
      const res = await bookingsService.downloadImportTemplate();
      downloadFile(res.data, 'booking-import-template.xlsx');
    } catch (e) {
      const msg = await exportService.readBlobError(e);
      toast.error(msg || 'Failed to download template');
    }
  };


  // File handler
  const handleFile = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['xlsx', 'xls', 'csv'].includes(file.name.split('.').pop().toLowerCase())) {
      toast.error('Please select an Excel or CSV file');
      return;
    }
    setFileName(file.name);
    setPreview(null);
    setConfirmed(false);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const rows = parseExcel(new Uint8Array(ev.target.result));
        if (!rows.length) { toast.error('No data rows found in file'); return; }
        setRawRows(rows);
        setSheetMeta(rows.loadingList ? { ...(rows.meta || {}) } : null);
        toast.success(`${rows.length} row${rows.length !== 1 ? 's' : ''} loaded`);
      } catch (err) {
        toast.error('Failed to read file');
        console.error(err);
      }
    };
    reader.readAsArrayBuffer(file);
  }, []);

  // Preview
  const handlePreview = async () => {
    if (!agentId) { toast.error('Please select an agent'); return; }
    if (!roundId) { toast.error('Please select a round'); return; }
    if (importType === 'discharge' && !podId) { toast.error('Please select the discharge port (POD)'); return; }
    if (!rawRows.length) { toast.error('Please upload an Excel file'); return; }
    setIsPreviewing(true);
    setConfirmed(false);
    try {
      const res = await bookingsService.importPreview({ rows: rawRows, agentId, roundId, polId: polId || undefined, podId: podId || undefined, voyageId: voyageId || undefined, importType });
      setPreview(res.data.data);
    } catch (e) {
      showErrorToast(e, 'preview');
    } finally {
      setIsPreviewing(false);
    }
  };

  const updateRow = (idx, field, value) =>
    setPreview(prev => { const n = [...prev]; n[idx] = { ...n[idx], [field]: value }; return n; });

  // Re-validate
  const handleReValidate = async () => {
    if (!preview) return;
    setIsPreviewing(true);
    try {
      const res = await bookingsService.importPreview({
        rows: importType === 'discharge'
          // Sprint 045 — Discharge rows only ever carry containerNumber +
          // pol/pod (for the voyage cross-check) — none of the other
          // booking-data fields apply, since this import never creates or
          // edits a booking.
          ? preview.map(r => ({ containerNumber: r.containerNumber, pol: r.pol, pod: r.pod }))
          : preview.map(r => ({
              bookingNumber: r.bookingNumber,
              containerNumber: r.containerNumber,
              containerType: r.containerType,
              containerSize: r.containerSize,
              pol: r.pol, pod: r.pod,
              rate: r.rate,
              // currency removed Sprint 026
              shipper: r.shipper,
              consignee: r.consignee,
              carrierName: r.carrierName,
              commodity: r.commodity,
              vgm: r.vgm,
              dg: r.dg,
              imdgCode: r.imdgCode,    // Sprint 026: replaces dgPercent
              containerStatus: r.containerStatus,
              voyageOverrideId: r.voyageOverrideId, // Sprint 031: manual Voyage fallback
            })),
        agentId, roundId, polId: polId || undefined, podId: podId || undefined, voyageId: voyageId || undefined, importType,
      });
      setPreview(res.data.data);
      toast.success('Re-validated');
    } catch (e) {
      showErrorToast(e, 'preview');
    } finally {
      setIsPreviewing(false);
    }
  };

  // Save
  const saveMutation = useMutation({
    mutationFn: () => bookingsService.importSave({ rows: preview, agentId, roundId, polId: polId || undefined, podId: podId || undefined, voyageId: voyageId || undefined, importType, partnerId: partnerId || undefined }),
    onSuccess: (res) => {
      const d = res.data.data;
      const parts = [];
      if (importType === 'discharge') {
        if (d.discharged?.length) parts.push(`${d.discharged.length} discharged`);
        if (d.remainingCount)      parts.push(`${d.remainingCount} remaining`);
        if (d.failed?.length)      parts.push(`${d.failed.length} failed`);
      } else {
        if (d.created?.length) parts.push(`${d.created.length} created`);
        if (d.updated?.length) parts.push(`${d.updated.length} updated`);
        if (d.failed?.length) parts.push(`${d.failed.length} failed`);
        if (d.markedFinalLoading?.length) parts.push(`${d.markedFinalLoading.length} marked Final Loading`);
        if (d.cancelled?.length) parts.push(`${d.cancelled.length} cancelled`);
      }
      toast.success(`Import complete — ${parts.join(' · ')}`);
      setConfirmed(true);
    },
    onError: (e) => showErrorToast(e, 'import'),
  });

  // loading list (FLOW MARINE template) columns in the preview: only when the file carried them
  const hasLoadingCols = !!preview && preview.some(row => row.isoCode || row.lineCode || row._auditFlag);
  const auditTone = (f) => (!f ? '' : f.startsWith('CRITICAL') ? 'bg-red-100 text-red-700' : f.startsWith('CHECK') ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700');
  const counts = preview ? (
    importType === 'discharge'
      ? {
          match:   preview.filter(r => r._rowStatus === 'match').length,
          invalid: preview.filter(r => r._rowStatus === 'invalid').length,
        }
      : {
          valid:       preview.filter(r => r._rowStatus === 'valid').length,
          new:         preview.filter(r => r._rowStatus === 'new').length,
          update:      preview.filter(r => r._rowStatus === 'update').length,
          unchanged:   preview.filter(r => r._rowStatus === 'unchanged').length,
          unresolved:  preview.filter(r => r._rowStatus === 'unresolved').length,
          ambiguous:   preview.filter(r => r._rowStatus === 'ambiguous').length,
          duplicate:   preview.filter(r => r._rowStatus === 'duplicate').length,
          invalid:     preview.filter(r => r._rowStatus === 'invalid').length,
        }
  ) : null;

  const saveableCount = preview
    ? importType === 'discharge'
      ? preview.filter(r => r._rowStatus === 'match').length
      : preview.filter(r => ['valid', 'new', 'update', 'unchanged'].includes(r._rowStatus)).length
    : 0;
  const needsVoyageCount = (counts && importType !== 'discharge') ? counts.unresolved + counts.ambiguous : 0;

  const sc = 'w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition cursor-pointer disabled:opacity-60';
  const lc = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
  const importResult = saveMutation.data?.data?.data;

  return (
    <div className="animate-fadeIn max-w-full">

      {/* Breadcrumb */}
      <div className="flex items-center gap-2 mb-5">
        <button onClick={() => router.push('/bookings')}
          className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-700 transition">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" d="M15 19l-7-7 7-7" />
          </svg>
          Bookings
        </button>
        <span className="text-gray-200">/</span>
        <span className="text-sm font-medium text-gray-700">{importType === 'discharge' ? 'Import Discharge List' : 'Import Operational Bookings'}</span>
      </div>

      <PageHeader
        title={importType === 'discharge' ? 'Import Discharge List' : importType === 'finalLoading' ? 'Import Operational Bookings (Loading List)' : 'Import Bookings'}
        subtitle={importType === 'discharge'
          ? 'Upload the discharge list for a Round and the discharge port — every Final Loading booking that ends there is marked Discharged or Remaining'
          : "Upload the loading list for a Round — each row's Voyage is found automatically from its POL and POD"}
      />

      {/* ── Settings ─────────────────────────────────────────────────── */}
      <div className="card p-6 mb-5">
        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-4">Import Settings</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
          {/* Agent */}
          <div>
            <label className={lc}>Agent <span className="text-red-400">*</span></label>
            <DropSelect value={agentId} onChange={e => setAgentId(e.target.value)} className={sc}>
              <option value="">Select agent…</option>
              {agents.map(a => (
                <option key={a._id} value={a._id}>{a.agentCode ? `${a.agentCode} — ` : ''}{a.agentName}</option>
              ))}
            </DropSelect>
          </div>

          {/* Round — Sprint 031: the only routing selector; a file may contain
              rows for multiple voyages within this Round */}
          <div>
            <label className={lc}>Round <span className="text-red-400">*</span></label>
            <DropSelect
              value={roundId}
              onChange={e => { setRoundId(e.target.value); setPolId(''); setPodId(''); setVoyageId(''); setPreview(null); setConfirmed(false); }}
              className={sc}
            >
              <option value="">Select round…</option>
              {rounds.map(r => (
                <option key={r._id} value={r._id}>{r.roundNumber} — {r.roundName || '(unnamed)'}</option>
              ))}
            </DropSelect>
          </div>

          {/* What this screen imports (no type select: operational and discharge are separate screens) */}
          <div>
            <label className={lc}>Import</label>
            <p className="text-[13px] font-semibold text-gray-700 py-2">{importType === 'discharge' ? 'Discharge list' : importType === 'finalLoading' ? 'Operational — loading list (Final Loading)' : 'Bookings'}</p>
            {importType === 'finalLoading' && (
              <p className="mt-0.5 text-[11px] text-gray-400">
                Accepts the FLOW MARINE loading list (Container_No, ISO_Code, Status, Line_Code, Box_Operator, Move_Type, Terminal_Status, VGM_KG, POL, POD, FPOD, DG_IMO_UN, OOG_Dim, POD_Agent_Details; TEU and Audit_Flag are computed here). It does <b>not</b> remove or change Estimated bookings: delete those by hand.
              </p>
            )}
          </div>

          {/* Partner label for the whole file (staff only; partner users are labelled automatically) */}
          {!isPartnerUser && importType === 'booking' && (
            <div>
              <label className={lc}>Partner</label>
              <DropSelect value={partnerId} onChange={e => setPartnerId(e.target.value)} className={sc}>
                <option value="">No partner</option>
                {partners.map(p => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
              </DropSelect>
            </div>
          )}

          {/* Discharge scope (2026-11-10): the port where the discharge happened, not a single voyage */}
          {importType === 'discharge' && (
            <>
              <div>
                <label className={lc}>POD (discharge port) <span className="text-red-400">*</span></label>
                <DropSelect value={podId} onChange={e => { setPodId(e.target.value); setPreview(null); setConfirmed(false); }}
                  disabled={!roundId} className={sc}>
                  <option value="">{roundId ? 'Select POD…' : 'Select a round first'}</option>
                  {ports.map(p => <option key={p.portId} value={p.portId}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
                </DropSelect>
              </div>
              <div>
                <label className={lc}>POL (optional)</label>
                <DropSelect value={polId} onChange={e => { setPolId(e.target.value); setPreview(null); setConfirmed(false); }}
                  disabled={!roundId} className={sc}>
                  <option value="">Any POL</option>
                  {ports.filter(p => p.portId !== podId).map(p => <option key={p.portId} value={p.portId}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
                </DropSelect>
              </div>
            </>
          )}

          {/* File */}
          <div>
            <label className={lc}>Excel File <span className="text-red-400">*</span></label>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} className="hidden" />
            <button type="button" onClick={() => fileRef.current?.click()}
              className="w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-600 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-700 transition text-left truncate">
              {fileName || 'Choose file…'}
            </button>
            {rawRows.length > 0 && (
              <p className="mt-1 text-[11px] text-teal-600 font-semibold">✓ {rawRows.length} rows loaded</p>
            )}
          </div>
        </div>

        {/* Import type description */}
        <div className={`rounded-xl px-4 py-3 text-xs flex items-start gap-2 mb-4 ${importType === 'booking'
          ? 'bg-blue-50 border border-blue-200 text-blue-700'
          : importType === 'discharge'
            ? 'bg-purple-50 border border-purple-200 text-purple-700'
            : 'bg-amber-50 border border-amber-200 text-amber-700'
          }`}>
          <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {importType === 'booking' ? (
            <span>
              <strong>Booking mode:</strong> The Voyage of each row is found automatically from its POL and POD
              (intermediate ports are fine; the direction follows the ports) — no need to split a multi-voyage file.
              Rows are matched by <strong>Container Number</strong> within this Round + Agent scope — Pending/Confirmed
              containers are updated (orange), new ones created (green); a container that is already Final Loading or on an
              invoice is rejected. Only valid rows are saved. No bookings are cancelled.
            </span>
          ) : importType === 'discharge' ? (
            <span>
              <strong>Discharge mode:</strong> Confirms which <strong>Final Loading</strong> containers were
              discharged at the selected <strong>POD</strong> (optionally from one POL) — the sheet exported from the
              Discharge list can be re-uploaded here. Rows are matched by <strong>Container Number</strong> against the
              Final Loading bookings booked to that port; a container booked to a later port is reported as invalid and
              never changed. <strong>No booking is ever created.</strong> After confirming: matched containers become
              <strong> Discharged</strong>; every other Final Loading booking of that scope NOT in the file becomes
              <strong> Remaining</strong> (still onboard).
            </span>
          ) : (
            <span>
              <strong>Final Loading mode:</strong> Represents the complete manifest for this Round + Agent —
              not just one voyage. Rows are matched by <strong>Container Number</strong>; existing bookings are
              updated (orange), new ones created (green), and matched bookings are marked <strong>Final Loading</strong>.
              Any booking for this <strong>same agent</strong>, on <strong>any voyage in this Round</strong>, whose
              container number is <strong>NOT</strong> in this file is marked <strong>Cancelled</strong>. Bookings
              from other agents are never affected. Because the file is a manifest, <strong>every row must be valid</strong> —
              if one row is invalid the whole file is refused and nothing is changed.
            </span>
          )}
        </div>

        <div className="flex justify-end">
          <button onClick={handlePreview}
            disabled={isPreviewing || !rawRows.length || !agentId || !roundId || (importType === 'discharge' && !podId)}
            className="btn btn-primary btn-md flex items-center gap-2">
            {isPreviewing ? (
              <><svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>Validating…</>
            ) : (
              <><svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>Preview Import</>
            )}
          </button>
        </div>
      </div>

      {/* ── Column guide ──────────────────────────────────────────────── */}
      {!preview && (
        <div className="card p-5 mb-5">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Expected Excel Columns</p>
            <button type="button" onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-600 hover:text-teal-800 transition">
              <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16" />
              </svg>
              Download Template
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {(templateColumns || []).map(({ header, note, required }) => (
              <div key={header} className="bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                <p className="text-[12px] font-semibold text-gray-700">
                  {header}{required && <span className="text-red-400 ml-0.5">*</span>}
                </p>
                <p className="text-[11px] text-gray-400 leading-snug">{note}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-gray-400">
            One file may contain rows for <strong>multiple voyages</strong> within the selected Round —
            the Voyage of each row is found automatically from its own POL/POD. You will only be asked to choose a
            Voyage for rows where several voyages tie.
          </p>
        </div>
      )}

      {/* ── Preview ───────────────────────────────────────────────────── */}
      {preview && (
        <div className="flex max-w-full flex-col gap-4">
          {sheetMeta && (sheetMeta.vessel || sheetMeta.voyage) && (
            <p className="text-[12px] text-gray-500">Loading list for <b>{sheetMeta.vessel || '—'}</b> · voyage <b>{sheetMeta.voyage || '—'}</b> (read from the sheet header; the voyage of each row is found from its POL / POD)</p>
          )}

          {/* Summary */}
          <div className="card p-4 flex flex-wrap items-center gap-3">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mr-1">Preview</p>
            {importType === 'discharge' ? (
              <>
                {counts.match > 0 && <SummaryBadge label="Will Discharge" count={counts.match} color="bg-green-100 text-green-700" />}
                {counts.invalid > 0 && <SummaryBadge label="Invalid" count={counts.invalid} color="bg-red-100 text-red-600" />}
              </>
            ) : importType === 'booking' ? (
              <>
                {counts.valid > 0 && <SummaryBadge label="New" count={counts.valid} color="bg-green-100 text-green-700" />}
                {counts.update > 0 && <SummaryBadge label="Will Update" count={counts.update} color="bg-amber-100 text-amber-700" />}
                {needsVoyageCount > 0 && <SummaryBadge label="Needs Voyage" count={needsVoyageCount} color="bg-orange-100 text-orange-700" />}
                {counts.invalid > 0 && <SummaryBadge label="Invalid" count={counts.invalid} color="bg-red-100 text-red-600" />}
              </>
            ) : (
              <>
                {counts.new > 0 && <SummaryBadge label="New" count={counts.new} color="bg-green-100 text-green-700" />}
                {counts.update > 0 && <SummaryBadge label="Will Update" count={counts.update} color="bg-amber-100 text-amber-700" />}
                {needsVoyageCount > 0 && <SummaryBadge label="Needs Voyage" count={needsVoyageCount} color="bg-orange-100 text-orange-700" />}
                {counts.invalid > 0 && <SummaryBadge label="Invalid" count={counts.invalid} color="bg-red-100 text-red-600" />}
              </>
            )}
            <div className="ml-auto">
              <button onClick={handleReValidate} disabled={isPreviewing}
                className="btn btn-secondary btn-sm flex items-center gap-1.5">
                <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Re-validate
              </button>
            </div>
          </div>

          {/* Sprint 045 — Discharge preview: simpler shape than Booking/Final
              Loading (match-only, no booking-data fields, no voyage picker
              since Voyage is a single, pre-selected, mandatory scope). */}
          {importType === 'discharge' && (
            <div className="card overflow-hidden max-w-full min-w-0">
              <div className="overflow-x-auto overflow-y-auto max-h-[65vh]">
                <table className="w-full border-collapse text-[12px]">
                  <thead className="sticky top-0 z-10">
                    <tr className="table-header text-[11px] bg-white">
                      {['#', 'Status', 'Container No', 'Booking No', 'POL', 'POD', 'Issues'].map(h => (
                        <th key={h} className="!py-2 whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((row, idx) => {
                      const st = ROW_STYLES[row._rowStatus] || ROW_STYLES.invalid;
                      return (
                        <tr key={idx} className={`border-b border-gray-100 ${st.bg}`}>
                          <td className="px-3 py-1.5 text-center text-gray-400 font-semibold w-8">{idx + 1}</td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.badge}`}>{st.label}</span>
                          </td>
                          <td className="px-2 py-1.5 mono text-xs font-semibold text-gray-700">{row.containerNumber}</td>
                          <td className="px-2 py-1.5 mono text-xs text-teal-600">{row.bookingNumber || '—'}</td>
                          <td className="px-2 py-1.5 text-xs text-gray-600">{row.pol || '—'}</td>
                          <td className="px-2 py-1.5 text-xs text-gray-600">{row.pod || '—'}</td>
                          <td className="px-2 py-1.5 min-w-[220px]">
                            {row._errors?.length > 0
                              ? <ul className="space-y-0.5">{row._errors.map((e, i) => <li key={i} className="text-[10px] text-red-600 leading-snug">• {e}</li>)}</ul>
                              : <span className="text-[10px] text-green-600">Will be marked Discharged</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Legend */}
          {importType !== 'discharge' && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 items-center text-[11px] text-gray-500">
            <span className="font-semibold text-gray-400">Legend:</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-green-300 inline-block" />
              {importType === 'booking' ? 'Valid — will be created' : 'New — will be created'}</span>
            {importType === 'finalLoading' && <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-amber-300 inline-block" />Existing — will be updated + marked Final Loading</span>}
            {importType === 'booking' && <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-amber-300 inline-block" />Existing — will be updated</span>}
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-orange-300 inline-block" />Choose a voyage below (ambiguous) or fix POL/POD, then Re-validate</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-red-300 inline-block" />Invalid — skipped</span>
            <span className="text-gray-400">· Edit any cell then Re-validate.</span>
          </div>
          )}

          {/* Final Loading warning */}
          {importType === 'finalLoading' && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-700">
              <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <span>
                After confirming: all imported bookings will be marked <strong>Final Loading</strong>.
                Any existing booking for the <strong>same agent</strong>, on <strong>any voyage in this Round</strong>,
                that is <strong>not</strong> in this file will be marked <strong>Cancelled</strong>.
                Bookings from other agents are not affected.
              </span>
            </div>
          )}

          {/* Needs-voyage warning */}
          {needsVoyageCount > 0 && (
            <div className="flex items-start gap-2 bg-orange-50 border border-orange-200 rounded-xl px-4 py-3 text-xs text-orange-700">
              <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <span>
                {counts.unresolved > 0 && <>{counts.unresolved} row{counts.unresolved !== 1 ? 's' : ''} found no voyage in this Round running from that POL to that POD — correct the ports. </>}
                {counts.ambiguous > 0 && <>{counts.ambiguous} row{counts.ambiguous !== 1 ? 's' : ''} matched more than one Voyage — choose one. </>}
                Then click Re-validate.
              </span>
            </div>
          )}

          {/* prview Table — overflow-x-auto clips the table, min-w-0 on the card prevents page
              blowout. Sprint 042: overflow-y-auto + max-h caps vertical growth for large imports
              (hundreds of rows), with a sticky header so columns stay visible while scrolling.
              Sprint 045: Booking/Final Loading only — Discharge has its own, simpler table above. */}
          {importType !== 'discharge' && (
          <div className="card overflow-hidden max-w-full min-w-0">
            <div className="overflow-x-auto overflow-y-auto max-h-[65vh]">
              <table className="w-full border-collapse text-[12px]" style={{ minWidth: 1600 }}>
                <thead className="sticky top-0 z-10">
                  <tr className="table-header text-[11px] bg-white">
                    {['#', 'Status', ...(hasLoadingCols ? ['Audit'] : []), 'Booking No', 'Cntr No *', 'Type', 'Size', 'Cntr Status *', 'POL', 'POD', 'Voyage', 'Rate', 'Carrier', 'Commodity', 'VGM', 'Hazardous', 'IMDG Code', 'Shipper', 'Consignee', ...(hasLoadingCols ? ['ISO', 'Line', 'Operator', 'Move', 'Terminal', 'FPOD', 'OOG', 'POD agent'] : []), 'Issues'].map(h => (
                      <th key={h} className="!py-2 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.map((row, idx) => {
                    const st = ROW_STYLES[row._rowStatus] || ROW_STYLES.invalid;
                    // Only an ambiguous row offers a pick, and only among its own candidate voyages.
                    const needsVoyagePick = row._rowStatus === 'ambiguous';
                    const voyageOptions = row._voyageCandidates || [];
                    return (
                      <tr key={idx} className={`border-b border-gray-100 ${st.bg}`}>
                        <td className="px-3 py-1.5 text-center text-gray-400 font-semibold w-8">{idx + 1}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.badge}`}>{st.label}</span>
                        </td>
                        {hasLoadingCols && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {row._auditFlag ? <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${auditTone(row._auditFlag)}`}>{row._auditFlag}</span> : '—'}
                          </td>
                        )}
                        <td className="px-1.5 py-1 min-w-[110px]"><EditableCell value={row.bookingNumber} onChange={v => updateRow(idx, 'bookingNumber', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[120px]"><EditableCell value={row.containerNumber} onChange={v => updateRow(idx, 'containerNumber', v)} hasError={row._errors?.some(e => e.includes('Container Number'))} /></td>
                        <td className="px-1.5 py-1 min-w-[60px]"><EditableCell value={row.containerType} onChange={v => updateRow(idx, 'containerType', v)} hasError={row._errors?.some(e => e.includes('Container type') || e.includes('Container Type'))} /></td>
                        <td className="px-1.5 py-1 min-w-[55px]"><EditableCell value={row.containerSize} onChange={v => updateRow(idx, 'containerSize', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[80px]"><EditableCell value={row.containerStatus} onChange={v => updateRow(idx, 'containerStatus', v)} hasError={row._errors?.some(e => e.includes('Container Status'))} /></td>
                        <td className="px-1.5 py-1 min-w-[110px]"><EditableCell value={row.pol} onChange={v => updateRow(idx, 'pol', v)} hasError={row._errors?.some(e => e.includes('POL'))} /></td>
                        <td className="px-1.5 py-1 min-w-[110px]"><EditableCell value={row.pod} onChange={v => updateRow(idx, 'pod', v)} hasError={row._errors?.some(e => e.includes('POD'))} /></td>
                        <td className="px-1.5 py-1 min-w-[150px]">
                          {needsVoyagePick ? (
                            <DropSelect
                              value={row.voyageOverrideId || ''}
                              onChange={e => updateRow(idx, 'voyageOverrideId', e.target.value)}
                              className="w-full text-[11px] border border-orange-300 rounded px-1.5 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-orange-400/30"
                            >
                              <option value="">Select voyage…</option>
                              {voyageOptions.map(v => (
                                <option key={v._id} value={v._id}>
                                  {getVoyageLabel(v)} — {v.direction}bound [{v.status}]
                                </option>
                              ))}
                            </DropSelect>
                          ) : row._resolvedVoyage ? (
                            <span className="text-[11px] text-gray-600">
                              <span className="font-semibold text-gray-700">{getVoyageLabel(row._resolvedVoyage)}</span>
                              <br />
                              <span className="text-gray-400">{row._resolvedVoyage.direction}bound</span>
                            </span>
                          ) : (
                            <span className="text-gray-300 text-xs">—</span>
                          )}
                        </td>
                        <td className="px-1.5 py-1 min-w-[65px]"><EditableCell value={row.rate} onChange={v => updateRow(idx, 'rate', v)} hasError={row._errors?.some(e => e.includes('Rate'))} /></td>
                        {/* currency column removed Sprint 026 */}
                        <td className="px-1.5 py-1 min-w-[100px]"><EditableCell value={row.carrierName} onChange={v => updateRow(idx, 'carrierName', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[100px]"><EditableCell value={row.commodity} onChange={v => updateRow(idx, 'commodity', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[60px]"><EditableCell value={row.vgm} onChange={v => updateRow(idx, 'vgm', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[70px]"><EditableCell value={row.dg} onChange={v => updateRow(idx, 'dg', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[90px]"><EditableCell value={row.imdgCode} onChange={v => updateRow(idx, 'imdgCode', v)} hasError={row._errors?.some(e => e.includes('IMDG'))} /></td>
                        <td className="px-1.5 py-1 min-w-[100px]"><EditableCell value={row.shipper} onChange={v => updateRow(idx, 'shipper', v)} /></td>
                        <td className="px-1.5 py-1 min-w-[100px]"><EditableCell value={row.consignee} onChange={v => updateRow(idx, 'consignee', v)} /></td>
                        {hasLoadingCols && ['isoCode', 'lineCode', 'boxOperator', 'moveType', 'terminalStatus', 'fpod', 'oogDim', 'podAgentDetails'].map(k => (
                          <td key={k} className="px-2 py-1.5 text-xs text-gray-600 whitespace-nowrap">{row[k] || '—'}</td>
                        ))}
                        <td className="px-2 py-1.5 min-w-[140px] max-w-[180px]">
                          {row._errors?.length > 0
                            ? <ul className="space-y-0.5">{row._errors.map((e, i) => <li key={i} className="text-[10px] text-red-600 leading-snug">• {e}</li>)}</ul>
                            : <span className="text-[10px] text-green-600">—</span>
                          }
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          )}

          {/* Confirm */}
          {!confirmed && (
            <div className="card p-5 flex items-center justify-between gap-4 flex-wrap">
              <div>
                <p className="text-sm font-semibold text-gray-700">
                  Ready to save {saveableCount} row{saveableCount !== 1 ? 's' : ''}
                  {counts && ((counts.duplicate || 0) + counts.invalid + needsVoyageCount) > 0 && (
                    <span className="text-red-400 font-normal ml-1.5">({(counts.duplicate || 0) + counts.invalid + needsVoyageCount} will be skipped)</span>
                  )}
                </p>
                <p className="text-xs text-gray-400 mt-0.5">Edit rows then Re-validate. Nothing is saved until you confirm.</p>
              </div>
              <button onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || saveableCount === 0}
                className="btn btn-primary btn-md flex items-center gap-2 flex-shrink-0">
                {saveMutation.isPending ? (
                  <><svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>Saving…</>
                ) : (
                  <><svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" d="M5 13l4 4L19 7" />
                  </svg>Confirm Import</>
                )}
              </button>
            </div>
          )}

          {/* Result card */}
          {confirmed && importResult && (
            <div className="card p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
                  <svg className="w-4 h-4 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-800">
                    {importType === 'discharge' ? 'Discharge Recorded' : 'Import Complete'}
                  </p>
                  <div className="flex flex-wrap gap-2 mt-1">
                    {importType === 'discharge' ? (
                      <>
                        {importResult.discharged?.length > 0 && (
                          <span className="text-[11px] bg-green-100 text-green-700 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.discharged.length} discharged
                          </span>
                        )}
                        {importResult.remainingCount > 0 && (
                          <span className="text-[11px] bg-red-100 text-red-600 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.remainingCount} remaining (still onboard)
                          </span>
                        )}
                        {importResult.failed?.length > 0 && (
                          <span className="text-[11px] bg-gray-100 text-gray-600 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.failed.length} failed
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        {importResult.created?.length > 0 && (
                          <span className="text-[11px] bg-green-100 text-green-700 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.created.length} created
                          </span>
                        )}
                        {importResult.updated?.length > 0 && (
                          <span className="text-[11px] bg-amber-100 text-amber-700 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.updated.length} updated
                          </span>
                        )}
                        {importResult.markedFinalLoading?.length > 0 && (
                          <span className="text-[11px] bg-blue-100 text-blue-700 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.markedFinalLoading.length} marked Final Loading
                          </span>
                        )}
                        {importResult.cancelled?.length > 0 && (
                          <span className="text-[11px] bg-red-100 text-red-600 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.cancelled.length} cancelled (not in manifest)
                          </span>
                        )}
                        {importResult.failed?.length > 0 && (
                          <span className="text-[11px] bg-gray-100 text-gray-600 font-semibold px-2 py-0.5 rounded-full">
                            {importResult.failed.length} failed
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {importType === 'discharge' && importResult.remainingCount > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 mb-4 text-xs text-red-700">
                  {importResult.remainingCount} Final Loading booking{importResult.remainingCount !== 1 ? 's' : ''} for this
                  POL/POD scope {importResult.remainingCount !== 1 ? 'were' : 'was'} NOT in the uploaded file and{' '}
                  {importResult.remainingCount !== 1 ? 'are' : 'is'} now marked <strong>Remaining</strong> — still
                  physically onboard. See the Remaining tab of the bookings list.
                </div>
              )}

              {importResult.failed?.length > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 mb-4">
                  <p className="text-[11px] font-bold text-red-600 mb-1.5">Failed rows:</p>
                  {importResult.failed.map((f, i) => (
                    <p key={i} className="text-[11px] text-red-600">{f.bookingNumber || f.containerNumber || `Row ${i + 1}`}: {f.reason}</p>
                  ))}
                </div>
              )}

              <div className="flex gap-2 flex-wrap">
                <button onClick={() => router.push('/bookings')} className="btn btn-primary btn-md">Go to Bookings</button>
                <button
                  onClick={() => { setPreview(null); setRawRows([]); setFileName(''); setConfirmed(false); if (fileRef.current) fileRef.current.value = ''; }}
                  className="btn btn-secondary btn-md">
                  Import Another File
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
