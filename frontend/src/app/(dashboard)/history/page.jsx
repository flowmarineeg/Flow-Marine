'use client';
import { Suspense } from 'react';
import { usePermission } from '@/context/PermissionContext';
import { opsModuleOf } from '@/utils/operationsAccess';
import PageGuard from '@/components/ui/PageGuard';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import OperationsOverview from '@/modules/operations/OperationsOverview';
import BookingList from '@/modules/bookings/BookingList';

// History = the Operations layout over finished work (2026-12-07): vessel list with a card row, then /history/<vesselId>.
// A user who cannot read voyages (a partner user) keeps the bookings-only history, as before.
export default function HistoryPage() {
  const { can, isHidden } = usePermission();
  const opsModule = opsModuleOf(can, isHidden);
  const staff = !!opsModule;
  return staff ? (
    <PageGuard module={opsModule}>
      <Suspense fallback={<LoadingSpinner fullPage />}><OperationsOverview lifecycle="history" /></Suspense>
    </PageGuard>
  ) : (
    <PageGuard module="bookings">
      <Suspense fallback={<LoadingSpinner fullPage />}><BookingList lifecycle="history" /></Suspense>
    </PageGuard>
  );
}
