'use client';
import { Suspense } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import HistoryView from '@/modules/history/HistoryView';
// HistoryView keeps the view / vessel / round in the URL (useSearchParams), so it needs a Suspense boundary.
// It applies the page guard itself, because the permission depends on the chosen view.
export default function HistoryPage() {
  return <Suspense fallback={<LoadingSpinner fullPage />}><HistoryView /></Suspense>;
}
