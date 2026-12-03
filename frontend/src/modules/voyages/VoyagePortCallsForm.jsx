'use client';

import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { voyagesService } from '@/services/voyages.service';
import { getVoyageLabel } from '@/utils/voyageLabel';
import { isCustom, listProblem } from '@/utils/portCallList';
import PortCallsEditor from './PortCallsEditor';

const toInputDate = (d) => (d ? new Date(d).toISOString().slice(0, 16) : ''); // same convention as VoyageEditForm

/**
 * Change the port-call list of an existing voyage (sprint voyage-port-calls-2026-12-03, owner D3): allowed also with
 * bookings, as long as every live booking keeps its POL before its POD (the server refuses otherwise and names them).
 * Start and end stay fixed. Capacity warnings from the server are shown after the save.
 */
export default function VoyagePortCallsForm({ voyage, onSuccess, onCancel }) {
  const roundId = String(voyage.roundId?._id || voyage.roundId);
  const { data: legs = [], isLoading } = useQuery({
    queryKey: ['round-route-ports', roundId],
    queryFn:  () => voyagesService.getRoundRoutePorts(roundId).then((r) => r.data.data),
    staleTime: 60 * 1000,
  });
  const [keys, setKeys] = useState(() => (voyage.portCalls || []).map((c) => c.legKey));
  const [dates, setDates] = useState(() => Object.fromEntries((voyage.portCalls || []).map((c) => [c.legKey, { eta: toInputDate(c.eta), etd: toInputDate(c.etd) }])));
  const setDate = (k, f, v) => setDates((d) => ({ ...d, [k]: { ...d[k], [f]: v } }));

  const problem = legs.length ? listProblem(legs, keys) : null;
  const custom = legs.length > 0 && isCustom(legs, voyage.fromLegKey, voyage.toLegKey, keys);

  const mutation = useMutation({
    mutationFn: () => voyagesService.setPortCalls(voyage._id, {
      portCallKeys: keys,
      portCalls: keys.map((k) => ({ legKey: k, eta: dates[k]?.eta || null, etd: dates[k]?.etd || null })),
    }),
    onSuccess: (res) => {
      toast.success('Port calls saved');
      (res?.data?.data?.warnings || []).forEach((w) => toast(w, { icon: '⚠️', duration: 8000 }));
      onSuccess?.();
    },
    onError: (e) => showErrorToast(e, 'update'),
  });

  if (isLoading) return <p className="text-sm text-gray-400">Loading the round legs…</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-teal-50 border border-teal-200 rounded-xl px-4 py-3 text-sm text-teal-800">
        <span className="mono font-bold">{voyage.voyageNumber}</span> {getVoyageLabel(voyage) !== voyage.voyageNumber && <>({getVoyageLabel(voyage)})</>} · {voyage.direction || '—'}bound · {voyage.status}
      </div>
      <PortCallsEditor legs={legs} keys={keys} onKeys={setKeys} dates={dates} onDate={setDate} isCustom={custom}
        note="Bookings on this voyage must keep their POL before their POD; if a change would break one, saving is refused and the booking is named. Capacity is recalculated after the save." />
      <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
        <button type="button" onClick={onCancel} className="btn btn-secondary btn-md">Cancel</button>
        <button type="button" onClick={() => mutation.mutate()} disabled={mutation.isPending || !!problem} className="btn btn-primary btn-md">
          {mutation.isPending ? 'Saving…' : 'Save port calls'}
        </button>
      </div>
    </div>
  );
}
