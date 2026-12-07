'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useEffect, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { bookingsService }       from '@/services/bookings.service';
import { customersService } from '@/services/customers.service';
import { useBookingLookups }     from '@/hooks/useBookingLookups';
import RoundRoutePicker, { validateRoute } from './RoundRoutePicker';
import { fixedRouteStart, validateFixedRoute } from '@/utils/voyagePortChoices';
import { BOOKING_STATUS }        from '@/utils/constants';
import { getVoyageLabel }        from '@/utils/voyageLabel';

const fmt      = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtMoney = (n) => n != null ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';

const ic = (err) =>
  `w-full text-[13px] border rounded-lg px-3 py-2 bg-white text-gray-800
   focus:outline-none focus:ring-2 transition
   ${err ? 'border-red-400 focus:ring-red-400/20' : 'border-gray-200 focus:border-teal-500 focus:ring-teal-500/10'}`;
const lc = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
const ec = 'mt-1 text-[11px] text-red-500';

// Sprint 042 — standardized on a single required-only convention: red
// asterisk for required, nothing at all for optional (the `optional` prop
// is intentionally no longer rendered).
function FieldLabel({ children, required }) {
  return (
    <label className={lc}>
      {children}
      {required && <span className="text-red-400 ml-0.5">*</span>}
    </label>
  );
}

const SectionCard = ({ title, children }) => (
  <div className="rounded-xl border border-gray-100 bg-gray-50/60 p-4 flex flex-col gap-4">
    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">{title}</p>
    {children}
  </div>
);

/**
 * `presets` (optional, Voyage Details quick actions): { fixed: { round, voyage, calls, nextIndex } }.
 * With it the route is fixed to that voyage (see RoundRoutePicker) and the voyage is always sent as voyageId.
 */
export default function BookingForm({ item, onSuccess, onCancel, presets = null }) {
  const qc        = useQueryClient();
  const isEditing = !!item;
  const isLocked  = ['Cancelled', 'Final Loading'].includes(item?.status);
  const fixed     = !isEditing ? presets?.fixed || null : null;
  const [capacityWarning, setCapacityWarning] = useState(null);
  // Bookings sprint 2026-11-10: round + the booking's own POL/POD; the voyage is assigned by the server
  const [route, setRoute] = useState(() => fixed
    ? fixedRouteStart({ roundId: fixed.round._id, voyageId: fixed.voyage._id, calls: fixed.calls, nextIndex: fixed.nextIndex })
    : { roundId: '', polId: '', podId: '', voyageId: '' });
  const [routeErrors, setRouteErrors] = useState({});

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm({
    defaultValues: {
      partnerId:       item?.partnerId?._id      || item?.partnerId      || '',
      agentId:         item?.agentId?._id        || item?.agentId        || '',
      customerId:      item?.customerId?._id     || item?.customerId     || '',
      shipper:         item?.shipper             || '',
      consignee:       item?.consignee           || '',
      carrierName:     item?.carrierName         || '',
      containerTypeId: item?.containerTypeId?._id || item?.containerTypeId || '',
      // Sprint 024: quantity removed from form — each booking = 1 container
      freightRate:     item?.freightRate         || 0,
      commodity:       item?.commodity           || '',
      containerNumber: item?.containerNumber     || '',
      vgm:             item?.vgm                ?? '',
      dg:              item?.dg                  ?? false,
      imdgCode:        item?.imdgCode             ?? '',    // Sprint 026: replaces dgPercent
      containerStatus: item?.containerStatus     || '',
      remarks:         item?.remarks             || '',
      status:          item?.status              || 'Pending',
    },
  });

  const watchedFreight  = watch('freightRate');
  const watchedDg       = watch('dg');
  // Sprint 024: totalFreight = freightRate (flat per container, no quantity multiplier)
  const liveTotal       = useMemo(
    () => Number(watchedFreight) || 0,
    [watchedFreight]
  );

  // Pick-lists (also work for partner users): agents, open rounds, container types, the round's ports, partners
  const { agents, rounds, containerTypes, ports, partners, isPartnerUser } = useBookingLookups(route.roundId);

  // Customers (optional end customer / shipper)
  const { data: customerData } = useQuery({
    queryKey: ['customers-dropdown'],
    queryFn:  () => customersService.list({ limit: 200, status: 'Active' }).then(r => r.data.data),
    enabled:  !isPartnerUser, // partner users cannot reach the customers module
  });
  const customers = customerData || [];

  const mutation = useMutation({
    mutationFn: (data) =>
      isEditing
        ? bookingsService.update(item._id, data)
        : bookingsService.create(data),
    onSuccess: (res) => {
      toast.success(isEditing ? 'Booking updated' : 'Booking created');
      qc.invalidateQueries(['bookings']);
      // Sprint 022: server attaches _capacityWarning if enforcement=warn and segment overbooked
      const warn = res.data.data?._capacityWarning;
      if (warn) {
        setCapacityWarning(warn);
        // Do not call onSuccess yet — let user see the warning first
      } else {
        onSuccess?.(res.data.data);
      }
    },
    onError: (e) => showErrorToast(e, 'save'),
  });

  const onSubmit = (data) => {
    setCapacityWarning(null);
    const { totalFreight: _ignored, partnerId, ...payload } = data;
    if (isEditing) {
      // POL/POD, voyage and round are fixed at creation
      mutation.mutate({ ...payload, customerId: payload.customerId || null, ...(isPartnerUser ? {} : { partnerId: partnerId || null }) });
      return;
    }
    const errs = fixed ? validateFixedRoute(route, fixed.calls) : validateRoute(route);
    setRouteErrors(errs);
    if (Object.keys(errs).length) return;
    mutation.mutate({
      ...payload, ...route, voyageId: route.voyageId || undefined,
      polLegKey: route.polLegKey || undefined, podLegKey: route.podLegKey || undefined,
      customerId: payload.customerId || null,
      ...(isPartnerUser ? {} : { partnerId: partnerId || undefined }),
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-5">

      {/* Locked banner */}
      {isLocked && (
        <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3">
          <svg className="w-4 h-4 text-blue-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
          </svg>
          <p className="text-sm text-blue-700">
            {item?.status === 'Final Loading'
              ? 'This booking is on the Final Loading manifest and cannot be edited.'
              : 'Cancelled bookings cannot be edited.'}
          </p>
        </div>
      )}

      {/* Capacity warning banner (Sprint 022 — warn mode) */}
      {capacityWarning && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
            </svg>
            <div className="flex-1">
              <p className="text-[12px] font-bold text-amber-700 mb-1">Capacity Warning</p>
              <p className="text-[12px] text-amber-700">
                Booking was saved but it exceeds vessel capacity on voyage <strong>{getVoyageLabel(capacityWarning.voyage)}</strong>.
                Added <strong>{capacityWarning.addedTEU} TEU</strong>; remaining after this booking:{' '}
                <strong className="text-red-600">{capacityWarning.voyage?.remainingAfter} TEU</strong>.
              </p>
              <p className="text-[11px] text-amber-600 mt-1">
                Contact your operations team to review vessel capacity for this round.
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setCapacityWarning(null); onSuccess?.(); }}
              className="text-amber-600 hover:text-amber-800 text-xs font-semibold flex-shrink-0"
            >
              OK, close
            </button>
          </div>
        </div>
      )}

      {/* ── Round / route ──────────────────────────────────────────── */}
      <SectionCard title="Round / Route">
        {isEditing ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Voyage', val: <span className="mono font-bold text-teal-600">{getVoyageLabel(item?.voyageId) || '—'}</span> },
              { label: 'Direction', val: item?.voyageId?.direction ? `${item.voyageId.direction}bound` : '—' },
              { label: 'POL', val: item?.polId?.name ? `${item.polId.name}${item.polId.code ? ` (${item.polId.code})` : ''}` : '—' },
              { label: 'POD', val: item?.podId?.name ? `${item.podId.name}${item.podId.code ? ` (${item.podId.code})` : ''}` : '—' },
            ].map(({ label, val }) => (
              <div key={label} className="bg-white border border-gray-200 rounded-lg px-3 py-2">
                <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">{label}</p>
                <p className="text-[13px] font-medium text-gray-700">{val}</p>
              </div>
            ))}
            <p className="col-span-full text-[11px] text-amber-500">Round, ports and voyage cannot be changed on an existing booking — create a new one for a different route</p>
          </div>
        ) : (
          <RoundRoutePicker value={route} onChange={setRoute} rounds={rounds} ports={ports} errors={routeErrors} fixed={fixed} />
        )}
      </SectionCard>

      {/* ── Parties ────────────────────────────────────────────────── */}
      <SectionCard title="Parties">
        <div>
          <FieldLabel required>Agent</FieldLabel>
          <DropSelect
            {...register('agentId', { required: 'Agent is required' })}
            disabled={isLocked}
            className={`${ic(errors.agentId)} cursor-pointer`}
          >
            <option value="">Select agent…</option>
            {agents.map(a => (
              <option key={a._id} value={a._id}>
                {a.agentCode ? `${a.agentCode} — ` : ''}{a.agentName}
              </option>
            ))}
          </DropSelect>
          {errors.agentId && <p className={ec}>{errors.agentId.message}</p>}
        </div>

        {!isPartnerUser && (
          <div className="mt-4">
            <FieldLabel>Partner (booking given to us by)</FieldLabel>
            <DropSelect {...register('partnerId')} disabled={isLocked} className={`${ic(false)} cursor-pointer`}>
              <option value="">No partner</option>
              {partners.map(p => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
            </DropSelect>
          </div>
        )}

        {!isPartnerUser && (
          <div className="mt-4">
            <FieldLabel>Customer (optional)</FieldLabel>
            <DropSelect {...register('customerId')} disabled={isLocked} className={`${ic(false)} cursor-pointer`}>
              <option value="">No customer selected</option>
              {customers.map(c => (
                <option key={c._id} value={c._id}>{c.customerCode} — {c.customerName} ({c.customerType})</option>
              ))}
            </DropSelect>
          </div>
        )}

        {/* Carrier Name — new Sprint 017 */}
        <div>
          <FieldLabel optional>Carrier Name</FieldLabel>
          <input
            {...register('carrierName')}
            placeholder="e.g. MSC, Maersk, COSCO"
            disabled={isLocked}
            className={ic(false)}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            {/* Shipper is now optional */}
            <FieldLabel optional>Shipper</FieldLabel>
            <input
              {...register('shipper')}
              placeholder="Shipper company name"
              disabled={isLocked}
              className={ic(false)}
            />
          </div>
          <div>
            {/* Consignee is now optional */}
            <FieldLabel optional>Consignee</FieldLabel>
            <input
              {...register('consignee')}
              placeholder="Consignee company name"
              disabled={isLocked}
              className={ic(false)}
            />
          </div>
        </div>
      </SectionCard>

      {/* ── Cargo & Freight ────────────────────────────────────────── */}
      <SectionCard title="Cargo & Freight">
        <div>
          <FieldLabel required>Container Type</FieldLabel>
          <DropSelect
            {...register('containerTypeId', { required: 'Container type is required' })}
            disabled={isLocked}
            className={`${ic(errors.containerTypeId)} cursor-pointer`}
          >
            <option value="">Select container type…</option>
            {containerTypes.map(ct => (
              <option key={ct._id} value={ct._id}>{ct.code} — {ct.size} {ct.type}</option>
            ))}
          </DropSelect>
          {errors.containerTypeId && <p className={ec}>{errors.containerTypeId.message}</p>}
        </div>

        {/* Freight Rate — Sprint 024: quantity removed (1 booking = 1 container, totalFreight = rate) */}
        <div>
          <FieldLabel required>Freight Rate ($)</FieldLabel>
          <input
            type="number" min="0" step="0.01"
            {...register('freightRate', {
              required: 'Required',
              min: { value: 0, message: 'Min 0' },
              valueAsNumber: true,
            })}
            disabled={isLocked}
            className={ic(errors.freightRate)}
          />
          {errors.freightRate && <p className={ec}>{errors.freightRate.message}</p>}
        </div>

        {/* Live total */}
        <div className="flex items-center justify-between bg-teal-50 border border-teal-200 rounded-xl px-4 py-3">
          <div>
            <p className="text-[11px] font-semibold text-teal-600 uppercase tracking-wider">Total Freight</p>
            <p className="text-[11px] text-teal-500 mt-0.5">Rate per container — computed by server on save</p>
          </div>
          <span className="text-xl font-bold text-teal-700 mono">{fmtMoney(liveTotal)}</span>
        </div>

        <div>
          <FieldLabel optional>Commodity</FieldLabel>
          <input
            {...register('commodity')}
            placeholder="e.g. Electronics, Textiles…"
            disabled={isLocked}
            className={ic(false)}
          />
        </div>

        {/* Container Number — required, primary ref */}
        <div>
          <FieldLabel required>Container Number</FieldLabel>
          <input
            {...register('containerNumber', { required: 'Container number is required' })}
            placeholder="e.g. MSCU1234567"
            disabled={isLocked}
            className={`${ic(errors.containerNumber)} uppercase`}
          />
          {errors.containerNumber && <p className={ec}>{errors.containerNumber.message}</p>}
        </div>

        {/* VGM + Container Status in a row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FieldLabel optional>VGM (kg)</FieldLabel>
            <input
              type="number" min="0" step="0.01"
              {...register('vgm', { min: { value: 0, message: 'Min 0' } })}
              placeholder="Verified Gross Mass in kg"
              disabled={isLocked}
              className={ic(errors.vgm)}
            />
            {errors.vgm && <p className={ec}>{errors.vgm.message}</p>}
          </div>
          <div>
            <FieldLabel optional>Container Status</FieldLabel>
            <DropSelect
              {...register('containerStatus')}
              disabled={isLocked}
              className={`${ic(false)} cursor-pointer`}
            >
              <option value="">Select status…</option>
              {['Full', 'Empty'].map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </DropSelect>
          </div>
        </div>

        {/* Hazardous toggle — Sprint 026: dg field name kept, label changed to Hazardous */}
        <div className="rounded-xl border border-gray-100 bg-white p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[12px] font-semibold text-gray-700">Hazardous Cargo</p>
              <p className="text-[11px] text-gray-400 mt-0.5">Does this shipment contain hazardous cargo?</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !watchedDg;
                setValue('dg', next, { shouldValidate: true });
                if (!next) setValue('imdgCode', '');
              }}
              disabled={isLocked}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                watchedDg ? 'bg-red-500' : 'bg-gray-200'
              } disabled:opacity-50`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                watchedDg ? 'translate-x-6' : 'translate-x-1'
              }`}/>
            </button>
          </div>

          {watchedDg && (
            <div>
              <FieldLabel required>IMDG Code</FieldLabel>
              <input
                type="text"
                {...register('imdgCode', {
                  required: { value: true, message: 'IMDG Code is required when Hazardous is active' },
                  maxLength: { value: 50, message: 'Max 50 characters' },
                })}
                placeholder="e.g. 3.1, UN1203 Class 3"
                disabled={isLocked}
                className={ic(errors.imdgCode)}
              />
              {errors.imdgCode && <p className={ec}>{errors.imdgCode.message}</p>}
            </div>
          )}
        </div>

        <div>
          <FieldLabel optional>Remarks</FieldLabel>
          <textarea
            {...register('remarks')}
            rows={3}
            placeholder="Optional notes…"
            disabled={isLocked}
            className={`${ic(false)} resize-none`}
          />
        </div>
      </SectionCard>

      {/* ── Status (edit only) ─────────────────────────────────────── */}
      {isEditing && !isPartnerUser && (
        <div>
          <FieldLabel>Status</FieldLabel>
          <DropSelect
            {...register('status')}
            disabled={isLocked}
            className={`${ic(false)} cursor-pointer`}
          >
            {BOOKING_STATUS.map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </DropSelect>
        </div>
      )}

      {/* ── Actions ────────────────────────────────────────────────── */}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="btn btn-secondary btn-md">Cancel</button>
        <button
          type="submit"
          disabled={mutation.isPending || isLocked}
          className="btn btn-primary btn-md flex items-center gap-1.5"
        >
          {mutation.isPending ? (
            <><svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
            </svg>Saving…</>
          ) : isEditing ? 'Save Changes' : 'Create Booking'}
        </button>
      </div>
    </form>
  );
}
