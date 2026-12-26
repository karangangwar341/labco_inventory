'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../../components/layout/PageHeader';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../../components/ui/Table';
import { EmptyState } from '../../../components/feedback/EmptyState';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { ErrorState } from '../../../components/feedback/ErrorState';
import { AlertNotice } from '../../dashboard/components/shared/AlertNotice';
import { backupsService } from '../backups.service';
import { queryKeys } from '../../../lib/query/query-keys';
import { invalidation } from '../../../lib/query/invalidation';
import { formatStatusLabel } from '../../../lib/format/labels';

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

export function BackupsView() {
  const queryClient = useQueryClient();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [downloadingRowId, setDownloadingRowId] = useState<string | null>(null);

  const {
    data: backups = [],
    isLoading: isBackupsLoading,
    error: backupsError,
    refetch: refetchBackups,
  } = useQuery({
    queryKey: queryKeys.backups.list(),
    queryFn: async () => {
      const data = await backupsService.getBackups();
      return Array.isArray(data) ? data : [];
    },
    staleTime: 2 * 60 * 1000,
  });

  const {
    data: summary = null,
    isLoading: isSummaryLoading,
    error: summaryError,
    refetch: refetchSummary,
  } = useQuery({
    queryKey: queryKeys.backups.summary(),
    queryFn: () => backupsService.getBackupStatusSummary(),
    staleTime: 2 * 60 * 1000,
  });

  const isLoading = isBackupsLoading || isSummaryLoading;
  const currentError =
    errorMsg ||
    (backupsError instanceof Error
      ? backupsError.message
      : summaryError instanceof Error
        ? summaryError.message
        : null);

  const triggerMutation = useMutation({
    mutationFn: (triggerType: string) => backupsService.triggerBackup(triggerType),
    onSuccess: () => {
      setActionSuccess('Backup started.');
      invalidation.afterBackupTrigger(queryClient);
      setTimeout(() => setActionSuccess(null), 4000);
    },
    onError: (err: unknown) => {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start backup.');
    },
  });

  const handleTriggerBackup = () => {
    setErrorMsg(null);
    triggerMutation.mutate('MANUAL');
  };

  const handleDownloadAllReportsZip = async () => {
    setErrorMsg(null);
    setIsDownloadingZip(true);
    try {
      const blob = await backupsService.downloadAllReportsZip();
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerBrowserDownload(blob, `labco_backup_${dateStr}.zip`);
      setActionSuccess('Full backup downloaded.');
      setTimeout(() => setActionSuccess(null), 5000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not download backup.');
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleDownloadRowBackup = async (backupId: string) => {
    setErrorMsg(null);
    setDownloadingRowId(backupId);
    try {
      const blob = await backupsService.downloadBackupById(backupId);
      const dateStr = new Date().toISOString().slice(0, 10);
      const shortId = backupId.slice(0, 8);
      const ext = (blob?.type || '').includes('json') ? 'json' : 'zip';
      triggerBrowserDownload(blob, `backup_${shortId}_${dateStr}.${ext}`);
      setActionSuccess('Backup downloaded.');
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not download backup.');
    } finally {
      setDownloadingRowId(null);
    }
  };

  const handleRetry = () => {
    setErrorMsg(null);
    void refetchBackups();
    void refetchSummary();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Backups"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={handleTriggerBackup}
              isLoading={triggerMutation.isPending}
            >
              Create Backup
            </Button>
            <Button
              variant="primary"
              onClick={handleDownloadAllReportsZip}
              isLoading={isDownloadingZip}
              className="shadow-xs font-semibold"
            >
              Download Full Backup (ZIP)
            </Button>
          </div>
        }
      />

      {summary?.persistentAlertActive && (
        <AlertNotice
          variant="danger"
          title="Backups need attention"
          message={`${summary.consecutiveFailures} recent backups failed. Try creating a backup or contact IT support.`}
        />
      )}

      {actionSuccess && (
        <div role="status" className="p-3 bg-[#ecfdf3] border border-[#bbf7d0] rounded-lg text-[#18794e] text-xs flex items-center justify-between">
          <span className="font-medium">{actionSuccess}</span>
          <button type="button" onClick={() => setActionSuccess(null)} className="text-[#18794e] hover:opacity-80" aria-label="Dismiss">✕</button>
        </div>
      )}

      {currentError && (
        <ErrorState
          title={errorMsg ? 'Could not complete backup action' : 'Could not load backups'}
          message={currentError}
          onRetry={handleRetry}
        />
      )}

      {/* Simple Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-0.5">
          <span className="text-xs font-medium text-slate-500">Last successful backup</span>
          <p className="text-lg font-bold text-slate-900">
            {summary?.lastSuccessfulBackup?.startedAt
              ? new Date(summary.lastSuccessfulBackup.startedAt).toLocaleDateString()
              : 'None yet'}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-0.5">
          <span className="text-xs font-medium text-slate-500">Saved backups</span>
          <p className="text-lg font-bold text-slate-900">
            {summary?.totalCompletedBackups ?? backups.length}
          </p>
        </div>
      </div>

      {/* Backups Table */}
      {isLoading ? (
        <LoadingState message="Loading backups..." />
      ) : backups.length === 0 ? (
        <EmptyState
          title="No backups yet"
          description="Create a backup or download a full backup ZIP above."
          action={
            <Button variant="primary" onClick={handleTriggerBackup} isLoading={triggerMutation.isPending}>
              Create First Backup
            </Button>
          }
        />
      ) : (
        <Table>
          <TableHeader sticky>
            <tr>
              <TableHead>Backup</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Completed</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {backups.map((b) => (
              <TableRow key={b.id}>
                <TableCell className="text-xs font-semibold text-slate-900">
                  {(b as { name?: string; snapshotName?: string }).name ||
                    (b as { name?: string; snapshotName?: string }).snapshotName ||
                    'Backup'}
                </TableCell>
                <TableCell className="text-xs text-slate-600">
                  {b.startedAt ? new Date(b.startedAt).toLocaleString() : '—'}
                </TableCell>
                <TableCell className="text-xs text-slate-600">
                  {b.completedAt ? new Date(b.completedAt).toLocaleString() : 'In progress'}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={
                      b.status === 'COMPLETED'
                        ? 'success'
                        : b.status === 'FAILED'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {formatStatusLabel(b.status)}
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-mono text-xs text-slate-900">
                  {b.sizeBytes ? `${(b.sizeBytes / (1024 * 1024)).toFixed(2)} MB` : '—'}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="text-xs font-semibold"
                    disabled={b.status !== 'COMPLETED' || downloadingRowId === b.id}
                    isLoading={downloadingRowId === b.id}
                    onClick={() => void handleDownloadRowBackup(b.id)}
                  >
                    Download
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export default BackupsView;
