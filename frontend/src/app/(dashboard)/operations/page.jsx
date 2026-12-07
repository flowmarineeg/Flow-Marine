'use client';
import { Suspense } from 'react';
import { usePermission } from '@/context/PermissionContext';
import { opsModuleOf } from '@/utils/operationsAccess';
import PageGuard from '@/components/ui/PageGuard';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import OperationsOverview from '@/modules/operations/OperationsOverview';

// Operations = the vessels with an Active or Planned round (2026-12-07): the vessel list, then /operations/<vesselId>.
// The list comes from the voyages API, so it needs `voyages` read (users without it, and partner users, use /bookings).
export default function OperationsPage() {
  const { can, isHidden } = usePermission();
  return (
    <PageGuard module={opsModuleOf(can, isHidden) || 'voyages'}>
      <Suspense fallback={<LoadingSpinner fullPage />}><OperationsOverview /></Suspense>
    </PageGuard>
  );
}
