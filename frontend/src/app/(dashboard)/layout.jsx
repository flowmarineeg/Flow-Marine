'use client';

import { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { usePermission } from '@/context/PermissionContext';
import TopBar from '@/components/layout/TopBar';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

// Ordered list of fallback routes for non-SuperAdmin users.
// First route where can(module,'read') is true becomes the landing page.
const FALLBACK_NAV = [
  { href: '/rounds',          module: 'rounds' },
  { href: '/voyages',         module: 'voyages' },
  { href: '/bookings',        module: 'bookings' },
  { href: '/tracking',        module: 'tracking' },
  { href: '/expenses',        module: 'expenses' },
  { href: '/invoices',        module: 'invoices' },
  { href: '/vessels',         module: 'vessels' },
  { href: '/agents',          module: 'agents' },
  { href: '/customers',       module: 'customers' },
  { href: '/routes',          module: 'services' },
  { href: '/services',        module: 'invoiceServices' },
  { href: '/accounting',      module: 'accounting' },
  { href: '/reports',         module: 'reports' },
  { href: '/export',          module: 'export' },
  { href: '/locations',       module: 'locations' },
  { href: '/container-types', module: 'containerTypes' },
  { href: '/expense-types',   module: 'expenseTypes' },
  { href: '/users',           module: 'users' },
  { href: '/roles',           module: 'roles' },
];

// Owner 2026-12-03 (sprints/estimate-import-fix-2026-12-03-sprint.md, D2 = Bookings pages only): the Bookings pages and
// Voyage Details (/voyages/<id>, its bookings tables) use the full width with a small side padding; other pages keep
// the centred 1680px column.
const isFullWidth = (path) => /^\/bookings(\/|$)/.test(path) || /^\/voyages\/(?!vessel(\/|$))[^/]+\/?$/.test(path);

export default function DashboardLayout({ children }) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const { can, isHidden, permissionsLoaded } = usePermission();
  const router = useRouter();
  const fullWidth = isFullWidth(usePathname() || '');

  const isSuperAdmin = user?.roleId?.isSystem === true;

  useEffect(() => {
    // Not authenticated — send to login
    if (!isLoading && !isAuthenticated) {
      router.replace('/login');
      return;
    }

    // Non-SuperAdmin lands on /dashboard — redirect to first allowed module.
    // Wait for permissionsLoaded so can() returns real values.
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const isOnDashboard = pathname === '/dashboard' || pathname.startsWith('/dashboard/');

    if (!isLoading && isAuthenticated && !isSuperAdmin && permissionsLoaded && isOnDashboard) {
      const firstAllowed = FALLBACK_NAV.find(
        ({ module }) => !isHidden(module) && can(module, 'read')
      );
      if (firstAllowed) router.replace(firstAllowed.href);
    }
  }, [isLoading, isAuthenticated, isSuperAdmin, permissionsLoaded]);

  // Only block render while auth is resolving.
  // Do NOT block on permissionsLoaded — other pages don't need to wait.
  if (isLoading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--surface)' }}>
        <LoadingSpinner />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh', background: 'var(--surface)', overflow: 'clip' }}>
      <TopBar />
      <main className={fullWidth ? 'w-full px-2 py-3 sm:py-5 lg:py-6' : 'w-full max-w-[1680px] mx-auto p-3 sm:p-5 lg:p-6'} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {children}
      </main>
    </div>
  );
}
