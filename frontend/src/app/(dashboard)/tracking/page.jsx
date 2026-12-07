'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

// 2026-12-07: tracking is a tab of the vessel page (/operations/<id>?view=tracking). The old address opens Operations.
export default function TrackingPage() {
  const router = useRouter();
  useEffect(() => { router.replace('/operations'); }, [router]);
  return <LoadingSpinner fullPage />;
}
