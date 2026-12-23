'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import { FilterToolbar } from '@/components/data-display/FilterToolbar';
import {
  DateQuickFilter,
  DateQuickFilterBar,
  getDateRangeFromFilter,
} from '@/components/data-display/DateQuickFilterBar';
import { queryKeys } from '@/lib/query/query-keys';
import { useAuth } from '@/features/auth/auth.store';
import { getOfflineSnapshot, saveOfflineSnapshot } from '@/lib/offline/offline-db';
import { useOnlineStatus } from '@/lib/offline/use-offline-sync';
import { departmentsService } from '@/features/departments/departments.service';
import { staffService } from '@/features/staff/staff.service';
import { catalogService } from '@/features/catalog/catalog.service';
import { inventoryService } from '@/features/inventory/inventory.service';
import { notificationsService } from '@/features/notifications/notifications.service';
import { processesService } from '../processes.service';
import type { ProcessDefinition, ProcessLog, ProcessLogStatus } from '../processes.types';
import { ProcessLogForm } from './ProcessLogForm';
import { ProcessMonthlyReport } from './ProcessMonthlyReport';
import { ProcessDefinitionsManager } from './ProcessDefinitionsManager';

type TabKey = 'LOGS' | 'MONTHLY' | 'CONFIG';

function statusBadgeVariant(status: ProcessLogStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'POSTED') return 'success';
  if (status === 'PENDING_APPROVAL') return 'warning';
  if (status === 'REJECTED' || status === 'CANCELLED') return 'danger';
  return 'neutral';
}

function suggestNextCycleNo(logs: ProcessLog[], definitionId: string): string {
  const latest = logs.find((l) => l.processDefinitionId === definitionId && l.cycleOrLoadNo?.trim());
  if (!latest?.cycleOrLoadNo) return '01';
  const raw = latest.cycleOrLoadNo.trim();
  const match = raw.match(/^(.*?)(\d+)$/);
  if (!match) return raw;
  const [, prefix, digits] = match;
  const next = String(Number(digits) + 1).padStart(digits.length, '0');
  return `${prefix}${next}`;
}

export function ProcessesView({
  projectId,
  embedded = false,
}: {
  projectId?: string;
  embedded?: boolean;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const effectiveProjectId = isSuperAdmin ? projectId : user?.projectId || undefined;

  const [activeTab, setActiveTab] = useState<TabKey>('LOGS');
  const [activeDefFilter, setActiveDefFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<DateQuickFilter>('LAST_MONTH');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [formDef, setFormDef] = useState<ProcessDefinition | null>(null);
  const [editingLog, setEditingLog] = useState<ProcessLog | null>(null);
  const [detailLog, setDetailLog] = useState<ProcessLog | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionModal, setActionModal] = useState<{ type: 'REJECT' | 'REVERSE'; log: ProcessLog } | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const [toastSuccess, setToastSuccess] = useState<string | null>(null);

  const { startDate, endDate } = useMemo(
    () => getDateRangeFromFilter(dateFilter, customStart, customEnd),
    [dateFilter, customStart, customEnd],
  );

  const defsQuery = useQuery({
    queryKey: queryKeys.processes.definitions(effectiveProjectId),
    queryFn: async () => {
      try {
        const res = await processesService.getDefinitions({ projectId: effectiveProjectId });
        if (user?.id) void saveOfflineSnapshot(user.id, `processes.defs.${effectiveProjectId || 'me'}`, res);
        return res;
      } catch (err) {
        if (!isOnline && user?.id) {
          const snap = await getOfflineSnapshot<ProcessDefinition[]>(user.id, `processes.defs.${effectiveProjectId || 'me'}`);
          if (snap) return snap.data;
        }
        throw err;
      }
    },
  });

  const logsQuery = useQuery({
    queryKey: queryKeys.processes.logs(effectiveProjectId, {
      processDefinitionId: activeDefFilter || undefined,
      status: statusFilter || undefined,
      departmentId: deptFilter || undefined,
      startDate,
      endDate,
      search: search || undefined,
    }),
    queryFn: () =>
      processesService.getLogs({
        projectId: effectiveProjectId,
        processDefinitionId: activeDefFilter || undefined,
        status: statusFilter || undefined,
        departmentId: deptFilter || undefined,
        startDate,
        endDate,
        search: search || undefined,
        limit: 100,
      }),
  });

  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(effectiveProjectId),
    queryFn: async () => {
      try {
        const res = await departmentsService.getDepartments(effectiveProjectId);
        if (user?.id) void saveOfflineSnapshot(user.id, `departments.${effectiveProjectId || 'me'}`, res);
        return res;
      } catch (err) {
        if (!isOnline && user?.id) {
          const snap = await getOfflineSnapshot<any[]>(user.id, `departments.${effectiveProjectId || 'me'}`);
          if (snap) return snap.data;
        }
        throw err;
      }
    },
    staleTime: 2 * 60_000,
  });

  const staffQuery = useQuery({
    queryKey: queryKeys.staff.list(effectiveProjectId),
    queryFn: async () => {
      try {
        const res = await staffService.listStaff({ projectId: effectiveProjectId });
        if (user?.id) void saveOfflineSnapshot(user.id, `staff.${effectiveProjectId || 'me'}`, res);
        return res;
      } catch (err) {
        if (!isOnline && user?.id) {
          const snap = await getOfflineSnapshot<any[]>(user.id, `staff.${effectiveProjectId || 'me'}`);
          if (snap) return snap.data;
        }
        throw err;
      }
    },
    staleTime: 2 * 60_000,
  });

  const productsQuery = useQuery({
    queryKey: queryKeys.catalog.products(effectiveProjectId || 'all'),
    queryFn: async () => {
      try {
        const res = await catalogService.getProducts();
        if (user?.id) void saveOfflineSnapshot(user.id, 'catalog.products', res);
        return res;
      } catch (err) {
        if (!isOnline && user?.id) {
          const snap = await getOfflineSnapshot<any[]>(user.id, 'catalog.products');
          if (snap) return snap.data;
        }
        throw err;
      }
    },
    staleTime: 5 * 60_000,
  });

  const balancesQuery = useQuery({
    queryKey: queryKeys.inventory.balances(effectiveProjectId || 'me'),
    queryFn: async () => {
      try {
        const res = await inventoryService.getBalances();
        if (user?.id) void saveOfflineSnapshot(user.id, `balances.${effectiveProjectId || 'me'}`, res);
        return res;
      } catch (err) {
        if (!isOnline && user?.id) {
          const snap = await getOfflineSnapshot<any[]>(user.id, `balances.${effectiveProjectId || 'me'}`);
          if (snap) return snap.data;
        }
        throw err;
      }
    },
    staleTime: 60_000,
  });

  const settingsQuery = useQuery({
    queryKey: queryKeys.notifications.settings(),
    queryFn: () => notificationsService.getSettings(),
    staleTime: 5 * 60_000,
  });

  const definitions = defsQuery.data ?? [];
  const logs = logsQuery.data?.data ?? [];
  const departments = Array.isArray(departmentsQuery.data) ? departmentsQuery.data : [];
  const staffMembers = Array.isArray(staffQuery.data) ? staffQuery.data : [];
  const productsRaw = productsQuery.data;
  const products = (Array.isArray(productsRaw) ? productsRaw : [])
    .filter(
      (p: any) =>
        p.status === 'APPROVED' &&
        (p.ownerScope === 'COMPANY' || !effectiveProjectId || p.projectId === effectiveProjectId),
    )
    .map((p: any) => ({
      ...p,
      units: (p.units ?? []).filter((u: any) => Boolean(u?.id)),
    }));
  const balances = Array.isArray(balancesQuery.data) ? balancesQuery.data : [];
  const approvalRequired = settingsQuery.data?.approvalRequirements?.processLog ?? true;

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.processes.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.approvals.all }),
    ]);
  };

  const approveMutation = useMutation({
    mutationFn: (id: string) => processesService.approveLog(id),
    onSuccess: async () => {
      setToastError(null);
      await invalidateAll();
      setDetailLog(null);
    },
    onError: (err: unknown) => setToastError(err instanceof Error ? err.message : 'Approval failed'),
  });

  const submitMutation = useMutation({
    mutationFn: (id: string) => processesService.submitLog(id),
    onSuccess: async () => {
      setToastError(null);
      await invalidateAll();
    },
    onError: (err: unknown) => setToastError(err instanceof Error ? err.message : 'Submission failed'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => processesService.deleteDraft(id),
    onSuccess: async () => {
      setToastError(null);
      await invalidateAll();
      setDetailLog(null);
    },
    onError: (err: unknown) => setToastError(err instanceof Error ? err.message : 'Delete failed'),
  });

  const reasonMutation = useMutation({
    mutationFn: async () => {
      if (!actionModal) return;
      if (actionModal.type === 'REJECT') {
        await processesService.rejectLog(actionModal.log.id, actionReason || 'Rejected by Super Admin');
      } else {
        await processesService.reverseLog(actionModal.log.id, actionReason);
      }
    },
    onSuccess: async () => {
      setToastError(null);
      setActionModal(null);
      setActionReason('');
      setDetailLog(null);
      await invalidateAll();
    },
    onError: (err: unknown) => setToastError(err instanceof Error ? err.message : 'Action failed'),
  });

  const openNewEntry = (def?: ProcessDefinition) => {
    const target = def ?? definitions.find((d) => d.id === activeDefFilter) ?? definitions[0];
    if (!target) {
      setActiveTab('CONFIG');
      return;
    }
    setEditingLog(null);
    setFormDef(target);
    setFormOpen(true);
  };

  const openEditEntry = (log: ProcessLog) => {
    const def = definitions.find((d) => d.id === log.processDefinitionId);
    if (!def) return;
    setEditingLog(log);
    setFormDef(def);
    setFormOpen(true);
  };

  if (defsQuery.isLoading) {
    return <LoadingState message="Loading daily processes…" />;
  }

  if (defsQuery.error) {
    return (
      <ErrorState
        title="Could not load process definitions"
        message={(defsQuery.error as Error).message}
        onRetry={() => void defsQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-5">
      {!embedded && (
        <PageHeader
          title="Daily Process & Sterilization Logs"
          description="Replace paper CSSD registers, automatically deduct consumables per cycle or item, and export monthly Excel sheets."
          actions={
            <Button variant="primary" size="lg" onClick={() => openNewEntry()}>
              {definitions.length === 0 ? '+ Set Up Processes' : '+ New Process Entry'}
            </Button>
          }
        />
      )}

      {!isOnline && (
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs font-medium text-amber-800">
          Offline Mode Active — using cached catalog &amp; process definitions. New entries will save locally and sync automatically when internet returns.
        </div>
      )}

      {toastSuccess && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700 flex items-center justify-between">
          <span>{toastSuccess}</span>
          <button type="button" onClick={() => setToastSuccess(null)} className="text-emerald-600 hover:text-emerald-800">
            ×
          </button>
        </div>
      )}

      {toastError && (
        <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700 flex items-center justify-between">
          <span>{toastError}</span>
          <button type="button" onClick={() => setToastError(null)} className="text-rose-500 hover:text-rose-800">
            ×
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'LOGS', label: 'Daily Logs' },
              { id: 'MONTHLY', label: 'Monthly Consumables' },
              { id: 'CONFIG', label: `Configure Processes (${definitions.length})` },
            ] as Array<{ id: TabKey; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {embedded && activeTab === 'LOGS' && (
          <Button variant="primary" size="sm" onClick={() => openNewEntry()}>
            {definitions.length === 0 ? '+ Set Up Processes' : '+ New Entry'}
          </Button>
        )}
      </div>

      {activeTab === 'LOGS' && (
        <div className="space-y-4">
          {definitions.length === 0 ? (
            <EmptyState
              title="No daily processes configured yet"
              description="Start with one-click templates for Steam Sterilization, Plasma Sterilization, ETO Sterilization, or Exchange Book."
              action={
                <Button variant="primary" size="lg" onClick={() => setActiveTab('CONFIG')}>
                  Configure Processes
                </Button>
              }
            />
          ) : (
            <>
              {/* Quick Process Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveDefFilter('')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    !activeDefFilter ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  All Processes
                </button>
                {definitions.map((def) => (
                  <button
                    key={def.id}
                    type="button"
                    onClick={() => setActiveDefFilter(def.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      activeDefFilter === def.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {def.name}
                  </button>
                ))}
              </div>

              <FilterToolbar
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search cycle, cartridge, item, tech…"
                dateControl={
                  <DateQuickFilterBar
                    value={dateFilter}
                    onChange={setDateFilter}
                    customStart={customStart}
                    customEnd={customEnd}
                    onCustomStartChange={setCustomStart}
                    onCustomEndChange={setCustomEnd}
                  />
                }
                filtersContent={
                  <div className="space-y-3 min-w-[220px]">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
                      <Select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        size="sm"
                        options={[
                          { value: '', label: 'All Statuses' },
                          { value: 'DRAFT', label: 'Draft' },
                          { value: 'PENDING_APPROVAL', label: 'Pending Approval' },
                          { value: 'POSTED', label: 'Posted' },
                          { value: 'REJECTED', label: 'Rejected' },
                          { value: 'CANCELLED', label: 'Reversed / Cancelled' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Department</label>
                      <Select
                        value={deptFilter}
                        onChange={(e) => setDeptFilter(e.target.value)}
                        size="sm"
                        options={[
                          { value: '', label: 'All Departments' },
                          ...departments.map((d: any) => ({ value: d.id, label: d.name })),
                        ]}
                      />
                    </div>
                  </div>
                }
                activeFilterCount={(statusFilter ? 1 : 0) + (deptFilter ? 1 : 0)}
                hasActiveFilters={Boolean(statusFilter || deptFilter || search)}
                onResetAll={() => {
                  setStatusFilter('');
                  setDeptFilter('');
                  setSearch('');
                }}
              />

              {logsQuery.isLoading ? (
                <LoadingState message="Loading logs…" />
              ) : logs.length === 0 ? (
                <EmptyState
                  title="No process entries found"
                  description="Record your first daily cycle or adjust the filters above."
                  action={
                    <Button variant="primary" size="md" onClick={() => openNewEntry()}>
                      + New Entry
                    </Button>
                  }
                />
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                        <th className="px-3 py-2.5">Date</th>
                        <th className="px-3 py-2.5">Process</th>
                        <th className="px-3 py-2.5">Cycle / Load</th>
                        <th className="px-3 py-2.5">Departments &amp; Items</th>
                        <th className="px-3 py-2.5">Consumables Deducted</th>
                        <th className="px-3 py-2.5">Validation</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {logs.map((log) => {
                        const deptNames = Array.from(
                          new Set(log.items.map((i) => i.department?.name || 'General / CSSD')),
                        );
                        const itemQtyTotal = log.items.reduce((acc, i) => acc + (Number(i.quantity) || 0), 0);
                        return (
                          <tr key={log.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2.5 whitespace-nowrap font-mono text-slate-700">
                              {log.logDate.slice(0, 10)}
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                              {log.processDefinition.name}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-slate-700">
                              {log.cycleOrLoadNo || '-'}
                              {log.cartridgeNo && (
                                <div className="text-[10px] text-slate-500">Cart: {log.cartridgeNo}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 max-w-[260px]">
                              <div className="font-medium text-slate-800 truncate">{deptNames.join(', ')}</div>
                              <div className="text-[10px] text-slate-500">
                                {log.items.length} line{log.items.length === 1 ? '' : 's'} · Total {itemQtyTotal}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 max-w-[240px]">
                              {log.consumables.length === 0 ? (
                                <span className="text-slate-400">Log only</span>
                              ) : (
                                <div className="text-[11px] text-slate-700 truncate">
                                  {log.consumables
                                    .map((c) => `${c.actualQty} ${c.unitNameSnapshot || ''} ${c.product?.name || ''}`.trim())
                                    .join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {log.validationStatus ? (
                                <Badge
                                  variant={
                                    log.validationStatus === 'PASS'
                                      ? 'success'
                                      : log.validationStatus === 'FAIL'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                  size="sm"
                                >
                                  {log.validationStatus}
                                </Badge>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <Badge variant={statusBadgeVariant(log.status)} size="sm">
                                {log.status.replaceAll('_', ' ').toLowerCase()}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <Button variant="ghost" size="sm" onClick={() => setDetailLog(log)}>
                                  View
                                </Button>
                                {log.status === 'DRAFT' && (
                                  <>
                                    <Button variant="secondary" size="sm" onClick={() => openEditEntry(log)}>
                                      Edit
                                    </Button>
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      disabled={submitMutation.isPending}
                                      onClick={() => submitMutation.mutate(log.id)}
                                    >
                                      Submit
                                    </Button>
                                  </>
                                )}
                                {isSuperAdmin && log.status === 'PENDING_APPROVAL' && (
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    disabled={approveMutation.isPending}
                                    onClick={() => approveMutation.mutate(log.id)}
                                  >
                                    Approve
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'MONTHLY' && (
        <ProcessMonthlyReport projectId={effectiveProjectId} definitions={definitions} />
      )}

      {activeTab === 'CONFIG' && (
        <ProcessDefinitionsManager
          projectId={effectiveProjectId}
          definitions={definitions}
          products={products}
        />
      )}

      {formDef && (
        <ProcessLogForm
          open={formOpen}
          onClose={() => {
            setFormOpen(false);
            setEditingLog(null);
          }}
          projectId={effectiveProjectId}
          definition={formDef}
          existingLog={editingLog}
          departments={departments}
          staffMembers={staffMembers}
          products={products}
          balances={balances}
          approvalRequired={approvalRequired}
          suggestedCycleNo={suggestNextCycleNo(logs, formDef.id)}
          onSaved={(saved) => {
            if (!saved) {
              setToastSuccess('Saved offline — entry queued and will sync automatically when connected.');
            }
          }}
        />
      )}

      {/* Detail Inspection Modal */}
      {detailLog && (
        <Modal
          isOpen={Boolean(detailLog)}
          onClose={() => setDetailLog(null)}
          title={`${detailLog.processDefinition.name} — ${detailLog.cycleOrLoadNo || detailLog.logDate.slice(0, 10)}`}
          description={`Status: ${detailLog.status.replaceAll('_', ' ')}`}
          maxWidth="3xl"
        >
          <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div><span className="text-slate-500">Date:</span> <strong className="font-mono">{detailLog.logDate.slice(0, 10)}</strong></div>
              {detailLog.cycleOrLoadNo && <div><span className="text-slate-500">Cycle/Load:</span> <strong className="font-mono">{detailLog.cycleOrLoadNo}</strong></div>}
              {detailLog.cartridgeNo && <div><span className="text-slate-500">Cartridge:</span> <strong className="font-mono">{detailLog.cartridgeNo}</strong></div>}
              {detailLog.cartridgeExpiry && <div><span className="text-slate-500">Expiry:</span> <strong className="font-mono">{detailLog.cartridgeExpiry.slice(0, 10)}</strong></div>}
              {detailLog.temperature && <div><span className="text-slate-500">Temp:</span> <strong>{detailLog.temperature}</strong></div>}
              {detailLog.sterilizationDuration && <div><span className="text-slate-500">Duration:</span> <strong>{detailLog.sterilizationDuration}</strong></div>}
              {detailLog.receiptTime && <div><span className="text-slate-500">Receipt:</span> <strong>{detailLog.receiptTime}</strong></div>}
              {detailLog.startTime && <div><span className="text-slate-500">Start:</span> <strong>{detailLog.startTime}</strong></div>}
              {detailLog.sterilizeTime && <div><span className="text-slate-500">Sterilize:</span> <strong>{detailLog.sterilizeTime}</strong></div>}
              {detailLog.endTime && <div><span className="text-slate-500">End:</span> <strong>{detailLog.endTime}</strong></div>}
              {detailLog.outTime && <div><span className="text-slate-500">Out:</span> <strong>{detailLog.outTime} {detailLog.outDate?.slice(0, 10) || ''}</strong></div>}
              {detailLog.technicianName && <div><span className="text-slate-500">Tech:</span> <strong>{detailLog.technicianName}</strong></div>}
              {detailLog.deptStaffName && <div><span className="text-slate-500">Ward Staff:</span> <strong>{detailLog.deptStaffName}</strong></div>}
              {detailLog.validationCode && <div><span className="text-slate-500">Sticker:</span> <strong className="font-mono">{detailLog.validationCode}</strong></div>}
            </div>

            {detailLog.validationAttachmentId && (
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-700">Indicator Sticker Photo</div>
                <img
                  src={`/api/v1/processes/logs/${detailLog.id}/attachment`}
                  alt="Validation indicator sticker"
                  className="max-h-56 rounded-lg border border-slate-200 object-contain bg-slate-50"
                />
              </div>
            )}

            <div>
              <div className="font-semibold text-slate-800 mb-1.5">Items Processed</div>
              <table className="w-full text-left border border-slate-200 rounded-lg overflow-hidden">
                <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5">Department</th>
                    <th className="px-2.5 py-1.5">Item</th>
                    <th className="px-2.5 py-1.5 text-right">Qty</th>
                    <th className="px-2.5 py-1.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detailLog.items.map((it, idx) => (
                    <tr key={it.id || idx}>
                      <td className="px-2.5 py-1.5">{it.department?.name || 'General / CSSD'}</td>
                      <td className="px-2.5 py-1.5 font-medium">{it.itemType}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{it.quantity}</td>
                      <td className="px-2.5 py-1.5 text-slate-500">{it.notes || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <div className="font-semibold text-slate-800 mb-1.5">Consumables Used</div>
              {detailLog.consumables.length === 0 ? (
                <p className="text-slate-500">Log-only entry (no consumables deducted).</p>
              ) : (
                <table className="w-full text-left border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="px-2.5 py-1.5">Product</th>
                      <th className="px-2.5 py-1.5 text-right">Planned</th>
                      <th className="px-2.5 py-1.5 text-right">Actual</th>
                      <th className="px-2.5 py-1.5">Unit</th>
                      <th className="px-2.5 py-1.5">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailLog.consumables.map((c, idx) => (
                      <tr key={c.id || idx}>
                        <td className="px-2.5 py-1.5 font-medium">{c.product?.name || c.productId}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono text-slate-500">{c.plannedQty}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono font-semibold">{c.actualQty}</td>
                        <td className="px-2.5 py-1.5">{c.unitNameSnapshot || c.unit?.unitName || '-'}</td>
                        <td className="px-2.5 py-1.5 text-slate-500">{c.varianceReason || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {(detailLog.remarks || detailLog.rejectionReason || detailLog.reversalReason) && (
              <div className="space-y-1 text-slate-600">
                {detailLog.remarks && <p><strong>Remarks:</strong> {detailLog.remarks}</p>}
                {detailLog.rejectionReason && <p className="text-rose-700"><strong>Rejected:</strong> {detailLog.rejectionReason}</p>}
                {detailLog.reversalReason && <p className="text-rose-700"><strong>Reversed:</strong> {detailLog.reversalReason}</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-4 mt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              {detailLog.status === 'DRAFT' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-rose-600 hover:bg-rose-50"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(detailLog.id)}
                >
                  Delete Draft
                </Button>
              )}
              {isSuperAdmin && detailLog.status === 'PENDING_APPROVAL' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-rose-600 hover:bg-rose-50"
                  onClick={() => {
                    setActionReason('');
                    setActionModal({ type: 'REJECT', log: detailLog });
                  }}
                >
                  Reject
                </Button>
              )}
              {isSuperAdmin && detailLog.status === 'POSTED' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-rose-600 hover:bg-rose-50"
                  onClick={() => {
                    setActionReason('');
                    setActionModal({ type: 'REVERSE', log: detailLog });
                  }}
                >
                  Reverse Entry
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setDetailLog(null)}>
                Close
              </Button>
              {isSuperAdmin && detailLog.status === 'PENDING_APPROVAL' && (
                <Button
                  variant="primary"
                  size="md"
                  disabled={approveMutation.isPending}
                  onClick={() => approveMutation.mutate(detailLog.id)}
                >
                  Approve &amp; Post
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Reject / Reverse Reason Modal */}
      {actionModal && (
        <Modal
          isOpen={Boolean(actionModal)}
          onClose={() => setActionModal(null)}
          title={actionModal.type === 'REJECT' ? 'Reject Process Log' : 'Reverse Posted Process Log'}
          description={
            actionModal.type === 'REJECT'
              ? 'Reserved consumables will be released back to available stock.'
              : 'Creates a linked reversal entry in the immutable ledger to restore deducted consumables.'
          }
        >
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-700">Reason *</label>
            <textarea
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              rows={3}
              placeholder="Enter reason…"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setActionModal(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={reasonMutation.isPending || (actionModal.type === 'REVERSE' && !actionReason.trim())}
                onClick={() => reasonMutation.mutate()}
              >
                {actionModal.type === 'REJECT' ? 'Confirm Reject' : 'Confirm Reversal'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
