'use client';

import React, { useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FilterableProductSelect } from '@/components/ui/FilterableProductSelect';
import { CatalogProduct } from '@/features/catalog/catalog.types';
import type { StockBalanceDto } from '@/types/api';
import type { Department } from '../departments.types';
import { departmentsService } from '../departments.service';
import {
  prepareDocumentForScan,
  renderPdfForFallback,
  runBrowserOcrFallback,
} from '@/features/requests/utils/document-ocr.client';

export interface ScannedIndentAutoFillLine {
  departmentId: string;
  indentNumber: string;
  productId: string;
  requestedQuantity: number;
  quantity: number;
  unitId: string;
  notes?: string;
}

interface ReviewIndentRow {
  rowKey: string;
  lineIndex: number;
  included: boolean;
  rawName: string;
  extractedUnit: string | null;
  departmentId: string;
  departmentNameRaw: string | null;
  productId: string;
  unitId: string;
  requestedQuantity: string;
  suppliedQuantity: string;
  notes: string;
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  warnings: string[];
  topCandidates: Array<{
    productId: string;
    productName: string;
    categoryLabel: string;
    score: number;
  }>;
}

interface IndentScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  departments: Department[];
  products: CatalogProduct[];
  balances: StockBalanceDto[];
  isApplying?: boolean;
  onApply: (payload: {
    indentNumber: string;
    lines: ScannedIndentAutoFillLine[];
  }) => Promise<void> | void;
}

export function IndentScannerModal({
  isOpen,
  onClose,
  projectId,
  departments,
  products,
  balances,
  isApplying = false,
  onApply,
}: IndentScannerModalProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [indentNumberInput, setIndentNumberInput] = useState('');
  const [headerDeptId, setHeaderDeptId] = useState('');
  const [scanMeta, setScanMeta] = useState<{
    provider: string;
    model: string;
    directFullCatalog: boolean;
    tokenUsage?: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    };
  } | null>(null);
  const [rows, setRows] = useState<ReviewIndentRow[]>([]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const availableBaseByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of balances) {
      map.set(b.productId, (map.get(b.productId) || 0) + Number(b.availableQty || 0));
    }
    return map;
  }, [balances]);

  const approvedProducts = useMemo(
    () => products.filter((p) => p.status === 'APPROVED'),
    [products],
  );

  const getAvailableInUnit = (productId: string, unitId: string): number => {
    const baseAvail = availableBaseByProductId.get(productId) ?? 0;
    const prod = productById.get(productId);
    const unit =
      prod?.units?.find((u) => u.id === unitId) ||
      prod?.units?.find((u) => u.isBaseUnit) ||
      prod?.units?.[0];
    const conv = Number(unit?.conversionToBase || 1);
    return conv > 0 ? baseAvail / conv : baseAvail;
  };

  const resetState = () => {
    setIsScanning(false);
    setStatusMessage(null);
    setErrorMessage(null);
    setScanMeta(null);
    setIndentNumberInput('');
    setHeaderDeptId('');
    setRows([]);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setIsScanning(true);
    setErrorMessage(null);
    setRows([]);
    setScanMeta(null);

    try {
      const prepared = await prepareDocumentForScan(file, setStatusMessage);
      setStatusMessage('Reading indent slip...');

      let response = await departmentsService.scanIndent({
        projectId,
        files: prepared.files,
        images: prepared.images,
        extractedText: prepared.extractedText,
        tokens: prepared.tokens,
        structuredItems: prepared.structuredItems,
      });

      let fallbackImages = prepared.images;
      const fallbackFiles = prepared.files;

      if (response.needsRenderedPdfImages) {
        const rendered = await renderPdfForFallback(file, setStatusMessage);
        fallbackImages = rendered.images;
        setStatusMessage('Reading PDF indent pages...');
        response = await departmentsService.scanIndent({
          projectId,
          images: rendered.images,
          extractedText: rendered.extractedText,
          tokens: rendered.tokens,
        });
      }

      if (response.needsClientOcr && fallbackImages && fallbackImages.length > 0) {
        const ocr = await runBrowserOcrFallback(fallbackImages, setStatusMessage);
        setStatusMessage('Matching items & department...');
        response = await departmentsService.scanIndent({
          projectId,
          extractedText: ocr.rawText,
          tokens: ocr.tokens,
        });
      }

      if (
        response.needsVisionRetry &&
        ((fallbackImages && fallbackImages.length > 0) ||
          (fallbackFiles && fallbackFiles.length > 0))
      ) {
        setStatusMessage('Checking indent image for missing details...');
        const visionRetryResponse = await departmentsService.scanIndent({
          projectId,
          files: fallbackFiles,
          images: fallbackImages,
          allowVisionFallback: true,
        });
        if (visionRetryResponse.lines.length > 0 || response.lines.length === 0) {
          response = visionRetryResponse;
        }
      }

      setScanMeta({
        provider: response.provider,
        model: response.model,
        directFullCatalog: Boolean(response.directFullCatalog),
        tokenUsage: response.tokenUsage,
      });

      const resolvedHeaderDept =
        response.suggestedDepartmentId || departments[0]?.id || '';
      setHeaderDeptId(resolvedHeaderDept);
      setIndentNumberInput(response.indentNumber || 'Indent-1');

      if (!response.lines || response.lines.length === 0) {
        setErrorMessage(
          'No indent items could be read from this document. Try a clearer photo or PDF.',
        );
        return;
      }

      const mapped: ReviewIndentRow[] = response.lines.map((line) => {
        const pid = line.selectedProductId || '';
        const uid = line.selectedUnitId || '';
        const deptId = line.selectedDepartmentId || resolvedHeaderDept;
        return {
          rowKey: `indent-line-${line.lineIndex}`,
          lineIndex: line.lineIndex,
          included: Boolean(pid) && Number(line.suppliedQuantity) > 0,
          rawName: line.rawName,
          extractedUnit: line.extractedUnit,
          departmentId: deptId,
          departmentNameRaw: line.departmentNameRaw,
          productId: pid,
          unitId: uid,
          requestedQuantity: String(line.requestedQuantity || line.suppliedQuantity || 1),
          suppliedQuantity: String(line.suppliedQuantity || 0),
          notes: line.notes || '',
          confidence: line.confidence,
          matchType: line.matchType,
          warnings: line.warnings || [],
          topCandidates: line.topCandidates.map((c) => ({
            productId: c.productId,
            productName: c.productName,
            categoryLabel: c.categoryLabel,
            score: c.score,
          })),
        };
      });

      setRows(mapped);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to scan indent slip.');
    } finally {
      setIsScanning(false);
      setStatusMessage(null);
    }
  };

  const updateRow = (rowKey: string, patch: Partial<ReviewIndentRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined && patch.productId !== row.productId) {
          const prod = productById.get(patch.productId);
          const activeUnits = prod?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
          const baseUnit = activeUnits.find((u) => u.isBaseUnit) || activeUnits[0];
          next.unitId = baseUnit?.id || '';
          next.included = Boolean(patch.productId) && Number(next.suppliedQuantity) > 0;
        }
        return next;
      }),
    );
  };

  const applyDefaultDepartmentToAll = (nextDeptId: string) => {
    setHeaderDeptId(nextDeptId);
    if (!nextDeptId) return;
    setRows((prev) => prev.map((r) => ({ ...r, departmentId: nextDeptId })));
  };

  const validIncludedRows = rows.filter((r) => {
    if (!r.included || !r.productId || !r.departmentId) return false;
    const sup = Number(r.suppliedQuantity);
    if (!Number.isFinite(sup) || sup <= 0) return false;
    const avail = getAvailableInUnit(r.productId, r.unitId);
    return sup <= avail + 0.0001;
  });

  const overStockCount = rows.filter((r) => {
    if (!r.included || !r.productId) return false;
    const sup = Number(r.suppliedQuantity);
    const avail = getAvailableInUnit(r.productId, r.unitId);
    return sup > avail + 0.0001;
  }).length;

  const missingDeptCount = rows.filter(
    (r) => r.included && r.productId && !r.departmentId,
  ).length;

  const handleApply = async () => {
    const cleanIndentNo = indentNumberInput.trim() || 'Indent-1';
    const preparedLines: ScannedIndentAutoFillLine[] = validIncludedRows.map((row) => {
      const sup = Number(row.suppliedQuantity);
      const req = Number(row.requestedQuantity) || sup;
      const prod = productById.get(row.productId);
      const activeUnits = prod?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
      const fallbackUnit = activeUnits.find((u) => u.isBaseUnit) || activeUnits[0];
      return {
        departmentId: row.departmentId || headerDeptId,
        indentNumber: cleanIndentNo,
        productId: row.productId,
        requestedQuantity: req > 0 ? req : sup,
        quantity: sup,
        unitId: row.unitId || fallbackUnit?.id || '',
        ...(row.notes.trim() ? { notes: row.notes.trim() } : {}),
      };
    });

    await onApply({ indentNumber: cleanIndentNo, lines: preparedLines });
    handleClose();
  };

  const showDevDiagnostics = process.env.NODE_ENV !== 'production';

  const providerBadgeLabel = (meta: NonNullable<typeof scanMeta>) => {
    if (meta.provider === 'gemini') return `Gemini (${meta.model})`;
    if (meta.provider === 'openai') return `ChatGPT (${meta.model})`;
    if (meta.provider === 'openrouter') return `OpenRouter (${meta.model})`;
    return 'Local OCR / Fuzzy';
  };

  const matchBadgeText = (row: ReviewIndentRow) => {
    if (row.matchType === 'EXACT') return showDevDiagnostics ? 'Exact 100%' : 'Matched';
    if (row.matchType === 'AI_SELECTED') {
      return showDevDiagnostics ? `AI Match ${Math.round(row.confidence * 100)}%` : 'Matched';
    }
    if (row.matchType === 'NEAREST') {
      return showDevDiagnostics ? `Nearest ${Math.round(row.confidence * 100)}%` : 'Please Check';
    }
    return 'Not Found';
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Upload Physical Indent Form"
      description="Take a photo or upload a physical indent slip (PDF, photo, or Excel). Department, Indent No., requested items, and supplied quantities will fill in automatically."
      maxWidth="7xl"
    >
      <div className="space-y-4 pt-2">
        {/* Upload Zone */}
        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-5 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition-colors">
          <input
            type="file"
            accept=".pdf,.csv,.xlsx,.xls,image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={isScanning || isApplying}
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              void handleFileSelected(file);
              e.target.value = '';
            }}
          />
          <span className="text-sm font-semibold text-slate-800">
            {isScanning
              ? statusMessage || 'Reading indent slip...'
              : 'Tap here to pick an Indent Photo, PDF, or Excel file'}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            Finds Indent Form No., Department, Store Items, Requested Qty, and Supplied Qty automatically.
          </span>
        </label>

        {errorMessage && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {errorMessage}
          </div>
        )}

        {/* Header Fields: Indent No. & Department */}
        {rows.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {showDevDiagnostics && scanMeta ? (
                  <>
                    <Badge
                      variant={
                        scanMeta.provider !== 'local-fallback'
                          ? scanMeta.directFullCatalog
                            ? 'success'
                            : 'primary'
                          : 'neutral'
                      }
                    >
                      {providerBadgeLabel(scanMeta)}
                    </Badge>
                    {scanMeta.directFullCatalog && (
                      <Badge variant="primary">1-Shot Full Catalog Match</Badge>
                    )}
                    {scanMeta.tokenUsage && scanMeta.tokenUsage.totalTokens > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 font-mono text-[11px]">
                        {scanMeta.tokenUsage.totalTokens.toLocaleString()} tokens
                      </span>
                    )}
                  </>
                ) : (
                  <Badge variant="success">Indent Read</Badge>
                )}
              </div>
              <span className="text-slate-600 font-medium">
                {validIncludedRows.length} of {rows.length} item(s) ready to add
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Indent Form Number *
                </label>
                <input
                  type="text"
                  value={indentNumberInput}
                  onChange={(e) => setIndentNumberInput(e.target.value)}
                  placeholder="e.g. IND-101, 204"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Default Department (Set All Rows)
                </label>
                <select
                  value={headerDeptId}
                  onChange={(e) => applyDefaultDepartmentToAll(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">-- Pick Department --</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {overStockCount > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {overStockCount} item(s) have <strong>Supplied Qty</strong> higher than available store stock. Reduce Supply Qty (or tap <strong>Use Max</strong>) before adding.
          </div>
        )}
        {missingDeptCount > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {missingDeptCount} item(s) still need a <strong>Department</strong> selected below.
          </div>
        )}

        {/* Desktop Review Table (fixed columns, zero horizontal scroll) */}
        {rows.length > 0 && (
          <>
            <div className="hidden md:block max-h-[380px] overflow-y-auto overflow-x-hidden rounded-xl border border-slate-200">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="w-10 px-2 py-2.5 text-center">Pick</th>
                    <th className="w-[18%] px-2.5 py-2.5">On Indent Slip</th>
                    <th className="w-[24%] px-2.5 py-2.5">Store Item Match</th>
                    <th className="w-[16%] px-2 py-2.5">Department</th>
                    <th className="w-16 px-1.5 py-2.5 text-right">Req</th>
                    <th className="w-20 px-1.5 py-2.5 text-right">Supply</th>
                    <th className="w-20 px-2 py-2.5">Unit</th>
                    <th className="w-[12%] px-2 py-2.5">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((row) => {
                    const selectedProd = productById.get(row.productId);
                    const activeUnits =
                      selectedProd?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
                    const topIds = new Set(row.topCandidates.map((c) => c.productId));
                    const otherProducts = approvedProducts.filter((p) => !topIds.has(p.id));
                    const availInUnit = row.productId ? getAvailableInUnit(row.productId, row.unitId) : 0;
                    const supNum = Number(row.suppliedQuantity || 0);
                    const isOverStock = Boolean(row.productId) && supNum > availInUnit + 0.0001;

                    return (
                      <tr
                        key={row.rowKey}
                        className={row.included ? 'bg-white' : 'bg-slate-50/60 opacity-65'}
                      >
                        <td className="px-2 py-2.5 align-top text-center">
                          <input
                            type="checkbox"
                            checked={row.included}
                            onChange={(e) => updateRow(row.rowKey, { included: e.target.checked })}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600"
                          />
                        </td>
                        <td className="min-w-0 px-2.5 py-2.5 align-top space-y-1 break-words">
                          <div className="font-medium text-slate-900">{row.rawName}</div>
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge
                              variant={
                                row.matchType === 'EXACT' || row.matchType === 'AI_SELECTED'
                                  ? 'success'
                                  : row.matchType === 'NEAREST'
                                    ? 'warning'
                                    : 'danger'
                              }
                            >
                              {matchBadgeText(row)}
                            </Badge>
                            {row.extractedUnit && (
                              <span className="text-[11px] text-slate-500">{row.extractedUnit}</span>
                            )}
                          </div>
                          {row.warnings.map((w, idx) => (
                            <p key={idx} className="text-[11px] text-amber-700">{w}</p>
                          ))}
                        </td>
                        <td className="min-w-0 px-2.5 py-2.5 align-top space-y-1">
                          <FilterableProductSelect
                            value={row.productId}
                            onChange={(nextPid) => updateRow(row.rowKey, { productId: nextPid })}
                            options={[
                              ...row.topCandidates.map((c) => {
                                const avail = availableBaseByProductId.get(c.productId) ?? 0;
                                return {
                                  value: c.productId,
                                  label: `${c.productName} (${avail} avail)`,
                                  group: 'Suggested Matches',
                                };
                              }),
                              ...otherProducts.map((p) => {
                                const avail = availableBaseByProductId.get(p.id) ?? 0;
                                return {
                                  value: p.id,
                                  label: `${p.name} (${avail} avail)`,
                                  group: 'All Store Products',
                                };
                              }),
                            ]}
                            placeholder="-- Pick Store Item --"
                            emptyText="No matching products"
                          />
                          {row.productId && (
                            <div className="text-[11px] font-mono text-slate-500">
                              In store: <strong className={availInUnit > 0 ? 'text-emerald-700' : 'text-rose-600'}>{availInUnit}</strong>
                            </div>
                          )}
                        </td>
                        <td className="min-w-0 px-2 py-2.5 align-top space-y-1">
                          <select
                            value={row.departmentId}
                            onChange={(e) => updateRow(row.rowKey, { departmentId: e.target.value })}
                            className={`w-full truncate rounded-lg border px-2 py-1.5 text-xs bg-white focus:border-blue-500 focus:outline-none ${
                              row.included && row.productId && !row.departmentId
                                ? 'border-amber-400 bg-amber-50'
                                : 'border-slate-300'
                            }`}
                          >
                            <option value="">-- Dept --</option>
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                          {row.departmentNameRaw && !row.departmentId && (
                            <span className="block text-[10px] text-amber-700 truncate">
                              Slip: {row.departmentNameRaw}
                            </span>
                          )}
                        </td>
                        <td className="px-1.5 py-2.5 align-top">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={row.requestedQuantity}
                            onChange={(e) => updateRow(row.rowKey, { requestedQuantity: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 px-1.5 py-1.5 text-xs text-right font-mono focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-1.5 py-2.5 align-top space-y-1">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={row.suppliedQuantity}
                            onChange={(e) => updateRow(row.rowKey, { suppliedQuantity: e.target.value })}
                            className={`w-full rounded-lg border px-1.5 py-1.5 text-xs text-right font-mono font-bold focus:border-blue-500 focus:outline-none ${
                              isOverStock
                                ? 'border-amber-400 bg-amber-50 text-amber-900'
                                : 'border-slate-300 bg-white text-blue-700'
                            }`}
                          />
                          {isOverStock && availInUnit > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateRow(row.rowKey, { suppliedQuantity: String(availInUnit) })
                              }
                              className="w-full text-[10px] font-semibold text-blue-600 hover:underline text-right"
                            >
                              Use Max ({availInUnit})
                            </button>
                          )}
                        </td>
                        <td className="px-2 py-2.5 align-top">
                          <select
                            value={row.unitId}
                            disabled={!selectedProd}
                            onChange={(e) => updateRow(row.rowKey, { unitId: e.target.value })}
                            className="w-full truncate rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                          >
                            {activeUnits.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.unitName}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2.5 align-top">
                          <input
                            type="text"
                            value={row.notes}
                            placeholder="Note"
                            onChange={(e) => updateRow(row.rowKey, { notes: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Review Cards (zero horizontal overflow) */}
            <div className="md:hidden max-h-[380px] overflow-y-auto space-y-2.5">
              {rows.map((row) => {
                const selectedProd = productById.get(row.productId);
                const activeUnits =
                  selectedProd?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
                const topIds = new Set(row.topCandidates.map((c) => c.productId));
                const otherProducts = approvedProducts.filter((p) => !topIds.has(p.id));
                const availInUnit = row.productId ? getAvailableInUnit(row.productId, row.unitId) : 0;
                const supNum = Number(row.suppliedQuantity || 0);
                const isOverStock = Boolean(row.productId) && supNum > availInUnit + 0.0001;

                return (
                  <div
                    key={row.rowKey}
                    className={`rounded-xl border border-slate-200 p-3 space-y-2 text-xs ${
                      row.included ? 'bg-white' : 'bg-slate-50/70 opacity-70'
                    }`}
                  >
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={row.included}
                        onChange={(e) => updateRow(row.rowKey, { included: e.target.checked })}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 shrink-0"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="font-semibold text-slate-900 break-words">{row.rawName}</div>
                        <Badge
                          variant={
                            row.matchType === 'EXACT' || row.matchType === 'AI_SELECTED'
                              ? 'success'
                              : row.matchType === 'NEAREST'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {matchBadgeText(row)}
                        </Badge>
                      </div>
                    </label>

                    <FilterableProductSelect
                      value={row.productId}
                      onChange={(nextPid) => updateRow(row.rowKey, { productId: nextPid })}
                      options={[
                        ...row.topCandidates.map((c) => ({
                          value: c.productId,
                          label: `${c.productName} (${availableBaseByProductId.get(c.productId) ?? 0} avail)`,
                          group: 'Suggested Matches',
                        })),
                        ...otherProducts.map((p) => ({
                          value: p.id,
                          label: `${p.name} (${availableBaseByProductId.get(p.id) ?? 0} avail)`,
                          group: 'All Store Products',
                        })),
                      ]}
                      placeholder="-- Pick Store Item --"
                      emptyText="No matching products"
                    />

                    <select
                      value={row.departmentId}
                      onChange={(e) => updateRow(row.rowKey, { departmentId: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">-- Pick Department --</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Requested</label>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.requestedQuantity}
                          onChange={(e) => updateRow(row.rowKey, { requestedQuantity: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono text-right"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Supplied</label>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.suppliedQuantity}
                          onChange={(e) => updateRow(row.rowKey, { suppliedQuantity: e.target.value })}
                          className={`w-full rounded-lg border px-2 py-1.5 text-xs font-mono text-right font-bold ${
                            isOverStock ? 'border-amber-400 bg-amber-50' : 'border-slate-300'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">Unit</label>
                        <select
                          value={row.unitId}
                          disabled={!selectedProd}
                          onChange={(e) => updateRow(row.rowKey, { unitId: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-100"
                        >
                          {activeUnits.map((u) => (
                            <option key={u.id} value={u.id}>{u.unitName}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <Button variant="secondary" size="sm" onClick={handleClose} disabled={isApplying}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={validIncludedRows.length === 0 || isScanning || isApplying}
            isLoading={isApplying}
            onClick={() => void handleApply()}
          >
            Add {validIncludedRows.length > 0 ? `${validIncludedRows.length} Item(s)` : 'Items'} to Today&apos;s Draft
          </Button>
        </div>
      </div>
    </Modal>
  );
}
