'use client';

import React, { useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FilterableProductSelect } from '@/components/ui/FilterableProductSelect';
import { CatalogProduct } from '@/features/catalog/catalog.types';
import type { StockLocationDto } from '@/types/api';
import { requestsService } from '../requests.service';
import { prepareDocumentForScan, runBrowserOcrFallback } from '../utils/document-ocr.client';

export interface ScannedAutoFillLine {
  categoryId: string;
  subcategoryId: string;
  productId: string;
  unitId: string;
  quantity: string;
}

interface ReviewRow {
  lineIndex: number;
  included: boolean;
  rawName: string;
  categoryHint: string | null;
  extractedUnit: string | null;
  productId: string;
  unitId: string;
  quantity: string;
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  selectionReason: string | null;
  warnings: string[];
  topCandidates: Array<{
    productId: string;
    productName: string;
    categoryLabel: string;
    score: number;
  }>;
}

interface BillScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  direction: 'STOCK_IN' | 'STOCK_OUT';
  locationId: string;
  locations?: StockLocationDto[];
  onLocationChange?: (locationId: string) => void;
  products: CatalogProduct[];
  onApply: (payload: {
    lines: ScannedAutoFillLine[];
    invoiceReference: string | null;
    replaceExisting: boolean;
  }) => void;
}

export function BillScannerModal({
  isOpen,
  onClose,
  direction,
  locationId,
  locations = [],
  onLocationChange,
  products,
  onApply,
}: BillScannerModalProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanMeta, setScanMeta] = useState<{
    provider: string;
    model: string;
    rerankApplied: boolean;
    invoiceReference: string | null;
  } | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [replaceExisting, setReplaceExisting] = useState(true);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const resetState = () => {
    setIsScanning(false);
    setStatusMessage(null);
    setErrorMessage(null);
    setScanMeta(null);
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

      setStatusMessage('Analyzing bill & matching Top-5 catalog candidates...');
      let response = await requestsService.scanBill({
        images: prepared.images,
        extractedText: prepared.extractedText,
        tokens: prepared.tokens,
        structuredItems: prepared.structuredItems,
        direction,
        locationId: locationId || undefined,
      });

      if (response.needsClientOcr && prepared.images && prepared.images.length > 0) {
        const ocr = await runBrowserOcrFallback(prepared.images, setStatusMessage);
        setStatusMessage('Parsing OCR text & matching Top-5 catalog candidates...');
        response = await requestsService.scanBill({
          extractedText: ocr.rawText,
          tokens: ocr.tokens,
          direction,
          locationId: locationId || undefined,
        });
      }

      setScanMeta({
        provider: response.provider,
        model: response.model,
        rerankApplied: response.rerankApplied,
        invoiceReference: response.invoiceReference,
      });

      if (!response.lines || response.lines.length === 0) {
        setErrorMessage(
          'No inventory line items could be extracted from this document. Try a clearer image or text-based PDF.',
        );
        return;
      }

      const mapped: ReviewRow[] = response.lines.map((line) => ({
        lineIndex: line.lineIndex,
        included: Boolean(line.selectedProductId),
        rawName: line.rawName,
        categoryHint: line.categoryHint,
        extractedUnit: line.extractedUnit,
        productId: line.selectedProductId || '',
        unitId: line.selectedUnitId || '',
        quantity: String(line.extractedQuantity || 1),
        confidence: line.confidence,
        matchType: line.matchType,
        selectionReason: line.selectionReason,
        warnings: line.warnings || [],
        topCandidates: line.topCandidates.map((c) => ({
          productId: c.productId,
          productName: c.productName,
          categoryLabel: c.categoryLabel,
          score: c.score,
        })),
      }));

      setRows(mapped);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to scan bill/invoice.');
    } finally {
      setIsScanning(false);
      setStatusMessage(null);
    }
  };

  const updateRow = (lineIndex: number, patch: Partial<ReviewRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.lineIndex !== lineIndex) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined && patch.productId !== row.productId) {
          const prod = productById.get(patch.productId);
          const activeUnits = prod?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
          const baseUnit = activeUnits.find((u) => u.isBaseUnit) || activeUnits[0];
          next.unitId = baseUnit?.id || '';
          next.included = Boolean(patch.productId);
        }
        return next;
      }),
    );
  };

  const includedRows = rows.filter((r) => r.included && r.productId && Number(r.quantity) > 0);

  const handleApply = () => {
    const autoFillLines: ScannedAutoFillLine[] = includedRows.map((row) => {
      const product = productById.get(row.productId);
      const cat = product?.category;
      const categoryId = cat?.parentId ? cat.parentId : (product?.categoryId || '');
      const subcategoryId = cat?.parentId ? (product?.categoryId || '') : '';
      return {
        categoryId,
        subcategoryId,
        productId: row.productId,
        unitId: row.unitId,
        quantity: row.quantity,
      };
    });

    onApply({
      lines: autoFillLines,
      invoiceReference: scanMeta?.invoiceReference || null,
      replaceExisting,
    });
    handleClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Scan Bill / Invoice (Auto-Fill)"
      description="Upload a PDF or image bill. AI extracts all line items and selects exact products from the Top-5 nearest catalog matches."
      maxWidth="5xl"
    >
      <div className="space-y-4 pt-2">
        {direction === 'STOCK_OUT' && locations.length > 0 && (
          <div className={`rounded-lg border px-3 py-2.5 text-xs ${locationId ? 'border-slate-200 bg-slate-50' : 'border-amber-200 bg-amber-50'}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className={locationId ? 'font-medium text-slate-700' : 'font-semibold text-amber-800'}>
                {locationId
                  ? 'Stock-out availability checked against selected location:'
                  : 'Select a source warehouse/location first to check available stock during scan:'}
              </span>
              <select
                value={locationId}
                onChange={(e) => onLocationChange?.(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="">-- Select source location --</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Upload Area */}
        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition-colors">
          <input
            type="file"
            accept=".pdf,.csv,.xlsx,.xls,image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={isScanning}
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              void handleFileSelected(file);
              e.target.value = '';
            }}
          />
          <span className="text-sm font-semibold text-slate-800">
            {isScanning ? (statusMessage || 'Scanning document...') : 'Click to upload PDF, CSV, Excel, or Bill Image (PNG, JPG, WEBP)'}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            Supports multi-item bills (20+ products). Prices and taxes are ignored automatically.
          </span>
        </label>

        {errorMessage && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {errorMessage}
          </div>
        )}

        {scanMeta && rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  scanMeta.provider === 'openrouter'
                    ? scanMeta.rerankApplied
                      ? 'success'
                      : 'warning'
                    : 'neutral'
                }
              >
                {scanMeta.provider === 'openrouter'
                  ? scanMeta.rerankApplied
                    ? 'AI'
                    : 'Half AI'
                  : 'Local Fallback'}
              </Badge>
              {scanMeta.provider === 'openrouter' && (
                <Badge variant={scanMeta.rerankApplied ? 'primary' : 'warning'}>
                  {scanMeta.rerankApplied ? 'Top-5 AI Selection' : 'Pass 2 Fallback (Fuzzy)'}
                </Badge>
              )}
              {scanMeta.invoiceReference && (
                <span className="font-medium text-slate-800">{scanMeta.invoiceReference}</span>
              )}
            </div>
            <span className="text-slate-500">
              {includedRows.length} of {rows.length} item(s) ready to fill
            </span>
          </div>
        )}

        {/* Review Table */}
        {rows.length > 0 && (
          <div className="max-h-[420px] overflow-y-auto overflow-x-hidden rounded-xl border border-slate-200">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="w-12 px-2 py-2.5 text-center whitespace-nowrap">Use</th>
                  <th className="px-3 py-2.5">Bill Item</th>
                  <th className="px-3 py-2.5">Matched Catalog Product</th>
                  <th className="w-24 px-2.5 py-2.5">Qty</th>
                  <th className="w-32 px-2.5 py-2.5">Unit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((row) => {
                  const selectedProd = productById.get(row.productId);
                  const activeUnits = selectedProd?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
                  const topIds = new Set(row.topCandidates.map((c) => c.productId));
                  const otherProducts = products.filter((p) => !topIds.has(p.id));

                  return (
                    <tr key={row.lineIndex} className={row.included ? 'bg-white' : 'bg-slate-50/60 opacity-65'}>
                      <td className="px-2 py-2.5 align-top text-center">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) => updateRow(row.lineIndex, { included: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                      </td>
                      <td className="min-w-0 px-3 py-2.5 align-top space-y-1 break-words">
                        <div className="font-medium text-slate-900">{row.rawName}</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              row.matchType === 'EXACT' || row.matchType === 'AI_SELECTED'
                                ? 'success'
                                : row.matchType === 'NEAREST'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {row.matchType === 'AI_SELECTED'
                              ? `AI Match ${Math.round(row.confidence * 100)}%`
                              : row.matchType === 'EXACT'
                                ? 'Exact 100%'
                                : row.matchType === 'NEAREST'
                                  ? `Nearest ${Math.round(row.confidence * 100)}%`
                                  : 'Unmatched'}
                          </Badge>
                          {(() => {
                            const isFullAi =
                              row.matchType === 'AI_SELECTED' ||
                              (scanMeta?.provider === 'openrouter' && Boolean(row.selectionReason));
                            const isHalfAi = !isFullAi && scanMeta?.provider === 'openrouter';
                            const label = isFullAi ? 'AI' : isHalfAi ? 'Half AI' : 'Local';
                            const pillClass = isFullAi
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : isHalfAi
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200';
                            return (
                              <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold border ${pillClass}`}>
                                {label}
                              </span>
                            );
                          })()}
                          {row.extractedUnit && (
                            <span className="text-[11px] text-slate-500">Bill unit: {row.extractedUnit}</span>
                          )}
                        </div>
                        {row.selectionReason && (
                          <p className="text-[11px] text-slate-500">{row.selectionReason}</p>
                        )}
                        {row.warnings.map((w, idx) => (
                          <p key={idx} className="text-[11px] text-amber-700">{w}</p>
                        ))}
                      </td>
                      <td className="min-w-0 px-3 py-2.5 align-top space-y-1">
                        <FilterableProductSelect
                          value={row.productId}
                          onChange={(nextProductId) => updateRow(row.lineIndex, { productId: nextProductId })}
                          options={[
                            ...row.topCandidates.map((c) => ({
                              value: c.productId,
                              label: `${c.productName} (${c.categoryLabel} · ${Math.round(c.score * 100)}%)`,
                              group: 'Top 5 Nearest Matches',
                            })),
                            ...otherProducts.map((p) => ({
                              value: p.id,
                              label: p.brand ? `${p.name} | ${p.brand}` : p.name,
                              group: 'All Other Catalog Products',
                            })),
                          ]}
                          placeholder="-- Select Product --"
                          emptyText="No matching products"
                        />
                        {!row.productId && (
                          <a
                            href={`/catalog/new?name=${encodeURIComponent(row.rawName)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-block text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            Create &ldquo;{row.rawName}&rdquo; in Catalog ↗
                          </a>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 align-top">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.quantity}
                          onChange={(e) => updateRow(row.lineIndex, { quantity: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-2.5 py-2.5 align-top">
                        <select
                          value={row.unitId}
                          disabled={!selectedProd}
                          onChange={(e) => updateRow(row.lineIndex, { unitId: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                        >
                          {activeUnits.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.unitName}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Replace existing draft lines on form
          </label>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={handleClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={includedRows.length === 0 || isScanning}
              onClick={handleApply}
            >
              Auto-Fill {includedRows.length > 0 ? `${includedRows.length} Item(s)` : 'Form'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
