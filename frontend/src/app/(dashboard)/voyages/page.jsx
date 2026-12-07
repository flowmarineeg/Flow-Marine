'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

// 2026-12-07: voyages are listed per vessel, in the Voyages tab of the vessel page. The list address now opens Operations.
export default function VoyagesPage() {
  const router = useRouter();
  useEffect(() => { router.replace('/operations'); }, [router]);
  return <LoadingSpinner fullPage />;
}
