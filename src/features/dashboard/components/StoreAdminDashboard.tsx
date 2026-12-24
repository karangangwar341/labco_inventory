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
import { formatRequestTypeLabel } from '@/lib/format/labels';

export function StoreAdminDashboard() {
  const { user } = useAuth();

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
    (s) => s.status === 'IN_TRANSIT' || s.status === 'PENDING',
  );

  const pendingRequests = requests.filter(
    (r) => r.status === 'PENDING_APPROVAL' || r.status === 'DRAFT',
  );

  const recentShipments = shipments.slice(0, 5);
  const recentRequests = requests.slice(0, 5);

  const isLoading = (isShipLoading || isReqLoading) && shipments.length === 0 && requests.length === 0;
  const error = shipError ? (shipError as Error).message : reqError ? (reqError as Error).message : null;

  const fetchDashboard = () => {
    void refetchShip();
    void refetchReq();
  };

  if (isLoading) return <LoadingState message="Loading overview…" />;
  if (error) return <ErrorState title="Could not load warehouse activity" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader title="Warehouse Overview" />

      {/* Two Clear Primary Entry Points (§9) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              <div className="text-xs text-slate-500 mt-0.5 truncate">Receive raw materials</div>
            </div>
          </div>
          <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </Link>
      </div>

      {/* Recent Dispatches */}
      <section aria-labelledby="dispatches-heading" className="saas-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <h2 id="dispatches-heading" className="text-sm font-semibold text-slate-900">
              Recent Dispatches
            </h2>
            {activeDispatches.length > 0 && (
              <Badge variant="primary" size="sm" withDot>
                {activeDispatches.length} active
              </Badge>
            )}
          </div>
          <Link href="/shipments" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
            View all →
          </Link>
        </div>

        <div className="bg-white">
          {recentShipments.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-xs font-semibold text-slate-800">No dispatches yet</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Dispatches sent to projects will appear here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentShipments.map((shipment) => {
                const destination = shipment.destinationName || shipment.destinationLocation?.project?.name || 'Project';
                const itemsCount = shipment.lines?.length ?? 0;

                return (
                  <li
                    key={shipment.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {shipment.shipmentNumber || 'Delivery'}
                        </span>
                        <StatusLabel status={shipment.status} />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        To <strong className="font-medium text-slate-800">{destination}</strong> · {itemsCount} item{itemsCount === 1 ? '' : 's'}
                      </p>
                      {shipment.dispatchedAt && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Sent {new Date(shipment.dispatchedAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                    <Link href={`/shipments/${shipment.id}`} className="shrink-0">
                      <Button variant="secondary" size="sm">
                        Track
                      </Button>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* My Recent Requests */}
      <section aria-labelledby="requests-heading" className="saas-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <h2 id="requests-heading" className="text-sm font-semibold text-slate-900">
              My Recent Requests
            </h2>
            {pendingRequests.length > 0 && (
              <Badge variant="warning" size="sm" withDot>
                {pendingRequests.length} pending
              </Badge>
            )}
          </div>
          <Link href="/requests" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
            View all →
          </Link>
        </div>

        <div className="bg-white">
          {recentRequests.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-xs font-semibold text-slate-800">No requests yet</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Use Stock In or Stock Out above to get started.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentRequests.map((request) => {
                const reqType = request.requestType || request.type || 'STOCK_IN';
                const typeLabel = formatRequestTypeLabel(reqType);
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
                          variant={reqType === 'STOCK_IN' ? 'neutral' : 'primary'}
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
                        {new Date(request.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <Link href={`/requests/${request.id}`} className="shrink-0">
                      <Button variant="secondary" size="sm">
                        View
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
