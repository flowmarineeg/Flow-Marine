'use client';
import PageGuard from '@/components/ui/PageGuard';
import BunkerList from '@/modules/bunkers/BunkerList';

// Master data -> Bunkers (2026-12-03), perm module `bunkers`
export default function BunkersPage() {
  return (
    <PageGuard module="bunkers">
      <BunkerList />
    </PageGuard>
  );
}
