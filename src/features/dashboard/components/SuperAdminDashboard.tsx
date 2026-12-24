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
import { formatWorkflowTypeLabel } from '@/lib/format/labels';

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

function getApprovalTabForItem(item: QueueItem): ApprovalTab {
  if (item.type.startsWith('SHIPMENT')) return 'SHIPMENTS';
  if (item.type.startsWith('DEPARTMENT_ISSUE')) return 'DEPARTMENTS';
  if (item.type.startsWith('PROCESS_LOG')) return 'PROCESSES';
  if (item.type.startsWith('LEDGER_CORRECTION')) return 'CORRECTIONS';
  return 'REQUESTS';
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
    (b) => Number(b.minThreshold ?? 0) > 0 && Number(b.availableQty ?? 0) <= Number(b.minThreshold ?? 0),
  );

  const isLoading = isQueueLoading && queue.length === 0;
  const error = queueError ? (queueError as Error).message : null;

  const fetchDashboard = () => {
    void refetchQueue();
    void refetchBackups();
  };

  if (isLoading) return <LoadingState message="Loading overview…" />;
  if (error) return <ErrorState title="Approvals could not be loaded" message={error} onRetry={fetchDashboard} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/requests/new">
              <Button variant="secondary" size="sm">New Request</Button>
            </Link>
            <Link href="/inventory?mode=edit">
              <Button variant="secondary" size="sm">Edit Stock</Button>
            </Link>
            <Link href="/approvals">
              <Button variant="primary" size="sm">
                Review Approvals{queue.length > 0 ? ` (${queue.length})` : ''}
              </Button>
            </Link>
          </div>
        }
      />

      {backupSummary?.persistentAlertActive && (
        <AlertNotice
          variant="danger"
          title="Backups need attention"
          message={`${backupSummary.consecutiveFailures} recent backups failed. Open Backups or contact IT support.`}
          actionHref="/backups"
          actionLabel="Open Backups"
        />
      )}

      {lowStockBalances.length > 0 && (
        <AlertNotice
          variant="warning"
          title={`Low stock (${lowStockBalances.length} item${lowStockBalances.length === 1 ? '' : 's'})`}
          message="These items are at or below their minimum stock level."
          actionHref="/inventory?filter=LOW_STOCK"
          actionLabel="View Low Stock"
        />
      )}

      {/* Main Content: Lead with Approval Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section aria-labelledby="needs-review-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <div className="flex items-center gap-2">
              <h2 id="needs-review-heading" className="text-sm font-semibold text-slate-900">
                Pending Decisions
              </h2>
              {queue.length > 0 && (
                <Badge variant="primary" size="sm">
                  {queue.length}
                </Badge>
              )}
              {urgentItems.length > 0 && (
                <Badge variant="danger" size="sm" withDot>
                  {urgentItems.length} urgent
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
                <p className="text-xs font-semibold text-slate-800">All caught up</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Nothing is waiting for your approval right now.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {queue.slice(0, 5).map((item) => {
                  const itemTab = getApprovalTabForItem(item);
                  return (
                    <li
                      key={`${item.type}-${item.id}`}
                      className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {formatWorkflowTypeLabel(item.type)}
                          </span>
                          {item.priority === 'URGENT' && (
                            <Badge variant="danger" size="sm" withDot>Urgent</Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-600 truncate font-medium">
                          {item.details || `Requested by ${item.requester}`}
                        </p>
                      </div>
                      <Link
                        href={`/approvals?tab=${itemTab}&id=${encodeURIComponent(item.id)}`}
                        className="shrink-0"
                      >
                        <Button variant="secondary" size="sm">
                          Review
                        </Button>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <section aria-labelledby="project-operations-heading" className="saas-card overflow-hidden flex flex-col">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-white">
            <div className="flex items-center gap-2">
              <h2 id="project-operations-heading" className="text-sm font-semibold text-slate-900">
                Projects
              </h2>
              {projects.length > 0 && (
                <span className="text-xs text-slate-400">{projects.length}</span>
              )}
            </div>
            <Link href="/admin/projects" className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline">
              Manage all
            </Link>
          </div>

          <div className="flex-1 bg-white">
            {isProjectsLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading projects…</div>
            ) : projectsError ? (
              <div className="p-8 text-center text-xs text-red-600">Could not load projects.</div>
            ) : projects.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">No projects added yet.</div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {projects.slice(0, 5).map((project) => (
                  <li
                    key={project.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <p className="text-xs font-semibold text-slate-800 truncate">{project.name}</p>
                      <Badge variant={project.status === 'INACTIVE' ? 'neutral' : 'success'} size="sm">
                        {project.status === 'INACTIVE' ? 'Inactive' : 'Active'}
                      </Badge>
                    </div>
                    <Link href={`/admin/projects/${project.id}`} className="shrink-0">
                      <Button variant="ghost" size="sm">
                        Open →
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
