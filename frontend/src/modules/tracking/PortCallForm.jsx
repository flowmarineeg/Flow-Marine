'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { trackingService } from '@/services/tracking.service';
import Button from '@/components/ui/Button';
import { EVENT_GROUPS, fmtDT, hoursLabel, toLocalInput, fromLocalInput } from '@/modules/tracking/trackingFields';

const lc = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1';
const ic = 'w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition';
const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

const ROB = [['vlsfo', 'VLSFO (MT)'], ['mgo', 'MGO (MT)'], ['freshwater', 'Fresh water (MT)']];

/** One list of events (off-hire or delays) with an add row; each add / remove is its own request. */
function SpanList({ title, hint, items, onAdd, onRemove, busy }) {
  const [row, setRow] = useState({ from: '', to: '', reason: '' });
  const set = (k) => (e) => setRow((r) => ({ ...r, [k]: e.target.value }));
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-3">
      <p className="text-[12px] font-bold text-gray-600">{title}</p>
      <p className="text-[11px] text-gray-400 mb-2">{hint}</p>
      {items.map((e) => (
        <div key={e._id} className="flex flex-wrap items-center gap-2 text-xs py-1 border-b border-gray-50">
          <span className="text-gray-700">{fmtDT(e.from)} → {fmtDT(e.to)}</span>
          <span className="text-gray-400">({hoursLabel(e.hours ?? (new Date(e.to) - new Date(e.from)) / 3600000)})</span>
          {e.reason && <span className="text-gray-500">— {e.reason}</span>}
          <button type="button" disabled={busy} onClick={() => onRemove(e._id)} className="ml-auto text-red-400 hover:text-red-600 font-medium">Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2 mt-2">
        <div><label className={lc}>From</label><input type="datetime-local" value={row.from} onChange={set('from')} className={ic} /></div>
        <div><label className={lc}>To</label><input type="datetime-local" value={row.to} onChange={set('to')} className={ic} /></div>
        <div className="flex-1 min-w-[160px]"><label className={lc}>Reason</label><input type="text" maxLength={300} value={row.reason} onChange={set('reason')} className={ic} /></div>
        <Button type="button" variant="secondary" disabled={busy || !row.from || !row.to}
          onClick={async () => { const ok = await onAdd({ from: fromLocalInput(row.from), to: fromLocalInput(row.to), reason: row.reason || null }); if (ok) setRow({ from: '', to: '', reason: '' }); }}>
          Add
        </Button>
      </div>
    </div>
  );
}

/**
 * Update one port call: the 14 timestamps (local time), moves, deductible delays, terminal SLA, ROB, draft, remarks,
 * plus the off-hire and delay events. The server checks that the actual events do not go backwards and returns the message.
 */
export default function PortCallForm({ voyageId, call, onSaved, onClose }) {
  const idx = call.callIndex;
  const { register, handleSubmit } = useForm({
    defaultValues: {
      events: Object.fromEntries(EVENT_GROUPS.flatMap((g) => g.keys).map(([k]) => [k, toLocalInput(call.events[k])])),
      moves: { discharge: call.moves.discharge || '', load: call.moves.load || '', shift: call.moves.shift || '' },
      deductibleDelayHours: call.deductibleDelayHours || '',
      terminalSlaMph: call.terminalSlaMph ?? '',
      arrivalRob: { vlsfo: call.arrivalRob.vlsfo ?? '', mgo: call.arrivalRob.mgo ?? '', freshwater: call.arrivalRob.freshwater ?? '' },
      departureRob: { vlsfo: call.departureRob.vlsfo ?? '', mgo: call.departureRob.mgo ?? '', freshwater: call.departureRob.freshwater ?? '' },
      draft: { fore: call.draft.fore ?? '', aft: call.draft.aft ?? '' },
      remarks: call.remarks || '',
    },
  });

  const save = useMutation({
    mutationFn: (v) => trackingService.saveCall(voyageId, idx, {
      events: Object.fromEntries(Object.entries(v.events).map(([k, val]) => [k, fromLocalInput(val)])),
      moves: { discharge: numOrNull(v.moves.discharge), load: numOrNull(v.moves.load), shift: numOrNull(v.moves.shift) },
      deductibleDelayHours: numOrNull(v.deductibleDelayHours),
      terminalSlaMph: numOrNull(v.terminalSlaMph),
      arrivalRob: Object.fromEntries(ROB.map(([k]) => [k, numOrNull(v.arrivalRob[k])])),
      departureRob: Object.fromEntries(ROB.map(([k]) => [k, numOrNull(v.departureRob[k])])),
      draft: { fore: numOrNull(v.draft.fore), aft: numOrNull(v.draft.aft) },
      remarks: v.remarks || null,
    }),
    onSuccess: () => { toast.success('Port call saved'); onSaved?.(); onClose?.(); },
    onError: (e) => showErrorToast(e, 'update'),
  });

  const span = useMutation({
    mutationFn: ({ kind, op, id, body }) => (
      kind === 'offHire'
        ? (op === 'add' ? trackingService.addOffHire(voyageId, idx, body) : trackingService.removeOffHire(voyageId, idx, id))
        : (op === 'add' ? trackingService.addDelay(voyageId, idx, body) : trackingService.removeDelay(voyageId, idx, id))
    ),
    onSuccess: () => onSaved?.(),
    onError: (e) => showErrorToast(e, 'update'),
  });
  const run = async (args) => { try { await span.mutateAsync(args); return true; } catch { return false; } };

  const numField = (name, label, props = {}) => (
    <div key={name}><label className={lc}>{label}</label><input type="number" min="0" step="any" className={ic} {...register(name)} {...props} /></div>
  );

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} className="flex flex-col gap-5" noValidate>
      <p className="text-[12px] text-gray-500">Times are in your local time. Leave a field empty if it has not happened yet. Actual events must stay in order (EOSP, NOR, POB, ATB, ops, POB out, ATD).</p>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        {EVENT_GROUPS.map((g) => (
          <fieldset key={g.title} className="rounded-lg border border-gray-200 px-3 py-3 flex flex-col gap-2.5">
            <legend className="text-[11px] font-bold text-gray-500 uppercase tracking-wider px-1">{g.title}</legend>
            {g.keys.map(([key, label]) => (
              <div key={key}><label className={lc}>{label}</label><input type="datetime-local" className={ic} {...register(`events.${key}`)} /></div>
            ))}
          </fieldset>
        ))}
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {numField('moves.discharge', 'Moves — discharge')}
        {numField('moves.load', 'Moves — load')}
        {numField('moves.shift', 'Moves — shifting')}
        {numField('deductibleDelayHours', 'Deductible delays (h)')}
        {numField('terminalSlaMph', 'Terminal SLA (moves / h)')}
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {ROB.map(([k, label]) => numField(`arrivalRob.${k}`, `Arrival ROB — ${label}`))}
        {ROB.map(([k, label]) => numField(`departureRob.${k}`, `Departure ROB — ${label}`))}
        {numField('draft.fore', 'Draft fore (m)')}
        {numField('draft.aft', 'Draft aft (m)')}
      </div>

      <div><label className={lc}>Remarks</label><textarea rows={2} maxLength={1000} className={ic} {...register('remarks')} /></div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
        <Button type="submit" loading={save.isPending}>Save port call</Button>
      </div>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))' }}>
        <SpanList title="Off-hire events" hint="Vessel-side stoppage (engine, generator, crew). Hours and fuel are deducted from the hire statement."
          items={call.offHire.events} busy={span.isPending}
          onAdd={(body) => run({ kind: 'offHire', op: 'add', body })} onRemove={(id) => run({ kind: 'offHire', op: 'remove', id })} />
        <SpanList title="Port delays" hint="Crane breakdown, waiting for trucks, bad weather. Enter the deductible total above."
          items={call.delays} busy={span.isPending}
          onAdd={(body) => run({ kind: 'delays', op: 'add', body })} onRemove={(id) => run({ kind: 'delays', op: 'remove', id })} />
      </div>
    </form>
  );
}
