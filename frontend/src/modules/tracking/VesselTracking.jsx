'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { trackingService } from '@/services/tracking.service';
import { usePermission } from '@/context/PermissionContext';
import { formatMoney } from '@/utils/money';
import { getVoyageLabel } from '@/utils/voyageLabel';
import Badge from '@/components/ui/Badge';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import FormPage from '@/components/ui/FormPage';
import PortCallForm from '@/modules/tracking/PortCallForm';
import { EVENT_GROUPS, fmtDT, hoursLabel } from '@/modules/tracking/trackingFields';

const usd = (minor) => (minor == null ? '—' : formatMoney(minor, 'USD'));
const num = (v, d = 2) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d }));

const STAGE_TONE = {
  'Not arrived': 'bg-gray-100 text-gray-500', 'At Sea': 'bg-purple-100 text-purple-700', 'At Anchorage': 'bg-amber-100 text-amber-700',
  Alongside: 'bg-blue-100 text-blue-700', Departed: 'bg-green-100 text-green-700',
};
const DOT = { 'Not arrived': '#CBD2DC', 'At Sea': '#7C5CC4', 'At Anchorage': '#D9890F', Alongside: '#2563A8', Departed: '#2E9E5B' };

function Fig({ label, value, sub, tone }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 min-w-[130px] flex-1">
      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="text-sm font-bold mt-0.5" style={{ color: tone || 'var(--navy)' }}>{value}</p>
      {sub && <p className="text-[10px] text-gray-400 mt-0.5">{sub}</p>}
    </div>
  );
}

/** A labelled group of figures (Anchorage / Berth / Hire). */
function FigGroup({ title, children }) {
  return (
    <div className="flex-1 min-w-[260px]">
      <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">{title}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** One small fact of the vessel profile (inline, no box). */
function Fact({ label, value, missing }) {
  return (
    <div className="min-w-[110px]">
      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className={`text-sm font-bold mt-0.5 ${missing ? 'text-amber-600' : ''}`} style={missing ? undefined : { color: 'var(--navy)' }}>{missing ? 'not set' : value}</p>
    </div>
  );
}

/** The vessel's cost profile: master data (hire, consumption) + the bunker price set here. One compact row. */
function ProfileCard({ vessel, canEdit, onSave, saving }) {
  const p = vessel.profile;
  const [price, setPrice] = useState(p.priceUsdPerMt == null ? '' : String(p.priceUsdPerMt));
  const missing = [p.hireMinor == null && 'daily hire', p.idleMtDay == null && 'idle consumption', p.priceMinorPerMt == null && 'bunker price'].filter(Boolean);
  return (
    <div className="card px-4 py-3 mb-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <Fact label="Daily hire" value={usd(p.hireMinor)} missing={p.hireMinor == null} />
        <Fact label="At sea" value={`${num(p.seaMtDay)} MT/day`} missing={p.seaMtDay == null} />
        <Fact label="Idle / anchorage" value={`${num(p.idleMtDay)} MT/day`} missing={p.idleMtDay == null} />
        <Fact label="Port working" value={`${num(p.portMtDay)} MT/day`} missing={p.portMtDay == null} />
        <div className="ml-auto min-w-[220px]">
          <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Bunker price (USD / MT)</label>
          <div className="flex gap-2">
            <input type="number" min="0" step="0.01" value={price} disabled={!canEdit} onChange={(e) => setPrice(e.target.value)}
              className="w-full text-[13px] border border-gray-200 rounded-lg px-3 py-1.5 bg-white text-gray-800 focus:outline-none focus:border-teal-500 disabled:bg-gray-50" placeholder="e.g. 650" />
            {canEdit && <button type="button" disabled={saving} onClick={() => onSave(price)} className="btn btn-primary btn-sm">Save</button>}
          </div>
        </div>
      </div>
      {missing.length > 0 && (
        <p className="mt-2 text-[11px] text-amber-600">Missing for the cost figures: {missing.join(', ')}. Hire and consumption come from the vessel&apos;s master data (Vessels).</p>
      )}
    </div>
  );
}

function AlertBanner({ alerts }) {
  if (!alerts.length) return null;
  return (
    <div className="flex flex-col gap-2 mb-4">
      {alerts.map((a, i) => {
        const w = a.waiting;
        const days = a.hours != null ? (a.hours / 24).toFixed(1) : null;
        const cost = w?.cost;
        return (
          <div key={i} role="alert" className="rounded-lg px-4 py-2.5 text-[13px] font-medium"
            style={a.level === 'red' ? { background: '#FBE4E4', color: '#8E1C1C', border: '1px solid #F0B8B8' } : { background: '#FDF0D5', color: '#7A4A06', border: '1px solid #EBD39A' }}>
            {a.kind === 'waiting'
              ? <>Warning: the vessel has waited for the berth at {a.portName} ({a.voyageNumber}) for {num(a.hours, 1)} h ({days} days){cost?.totalMinor != null && <> — accumulated waiting cost: {usd(cost.totalMinor)} (hire {usd(cost.hireMinor)}{cost.fuelMinor != null ? ` + anchorage fuel ${usd(cost.fuelMinor)}` : ''})</>}.</>
              : <>Expected wait at {a.portName} ({a.voyageNumber}): berth planned {num(a.hours, 1)} h after arrival (limit {a.limitHours} h).</>}
          </div>
        );
      })}
    </div>
  );
}

/** The voyage's ports as clickable stops: dot + connector, port name, stage and the planned ETA. */
function PortStrip({ calls, selected, onSelect }) {
  return (
    <div className="flex items-stretch overflow-x-auto pb-2 mb-3">
      {calls.map((c, i) => {
        const on = selected === i;
        return (
          <button key={i} type="button" onClick={() => onSelect(i)} aria-label={`${c.portName} — ${c.stage}`} aria-current={on ? 'true' : undefined}
            className={`flex flex-col min-w-[150px] flex-1 text-left rounded-lg border px-3 py-2 mr-2 last:mr-0 transition ${on ? 'border-teal-500 bg-white shadow-sm' : 'border-gray-200 bg-transparent hover:bg-white'}`}>
            <span className="flex items-center gap-2">
              <span className="rounded-full shrink-0" style={{ width: 10, height: 10, background: DOT[c.stage] }} />
              <span className={`text-[10px] font-semibold uppercase tracking-wider ${on ? 'text-teal-600' : 'text-gray-400'}`}>Stop {i + 1}</span>
            </span>
            <span className={`mt-1 text-[13px] truncate ${on ? 'font-bold text-gray-900' : 'font-semibold text-gray-700'}`}>{c.portName || c.portCode}</span>
            <span className="text-[11px] text-gray-400">{c.stage}{c.planEta ? ` · ETA ${fmtDT(c.planEta)}` : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Tracking tab of the vessel page (docs/tracking/tracking.md, 2026-12-07): port calls of the vessel's open voyages
 * (History: finished ones, view only): the 14 timestamps, waiting cost at anchorage, berth stay and crane productivity,
 * terminal delay, off-hire. Every cost is computed on the server from the facts + the vessel profile.
 */
export default function VesselTracking({ vesselId, lifecycle }) {
  const isHistory = lifecycle === 'history';
  const qc = useQueryClient();
  const { can } = usePermission();
  const canEdit = !isHistory && can('tracking', 'update');
  const [voyageId, setVoyageId] = useState('');
  const [callIndex, setCallIndex] = useState(0);
  const [editing, setEditing] = useState(false);

  const q = useQuery({
    queryKey: ['tracking-vessel', vesselId, lifecycle || 'current'],
    queryFn: () => trackingService.vessel(vesselId, { lifecycle }).then((r) => r.data.data),
    refetchInterval: isHistory ? false : 60 * 1000, // the waiting ticker follows the clock
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tracking-vessel', vesselId] });

  const priceMutation = useMutation({
    mutationFn: (price) => trackingService.setBunkerPrice(vesselId, price),
    onSuccess: () => { toast.success('Bunker price saved'); refresh(); },
    onError: (e) => showErrorToast(e, 'update'),
  });

  if (q.isLoading) return <LoadingSpinner fullPage />;
  if (q.isError || !q.data) return <EmptyState title="Could not load tracking" message={q.error?.response?.data?.message || q.error?.message} />;

  const { vessel, voyages, alerts } = q.data;
  const voyage = voyages.find((v) => v.voyageId === voyageId) || voyages[0] || null;
  const call = voyage ? voyage.calls[Math.min(callIndex, voyage.calls.length - 1)] : null;

  return (
    <div className="min-w-0 w-full">
      <ProfileCard key={String(vessel.profile.priceMinorPerMt)} vessel={vessel} canEdit={canEdit} saving={priceMutation.isPending} onSave={(p) => priceMutation.mutate(p)} />
      {!isHistory && <AlertBanner alerts={alerts} />}

      {!voyage ? (
        <div className="card"><EmptyState title={isHistory ? 'No finished voyages' : 'No open voyages to track'} message={isHistory ? 'Finished voyages of this vessel appear here.' : 'Add a voyage to a Planned or Active round of this vessel (Voyages tab) to start tracking its port calls.'} /></div>
      ) : (<>
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <label className="text-[12px] font-semibold text-gray-500">Voyage</label>
          <DropSelect value={voyage.voyageId} onChange={(e) => { setVoyageId(e.target.value); setCallIndex(0); }}
            className="text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-700 focus:outline-none focus:border-teal-500 cursor-pointer">
            {voyages.map((v) => <option key={v.voyageId} value={v.voyageId}>{getVoyageLabel(v)} · {v.roundNumber} · {v.status}</option>)}
          </DropSelect>
          <Badge label={voyage.status} />
          {voyage.direction && <span className="text-xs text-gray-400">{voyage.direction}</span>}
        </div>

        <PortStrip calls={voyage.calls} selected={callIndex} onSelect={setCallIndex} />

        {call && (
          <div className="card px-4 py-4">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <h2 className="text-base font-bold text-gray-800">{call.portName}</h2>
              {call.portCode && <span className="mono text-[11px] text-gray-400">{call.portCode}</span>}
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STAGE_TONE[call.stage]}`}>{call.stage}</span>
              {call.stale && <span className="text-[11px] text-amber-600" title="The voyage's port list changed after this call was recorded">port list changed</span>}
              <span className="text-[11px] text-gray-400">· plan ETA {fmtDT(call.planEta)} · ETD {fmtDT(call.planEtd)}</span>
              {canEdit && <button type="button" onClick={() => setEditing(true)} className="ml-auto btn btn-primary btn-sm">Update port call</button>}
            </div>

            <div className="flex flex-wrap gap-x-5 gap-y-4 mb-4">
              <FigGroup title="Anchorage">
                <Fig label="Waiting" value={call.waiting ? hoursLabel(call.waiting.hours) : '—'}
                  sub={call.waiting ? (call.waiting.ongoing ? 'live — ticking' : 'EOSP → ATB') : 'no EOSP yet'} tone={call.alert?.level === 'red' ? '#8E1C1C' : undefined} />
                <Fig label="Waiting cost" value={call.waiting?.cost ? usd(call.waiting.cost.totalMinor) : '—'}
                  sub={call.waiting?.cost?.missing?.length ? `needs ${call.waiting.cost.missing.join(', ')}` : call.waiting?.cost ? `hire ${usd(call.waiting.cost.hireMinor)} + fuel ${usd(call.waiting.cost.fuelMinor)}` : undefined} />
              </FigGroup>
              <FigGroup title="Berth & cargo">
                <Fig label="Berth stay (gross)" value={hoursLabel(call.berth.grossBerthHours)} sub="ATB → ATD last line" />
                <Fig label="Net operating" value={hoursLabel(call.berth.netOperatingHours)} sub="ops start → end − delays" />
                <Fig label="Moves" value={num(call.berth.moves.total, 0)} sub={`disch ${call.berth.moves.discharge} · load ${call.berth.moves.load} · shift ${call.berth.moves.shift}`} />
                <Fig label="BMPH" value={num(call.berth.bmph)} sub="moves per berth hour" />
                <Fig label="Terminal delay" value={hoursLabel(call.berth.terminalDelayHours)} sub={call.berth.terminalDelayCostMinor != null ? `cost ${usd(call.berth.terminalDelayCostMinor)}` : call.terminalSlaMph ? undefined : 'set the terminal SLA'} tone={call.berth.terminalDelayHours > 0 ? '#8E1C1C' : undefined} />
              </FigGroup>
              <FigGroup title="Hire">
                <Fig label="Off-hire" value={hoursLabel(call.offHire.hours)} sub={call.offHire.deductionMinor != null ? `deduct ${usd(call.offHire.deductionMinor)}` : undefined} />
              </FigGroup>
            </div>

            {/* Timestamps */}
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
              {EVENT_GROUPS.map((g) => (
                <div key={g.title} className="rounded-lg border border-gray-100 px-3 py-2.5">
                  <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">{g.title}</p>
                  {g.keys.map(([key, label]) => (
                    <div key={key} className="flex justify-between gap-3 text-xs py-0.5">
                      <span className="text-gray-500">{label}</span>
                      <span className={call.events[key] ? 'text-gray-800 font-medium' : 'text-gray-300'}>{fmtDT(call.events[key])}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            {(call.remarks || call.offHire.events.length > 0 || call.delays.length > 0) && (
              <div className="mt-3 text-xs text-gray-600 space-y-1">
                {call.remarks && <p><span className="font-semibold">Remarks:</span> {call.remarks}</p>}
                {call.offHire.events.map((e) => <p key={e._id}><span className="font-semibold text-red-500">Off-hire</span> {fmtDT(e.from)} → {fmtDT(e.to)} ({hoursLabel(e.hours)}){e.reason ? ` — ${e.reason}` : ''}</p>)}
                {call.delays.map((e) => <p key={e._id}><span className="font-semibold text-amber-600">Delay</span> {fmtDT(e.from)} → {fmtDT(e.to)}{e.reason ? ` — ${e.reason}` : ''}</p>)}
              </div>
            )}
          </div>
        )}

        <FormPage open={editing} onClose={() => setEditing(false)} title={`Port call — ${call?.portName || ''} (${voyage ? getVoyageLabel(voyage) : ''})`} size="lg">
          {editing && call && (
            <PortCallForm voyageId={voyage.voyageId} call={call} onSaved={() => { refresh(); }} onClose={() => setEditing(false)} />
          )}
        </FormPage>
      </>)}
    </div>
  );
}
