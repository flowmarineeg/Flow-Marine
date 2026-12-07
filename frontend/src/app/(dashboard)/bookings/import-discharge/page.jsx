'use client';
import PageGuard from '@/components/ui/PageGuard';
import BookingImport from '@/modules/bookings/BookingImport';

// Discharge list import (its own screen since 2026-12-07; it used to be a type of the booking import).
export default function BookingImportDischargePage() {
  return <PageGuard module="bookings" action="import"><BookingImport mode="discharge" /></PageGuard>;
}
