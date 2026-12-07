'use client';
import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

// Old address of a vessel's voyages (before 2026-12-07): opens the Voyages tab of the vessel page.
export default function VoyageVesselPage({ params }) {
  const { vesselId } = use(params);
  const router = useRouter();
  useEffect(() => { router.replace(`/operations/${vesselId}?view=voyages`); }, [router, vesselId]);
  return <LoadingSpinner fullPage />;
}
