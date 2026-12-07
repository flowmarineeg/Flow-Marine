'use client';
import { Suspense, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { usePermission } from '@/context/PermissionContext';
import { opsModuleOf } from '@/utils/operationsAccess';
import PageGuard from '@/components/ui/PageGuard';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import BookingList from '@/modules/bookings/BookingList';

// 2026-12-07: staff work on bookings inside the vessel page (/operations/<id>?view=bookings), so this address sends them to
// /operations. A user who cannot read voyages (a partner user, or bookings-only) keeps the standalone Bookings screen.
// BookingList keeps the section / vessel / voyage in the URL (useSearchParams), so it needs a Suspense boundary.
export default function BookingsPage() {
  const router = useRouter();
  const { can, isHidden, permissionsLoaded } = usePermission();
  const staff = permissionsLoaded && !!opsModuleOf(can, isHidden);
  useEffect(() => { if (staff) router.replace('/operations'); }, [staff, router]);
  if (staff) return <LoadingSpinner fullPage />;
  return (
    <PageGuard module="bookings">
      <Suspense fallback={<LoadingSpinner fullPage />}><BookingList /></Suspense>
    </PageGuard>
  );
}
