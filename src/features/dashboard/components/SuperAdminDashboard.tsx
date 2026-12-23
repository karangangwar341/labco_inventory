'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth.store';
import { queryKeys } from '@/lib/query/query-keys';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { AlertNotice } from './shared/AlertNotice';
import { approvalsService } from '@/features/approvals/approvals.service';
import { backupsService } from '@/features/backups/backups.service';
import { administrationService } from '@/features/administration/administration.service';
import { inventoryService } from '@/features/inventory/inventory.service';
import { ApprovalTab, QueueItem } from '@/features/approvals/approvals.types';

const EMPTY_APPROVAL_QUEUE: Record<ApprovalTab, QueueItem[]> = {
  REQUESTS: [],
  SHIPMENTS: [],
  DEPARTMENTS: [],
  PROCESSES: [],
  CORRECTIONS: [],
};

function toApprovalList(queueData: unknown): QueueItem[] {
  if (Array.isArray(queueData)) return queueData as QueueItem[];
  if (!queueData || typeof queueData !== 'object') return [];

  return Object.values(queueData).flatMap((items) =>
    Array.isArray(items) ? (items as QueueItem[]) : [],
  );
}

export function SuperAdminDashboard() {
  const { user } = useAuth();
  const {
    data: queueData = EMPTY_APPROVAL_QUEUE,
    isLoading: isQueueLoading,
    error: queueError,
    refetch: refetchQueue,
  } = useQuery({
    queryKey: queryKeys.approvals.queue(),
    queryFn: () => approvalsService.getQueue(),
    staleTime: 30 * 1000,
  });

  const queue = toApprovalList(queueData);
  const urgentItems = queue.filter((item) => item.priority === 'URGENT');
  const urgentCount = urgentItems.length;
  const firstUrgentItem = urgentItems[0];
  const urgentTab: ApprovalTab = firstUrgentItem?.type.startsWith('SHIPMENT')
    ? 'SHIPMENTS'
    : firstUrgentItem?.type.startsWith('DEPARTMENT_ISSUE')
      ? 'DEPARTMENTS'
      : firstUrgentItem?.type.startsWith('LEDGER_CORRECTION')
        ? 'CORRECTIONS'
        : 'REQUESTS';
  const urgentHref = firstUrgentItem
    ? `/approvals?priority=URGENT&tab=${urgentTab}&id=${encodeURIComponent(firstUrgentItem.id)}`
    : '/approvals?priority=URGENT';

  const {
    data: backupSummary = null,
    refetch: refetchBackups,
  } = useQuery({
    queryKey: queryKeys.backups.summary(),
    queryFn: () => backupsService.getBackupStatusSummary().catch(() => null),
    staleTime: 2 * 60 * 1000,
  });

  const { data: projects = [], isLoading: isProjectsLoading, error: projectsError } = useQuery({
    queryKey: queryKeys.administration.projects(),
    queryFn: administrationService.getProjects,
    staleTime: 10 * 60 * 1000,
  });

  const { data: rawBalances = [] } = useQuery({
    queryKey: queryKeys.inventory.balances(user?.id || user?.role),
    queryFn: () => inventoryService.getBalances(),
    staleTime: 2 * 60 * 1000,
  });

  const lowStockBalances = (Array.isArray(rawBalances) ? rawBalances : []).filter(
    (b) => Number(b.minThreshold ?? 0) > 0 && Number(b.availableQty ?? 0) <= Number(b.minThreshold ?? 0)
  );

  const isLoading = isQueueLoading && queue.length === 0;
  const error = queueError ? (queueError as Error).message : null;

  const fetchDashboard = () => {
    void refetchQueue();
    void refetchBackups();
  };

  if (isLoading) return <LoadingState message="Loading governance overview…" />;
  if (error) return <ErrorState title="Approvals could not be loaded" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Overview"
        description="Review pending work and jump straight into daily tasks."
      />

      {/* Primary Action Hierarchy */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Link
          href="/approvals"
          className="group flex items-center justify-between gap-3 p-4 sm:p-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/20 hover:shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight truncate">Review Approvals</div>
              <div className="text-xs text-blue-100 mt-0.5 truncate">
                {queue.length > 0 ? `${queue.length} waiting` : 'All caught up'}
              </div>
            </div>
          </div>
          {queue.length > 0 ? (
            <span className="px-2 py-0.5 rounded-full bg-white text-blue-700 text-xs font-bold font-mono shrink-0">
              {queue.length}
            </span>
          ) : (
            <svg className="w-4 h-4 text-blue-200 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          )}
        </Link>

        <Link
          href="/inventory?mode=edit"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">Edit Stock</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Direct count &amp; setup</div>
          </div>
        </Link>

        <Link
          href="/requests/new"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">New Transfer</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Stock in, out or move</div>
          </div>
        </Link>

        <Link
          href="/reports"
          className="group flex items-center gap-3 p-4 sm:p-5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-600 flex items-center justify-center shrink-0 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 leading-tight truncate">View Reports</div>
            <div className="text-xs text-slate-500 mt-0.5 truncate">Ledger &amp; exports</div>
          </div>
        </Link>
      </div>

      {backupSummary?.persistentAlertActive && (
        <AlertNotice
          variant="danger"
          title="Backup System Requires Attention"
          message={`${backupSummary.consecutiveFailures} backup attempts have failed. Verify serverless database connectivity.`}
          actionHref="/backups"
          actionLabel="Open Backups Center"
        />
      )}

      {lowStockBalances.length > 0 && (
        <AlertNotice
          variant="warning"
          title={`Low Stock Threshold Alert (${lowStockBalances.length} item${lowStockBalances.length > 1 ? 's' : ''})`}
          message={`${lowStockBalances.length} warehouse inventory items have dropped to or below their critical reorder threshold. Review balances and generate purchase/receipt plans.`}
          actionHref="/inventory?filter=LOW_STOCK"
          actionLabel="Review Low Stock in Inventory"
        />
      )}

      {/* Metric Stat Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {/* Pending Approvals Card */}
        <Link href="/approvals" className="saas-card-interactive block p-2.5 sm:p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
          <div className="flex items-center justify-between text-slate-500 text-[10px] sm:text-xs font-medium">
            <span className="truncate">Pending Approvals</span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
          </div>
          <div className="mt-1 sm:mt-3 flex items-baseline gap-1.5 sm:gap-2">
            <span className="text-lg sm:text-2xl font-bold text-slate-900 tracking-tight font-mono">{queue.length}</span>
            <span className="text-[10px] sm:text-xs text-slate-500 truncate">in queue</span>
          </div>
          <p className="hidden sm:block mt-1 text-[11px] text-slate-400">
            {queue.length === 0 ? 'All transactions up to date' : 'Awaiting Super Admin decision'}
          </p>
        </Link>

        {/* Urgent Items Card */}
        <Link href={urgentHref} className="saas-card-interactive block p-2.5 sm:p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
          <div className="flex items-center justify-between text-slate-500 text-[10px] sm:text-xs font-medium">
            <span className="truncate">Urgent Attention</span>
            <div className={`w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${urgentCount > 0 ? 'bg-amber-50 text-amber-600' : 'bg-slate-50 text-slate-400'
              }`}>
              <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
          </div>
          <div className="mt-1 sm:mt-3 flex items-baseline gap-1.5 sm:gap-2">
            <span className="text-lg sm:text-2xl font-bold text-slate-900 tracking-tight font-mono">{urgentCount}</span>
            {urgentCount > 0 && <Badge variant="danger" withDot size="sm">Action</Badge>}
          </div>
          <p className="hidden sm:block mt-1 text-[11px] text-slate-400">
            {urgentCount > 0 ? 'Priority transactions awaiting review' : 'No urgent bottlenecks'}
          </p>
        </Link>

        {/* Active Project Tenants Card */}
        <Link href="/admin/projects" className="saas-card-interactive block p-2.5 sm:p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
          <div className="flex items-center justify-between text-slate-500 text-[10px] sm:text-xs font-medium">
            <span className="truncate">Project Tenants</span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
              </svg>
            </div>
          </div>
          <div className="mt-1 sm:mt-3 flex items-baseline gap-1.5 sm:gap-2">
            <span className="text-lg sm:text-2xl font-bold text-slate-900 tracking-tight font-mono">{projects.length}</span>
            <span className="text-[10px] sm:text-xs text-slate-500 truncate">projects</span>
          </div>
          <p className="hidden sm:block mt-1 text-[11px] text-slate-400">Active tenant workspaces</p>
        </Link>

        {/* System Health Card */}

      </div>

      {/* Main Grid: Needs Review & Project Operations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Needs Your Review Card */}
        <section aria-labelledby="needs-review-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <div className="flex items-center gap-2">
              <h2 id="needs-review-heading" className="text-sm font-semibold text-slate-900">
                Pending Decisions
              </h2>
              {queue.length > 0 && (
                <Badge variant="neutral" size="sm">
                  {queue.length}
                </Badge>
              )}
            </div>
            {queue.length > 5 && (
              <Link href="/approvals" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
                View all ({queue.length})
              </Link>
            )}
          </div>

          <div className="flex-1 bg-white">
            {queue.length === 0 ? (
              <div className="p-8 text-center">
                <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-2.5">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="text-xs font-semibold text-slate-800">You’re all caught up</p>
                <p className="text-[11px] text-slate-500 mt-0.5">New stock requests and transaction drafts will appear here.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {queue.slice(0, 5).map((item) => (
                  <li
                    key={`${item.type}-${item.id}`}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 tracking-wider uppercase font-mono">
                          {item.type.replaceAll('_', ' ')}
                        </span>
                        {item.priority === 'URGENT' && (
                          <Badge variant="danger" size="sm" withDot>Urgent</Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-600 truncate font-medium">
                        {item.details || `Requested by ${item.requester}`}
                      </p>
                    </div>
                    <Link href="/approvals" className="shrink-0">
                      <Button variant="secondary" size="sm">
                        Review
                      </Button>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Project Operations Card */}
        <section aria-labelledby="project-operations-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <div>
              <h2 id="project-operations-heading" className="text-sm font-semibold text-slate-900">
                Project Tenants
              </h2>
            </div>
            <Link href="/admin/projects" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
              Manage all
            </Link>
          </div>

          <div className="flex-1 bg-white">
            {isProjectsLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading project organizations…</div>
            ) : projectsError ? (
              <div className="p-8 text-center text-xs text-red-600">Project overviews could not be loaded.</div>
            ) : projects.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">No projects have been onboarded yet.</div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {projects.slice(0, 5).map((project) => (
                  <li
                    key={project.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 truncate">{project.name}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate flex items-center gap-1.5">
                        <svg className="w-3.5 h-3.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                        </svg>
                        <span>
                          Universal Fulfillment (All depots eligible)
                        </span>
                      </p>
                    </div>
                    <Link href={`/admin/projects/${project.id}`} className="shrink-0">
                      <Button variant="ghost" size="sm">
                        Activity →
                      </Button>
                    </Link>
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

export default SuperAdminDashboard;
