// Port call fields of the Tracking tab (docs/tracking/tracking.md): the 14 timestamps in four phases, and small formatters.

/** The doc's four phases; [key, label] pairs match the backend EVENT_KEYS. */
export const EVENT_GROUPS = [
  { title: '1. Pre-arrival & sea passage', keys: [['etdLastPort', 'ETD (last port)'], ['atdLastPort', 'ATD / COSP (last port)'], ['etaNextPort', 'ETA (this port)']] },
  { title: '2. Arrival & anchorage', keys: [['eosp', 'ATA / EOSP'], ['norTendered', 'NOR tendered'], ['etb', 'ETB']] },
  { title: '3. Berthing & cargo operations', keys: [['pobInbound', 'POB (inbound)'], ['atb', 'ATB (all fast)'], ['opsCommenced', 'Ops commenced'], ['opsCompleted', 'Ops completed']] },
  { title: '4. Departure', keys: [['etdCurrentPort', 'ETD (this port)'], ['pobOutbound', 'POB (outbound)'], ['atdLastLine', 'ATD (last line)'], ['cosp', 'COSP (outward)']] },
];

export const fmtDT = (d) => (d
  ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—');

/** 36 -> "36 h", 1.5 -> "1.5 h"; null -> dash. */
export const hoursLabel = (h) => (h == null ? '—' : `${Number(h).toLocaleString('en-US', { maximumFractionDigits: 1 })} h`);

/** ISO date -> value of <input type="datetime-local"> in the user's local time ('' when empty). */
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** datetime-local value -> ISO string (null when empty). */
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
