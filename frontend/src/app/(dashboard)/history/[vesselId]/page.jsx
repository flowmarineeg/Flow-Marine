'use client';
import { Suspense, use } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import VesselHub from '@/modules/operations/VesselHub';

// The vessel page of History: the same tabs over finished work, view only.
export default function HistoryVesselPage({ params }) {
  const { vesselId } = use(params);
  return <Suspense fallback={<LoadingSpinner fullPage />}><VesselHub vesselId={vesselId} lifecycle="history" /></Suspense>;
}
