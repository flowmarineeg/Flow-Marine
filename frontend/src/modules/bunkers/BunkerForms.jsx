'use client';

import DropSelect from '@/components/ui/DropSelect';
import { useForm } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { showErrorToast } from '@/utils/errorToast';
import { bunkersService, BUNKER_UNITS } from '@/services/bunkers.service';
import Button from '@/components/ui/Button';

const lbl = 'block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5';
const inp = (bad) => `w-full text-[13px] border rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 transition ${
  bad ? 'border-red-400 focus:ring-red-400/20' : 'border-gray-200 focus:border-teal-500 focus:ring-teal-500/10'}`;
const Req = () => <span className="text-red-400">*</span>;
const Err = ({ e }) => (e ? <p className="mt-1 text-[11px] text-red-500">{e.message}</p> : null);

const nameRules = { required: 'Name is required', maxLength: { value: 80, message: 'At most 80 characters' }, validate: (v) => !!String(v || '').trim() || 'Name is required' };
const orderRules = { min: { value: 0, message: 'Zero or more' }, max: { value: 100000, message: 'Too large' }, pattern: { value: /^\d*$/, message: 'A whole number' } };

function Actions({ onCancel, pending, isEdit }) {
  return (
    <div className="flex justify-end gap-2 pt-2">
      <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button type="submit" loading={pending}>{isEdit ? 'Save changes' : 'Create'}</Button>
    </div>
  );
}

/** Add / edit a bunker category (name, order, status). */
export function BunkerCategoryForm({ item = null, onSuccess, onCancel }) {
  const isEdit = !!item;
  const { register, handleSubmit, formState: { errors } } = useForm({
    defaultValues: { name: item?.name || '', sortOrder: item?.sortOrder ?? '', status: item?.status || 'Active' },
  });
  const mutation = useMutation({
    mutationFn: (d) => {
      const payload = { name: d.name.trim(), sortOrder: d.sortOrder === '' ? 0 : Number(d.sortOrder), status: d.status };
      return isEdit ? bunkersService.updateCategory(item._id, payload) : bunkersService.createCategory(payload);
    },
    onSuccess: () => { toast.success(isEdit ? 'Category updated' : 'Category created'); onSuccess?.(); },
    onError: (e) => showErrorToast(e, 'save'),
  });

  return (
    <form onSubmit={handleSubmit((d) => mutation.mutate(d))} className="flex flex-col gap-4">
      <div>
        <label className={lbl}>Category name <Req /></label>
        <input {...register('name', nameRules)} placeholder="e.g. Fuel Oil" className={inp(errors.name)} autoFocus />
        <Err e={errors.name} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Order</label>
          <input {...register('sortOrder', orderRules)} inputMode="numeric" placeholder="e.g. 70" className={inp(errors.sortOrder)} />
          <Err e={errors.sortOrder} />
        </div>
        <div>
          <label className={lbl}>Status <Req /></label>
          <DropSelect {...register('status')} className={inp(false)}>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </DropSelect>
        </div>
      </div>
      <p className="text-[11px] text-gray-400">Lower order numbers are listed first. Deactivating a category keeps its items.</p>
      <Actions onCancel={onCancel} pending={mutation.isPending} isEdit={isEdit} />
    </form>
  );
}

/** Add / edit a bunker item (category, name, unit, order, status). `categoryId` presets the category for a new item. */
export function BunkerTypeForm({ item = null, categoryId = '', categories = [], onSuccess, onCancel }) {
  const isEdit = !!item;
  const { register, handleSubmit, formState: { errors } } = useForm({
    defaultValues: {
      categoryId: item ? String(item.categoryId?._id || item.categoryId) : categoryId,
      name: item?.name || '', unit: item?.unit || '', sortOrder: item?.sortOrder ?? '', status: item?.status || 'Active',
    },
  });
  const mutation = useMutation({
    mutationFn: (d) => {
      const payload = { categoryId: d.categoryId, name: d.name.trim(), unit: d.unit, sortOrder: d.sortOrder === '' ? 0 : Number(d.sortOrder), status: d.status };
      return isEdit ? bunkersService.updateType(item._id, payload) : bunkersService.createType(payload);
    },
    onSuccess: () => { toast.success(isEdit ? 'Bunker item updated' : 'Bunker item created'); onSuccess?.(); },
    onError: (e) => showErrorToast(e, 'save'),
  });

  return (
    <form onSubmit={handleSubmit((d) => mutation.mutate(d))} className="flex flex-col gap-4">
      <div>
        <label className={lbl}>Category <Req /></label>
        <DropSelect {...register('categoryId', { required: 'Category is required' })} className={inp(errors.categoryId)}>
          <option value="">Select category…</option>
          {categories.map((c) => <option key={c._id} value={c._id}>{c.name}{c.status === 'Inactive' ? ' (inactive)' : ''}</option>)}
        </DropSelect>
        <Err e={errors.categoryId} />
      </div>
      <div>
        <label className={lbl}>Item name <Req /></label>
        <input {...register('name', nameRules)} placeholder="e.g. VLSFO" className={inp(errors.name)} autoFocus />
        <Err e={errors.name} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Unit <Req /></label>
          <DropSelect {...register('unit', { required: 'Unit is required' })} className={inp(errors.unit)}>
            <option value="">Select…</option>
            {BUNKER_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </DropSelect>
          <Err e={errors.unit} />
        </div>
        <div>
          <label className={lbl}>Order</label>
          <input {...register('sortOrder', orderRules)} inputMode="numeric" placeholder="e.g. 70" className={inp(errors.sortOrder)} />
          <Err e={errors.sortOrder} />
        </div>
        <div>
          <label className={lbl}>Status <Req /></label>
          <DropSelect {...register('status')} className={inp(false)}>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </DropSelect>
        </div>
      </div>
      <p className="text-[11px] text-gray-400">MT = metric tonnes, L = litres, m3 = cubic metres. A name can be used once per category.</p>
      <Actions onCancel={onCancel} pending={mutation.isPending} isEdit={isEdit} />
    </form>
  );
}
