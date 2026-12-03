'use client';
import { Suspense } from 'react';
import PageGuard from '@/components/ui/PageGuard';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import EstimateImport from '@/modules/bookings/EstimateImport';
// EstimateImport reads ?round= (useSearchParams), so it needs a Suspense boundary.
export default function EstimateImportPage() {
  return (
    <PageGuard module="bookings" action="import">
      <Suspense fallback={<LoadingSpinner fullPage />}><EstimateImport /></Suspense>
    </PageGuard>
  );
}
