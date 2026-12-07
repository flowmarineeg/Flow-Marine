'use client';
import { Suspense, use } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import VesselHub from '@/modules/operations/VesselHub';

// The vessel page: tabs Rounds | Voyages | Bookings | Tracking (?view=). VesselHub applies the page guard of the chosen tab itself.
export default function OperationsVesselPage({ params }) {
  const { vesselId } = use(params);
  return <Suspense fallback={<LoadingSpinner fullPage />}><VesselHub vesselId={vesselId} /></Suspense>;
}
