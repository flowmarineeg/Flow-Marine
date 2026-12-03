'use client';

import { useState } from 'react';
import { vesselsService } from '@/services/vessels.service';

const lc = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
const ic = 'w-full text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:border-teal-500 focus:ring-teal-500/10 transition';
const fileIc = 'block w-full text-[12px] text-gray-500 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-teal-700';
const link = 'text-[12px] font-semibold text-teal-600 hover:underline';

const day = (d) => (d ? String(d).split('T')[0] : '—');
const money = (v) => (v === null || v === undefined || v === '' ? '—' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const EMPTY_CONTACT = { name: '', title: '', phone: '', email: '' };
const EMPTY = { charterPartyDate: '', deliveryDate: '', deliveryPrice: '', redeliveryDate: '', ownerName: '', dailyHireRate: '', ownershipDescription: '', ownerContacts: [], pendingFile: null };
const isPdf = (f) => !!f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));
const filled = (c) => ['name', 'title', 'phone', 'email'].some((k) => String(c[k] || '').trim());

/** Stored / API entry -> form entry (dates as yyyy-mm-dd, amounts as text). */
export const toFormEntry = (e) => ({
  ...e,
  charterPartyDate: e.charterPartyDate ? day(e.charterPartyDate) : '',
  deliveryDate: e.deliveryDate ? day(e.deliveryDate) : '',
  redeliveryDate: e.redeliveryDate ? day(e.redeliveryDate) : '',
  deliveryPrice: e.deliveryPrice ?? '',
  dailyHireRate: e.dailyHireRate ?? '',
  ownerName: e.ownerName || '',
  ownershipDescription: e.ownershipDescription || '',
  ownerContacts: (e.ownerContacts || []).map((c) => ({ name: c.name || '', title: c.title || '', phone: c.phone || '', email: c.email || '' })),
  pendingFile: null, removeFile: false,
});

/** Form entry -> API body (the PDF goes through its own upload route after the save). */
export const toApiEntry = (e) => ({
  ...(e._id ? { _id: e._id } : {}),
  charterPartyDate: e.charterPartyDate || null,
  deliveryDate: e.deliveryDate || null,
  deliveryPrice: e.deliveryPrice === '' ? null : e.deliveryPrice,
  redeliveryDate: e.redeliveryDate,
  ownerName: e.ownerName?.trim() || null,
  dailyHireRate: e.dailyHireRate === '' ? null : e.dailyHireRate,
  ownerContacts: (e.ownerContacts || []).filter(filled).map((c) => ({ name: c.name.trim(), title: c.title || null, phone: c.phone || null, email: c.email || null })),
  ownershipDescription: e.ownershipDescription?.trim() || null,
});

/** Client-side mirror of the server rules for one entry (delivery date optional since 2026-12-03). Error string or null. */
export const charterEntryError = (e) => {
  if (!e.redeliveryDate) return 'Redelivery date is required';
  if (e.deliveryDate && new Date(e.deliveryDate) >= new Date(e.redeliveryDate)) return 'Redelivery date must be after delivery date';
  if (e.deliveryPrice !== '' && Number(e.deliveryPrice) < 0) return 'Price cannot be negative';
  if (e.dailyHireRate === '' || e.dailyHireRate === null || e.dailyHireRate === undefined) return 'Daily hire rate is required';
  if (Number(e.dailyHireRate) < 0) return 'Daily hire rate cannot be negative';
  if ((e.ownerContacts || []).some((c) => filled(c) && !String(c.name || '').trim())) return 'Each contact needs a name';
  if (e.pendingFile && !isPdf(e.pendingFile)) return 'The charter party file must be a PDF';
  return null;
};

/** PDF state of one entry, as text: pending upload / pending removal / saved file / none. */
const fileLabel = (e) => {
  if (e.pendingFile) return `${e.pendingFile.name} (uploads on save)`;
  if (e.removeFile) return 'removed on save';
  if (e.contractFileUrl) return e.contractOriginalName || 'charter-party.pdf';
  return null;
};

function PdfCell({ e, vesselId }) {
  if (e.pendingFile || e.removeFile) return <span className="text-amber-600">{fileLabel(e)}</span>;
  if (e.contractFileUrl && e._id && vesselId) {
    return <a href={vesselsService.charterFileUrl(vesselId, e._id)} target="_blank" rel="noopener noreferrer" className="text-teal-600 hover:underline">{fileLabel(e)}</a>;
  }
  return <span className="text-gray-300">—</span>;
}

/**
 * Charter Party (sprint vessel-charter-party-2026-12-03): each entry carries its own contract (owner, daily hire rate,
 * contacts, description) and one PDF; the newest entry is the vessel's current contract. Entries are edited here and
 * saved with the vessel; PDFs are uploaded / removed by the form right after the save (needs the entry id).
 * entries: form entries (see toFormEntry); vesselId: for links to saved PDFs (edit mode).
 */
export default function CharterHistory({ entries, onChange, vesselId = null }) {
  const [editIndex, setEditIndex] = useState(entries.length === 0 ? -1 : null); // null = closed, -1 = new entry
  const [showHistory, setShowHistory] = useState(false);
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState(null);

  const latest = entries.length ? entries[entries.length - 1] : null;
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const setContact = (i, k, v) => setDraft((d) => ({ ...d, ownerContacts: d.ownerContacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)) }));

  const openNew = () => {
    // a new C/P usually continues with the same owner: start from the newest entry's contract, dates and PDF empty
    setDraft(latest
      ? { ...EMPTY, ownerName: latest.ownerName || '', dailyHireRate: latest.dailyHireRate ?? '', ownershipDescription: latest.ownershipDescription || '', ownerContacts: (latest.ownerContacts || []).map((c) => ({ ...c })) }
      : EMPTY);
    setError(null); setEditIndex(-1);
  };
  const openEdit = (i) => { setDraft({ ...entries[i], ownerContacts: (entries[i].ownerContacts || []).map((c) => ({ ...c })) }); setError(null); setEditIndex(i); };
  const close = () => { setEditIndex(null); setError(null); setDraft(EMPTY); };

  const save = () => {
    const err = charterEntryError(draft);
    if (err) return setError(err);
    const entry = { ...draft, ownerContacts: draft.ownerContacts.filter(filled), removeFile: draft.pendingFile ? false : !!draft.removeFile };
    onChange(editIndex === -1 ? [...entries, entry] : entries.map((e, i) => (i === editIndex ? entry : e)));
    close();
  };
  const removeUnsaved = (i) => onChange(entries.filter((_, j) => j !== i));

  const editing = editIndex !== null;
  const editingSaved = editing && editIndex >= 0 && !!entries[editIndex]?._id;

  return (
    <div className="sm:col-span-2 border border-gray-200 rounded-lg p-4 bg-gray-50/40">
      <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Charter Party</p>
      <p className="text-[12px] text-gray-500 mb-3">Each charter party keeps its own owner, daily hire rate, contacts, description and PDF. The newest entry is the vessel&apos;s current contract.</p>

      {latest && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px] text-gray-700 mb-3">
          <div><span className={lc}>C/P Date</span>{day(latest.charterPartyDate)}</div>
          <div><span className={lc}>Delivery</span>{day(latest.deliveryDate)} <span className="text-gray-400">·</span> {money(latest.deliveryPrice)}</div>
          <div><span className={lc}>Redelivery</span>{day(latest.redeliveryDate)}</div>
          <div><span className={lc}>Vessel Owner</span>{latest.ownerName || '—'}</div>
          <div><span className={lc}>Daily Hire Rate</span>{money(latest.dailyHireRate)}</div>
          <div><span className={lc}>C/P PDF</span><PdfCell e={latest} vesselId={vesselId} /></div>
        </div>
      )}

      <div className="flex gap-4 mb-1">
        {!editing && <button type="button" onClick={openNew} className={link}>+ Add new charter entry</button>}
        {!editing && latest && <button type="button" onClick={() => openEdit(entries.length - 1)} className="text-[12px] font-semibold text-gray-500 hover:underline">Edit current entry</button>}
        {entries.length > 0 && (
          <button type="button" onClick={() => setShowHistory((v) => !v)} className="text-[12px] font-semibold text-gray-500 hover:underline">
            {showHistory ? 'Hide history' : `View history (${entries.length})`}
          </button>
        )}
      </div>

      {editing && (
        <div className="mt-3 border-t border-gray-200 pt-3">
          <p className="text-[12px] font-semibold text-gray-600 mb-3">{editIndex === -1 ? 'New charter party entry' : 'Edit charter party entry'}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={lc}>Charter Party Date</label>
              <input type="date" value={draft.charterPartyDate} onChange={(e) => set('charterPartyDate', e.target.value)} className={ic} />
            </div>
            <div>
              <label className={lc}>Vessel Owner</label>
              <input value={draft.ownerName} onChange={(e) => set('ownerName', e.target.value)} placeholder="e.g. Maritime Solutions LLC" className={ic} />
            </div>
            <div>
              <label className={lc}>Delivery Date</label>
              <input type="date" value={draft.deliveryDate} onChange={(e) => set('deliveryDate', e.target.value)} className={ic} />
            </div>
            <div>
              <label className={lc}>Delivery Price (USD)</label>
              <input type="number" min="0" step="0.01" value={draft.deliveryPrice} onChange={(e) => set('deliveryPrice', e.target.value)} placeholder="e.g. 12500.00" className={ic} />
            </div>
            <div>
              <label className={lc}>Redelivery Date <span className="text-red-400">*</span></label>
              <input type="date" value={draft.redeliveryDate} onChange={(e) => set('redeliveryDate', e.target.value)} className={ic} />
            </div>
            <div>
              <label className={lc}>Daily Hire Rate (USD) <span className="text-red-400">*</span></label>
              <input type="number" min="0" step="0.01" value={draft.dailyHireRate} onChange={(e) => set('dailyHireRate', e.target.value)} placeholder="e.g. 12500.00" className={ic} />
            </div>

            <div className="sm:col-span-2">
              <p className={lc}>Contacts</p>
              {draft.ownerContacts.length === 0 && <p className="text-[13px] text-gray-400 mb-2">No contacts yet.</p>}
              {draft.ownerContacts.map((c, i) => (
                <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_1fr_auto] gap-3 items-end mb-3">
                  <div><label className={lc}>Name</label><input value={c.name} onChange={(e) => setContact(i, 'name', e.target.value)} className={ic} /></div>
                  <div><label className={lc}>Title</label><input value={c.title} onChange={(e) => setContact(i, 'title', e.target.value)} className={ic} /></div>
                  <div><label className={lc}>Phone</label><input value={c.phone} onChange={(e) => setContact(i, 'phone', e.target.value)} className={ic} /></div>
                  <div><label className={lc}>Email</label><input type="email" value={c.email} onChange={(e) => setContact(i, 'email', e.target.value)} className={ic} /></div>
                  <button type="button" onClick={() => set('ownerContacts', draft.ownerContacts.filter((_, j) => j !== i))} className="text-[12px] text-red-500 hover:underline h-[38px]">Remove</button>
                </div>
              ))}
              <button type="button" onClick={() => set('ownerContacts', [...draft.ownerContacts, { ...EMPTY_CONTACT }])} className={link}>+ Add contact</button>
            </div>

            <div className="sm:col-span-2">
              <label className={lc}>Ownership / Contract Description</label>
              <textarea rows={2} value={draft.ownershipDescription} onChange={(e) => set('ownershipDescription', e.target.value)}
                placeholder="Charter terms, lease conditions…" className={`${ic} resize-none`} />
            </div>

            <div className="sm:col-span-2">
              <label className={lc}>Charter Party File (PDF)</label>
              {editingSaved && draft.contractFileUrl && !draft.pendingFile && (
                <p className="text-[12px] mb-1.5">
                  {draft.removeFile
                    ? <span className="text-amber-600">{draft.contractOriginalName || 'Current file'} will be removed on save · <button type="button" onClick={() => set('removeFile', false)} className="text-teal-600 hover:underline">Keep it</button></span>
                    : <>
                        <a href={vesselsService.charterFileUrl(vesselId, draft._id)} target="_blank" rel="noopener noreferrer" className="text-teal-600 hover:underline">{draft.contractOriginalName || 'Current file'}</a>
                        <span className="text-gray-400"> (choosing a new file replaces it) · </span>
                        <button type="button" onClick={() => set('removeFile', true)} className="text-red-500 hover:underline">Remove PDF</button>
                      </>}
                </p>
              )}
              {draft.pendingFile && (
                <p className="text-[12px] mb-1.5 text-gray-600">{draft.pendingFile.name} <span className="text-gray-400">(uploads on save) · </span>
                  <button type="button" onClick={() => set('pendingFile', null)} className="text-red-500 hover:underline">Clear</button>
                </p>
              )}
              <input key={draft.pendingFile ? 'f' : 'nf'} type="file" accept="application/pdf" onChange={(e) => set('pendingFile', e.target.files?.[0] || null)} className={fileIc} />
            </div>
          </div>
          {error && <p className="mt-2 text-[11px] text-red-500">{error}</p>}
          <div className="flex gap-3 mt-3">
            <button type="button" onClick={save} className={link}>{editIndex === -1 ? 'Add entry' : 'Apply changes'}</button>
            {(entries.length > 0 || editIndex !== -1) && <button type="button" onClick={close} className="text-[12px] text-gray-500 hover:underline">Cancel</button>}
          </div>
          <p className="mt-1 text-[11px] text-gray-400">Changes are saved with the vessel (Save Changes / Create Vessel).</p>
        </div>
      )}

      {showHistory && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="text-left text-gray-400 whitespace-nowrap">
                <th className="py-1 pr-3">C/P date</th><th className="pr-3">Delivery</th><th className="pr-3">Delivery price</th>
                <th className="pr-3">Redelivery</th><th className="pr-3">Owner</th><th className="pr-3">Daily hire</th>
                <th className="pr-3">Contacts</th><th className="pr-3">PDF</th><th />
              </tr>
            </thead>
            <tbody>
              {entries.map((e, idx) => ({ e, idx })).reverse().map(({ e, idx }) => (
                <tr key={e._id || `new-${idx}`} className="border-t border-gray-100 text-gray-700 align-top">
                  <td className="py-1 pr-3 whitespace-nowrap">{day(e.charterPartyDate)}</td>
                  <td className="pr-3 whitespace-nowrap">{day(e.deliveryDate)}</td><td className="pr-3">{money(e.deliveryPrice)}</td>
                  <td className="pr-3 whitespace-nowrap">{day(e.redeliveryDate)}</td>
                  <td className="pr-3">{e.ownerName || '—'}</td><td className="pr-3">{money(e.dailyHireRate)}</td>
                  <td className="pr-3">{(e.ownerContacts || []).map((c) => c.name).join(', ') || '—'}</td>
                  <td className="pr-3"><PdfCell e={e} vesselId={vesselId} /></td>
                  <td className="whitespace-nowrap">
                    {idx === entries.length - 1 && e._id && <span className="text-amber-600 mr-2">current</span>}
                    {!e._id && <span className="text-amber-600 mr-2">unsaved</span>}
                    {!editing && <button type="button" onClick={() => openEdit(idx)} className="text-teal-600 hover:underline mr-2">Edit</button>}
                    {!editing && !e._id && <button type="button" onClick={() => removeUnsaved(idx)} className="text-red-500 hover:underline">Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {entries.some((e) => e.ownershipDescription) && (
            <div className="mt-2 flex flex-col gap-1 text-[12px] text-gray-500">
              {entries.map((e, idx) => ({ e, idx })).reverse().filter(({ e }) => e.ownershipDescription).map(({ e, idx }) => (
                <p key={`d-${e._id || idx}`}><span className="text-gray-400">{day(e.charterPartyDate)} / {day(e.redeliveryDate)}:</span> {e.ownershipDescription}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
