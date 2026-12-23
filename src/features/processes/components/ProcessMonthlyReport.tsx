'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { queryKeys } from '@/lib/query/query-keys';
import { processesService } from '../processes.service';
import type { ProcessDefinition } from '../processes.types';

const MONTHS = [
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

type ReportView = 'SUMMARY' | 'MATRIX' | 'DEPARTMENTS';

export function ProcessMonthlyReport({
  projectId,
  definitions,
}: {
  projectId?: string;
  definitions: ProcessDefinition[];
}) {
  const now = new Date();
  const [year, setYear] = useState(String(now.getUTCFullYear()));
  const [month, setMonth] = useState(String(now.getUTCMonth() + 1).padStart(2, '0'));
  const [processFilter, setProcessFilter] = useState('');
  const [view, setView] = useState<ReportView>('SUMMARY');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const monthKey = `${year}-${month}`;

  const yearOptions = useMemo(() => {
    const current = now.getUTCFullYear();
    return [current - 1, current, current + 1].map((y) => ({ value: String(y), label: String(y) }));
  }, [now]);

  const processOptions = useMemo(
    () => [
      { value: '', label: 'All Processes' },
      ...definitions.map((d) => ({ value: d.id, label: d.name })),
    ],
    [definitions],
  );

  const monthlyQuery = useQuery({
    queryKey: queryKeys.processes.monthly(projectId, monthKey, processFilter || undefined),
    queryFn: () =>
      processesService.getMonthlyConsumables({
        projectId,
        month: monthKey,
        processDefinitionId: processFilter || undefined,
      }),
  });

  const handleExport = async () => {
    try {
      setExporting(true);
      setExportError(null);
      await processesService.downloadMonthlyExcel({
        projectId,
        month: monthKey,
        processDefinitionId: processFilter || undefined,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to export Excel workbook');
    } finally {
      setExporting(false);
    }
  };

  const data = monthlyQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[140px]">
            <Select value={month} onChange={(e) => setMonth(e.target.value)} options={MONTHS} size="sm" />
          </div>
          <div className="w-[95px]">
            <Select value={year} onChange={(e) => setYear(e.target.value)} options={yearOptions} size="sm" />
          </div>
          <div className="w-[200px]">
            <Select value={processFilter} onChange={(e) => setProcessFilter(e.target.value)} options={processOptions} size="sm" />
          </div>
        </div>

        <Button variant="primary" size="md" onClick={handleExport} disabled={exporting}>
          {exporting ? 'Exporting…' : 'Export Monthly Excel (.xlsx)'}
        </Button>
      </div>

      {exportError && (
        <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700">
          {exportError}
        </div>
      )}

      {monthlyQuery.isLoading ? (
        <LoadingState message="Calculating monthly consumables…" />
      ) : monthlyQuery.error ? (
        <ErrorState
          title="Could not load monthly consumables"
          message={(monthlyQuery.error as Error).message}
          onRetry={() => void monthlyQuery.refetch()}
        />
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 bg-white">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Posted Cycles</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{data.totalCycles}</div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 bg-white">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Items Processed</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{data.totalItemsProcessed}</div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 bg-white">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Consumable Lines</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{data.summaryByConsumable.length}</div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 bg-white">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Override Variances</div>
              <div className={`text-2xl font-bold mt-1 ${data.totalVarianceLines > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
                {data.totalVarianceLines}
              </div>
            </div>
          </div>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-sm">Monthly Consumables — {monthKey}</CardTitle>
                  <CardDescription>Aggregates POSTED entries only (drafts, pending, rejected, and reversed entries are excluded).</CardDescription>
                </div>
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                  {(['SUMMARY', 'MATRIX', 'DEPARTMENTS'] as ReportView[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setView(tab)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                        view === tab ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab === 'SUMMARY' ? 'Summary' : tab === 'MATRIX' ? 'Daily Matrix' : 'Departments'}
                    </button>
                  ))}
                </div>
              </div>
            </CardHeader>

            <CardContent>
              {view === 'SUMMARY' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                        <th className="px-3 py-2">Process</th>
                        <th className="px-3 py-2">Consumable</th>
                        <th className="px-3 py-2">Unit</th>
                        <th className="px-3 py-2 text-right">Cycles</th>
                        <th className="px-3 py-2 text-right">Planned</th>
                        <th className="px-3 py-2 text-right">Actual Used</th>
                        <th className="px-3 py-2 text-right">Variance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.summaryByConsumable.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                            No posted consumable usage recorded for {monthKey}.
                          </td>
                        </tr>
                      ) : (
                        data.summaryByConsumable.map((row) => {
                          const variance = Number(row.varianceQty);
                          return (
                            <tr key={`${row.processId}-${row.productId}-${row.unitName}`} className="hover:bg-slate-50/60">
                              <td className="px-3 py-2.5 font-medium text-slate-800">{row.processName}</td>
                              <td className="px-3 py-2.5 font-semibold text-slate-900">{row.productName}</td>
                              <td className="px-3 py-2.5 text-slate-600">{row.unitName}</td>
                              <td className="px-3 py-2.5 text-right font-mono">{row.cycleCount}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-slate-600">{row.plannedQty}</td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900">{row.actualQty}</td>
                              <td className="px-3 py-2.5 text-right">
                                {variance === 0 ? (
                                  <span className="font-mono text-slate-400">0</span>
                                ) : (
                                  <Badge variant={variance > 0 ? 'warning' : 'primary'} size="sm">
                                    {variance > 0 ? `+${row.varianceQty}` : row.varianceQty}
                                  </Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {view === 'MATRIX' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-semibold text-slate-500 border-b border-slate-200">
                        <th className="px-2 py-2 sticky left-0 bg-slate-50 z-10 min-w-[180px]">Consumable</th>
                        <th className="px-2 py-2">Process</th>
                        {Array.from({ length: data.daysInMonth }, (_, i) => i + 1).map((d) => (
                          <th key={d} className="px-1.5 py-2 text-center font-mono w-8">{d}</th>
                        ))}
                        <th className="px-2 py-2 text-right font-semibold text-slate-900">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.dailyMatrix.length === 0 ? (
                        <tr>
                          <td colSpan={data.daysInMonth + 3} className="px-3 py-8 text-center text-slate-500">
                            No daily entries recorded for {monthKey}.
                          </td>
                        </tr>
                      ) : (
                        data.dailyMatrix.map((row) => (
                          <tr key={`${row.processName}-${row.productId}-${row.unitName}`} className="hover:bg-slate-50/50">
                            <td className="px-2 py-2 sticky left-0 bg-white font-semibold text-slate-900 border-r border-slate-100">
                              {row.productName} <span className="font-normal text-slate-400">({row.unitName})</span>
                            </td>
                            <td className="px-2 py-2 text-slate-600 whitespace-nowrap">{row.processName}</td>
                            {Array.from({ length: data.daysInMonth }, (_, i) => i + 1).map((d) => (
                              <td key={d} className="px-1.5 py-2 text-center font-mono text-slate-700">
                                {row.days[String(d)] || ''}
                              </td>
                            ))}
                            <td className="px-2 py-2 text-right font-mono font-bold text-slate-900 bg-slate-50/50">
                              {row.total}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {view === 'DEPARTMENTS' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                        <th className="px-3 py-2">Process</th>
                        <th className="px-3 py-2">Department / Ward</th>
                        <th className="px-3 py-2 text-right">Cycles</th>
                        <th className="px-3 py-2 text-right">Items Processed</th>
                        <th className="px-3 py-2 text-right">Qty Issued</th>
                        <th className="px-3 py-2">Item Breakdown</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.departmentTotals.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                            No department loads recorded for {monthKey}.
                          </td>
                        </tr>
                      ) : (
                        data.departmentTotals.map((row) => (
                          <tr key={`${row.processName}-${row.departmentName}`} className="hover:bg-slate-50/60">
                            <td className="px-3 py-2.5 text-slate-700">{row.processName}</td>
                            <td className="px-3 py-2.5 font-semibold text-slate-900">{row.departmentName}</td>
                            <td className="px-3 py-2.5 text-right font-mono">{row.cycleCount}</td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold">{row.totalItemsQty}</td>
                            <td className="px-3 py-2.5 text-right font-mono text-slate-600">{row.totalIssuedQty}</td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {Object.entries(row.itemBreakdown)
                                .map(([k, v]) => `${k}: ${v}`)
                                .join(' · ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
