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

  if (isLoading) return <LoadingState message="Loading project workspace…" />;
  if (error) return <ErrorState title="Stock activity could not be loaded" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Project Overview"
        description="Start your daily dispensing, receiving, or production tasks below."
      />

      {/* Primary Action Hierarchy */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
              <div className="text-sm font-semibold leading-tight truncate">Issue to Dept</div>
              <div className="text-xs text-blue-100 mt-0.5 truncate">Daily indent dispensing</div>
            </div>
          </div>
          <svg className="w-4 h-4 text-blue-200 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </Link>

        <Link
          href="/requests/new?type=STOCK_IN"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.1}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Stock In</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Record received stock</div>
          </div>
        </Link>

        <Link
          href="/manufacturing"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Production Runs</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Create or review batches</div>
          </div>
        </Link>

        <Link
          href="/staff"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Staff &amp; Logs</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Team &amp; daily attendance</div>
          </div>
        </Link>
      </div>

      {/* Low-Stock Threshold Alert Notice */}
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
                Low Stock Threshold Alert: {lowStockBalances.length} item{lowStockBalances.length > 1 ? 's' : ''} below safety minimum
              </h4>
              <p className="text-xs text-rose-700 mt-0.5">
                Supplies or manufactured finished goods are running low at your project location.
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
                Request Restock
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
                        {shipment.lines?.length ?? 0} items · Waiting for receiving dock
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
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase font-mono">
                          {(request.type || 'STOCK_REQUEST').replaceAll('_', ' ')}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 truncate">
                        {request.lines?.map((line) => `${line.quantity} ${line.unit || line.unitNameSnapshot || 'units'} ${line.productName || line.product?.name || 'item'}`).join(', ') || 'No line details'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <Badge
                        variant={request.status === 'APPROVED' ? 'success' : request.status === 'REJECTED' ? 'danger' : 'warning'}
                        size="sm"
                      >
                        {request.status.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                      <Link href={`/requests/${request.id}`}>
                        <Button variant="ghost" size="sm">
                          Details →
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
