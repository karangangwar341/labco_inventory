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
import { shipmentsService } from '@/features/shipments/shipments.service';
import { requestsService } from '@/features/requests/requests.service';
import { StatusLabel } from '@/components/data-display/StatusLabel';

export function StoreAdminDashboard() {
  const { user } = useAuth();

  // Outbound shipments dispatched from this warehouse
  const {
    data: rawShipments = [],
    isLoading: isShipLoading,
    error: shipError,
    refetch: refetchShip,
  } = useQuery({
    queryKey: queryKeys.shipments.list(user?.id, { limit: 20 }),
    queryFn: () => shipmentsService.getShipments({ limit: 20 }),
    staleTime: 2 * 60 * 1000,
  });

  // Recent stock requests created by this warehouse store admin
  const {
    data: rawRequests = [],
    isLoading: isReqLoading,
    error: reqError,
    refetch: refetchReq,
  } = useQuery({
    queryKey: queryKeys.requests.list(user?.id, { limit: 10 }),
    queryFn: () => requestsService.getRequests({ limit: 10 }),
    staleTime: 2 * 60 * 1000,
  });

  const shipments = Array.isArray(rawShipments) ? rawShipments : [];
  const requests = Array.isArray(rawRequests) ? rawRequests : [];

  const activeDispatches = shipments.filter(
    (s) => s.status === 'IN_TRANSIT' || s.status === 'PENDING'
  );

  const pendingRequests = requests.filter(
    (r) => r.status === 'PENDING_APPROVAL' || r.status === 'DRAFT'
  );

  const recentShipments = shipments.slice(0, 5);
  const recentRequests = requests.slice(0, 5);

  const isLoading = (isShipLoading || isReqLoading) && shipments.length === 0 && requests.length === 0;
  const error = shipError ? (shipError as Error).message : reqError ? (reqError as Error).message : null;

  const fetchDashboard = () => {
    void refetchShip();
    void refetchReq();
  };

  if (isLoading) return <LoadingState message="Loading warehouse dashboard…" />;
  if (error) return <ErrorState title="Warehouse tasks could not be loaded" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Warehouse Overview"
        description="Choose a quick action below to manage stock and dispatches."
      />

      {/* Primary Action Hierarchy */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Link
          href="/requests/new?type=STOCK_OUT"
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
              <div className="text-xs text-blue-100 mt-0.5 truncate">Dispatch to project</div>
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
            <div className="text-xs text-slate-500 mt-0.5 truncate">Receive raw materials</div>
          </div>
        </Link>

        <Link
          href="/inventory"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Check Inventory</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Available on shelves</div>
          </div>
        </Link>

        <Link
          href="/shipments"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Deliveries</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Track outgoing orders</div>
          </div>
        </Link>
      </div>

      {/* Section 1: Recent Dispatches to Projects */}
      <section aria-labelledby="dispatches-heading" className="saas-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <h2 id="dispatches-heading" className="text-sm font-semibold text-slate-900">
              Recent Dispatches to Projects
            </h2>
            {activeDispatches.length > 0 && (
              <Badge variant="primary" size="sm" withDot>
                {activeDispatches.length} active
              </Badge>
            )}
          </div>
          <Link href="/shipments" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
            View all dispatches →
          </Link>
        </div>

        <div className="bg-white">
          {recentShipments.length === 0 ? (
            <div className="p-8 text-center">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2.5">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <p className="text-xs font-semibold text-slate-800">No project dispatches yet</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                When you dispatch approved goods to a project clinic or hospital, tracking will appear here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentShipments.map((shipment) => {
                const destination = shipment.destinationName || shipment.destinationLocation?.project?.name || 'Project Facility';
                const itemsCount = shipment.lines?.length ?? 0;
                const isTransit = shipment.status === 'IN_TRANSIT';

                return (
                  <li
                    key={shipment.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {shipment.shipmentNumber || 'Shipment'}
                        </span>
                        <StatusLabel status={shipment.status} />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Destination: <strong className="font-medium text-slate-800">{destination}</strong> · {itemsCount} line item{itemsCount === 1 ? '' : 's'}
                      </p>
                      {shipment.dispatchedAt && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Dispatched: {new Date(shipment.dispatchedAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                    <Link href={`/shipments/${shipment.id}`} className="shrink-0">
                      <Button variant="secondary" size="sm">
                        Track Dispatch
                      </Button>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Section 2: My Recent Stock Requests */}
      <section aria-labelledby="requests-heading" className="saas-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <h2 id="requests-heading" className="text-sm font-semibold text-slate-900">
              My Recent Stock Requests
            </h2>
            {pendingRequests.length > 0 && (
              <Badge variant="warning" size="sm" withDot>
                {pendingRequests.length} awaiting approval
              </Badge>
            )}
          </div>
          <Link href="/requests" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
            View all requests →
          </Link>
        </div>

        <div className="bg-white">
          {recentRequests.length === 0 ? (
            <div className="p-8 text-center">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2.5">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <p className="text-xs font-semibold text-slate-800">No stock requests submitted yet</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Use the buttons at the top to record incoming supplier stock or prepare a project dispatch.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentRequests.map((request) => {
                const reqType = request.requestType || request.type || 'STOCK_IN';
                const typeLabel =
                  reqType === 'STOCK_IN'
                    ? '📥 Stock Arrival (Supplier)'
                    : reqType === 'STOCK_OUT' || reqType === 'DISPATCH'
                    ? '📤 Project Dispatch'
                    : reqType;

                const itemsCount = request.lines?.length ?? 0;

                return (
                  <li
                    key={request.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {request.requestNumber || 'Stock request'}
                        </span>
                        <Badge
                          variant={
                            reqType === 'STOCK_IN'
                              ? 'neutral'
                              : 'primary'
                          }
                          size="sm"
                        >
                          {typeLabel}
                        </Badge>
                        <StatusLabel status={request.status} />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {itemsCount} item{itemsCount === 1 ? '' : 's'}
                        {request.reason ? ` · ${request.reason}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Created: {new Date(request.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <Link href={`/requests/${request.id}`} className="shrink-0">
                      <Button variant="secondary" size="sm">
                        View Request
                      </Button>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

export default StoreAdminDashboard;
