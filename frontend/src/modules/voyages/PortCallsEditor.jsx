'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState } from 'react';
import { moveKey, removeKey, addKey, unusedLegs, listProblem } from '@/utils/portCallList';

const ic = 'w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:border-teal-500 focus:ring-teal-500/10 transition disabled:bg-gray-50 disabled:text-gray-300';
const iconBtn = 'w-7 h-7 inline-flex items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed';

/**
 * Editable port-call list of a voyage (sprint voyage-port-calls-2026-12-03): the calls are round legs; the first and
 * last stay fixed (start / end port); the ones between can be removed, moved up / down, and any unused round leg can be
 * added. Per-call ETA / ETD as before.
 * legs: round-ports rows; keys / onKeys: the ordered legKeys; dates / onDate(legKey, 'eta'|'etd', value).
 */
export default function PortCallsEditor({ legs, keys, onKeys, dates, onDate, isCustom = false, note = null }) {
  const [adding, setAdding] = useState('');
  const byKey = new Map(legs.map((l) => [l.legKey, l]));
  const unused = unusedLegs(legs, keys);
  const problem = listProblem(legs, keys);
  const last = keys.length - 1;

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <div className="px-4 py-2 bg-gray-50 text-[11px] font-semibold text-gray-400 uppercase tracking-wider flex flex-wrap gap-2 items-center">
        <span>Port calls — {keys.length} ports, {byKey.get(keys[0])?.name} → {byKey.get(keys[last])?.name}</span>
        {isCustom && <span className="normal-case tracking-normal font-semibold text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">custom order</span>}
      </div>
      <div className="divide-y divide-gray-100">
        {keys.map((k, i) => {
          const c = byKey.get(k) || { legKey: k, name: k };
          const fixed = i === 0 || i === last;
          return (
            <div key={k} className="grid grid-cols-1 sm:grid-cols-[auto_1fr_1fr_1fr_auto] gap-2 items-center px-4 py-2">
              <div className="flex gap-1">
                <button type="button" className={iconBtn} title="Move up" aria-label={`Move ${c.name} up`} disabled={fixed || i === 1} onClick={() => onKeys(moveKey(keys, i, -1))}>↑</button>
                <button type="button" className={iconBtn} title="Move down" aria-label={`Move ${c.name} down`} disabled={fixed || i === last - 1} onClick={() => onKeys(moveKey(keys, i, 1))}>↓</button>
              </div>
              <div className="text-sm text-gray-700">
                <span className="text-[10px] font-bold text-gray-400 mr-1.5">{i + 1}.</span>
                <span className="text-[10px] font-bold text-teal-700 mr-1.5">Leg {c.sequence ?? '?'}</span>{c.name}
                {i === 0 && <span className="ml-1.5 text-[10px] text-gray-400">start</span>}
                {i === last && <span className="ml-1.5 text-[10px] text-gray-400">end</span>}
              </div>
              <input type="datetime-local" aria-label={`ETA ${c.name}`} disabled={i === 0}
                value={dates[k]?.eta || ''} onChange={(e) => onDate(k, 'eta', e.target.value)} className={ic} title="ETA at this port" />
              <input type="datetime-local" aria-label={`ETD ${c.name}`} disabled={i === last}
                value={dates[k]?.etd || ''} onChange={(e) => onDate(k, 'etd', e.target.value)} className={ic} title="ETD from this port" />
              <button type="button" disabled={fixed} onClick={() => onKeys(removeKey(keys, i))}
                className="text-[12px] text-red-500 hover:underline disabled:invisible">Remove</button>
            </div>
          );
        })}
      </div>
      <div className="px-4 py-2 bg-gray-50 flex flex-wrap items-center gap-2">
        <DropSelect value={adding} onChange={(e) => setAdding(e.target.value)} className={`${ic} sm:w-auto cursor-pointer`} disabled={!unused.length} aria-label="Round leg to add">
          <option value="">{unused.length ? 'Add a port of the round…' : 'Every round port is already called'}</option>
          {unused.map((l) => <option key={l.legKey} value={l.legKey}>Leg {l.sequence} — {l.name}{l.code ? ` (${l.code})` : ''}</option>)}
        </DropSelect>
        <button type="button" disabled={!adding} onClick={() => { onKeys(addKey(keys, adding)); setAdding(''); }}
          className="text-[12px] font-semibold text-teal-600 hover:underline disabled:text-gray-300 disabled:no-underline">+ Add port call</button>
        <span className="text-[11px] text-gray-400">Added before the end port; move it with ↑ ↓. Dates optional: left ETA, right ETD.</span>
      </div>
      {problem && <p className="px-4 py-1.5 text-[11px] text-red-500">{problem}</p>}
      {note && <p className="px-4 py-1.5 text-[11px] text-gray-500 border-t border-gray-100">{note}</p>}
    </div>
  );
}
