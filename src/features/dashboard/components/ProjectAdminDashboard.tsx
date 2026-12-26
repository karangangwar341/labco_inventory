'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query/query-keys';
import { useAuth } from '@/features/auth/auth.store';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { requestsService } from '@/features/requests/requests.service';
import { shipmentsService } from '@/features/shipments/shipments.service';
import { inventoryService } from '@/features/inventory/inventory.service';
import { StatusLabel } from '@/components/data-display/StatusLabel';
import { formatRequestTypeLabel } from '@/lib/format/labels';

export function ProjectAdminDashboard() {
  const { user } = useAuth();

  const {
    data: rawRequests = [],
    isLoading: isReqLoading,
    error: reqError,
    refetch: refetchReq,
  } = useQuery({
    queryKey: queryKeys.requests.list(user?.projectId || user?.id, { limit: 5 }),
    queryFn: () => requestsService.getRequests({ limit: 5 }),
    staleTime: 2 * 60 * 1000,
  });

  const {
    data: rawShipments = [],
    isLoading: isShipLoading,
    error: shipError,
    refetch: refetchShip,
  } = useQuery({
    queryKey: queryKeys.shipments.list(user?.projectId || user?.id, { limit: 5 }),
    queryFn: () => shipmentsService.getShipments({ limit: 5 }),
    staleTime: 2 * 60 * 1000,
  });

  const { data: rawBalances = [] } = useQuery({
    queryKey: queryKeys.inventory.balances(user?.id || user?.role),
    queryFn: () => inventoryService.getBalances(),
    staleTime: 2 * 60 * 1000,
  });

  const requests = Array.isArray(rawRequests) ? rawRequests : [];
  const inboundShipments = (Array.isArray(rawShipments) ? rawShipments : []).filter(
    (shipment) => shipment.status === 'IN_TRANSIT' || shipment.status === 'PENDING',
  );

  const lowStockBalances = (Array.isArray(rawBalances) ? rawBalances : []).filter(
    (b) => Number(b.minThreshold ?? 0) > 0 && Number(b.availableQty ?? 0) <= Number(b.minThreshold ?? 0)
  );

  const pendingRequestsCount = requests.filter((r) => r.status === 'PENDING_APPROVAL').length;

  const isLoading = (isReqLoading || isShipLoading) && (requests.length === 0 && inboundShipments.length === 0);
  const error = reqError ? (reqError as Error).message : shipError ? (shipError as Error).message : null;

  const fetchDashboard = () => {
    void refetchReq();
    void refetchShip();
  };

  if (isLoading) return <LoadingState message="Loading overview…" />;
  if (error) return <ErrorState title="Could not load project activity" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader title="Project Overview" />

      {/* Primary Entry Points (§9) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link
          href="/departments?tab=ISSUES"
          className="group flex items-center justify-between gap-3 p-4 sm:p-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/20 hover:shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight truncate">Stock Out</div>
              <div className="text-xs text-blue-100 mt-0.5 truncate">Issue stock to departments</div>
            </div>
          </div>
          <svg className="w-4 h-4 text-blue-200 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </Link>

        <Link
          href="/requests/new?type=STOCK_IN"
          className="group flex items-center justify-between gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Stock In</div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">Record received stock</div>
            </div>
          </div>
          <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </Link>

        <Link
          href="/processes"
          className="group flex items-center justify-between gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Daily Process Log</div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">Record daily process logs</div>
            </div>
          </div>
          <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </Link>
      </div>

      {/* Low-Stock Alert */}
      {lowStockBalances.length > 0 && (
        <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/90 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-rose-100 text-rose-700 shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div>
              <h4 className="text-sm font-semibold text-rose-900">
                Low stock ({lowStockBalances.length} item{lowStockBalances.length === 1 ? '' : 's'})
              </h4>
              <p className="text-xs text-rose-700 mt-0.5">
                Some items are at or below their minimum level.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link href="/reports?type=STOCK_BALANCE">
              <Button variant="secondary" size="sm">
                View Low Stock
              </Button>
            </Link>
            <Link href="/requests/new?type=STOCK_IN">
              <Button variant="primary" size="sm">
                Record Received Stock
              </Button>
            </Link>
          </div>
        </div>
      )}

      {/* Main Content: Live Shipments & Requests */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Incoming Deliveries */}
        <section aria-labelledby="incoming-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <div className="flex items-center gap-2">
              <h2 id="incoming-heading" className="text-sm font-semibold text-slate-900">
                Incoming Deliveries
              </h2>
              {inboundShipments.length > 0 && (
                <Badge variant="warning" size="sm" withDot>
                  {inboundShipments.length}
                </Badge>
              )}
            </div>
            <Link href="/shipments" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
              View all
            </Link>
          </div>

          <div className="flex-1 bg-white">
            {inboundShipments.length === 0 ? (
              <div className="p-8 text-center">
                <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2.5">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                  </svg>
                </div>
                <p className="text-xs font-semibold text-slate-800">No shipments in transit</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Dispatched deliveries will appear here for receiving.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {inboundShipments.map((shipment) => (
                  <li
                    key={shipment.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {shipment.shipmentNumber || 'Shipment'}
                        </span>
                        <Badge variant="warning" size="sm">In Transit</Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {shipment.lines?.length ?? 0} item{(shipment.lines?.length ?? 0) === 1 ? '' : 's'} · Ready to receive
                      </p>
                    </div>
                    <Link href={`/shipments/${shipment.id}`} className="shrink-0">
                      <Button variant="secondary" size="sm">
                        Review Delivery
                      </Button>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Recent Requests */}
        <section aria-labelledby="request-status-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <h2 id="request-status-heading" className="text-sm font-semibold text-slate-900">
              Recent Stock Requests
            </h2>
            <Link href="/requests" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
              View all
            </Link>
          </div>

          <div className="flex-1 bg-white">
            {requests.length === 0 ? (
              <div className="p-8 text-center">
                <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2.5">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <p className="text-xs font-semibold text-slate-800">No requests submitted yet</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Use the action buttons above to submit a new stock request.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {requests.map((request) => (
                  <li
                    key={request.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {request.requestNumber || 'Stock request'}
                        </span>
                        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {formatRequestTypeLabel(request.type || 'STOCK_REQUEST')}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 truncate">
                        {request.lines?.map((line) => `${line.quantity} ${line.unit || line.unitNameSnapshot || 'units'} ${line.productName || line.product?.name || 'item'}`).join(', ') || 'No item details'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <StatusLabel status={request.status} />
                      <Link href={`/requests/${request.id}`}>
                        <Button variant="ghost" size="sm">
                          View →
                        </Button>
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default ProjectAdminDashboard;
