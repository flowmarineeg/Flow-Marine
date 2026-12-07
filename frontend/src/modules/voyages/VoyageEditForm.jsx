'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { getVoyageLabel } from '@/utils/voyageLabel';
import { voyagesService } from '@/services/voyages.service';
import { usePermission } from '@/context/PermissionContext';
import { VOYAGE_STATUS } from '@/utils/constants';

// Valid next status transitions (mirrors backend)
const TRANSITIONS = {
  Scheduled:    ['Departed', 'Cancelled'],
  Departed:     ['In Transit', 'Arrived', 'Cancelled'],
  'In Transit': ['Arrived', 'Cancelled'],
  Arrived:      ['Completed'],
  Completed:    [],
  Cancelled:    [],
};

const toInputDate = (d) => d ? new Date(d).toISOString().slice(0, 16) : '';

const lc  = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
const ic  = (err) =>
  `w-full text-[13.5px] border rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:ring-2 transition
   ${err ? 'border-red-400 focus:ring-red-500/10' : 'border-gray-200 focus:border-teal-500 focus:ring-teal-500/10'}`;

export default function VoyageEditForm({ voyage, onSuccess, onCancel }) {
  const { can } = usePermission();
  // voyages:override (granted per-role via Roles → Permissions, or implicit
  // for SuperAdmin) is an additive escape hatch: it frees the status dropdown
  // to any VOYAGE_STATUS value, including reversing a Cancelled/Completed
  // voyage. Everyone else keeps today's forward-only TRANSITIONS behavior.
  const canOverride = can('voyages', 'override');
  const wouldBeLocked = (TRANSITIONS[voyage.status] || []).length === 0;
  const allowedStatuses = canOverride
    ? VOYAGE_STATUS
    : [voyage.status, ...(TRANSITIONS[voyage.status] || [])];

  const { register, handleSubmit, control, formState: { errors } } = useForm({
    defaultValues: {
      etd:        toInputDate(voyage.etd),
      eta:        toInputDate(voyage.eta),
      etp:        toInputDate(voyage.etp),
      atd:        toInputDate(voyage.atd),
      ata:        toInputDate(voyage.ata),
      status:     voyage.status,
      voyageCode: voyage.voyageCode || '',
      voyageName: voyage.voyageName || '',
    },
  });

  const watchedStatus = useWatch({ control, name: 'status' });

  // Per-port dates (arrival / departure at each port of the run)
  const [callDates, setCallDates] = useState(() => Object.fromEntries(
    (voyage.portCalls || []).map(c => [c.legKey, { eta: toInputDate(c.eta), etd: toInputDate(c.etd) }])
  ));
  const setDate = (legKey, field, value) => setCallDates(prev => ({ ...prev, [legKey]: { ...prev[legKey], [field]: value } }));

  const mutation = useMutation({
    mutationFn: (data) => voyagesService.update(voyage._id, {
      ...data,
      portCalls: (voyage.portCalls || []).map(c => ({ legKey: c.legKey, eta: callDates[c.legKey]?.eta || null, etd: callDates[c.legKey]?.etd || null })),
    }),
    onSuccess:  (res) => {
      const c = res?.data?.data?.cancelled;
      toast.success(c ? `Voyage cancelled — ${c.bookings} booking(s) and ${c.estimates} estimate(s) cancelled with it` : 'Voyage updated');
      // Schedule conflicts are warnings, not errors (the API still saved the voyage)
      (res?.data?.data?.warnings || []).forEach(w => toast(w, { icon: '⚠️', duration: 6000 }));
      onSuccess?.();
    },
    onError:    (e) => showErrorToast(e, 'update'),
  });

  return (
    <form onSubmit={handleSubmit(d => mutation.mutate(d))} className="flex flex-col gap-5">

      {/* Read-only voyage info */}
      <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
        <div className="grid grid-cols-2 gap-3 text-sm mb-3">
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Voyage No</p>
            <p className="mono font-bold text-gray-700">{getVoyageLabel(voyage)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Round</p>
            <p className="mono font-semibold text-teal-600">{voyage.roundId?.roundNumber || '—'} <span className="font-normal text-teal-500">({voyage.roundId?.roundName || '(unnamed)'})</span></p>
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Port of Loading</p>
            <p className="font-medium text-gray-700">
              {voyage.polId?.name}
              {voyage.polId?.code && <span className="text-gray-400 text-xs mono ml-1">{voyage.polId.code}</span>}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Port of Discharge</p>
            <p className="font-medium text-gray-700">
              {voyage.podId?.name}
              {voyage.podId?.code && <span className="text-gray-400 text-xs mono ml-1">{voyage.podId.code}</span>}
            </p>
          </div>
        </div>
        {/* Direction + sequence */}
        <div className="pt-2 border-t border-gray-100 flex items-center gap-2">
          {voyage.direction && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-700">{voyage.direction}bound</span>
          )}
          <span className="text-[11px] text-gray-400">Sequence #{voyage.sequence}</span>
        </div>
      </div>

      {/* Status */}
      <div>
        <label className={lc}>Status</label>
        <DropSelect {...register('status')} className={`${ic(false)} cursor-pointer`}>
          {allowedStatuses.map(s => (
            <option key={s} value={s}>{s}{s === voyage.status ? ' (current)' : ''}</option>
          ))}
        </DropSelect>
        {watchedStatus === 'Cancelled' && voyage.status !== 'Cancelled' && (
          <p className="mt-1 text-[11px] text-red-500">
            Cancelling this voyage also cancels <strong>all of its bookings and estimates</strong>. It is refused if one of them is on a live invoice.
          </p>
        )}
        {!canOverride && allowedStatuses.length <= 1 && (
          <p className="mt-1 text-[11px] text-amber-500">No further status transitions available</p>
        )}
        {canOverride && wouldBeLocked && (
          <p className="mt-1 text-[11px] text-pink-600">
            Admin override active — this voyage would normally have no further transitions from
            {` "${voyage.status}"`}, but your Override permission allows setting any status anyway.
          </p>
        )}
      </div>

      {/* Voyage Name + Code */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={lc}>Voyage Name</label>
          <input
            {...register('voyageName')}
            placeholder="e.g. Jeddah Coffee Leg"
            className={ic(false)}
          />
        </div>
        <div>
          <label className={lc}>
            Voyage Code
          </label>
          <input
            {...register('voyageCode')}
            placeholder="e.g. V2025-001"
            className={ic(false)}
          />
        </div>
      </div>

      {/* ETD / ETA */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={lc}>ETD <span className="text-gray-300 font-normal normal-case text-[10px]">Estimated Departure</span></label>
          <input type="datetime-local" {...register('etd')} className={ic(false)} />
        </div>
        <div>
          <label className={lc}>ETA <span className="text-gray-300 font-normal normal-case text-[10px]">Estimated Arrival</span></label>
          <input type="datetime-local" {...register('eta')} className={ic(false)} />
        </div>
      </div>

      {/* ETP — full width */}
      <div>
        <label className={lc}>
          ETP
          <span className="ml-1.5 text-gray-300 font-normal normal-case text-[10px]">Estimated Time of Port</span>
        </label>
        <input type="datetime-local" {...register('etp')} className={ic(false)} />
      </div>

      {/* ATD / ATA */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={lc}>ATD <span className="text-gray-300 font-normal normal-case text-[10px]">Actual Departure</span></label>
          <input type="datetime-local" {...register('atd')} className={ic(false)} />
        </div>
        <div>
          <label className={lc}>ATA <span className="text-gray-300 font-normal normal-case text-[10px]">Actual Arrival</span></label>
          <input type="datetime-local" {...register('ata')} className={ic(false)} />
        </div>
      </div>

      {/* Port calls */}
      {(voyage.portCalls || []).length > 0 && (
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 text-[11px] font-semibold text-gray-400 uppercase tracking-wider">Port calls (ETA / ETD per port)</div>
          <div className="divide-y divide-gray-100">
            {voyage.portCalls.map((c, i) => (
              <div key={c.legKey} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center px-4 py-2">
                <div className="text-sm text-gray-700">{c.portName || '—'}</div>
                <input type="datetime-local" aria-label={`ETA ${c.portName}`} disabled={i === 0} value={callDates[c.legKey]?.eta || ''} onChange={e => setDate(c.legKey, 'eta', e.target.value)} className={`${ic(false)} disabled:bg-gray-50 disabled:text-gray-300`} />
                <input type="datetime-local" aria-label={`ETD ${c.portName}`} disabled={i === voyage.portCalls.length - 1} value={callDates[c.legKey]?.etd || ''} onChange={e => setDate(c.legKey, 'etd', e.target.value)} className={`${ic(false)} disabled:bg-gray-50 disabled:text-gray-300`} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="btn btn-secondary btn-md">Cancel</button>
        <button
          type="submit"
          disabled={mutation.isPending}
          className="btn btn-primary btn-md flex items-center gap-1.5"
        >
          {mutation.isPending ? (
            <><svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
            </svg>Saving…</>
          ) : (
            <><svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" d="M5 13l4 4L19 7"/>
            </svg>Save Voyage</>
          )}
        </button>
      </div>
    </form>
  );
}
