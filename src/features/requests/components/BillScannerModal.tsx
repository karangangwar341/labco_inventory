'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FilterableProductSelect } from '@/components/ui/FilterableProductSelect';
import { CatalogProduct } from '@/features/catalog/catalog.types';
import type { StockLocationDto } from '@/types/api';
import { requestsService } from '../requests.service';
import {
  prepareDocumentForScan,
  renderPdfForFallback,
  runBrowserOcrFallback,
} from '../utils/document-ocr.client';

export interface ScannedAutoFillLine {
  locationId: string;
  categoryId: string;
  subcategoryId: string;
  productId: string;
  unitId: string;
  quantity: string;
}

interface ReviewRow {
  rowKey: string;
  lineIndex: number;
  included: boolean;
  rawName: string;
  categoryHint: string | null;
  extractedUnit: string | null;
  locationId: string;
  productId: string;
  unitId: string;
  quantity: string;
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  selectionReason: string | null;
  warnings: string[];
  stockByLocation: Array<{
    locationId: string;
    locationName: string;
    availableQty: number;
    hasBalanceRecord?: boolean;
  }>;
  topCandidates: Array<{
    productId: string;
    productName: string;
    categoryLabel: string;
    score: number;
    stockByLocation?: Array<{
      locationId: string;
      locationName: string;
      availableQty: number;
      hasBalanceRecord?: boolean;
    }>;
  }>;
}

interface BillScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  direction: 'STOCK_IN' | 'STOCK_OUT';
  locationId: string;
  locations?: StockLocationDto[];
  onLocationChange?: (locationId: string) => void;
  multiWarehouseMode?: boolean;
  selectedLocationIds?: string[];
  availableByLocationProduct?: Record<string, Record<string, number>>;
  onMultiWarehouseChange?: (enabled: boolean, locationIds: string[]) => void;
  products: CatalogProduct[];
  onApply: (payload: {
    lines: ScannedAutoFillLine[];
    invoiceReference: string | null;
    replaceExisting: boolean;
    usedLocationIds: string[];
  }) => void;
}

export function BillScannerModal({
  isOpen,
  onClose,
  direction,
  locationId,
  locations = [],
  onLocationChange,
  multiWarehouseMode = false,
  selectedLocationIds,
  availableByLocationProduct,
  onMultiWarehouseChange,
  products,
  onApply,
}: BillScannerModalProps) {
  const warehouseLocations = useMemo(
    () => locations.filter((l) => l.locationType === 'WAREHOUSE'),
    [locations],
  );
  const canUseMultiWarehouse = warehouseLocations.length > 1;

  const [useMulti, setUseMulti] = useState(multiWarehouseMode);
  const [checkedLocIds, setCheckedLocIds] = useState<string[]>(() =>
    selectedLocationIds && selectedLocationIds.length > 0
      ? selectedLocationIds
      : warehouseLocations.map((w) => w.id),
  );

  useEffect(() => {
    if (isOpen) {
      setUseMulti(multiWarehouseMode && canUseMultiWarehouse);
      if (selectedLocationIds && selectedLocationIds.length > 0) {
        setCheckedLocIds(selectedLocationIds);
      } else if (warehouseLocations.length > 0) {
        setCheckedLocIds(warehouseLocations.map((w) => w.id));
      }
    }
  }, [isOpen, multiWarehouseMode, canUseMultiWarehouse, selectedLocationIds, warehouseLocations]);

  const activeScanLocationIds = useMemo(() => {
    if (useMulti && canUseMultiWarehouse) {
      return checkedLocIds.length > 0
        ? checkedLocIds
        : warehouseLocations.map((w) => w.id);
    }
    return locationId ? [locationId] : [];
  }, [useMulti, canUseMultiWarehouse, checkedLocIds, warehouseLocations, locationId]);

  const activeScanLocations = useMemo(
    () => locations.filter((l) => activeScanLocationIds.includes(l.id)),
    [locations, activeScanLocationIds],
  );
  const isMultiActive = useMulti && activeScanLocationIds.length > 1;

  const [isScanning, setIsScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanMeta, setScanMeta] = useState<{
    provider: string;
    model: string;
    rerankApplied: boolean;
    directFullCatalog: boolean;
    invoiceReference: string | null;
    tokenUsage?: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    };
  } | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [bulkWarehouseId, setBulkWarehouseId] = useState('');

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
    setBulkWarehouseId('');
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleToggleMulti = (nextMulti: boolean) => {
    setUseMulti(nextMulti);
    const nextIds = nextMulti
      ? (checkedLocIds.length > 0 ? checkedLocIds : warehouseLocations.map((w) => w.id))
      : (locationId ? [locationId] : []);
    if (nextMulti && checkedLocIds.length === 0) {
      setCheckedLocIds(nextIds);
    }
    onMultiWarehouseChange?.(nextMulti, nextIds);
  };

  const handleToggleWarehouse = (wid: string) => {
    const exists = checkedLocIds.includes(wid);
    const next = exists
      ? checkedLocIds.filter((id) => id !== wid)
      : [...checkedLocIds, wid];
    if (next.length === 0) return; // Require at least 1 warehouse
    setCheckedLocIds(next);
    onMultiWarehouseChange?.(true, next);
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setIsScanning(true);
    setErrorMessage(null);
    setRows([]);
    setScanMeta(null);

    try {
      const prepared = await prepareDocumentForScan(file, setStatusMessage);

      setStatusMessage(
        isMultiActive
          ? `Reading bill for ${activeScanLocationIds.length} stores...`
          : 'Reading your bill...',
      );

      let response = await requestsService.scanBill({
        files: prepared.files,
        images: prepared.images,
        extractedText: prepared.extractedText,
        tokens: prepared.tokens,
        structuredItems: prepared.structuredItems,
        direction,
        locationId: !isMultiActive ? (activeScanLocationIds[0] || undefined) : undefined,
        locationIds: activeScanLocationIds.length > 0 ? activeScanLocationIds : undefined,
      });

      let fallbackImages = prepared.images;
      const fallbackFiles = prepared.files;

      if (response.needsRenderedPdfImages) {
        const rendered = await renderPdfForFallback(file, setStatusMessage);
        fallbackImages = rendered.images;
        setStatusMessage('Reading PDF pages...');
        response = await requestsService.scanBill({
          images: rendered.images,
          extractedText: rendered.extractedText,
          tokens: rendered.tokens,
          direction,
          locationId: !isMultiActive ? (activeScanLocationIds[0] || undefined) : undefined,
          locationIds: activeScanLocationIds.length > 0 ? activeScanLocationIds : undefined,
        });
      }

      if (response.needsClientOcr && fallbackImages && fallbackImages.length > 0) {
        const ocr = await runBrowserOcrFallback(fallbackImages, setStatusMessage);
        setStatusMessage('Matching items...');
        response = await requestsService.scanBill({
          extractedText: ocr.rawText,
          tokens: ocr.tokens,
          direction,
          locationId: !isMultiActive ? (activeScanLocationIds[0] || undefined) : undefined,
          locationIds: activeScanLocationIds.length > 0 ? activeScanLocationIds : undefined,
        });
      }

      if (
        response.needsVisionRetry &&
        ((fallbackImages && fallbackImages.length > 0) ||
          (fallbackFiles && fallbackFiles.length > 0))
      ) {
        setStatusMessage('Checking bill image for missing items...');
        const visionRetryResponse = await requestsService.scanBill({
          files: fallbackFiles,
          images: fallbackImages,
          direction,
          allowVisionFallback: true,
          locationId: !isMultiActive ? (activeScanLocationIds[0] || undefined) : undefined,
          locationIds: activeScanLocationIds.length > 0 ? activeScanLocationIds : undefined,
        });
        if (visionRetryResponse.lines.length > 0 || response.lines.length === 0) {
          response = visionRetryResponse;
        }
      }

      setScanMeta({
        provider: response.provider,
        model: response.model,
        rerankApplied: response.rerankApplied,
        directFullCatalog: Boolean(response.directFullCatalog),
        invoiceReference: response.invoiceReference,
        tokenUsage: response.tokenUsage,
      });

      if (!response.lines || response.lines.length === 0) {
        setErrorMessage(
          'No inventory line items could be extracted from this document. Try a clearer image or PDF.',
        );
        return;
      }

      const getEffectiveStockList = (
        productId: string,
        serverStock?: ReviewRow['stockByLocation'],
      ): ReviewRow['stockByLocation'] => {
        if (serverStock && serverStock.length > 0) return serverStock;
        if (!productId || !availableByLocationProduct || activeScanLocations.length === 0) return [];
        return activeScanLocations.map((loc) => ({
          locationId: loc.id,
          locationName: loc.name,
          availableQty: availableByLocationProduct[loc.id]?.[productId] ?? 0,
        }));
      };

      const pickAutoLocation = (
        productId: string,
        qtyNum: number,
        stockList: ReviewRow['stockByLocation'],
        suggested?: string | null,
      ): string => {
        if (!isMultiActive) {
          return suggested || activeScanLocationIds[0] || locationId;
        }
        if (suggested && activeScanLocationIds.includes(suggested)) {
          return suggested;
        }
        if (!productId) return '';
        const effective = getEffectiveStockList(productId, stockList);
        if (direction === 'STOCK_OUT') {
          const sufficient = effective
            .filter((s) => s.availableQty >= Math.max(qtyNum, 0.0001))
            .sort((a, b) => b.availableQty - a.availableQty);
          if (sufficient.length > 0) return sufficient[0].locationId;
          const anyStocked = effective
            .filter((s) => s.availableQty > 0)
            .sort((a, b) => b.availableQty - a.availableQty);
          return anyStocked[0]?.locationId || '';
        }
        const stocked = effective
          .filter((s) => s.availableQty > 0)
          .sort((a, b) => b.availableQty - a.availableQty);
        if (stocked.length > 0) return stocked[0].locationId;
        const recorded = effective.find((s) => s.hasBalanceRecord);
        if (recorded) return recorded.locationId;
        return activeScanLocations[0]?.id || '';
      };

      const mapped: ReviewRow[] = response.lines.map((line) => {
        const pid = line.selectedProductId || '';
        const stockList = getEffectiveStockList(pid, line.stockByLocation);
        const qtyNum = Number(line.extractedQuantity || 1);
        return {
          rowKey: `line-${line.lineIndex}`,
          lineIndex: line.lineIndex,
          included: Boolean(pid),
          rawName: line.rawName,
          categoryHint: line.categoryHint,
          extractedUnit: line.extractedUnit,
          locationId: pickAutoLocation(pid, qtyNum, stockList, line.suggestedLocationId),
          productId: pid,
          unitId: line.selectedUnitId || '',
          quantity: String(line.extractedQuantity || 1),
          confidence: line.confidence,
          matchType: line.matchType,
          selectionReason: line.selectionReason,
          warnings: line.warnings || [],
          stockByLocation: stockList,
          topCandidates: line.topCandidates.map((c) => ({
            productId: c.productId,
            productName: c.productName,
            categoryLabel: c.categoryLabel,
            score: c.score,
            stockByLocation: c.stockByLocation,
          })),
        };
      });

      setRows(mapped);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to scan bill/invoice.');
    } finally {
      setIsScanning(false);
      setStatusMessage(null);
    }
  };

  const updateRow = (rowKey: string, patch: Partial<ReviewRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined && patch.productId !== row.productId) {
          const prod = productById.get(patch.productId);
          const activeUnits = prod?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
          const baseUnit = activeUnits.find((u) => u.isBaseUnit) || activeUnits[0];
          next.unitId = baseUnit?.id || '';
          next.included = Boolean(patch.productId);
          const matchedCand = row.topCandidates.find((c) => c.productId === patch.productId);
          const nextStockList: ReviewRow['stockByLocation'] =
            matchedCand?.stockByLocation && matchedCand.stockByLocation.length > 0
              ? matchedCand.stockByLocation
              : patch.productId && availableByLocationProduct
                ? activeScanLocations.map((loc) => ({
                    locationId: loc.id,
                    locationName: loc.name,
                    availableQty: availableByLocationProduct[loc.id]?.[patch.productId!] ?? 0,
                  }))
                : [];
          next.stockByLocation = nextStockList;

          if (isMultiActive && patch.productId && nextStockList.length > 0) {
            const qtyNum = Number(next.quantity || 1);
            if (direction === 'STOCK_OUT') {
              const sufficient = nextStockList
                .filter((s) => s.availableQty >= Math.max(qtyNum, 0.0001))
                .sort((a, b) => b.availableQty - a.availableQty);
              const anyStocked = nextStockList
                .filter((s) => s.availableQty > 0)
                .sort((a, b) => b.availableQty - a.availableQty);
              next.locationId = sufficient[0]?.locationId || anyStocked[0]?.locationId || '';
            } else {
              const stocked = nextStockList
                .filter((s) => s.availableQty > 0)
                .sort((a, b) => b.availableQty - a.availableQty);
              const recorded = nextStockList.find((s) => s.hasBalanceRecord);
              next.locationId =
                stocked[0]?.locationId ||
                recorded?.locationId ||
                activeScanLocations[0]?.id ||
                '';
            }
          }
        }
        return next;
      }),
    );
  };

  const splitRow = (rowKey: string) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.rowKey === rowKey);
      if (idx === -1) return prev;
      const source = prev[idx];
      const otherWh = activeScanLocations.find((l) => l.id !== source.locationId);
      const clone: ReviewRow = {
        ...source,
        rowKey: `${source.rowKey}-split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        locationId: otherWh?.id || '',
        quantity: '1',
      };
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      return next;
    });
  };

  const applyWarehouseToAll = (targetLocId: string) => {
    setBulkWarehouseId(targetLocId);
    if (!targetLocId) return;
    setRows((prev) => prev.map((r) => ({ ...r, locationId: targetLocId })));
  };

  const includedRows = rows.filter(
    (r) =>
      r.included &&
      r.productId &&
      Number(r.quantity) > 0 &&
      (!isMultiActive || Boolean(r.locationId)),
  );

  const missingWarehouseCount = isMultiActive
    ? rows.filter((r) => r.included && r.productId && !r.locationId).length
    : 0;

  const handleApply = () => {
    const autoFillLines: ScannedAutoFillLine[] = includedRows.map((row) => {
      const product = productById.get(row.productId);
      const cat = product?.category;
      const categoryId = cat?.parentId ? cat.parentId : (product?.categoryId || '');
      const subcategoryId = cat?.parentId ? (product?.categoryId || '') : '';
      return {
        locationId: row.locationId || locationId,
        categoryId,
        subcategoryId,
        productId: row.productId,
        unitId: row.unitId,
        quantity: row.quantity,
      };
    });

    const usedLocationIds = Array.from(
      new Set(autoFillLines.map((l) => l.locationId).filter(Boolean)),
    );

    onApply({
      lines: autoFillLines,
      invoiceReference: scanMeta?.invoiceReference || null,
      replaceExisting,
      usedLocationIds,
    });
    handleClose();
  };

  const showDevDiagnostics = process.env.NODE_ENV !== 'production';

  const providerBadgeLabel = (meta: NonNullable<typeof scanMeta>) => {
    if (meta.provider === 'gemini') return `Gemini (${meta.model})`;
    if (meta.provider === 'openai') return `ChatGPT (${meta.model})`;
    if (meta.provider === 'openrouter') return `OpenRouter (${meta.model})`;
    return 'Local OCR / Fuzzy';
  };

  const matchBadgeText = (row: ReviewRow) => {
    if (row.matchType === 'EXACT') {
      return showDevDiagnostics ? 'Exact 100%' : 'Matched';
    }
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
      title="Upload Bill to Fill Items"
      description="Take a photo or upload a bill (PDF, photo, or Excel). Items and quantities will be filled in for you to check."
      maxWidth="7xl"
    >
      <div className="space-y-4 pt-2">
        {/* Location Scope / Multi-Warehouse Controls */}
        {locations.length > 0 && (
          <div
            className={`rounded-lg border px-3 py-2.5 text-xs space-y-2 ${
              activeScanLocationIds.length > 0
                ? 'border-slate-200 bg-slate-50'
                : 'border-amber-200 bg-amber-50'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="font-semibold text-slate-700">
                {direction === 'STOCK_OUT'
                  ? 'Which store is giving out these items?'
                  : 'Which store is receiving these items?'}
              </span>

              {canUseMultiWarehouse && (
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleToggleMulti(false)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      !useMulti
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    One Store
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleMulti(true)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      useMulti
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Multiple Stores ({warehouseLocations.length})
                  </button>
                </div>
              )}
            </div>

            {!useMulti ? (
              <select
                value={locationId}
                onChange={(e) => onLocationChange?.(e.target.value)}
                className="w-full sm:w-auto min-w-[260px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="">-- Pick a store --</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {warehouseLocations.map((wh) => {
                  const isChecked = checkedLocIds.includes(wh.id);
                  return (
                    <label
                      key={wh.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs cursor-pointer transition-colors ${
                        isChecked
                          ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleWarehouse(wh.id)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>{wh.name}</span>
                    </label>
                  );
                })}
                <span className="text-[11px] text-slate-500">
                  Items from different stores automatically create separate requests.
                </span>
              </div>
            )}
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
            {isScanning
              ? statusMessage || 'Reading your bill...'
              : 'Tap here to pick a Bill Photo, PDF, or Excel file'}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            Prices and tax are skipped automatically — only item names and quantities are picked.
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
              {showDevDiagnostics ? (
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
                    <span
                      className="px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 font-mono text-[11px]"
                      title={`Prompt: ${scanMeta.tokenUsage.promptTokens.toLocaleString()} · Output: ${scanMeta.tokenUsage.completionTokens.toLocaleString()}`}
                    >
                      {scanMeta.tokenUsage.totalTokens.toLocaleString()} tokens
                    </span>
                  )}
                </>
              ) : (
                <Badge variant="success">Bill Read</Badge>
              )}
              {scanMeta.invoiceReference && (
                <span className="font-medium text-slate-800">
                  Bill No: {scanMeta.invoiceReference}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isMultiActive && (
                <select
                  value={bulkWarehouseId}
                  onChange={(e) => applyWarehouseToAll(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700"
                >
                  <option value="">Move all items to store…</option>
                  {activeScanLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              )}
              <span className="text-slate-500">
                {includedRows.length} of {rows.length} item(s) ready
              </span>
            </div>
          </div>
        )}

        {missingWarehouseCount > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {missingWarehouseCount} item(s) still need a <strong>Store</strong> chosen below.
          </div>
        )}

        {/* Review Table (Desktop — fixed columns, zero horizontal scroll) */}
        {rows.length > 0 && (
          <>
            <div className="hidden md:block max-h-[440px] overflow-y-auto overflow-x-hidden rounded-xl border border-slate-200">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="w-10 px-2 py-2.5 text-center">Pick</th>
                    <th className={isMultiActive ? 'w-[22%] px-3 py-2.5' : 'w-[32%] px-3 py-2.5'}>
                      On Your Bill
                    </th>
                    <th className={isMultiActive ? 'w-[27%] px-3 py-2.5' : 'w-[41%] px-3 py-2.5'}>
                      Store Item Match
                    </th>
                    {isMultiActive && (
                      <th className="w-[23%] px-2.5 py-2.5">Store / Warehouse</th>
                    )}
                    <th className="w-20 px-2 py-2.5">Qty</th>
                    <th className="w-24 px-2 py-2.5">Unit</th>
                    {isMultiActive && (
                      <th className="w-16 px-1.5 py-2.5 text-center whitespace-nowrap">Divide</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((row) => {
                    const selectedProd = productById.get(row.productId);
                    const activeUnits =
                      selectedProd?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
                    const topIds = new Set(row.topCandidates.map((c) => c.productId));
                    const otherProducts = products.filter((p) => !topIds.has(p.id));

                    return (
                      <tr
                        key={row.rowKey}
                        className={row.included ? 'bg-white' : 'bg-slate-50/60 opacity-65'}
                      >
                        <td className="px-2 py-2.5 align-top text-center">
                          <input
                            type="checkbox"
                            checked={row.included}
                            onChange={(e) =>
                              updateRow(row.rowKey, { included: e.target.checked })
                            }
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
                              {matchBadgeText(row)}
                            </Badge>
                            {row.extractedUnit && (
                              <span className="text-[11px] text-slate-500">
                                Bill unit: {row.extractedUnit}
                              </span>
                            )}
                          </div>
                          {row.selectionReason && (
                            <p className="text-[11px] text-slate-500">{row.selectionReason}</p>
                          )}
                          {row.warnings.map((w, idx) => (
                            <p key={idx} className="text-[11px] text-amber-700">
                              {w}
                            </p>
                          ))}
                        </td>
                        <td className="min-w-0 px-3 py-2.5 align-top space-y-1">
                          <FilterableProductSelect
                            value={row.productId}
                            onChange={(nextProductId) =>
                              updateRow(row.rowKey, { productId: nextProductId })
                            }
                            options={[
                              ...row.topCandidates.map((c) => ({
                                value: c.productId,
                                label: `${c.productName} (${c.categoryLabel} · ${Math.round(c.score * 100)}%)`,
                                group: 'Suggested Matches',
                              })),
                              ...otherProducts.map((p) => ({
                                value: p.id,
                                label: p.brand ? `${p.name} | ${p.brand}` : p.name,
                                group: 'All Authorized Products',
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
                              className="inline-block text-[11px] font-medium text-blue-600 hover:underline break-words"
                            >
                              Create &ldquo;{row.rawName}&rdquo; in Catalog ↗
                            </a>
                          )}
                        </td>
                        {isMultiActive && (
                          <td className="min-w-0 px-2.5 py-2.5 align-top space-y-1">
                            <select
                              value={row.locationId}
                              onChange={(e) =>
                                updateRow(row.rowKey, { locationId: e.target.value })
                              }
                              className={`w-full truncate rounded-lg border px-2 py-1.5 text-xs bg-white focus:border-blue-500 focus:outline-none ${
                                row.included && row.productId && !row.locationId
                                  ? 'border-amber-400 bg-amber-50'
                                  : 'border-slate-300'
                              }`}
                            >
                              <option value="">-- Choose warehouse --</option>
                              {activeScanLocations.map((loc) => {
                                const st = row.stockByLocation.find(
                                  (s) => s.locationId === loc.id,
                                );
                                const label = st
                                  ? `${loc.name} (${st.availableQty} avail)`
                                  : loc.name;
                                return (
                                  <option key={loc.id} value={loc.id}>
                                    {label}
                                  </option>
                                );
                              })}
                            </select>
                            {row.stockByLocation.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {row.stockByLocation.map((st) => (
                                  <button
                                    key={st.locationId}
                                    type="button"
                                    onClick={() =>
                                      updateRow(row.rowKey, { locationId: st.locationId })
                                    }
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border truncate max-w-full ${
                                      row.locationId === st.locationId
                                        ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                                        : st.availableQty > 0
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                          : 'bg-slate-50 border-slate-200 text-slate-400'
                                    }`}
                                  >
                                    {st.locationName}: {st.availableQty}
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        )}
                        <td className="px-2 py-2.5 align-top">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={row.quantity}
                            onChange={(e) =>
                              updateRow(row.rowKey, { quantity: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-right font-mono focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2.5 align-top">
                          <select
                            value={row.unitId}
                            disabled={!selectedProd}
                            onChange={(e) =>
                              updateRow(row.rowKey, { unitId: e.target.value })
                            }
                            className="w-full truncate rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                          >
                            {activeUnits.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.unitName}
                              </option>
                            ))}
                          </select>
                        </td>
                        {isMultiActive && (
                          <td className="px-1.5 py-2.5 align-top text-center">
                            <button
                              type="button"
                              onClick={() => splitRow(row.rowKey)}
                              className="w-full px-1.5 py-1 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 whitespace-nowrap"
                              title="Split line across another warehouse"
                            >
                              + Divide
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Review Cards (zero horizontal overflow on narrow viewports) */}
            <div className="md:hidden max-h-[420px] overflow-y-auto space-y-2.5">
              {rows.map((row) => {
                const selectedProd = productById.get(row.productId);
                const activeUnits =
                  selectedProd?.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
                const topIds = new Set(row.topCandidates.map((c) => c.productId));
                const otherProducts = products.filter((p) => !topIds.has(p.id));

                return (
                  <div
                    key={row.rowKey}
                    className={`rounded-xl border border-slate-200 p-3 space-y-2.5 text-xs ${
                      row.included ? 'bg-white' : 'bg-slate-50/70 opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) =>
                            updateRow(row.rowKey, { included: e.target.checked })
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="font-semibold text-slate-900 break-words">
                            {row.rawName}
                          </div>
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
                              {matchBadgeText(row)}
                            </Badge>
                            {row.extractedUnit && (
                              <span className="text-[11px] text-slate-500">
                                Bill unit: {row.extractedUnit}
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                      {isMultiActive && (
                        <button
                          type="button"
                          onClick={() => splitRow(row.rowKey)}
                          className="px-2 py-1 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 shrink-0 whitespace-nowrap"
                        >
                          + Split
                        </button>
                      )}
                    </div>

                    {row.warnings.map((w, idx) => (
                      <p key={idx} className="text-[11px] text-amber-700">
                        {w}
                      </p>
                    ))}

                    <FilterableProductSelect
                      value={row.productId}
                      onChange={(nextProductId) =>
                        updateRow(row.rowKey, { productId: nextProductId })
                      }
                      options={[
                        ...row.topCandidates.map((c) => ({
                          value: c.productId,
                          label: `${c.productName} (${c.categoryLabel} · ${Math.round(c.score * 100)}%)`,
                          group: 'Suggested Matches',
                        })),
                        ...otherProducts.map((p) => ({
                          value: p.id,
                          label: p.brand ? `${p.name} | ${p.brand}` : p.name,
                          group: 'All Authorized Products',
                        })),
                      ]}
                      placeholder="-- Select Product --"
                      emptyText="No matching products"
                    />

                    {isMultiActive && (
                      <div className="space-y-1">
                        <select
                          value={row.locationId}
                          onChange={(e) =>
                            updateRow(row.rowKey, { locationId: e.target.value })
                          }
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs bg-white ${
                            row.included && row.productId && !row.locationId
                              ? 'border-amber-400 bg-amber-50'
                              : 'border-slate-300'
                          }`}
                        >
                          <option value="">-- Choose warehouse --</option>
                          {activeScanLocations.map((loc) => {
                            const st = row.stockByLocation.find((s) => s.locationId === loc.id);
                            const label = st
                              ? `${loc.name} (${st.availableQty} avail)`
                              : loc.name;
                            return (
                              <option key={loc.id} value={loc.id}>
                                {label}
                              </option>
                            );
                          })}
                        </select>
                        {row.stockByLocation.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {row.stockByLocation.map((st) => (
                              <button
                                key={st.locationId}
                                type="button"
                                onClick={() =>
                                  updateRow(row.rowKey, { locationId: st.locationId })
                                }
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                                  row.locationId === st.locationId
                                    ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                                    : st.availableQty > 0
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                }`}
                              >
                                {st.locationName}: {st.availableQty}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={row.quantity}
                        onChange={(e) =>
                          updateRow(row.rowKey, { quantity: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-right"
                      />
                      <select
                        value={row.unitId}
                        disabled={!selectedProd}
                        onChange={(e) =>
                          updateRow(row.rowKey, { unitId: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                      >
                        {activeUnits.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.unitName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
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
            Clear old lines before adding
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
              Add {includedRows.length > 0 ? `${includedRows.length} Item(s)` : 'Items'} to Form
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
