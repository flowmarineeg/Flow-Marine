'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { usePermission } from '@/context/PermissionContext';
import { bunkersService } from '@/services/bunkers.service';
import PageHeader from '@/components/ui/PageHeader';
import Button from '@/components/ui/Button';
import SearchBar from '@/components/ui/SearchBar';
import Badge from '@/components/ui/Badge';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import FormPage from '@/components/ui/FormPage';
import { BunkerCategoryForm, BunkerTypeForm } from './BunkerForms';

const QK = 'bunker-categories';
const sc = 'text-[13px] border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-700 focus:outline-none focus:border-teal-500 cursor-pointer';
const link = 'text-xs font-medium text-teal-600 hover:text-teal-800 transition whitespace-nowrap';
const danger = 'text-xs font-medium text-red-500 hover:text-red-700 transition whitespace-nowrap';

/**
 * Master data -> Bunkers (2026-12-03): vessel bunker categories, each opening to its items (name, unit, status).
 * One request (GET /bunkers/categories?withItems=1); search matches a category name (all its items) or item names.
 */
export default function BunkerList() {
  const qc = useQueryClient();
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [closed, setClosed] = useState({}); // categoryId -> true when folded (all open by default)
  const [form, setForm] = useState(null);   // { kind: 'category'|'item', item?, categoryId? }
  const [del, setDel] = useState(null);     // { kind, item }

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery({
    queryKey: [QK, search, status],
    queryFn: () => bunkersService.listCategories({ withItems: 1, search, status }).then((r) => r.data.data),
    placeholderData: keepPreviousData,
  });
  // every category for the item form's category select, whatever the filters
  const { data: allCats = [], isSuccess: catsReady } = useQuery({
    queryKey: [QK, 'all'],
    queryFn: () => bunkersService.listCategories().then((r) => r.data.data),
    enabled: !!form && form.kind === 'item',
  });

  const refresh = () => qc.invalidateQueries({ queryKey: [QK] });
  const delMutation = useMutation({
    mutationFn: ({ kind, item }) => (kind === 'category' ? bunkersService.removeCategory(item._id) : bunkersService.removeType(item._id)),
    onSuccess: (_r, { kind }) => { toast.success(kind === 'category' ? 'Category deleted' : 'Bunker item deleted'); setDel(null); refresh(); },
    onError: (e) => { showErrorToast(e, 'delete'); setDel(null); },
  });

  const rows = data || [];
  const canCreate = can('bunkers', 'create');
  const canUpdate = can('bunkers', 'update');
  const canDelete = can('bunkers', 'delete');
  const filtering = !!(search || status);
  const itemTotal = rows.reduce((n, c) => n + (c.items?.length || 0), 0);
  const allClosed = rows.length > 0 && rows.every((c) => closed[c._id]);

  const closeForm = () => setForm(null);
  const saved = () => { setForm(null); refresh(); };

  return (
    <div className="animate-fadeIn min-w-0 w-full">
      <PageHeader
        title="Bunkers"
        subtitle="Vessel bunker categories and their items (fuel, gas oil, diesel, lubricating oil, water and others)"
        action={canCreate && (
          <div className="flex gap-2 flex-wrap">
            <Button variant="secondary" onClick={() => setForm({ kind: 'category' })}>+ Category</Button>
            <Button onClick={() => setForm({ kind: 'item' })}>+ Bunker item</Button>
          </div>
        )}
      />

      <div className="flex flex-wrap items-center gap-2.5 mb-4">
        <div className="flex-1 min-w-[200px]">
          <SearchBar value={search} onChange={setSearch} placeholder="Search category or item, e.g. VLSFO…" />
        </div>
        <DropSelect value={status} onChange={(e) => setStatus(e.target.value)} className={sc}>
          <option value="">All statuses</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </DropSelect>
        {rows.length > 0 && (
          <button type="button" className={link}
            onClick={() => setClosed(allClosed ? {} : Object.fromEntries(rows.map((c) => [c._id, true])))}>
            {allClosed ? 'Expand all' : 'Collapse all'}
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="card"><LoadingSpinner fullPage /></div>
      ) : !rows.length ? (
        <div className="card">
          <EmptyState
            title={filtering ? 'No bunkers match' : 'No bunker categories yet'}
            message={filtering ? 'Try another name or status.' : 'Add a category, or load the standard list with npm run seed:bunkers.'}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3" style={{ opacity: isFetching && isPlaceholderData ? 0.55 : 1, transition: 'opacity .15s' }}>
          {rows.map((c) => {
            const open = !closed[c._id];
            return (
              <div key={c._id} className="card overflow-hidden min-w-0">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-[#F2F4F7] border-b border-gray-200">
                  <button type="button" onClick={() => setClosed((p) => ({ ...p, [c._id]: open }))}
                    aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${c.name}`}
                    className="flex items-center gap-2 text-left flex-1 min-w-[200px]">
                    <span className="text-gray-400 text-xs w-3">{open ? '▾' : '▸'}</span>
                    <span className="text-sm font-semibold text-gray-800">{c.name}</span>
                    <span className="mono text-[11px] text-gray-400">
                      {filtering && c.items.length !== c.itemCount ? `${c.items.length} of ${c.itemCount}` : c.itemCount} item{c.itemCount !== 1 ? 's' : ''}
                    </span>
                    <Badge label={c.status} />
                  </button>
                  <div className="flex items-center gap-3">
                    {canCreate && <button type="button" className={link} onClick={() => setForm({ kind: 'item', categoryId: c._id })}>+ Item</button>}
                    {canUpdate && <button type="button" className={link} onClick={() => setForm({ kind: 'category', item: c })}>Edit</button>}
                    {canDelete && <button type="button" className={danger} onClick={() => setDel({ kind: 'category', item: c })}>Delete</button>}
                  </div>
                </div>
                {open && (
                  c.items.length ? (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse" style={{ minWidth: 560 }}>
                        <thead>
                          <tr className="table-header">
                            {['Item', 'Unit', 'Order', 'Status', ''].map((h, i) => <th key={i}>{h}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {c.items.map((t) => (
                            <tr key={t._id} className="table-row">
                              <td><span className="text-[13px] font-medium text-gray-800">{t.name}</span></td>
                              <td><span className="mono text-xs text-gray-700">{t.unit}</span></td>
                              <td><span className="mono text-xs text-gray-400">{t.sortOrder}</span></td>
                              <td><Badge label={t.status} /></td>
                              <td className="text-right">
                                <div className="flex justify-end gap-3">
                                  {canUpdate && <button type="button" className={link} onClick={() => setForm({ kind: 'item', item: t })}>Edit</button>}
                                  {canDelete && <button type="button" className={danger} onClick={() => setDel({ kind: 'item', item: t })}>Delete</button>}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="px-4 py-3 text-xs text-gray-400">No items in this category{filtering ? ' match' : ' yet'}.</p>
                  )
                )}
              </div>
            );
          })}
          <p className="text-xs text-gray-400">{rows.length} categor{rows.length !== 1 ? 'ies' : 'y'} · {itemTotal} item{itemTotal !== 1 ? 's' : ''}{filtering ? ' shown' : ''}</p>
        </div>
      )}

      <FormPage
        open={!!form}
        onClose={closeForm}
        title={form?.kind === 'category'
          ? (form?.item ? `Edit category — ${form.item.name}` : 'New bunker category')
          : (form?.item ? `Edit bunker item — ${form.item.name}` : 'New bunker item')}
        size="sm"
      >
        {form?.kind === 'category' && <BunkerCategoryForm item={form.item || null} onSuccess={saved} onCancel={closeForm} />}
        {/* the item form opens once the category list is loaded, so its category select starts on the right value */}
        {form?.kind === 'item' && (catsReady ? (
          <BunkerTypeForm
            item={form.item || null} categoryId={form.categoryId || ''} categories={allCats}
            onSuccess={saved} onCancel={closeForm}
          />
        ) : <LoadingSpinner />)}
      </FormPage>

      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        onConfirm={() => delMutation.mutate(del)}
        loading={delMutation.isPending}
        title={del?.kind === 'category' ? 'Delete bunker category' : 'Delete bunker item'}
        message={del?.kind === 'category'
          ? `Delete "${del?.item?.name}"? A category that still has items cannot be deleted: delete or move its items first, or set it Inactive.`
          : `Delete "${del?.item?.name}"? This is permanent.`}
      />
    </div>
  );
}
