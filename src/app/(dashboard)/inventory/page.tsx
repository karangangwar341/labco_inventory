import { Suspense } from 'react';
import { InventoryTable } from '@/features/inventory/components/InventoryTable';
import { LoadingState } from '@/components/feedback/LoadingState';

export const metadata = {
  title: 'Stock | Labco Operations',
};

export default function InventoryPage() {
  return (
    <Suspense fallback={<LoadingState message="Loading inventory…" />}>
      <InventoryTable />
    </Suspense>
  );
}
