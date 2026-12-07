'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

// 2026-12-07: rounds are listed per vessel, in the Rounds tab of the vessel page. The list address now opens Operations.
export default function RoundsPage() {
  const router = useRouter();
  useEffect(() => { router.replace('/operations'); }, [router]);
  return <LoadingSpinner fullPage />;
}
