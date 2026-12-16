'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inventoryService } from '../inventory.service';
import { queryKeys } from '@/lib/query/query-keys';
import { invalidation } from '@/lib/query/invalidation';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import type {
  DirectStockAuditEventDto,
  DirectStockGridRowDto,
  DirectStockSetLinePayload,
} from '@/types/api';

interface RowDraft {
  qtyInput: string;
  unitName: string;
  note: string;
}

type CellCol = 0 | 1 | 2; // 0 = Qty, 1 = Unit, 2 = Note

function countDecimalPlaces(valueStr: string): number {
  const trimmed = valueStr.trim();
  if (!trimmed.includes('.')) return 0;
  const frac = trimmed.split('.')[1] ?? '';
  return frac.replace(/0+$/, '').length;
}

function multiplyDecimalStrings(qtyStr: string, conversion: number): number {
  const qty = Number(qtyStr);
  if (!Number.isFinite(qty)) return NaN;
  return Math.round(qty * conversion * 10000) / 10000;
}

function formatQty(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number(val.toFixed(4)).toLocaleString(undefined, {
    maximumFractionDigits: 4,
  });
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `direct-stock-${crypto.randomUUID()}`;
  }
  return `direct-stock-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function DirectStockGrid({
  initialLocationId,
  onClose,
}: {
  initialLocationId?: string;
  onClose?: () => void;
}) {
  const queryClient = useQueryClient();

  const [selectedLocationId, setSelectedLocationId] = useState<string>(
    initialLocationId || '',
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [rowFilter, setRowFilter] = useState<'ALL' | 'UNSTOCKED' | 'MODIFIED'>('ALL');
  const [defaultReason, setDefaultReason] = useState('Initial stock onboarding');
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [activeCell, setActiveCell] = useState<{ row: number; col: CellCol } | null>(
    null,
  );
  const [showAuditLog, setShowAuditLog] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [batchIdempotencyKey, setBatchIdempotencyKey] = useState<string>(() =>
    generateIdempotencyKey(),
  );

  // Refs map keyed by `${rowIndex}:${colIndex}` for spreadsheet arrow navigation
  const cellRefs = useRef<Map<string, HTMLInputElement | HTMLSelectElement>>(
    new Map(),
  );

  const registerCellRef = useCallback(
    (row: number, col: CellCol) =>
      (el: HTMLInputElement | HTMLSelectElement | null) => {
        const key = `${row}:${col}`;
        if (el) {
          cellRefs.current.set(key, el);
        } else {
          cellRefs.current.delete(key);
        }
      },
    [],
  );

  const gridQuery = useQuery({
    queryKey: queryKeys.inventory.directStockGrid(selectedLocationId || undefined),
    queryFn: () =>
      inventoryService.getDirectStockGrid(selectedLocationId || undefined),
    staleTime: 30_000,
  });

  const resolvedLocationId =
    gridQuery.data?.selectedLocation?.id || selectedLocationId || '';

  const auditQuery = useQuery({
    queryKey: queryKeys.inventory.directStockAudit(resolvedLocationId || undefined),
    queryFn: () =>
      inventoryService.getDirectStockAuditHistory({
        locationId: resolvedLocationId || undefined,
        limit: 25,
      }),
    staleTime: 30_000,
  });

  const rows = useMemo(
    () => gridQuery.data?.rows ?? [],
    [gridQuery.data?.rows],
  );
  const locations = gridQuery.data?.locations ?? [];
  const selectedLocation = gridQuery.data?.selectedLocation ?? null;

  // Compute row validation and delta against saved server values
  const evaluatedRows = useMemo(() => {
    return rows.map((row) => {
      const draft = drafts[row.productId];
      const unitName = draft?.unitName || row.baseUnit;
      const unitObj =
        row.units.find((u) => u.unitName === unitName) ||
        row.units.find((u) => u.isBaseUnit) || {
          id: 'base',
          unitName: row.baseUnit,
          isBaseUnit: true,
          conversionToBase: 1,
        };

      const rawQtyInput = draft?.qtyInput ?? String(row.usableQty);
      const trimmedQty = rawQtyInput.trim();
      const note = draft?.note ?? '';

      let error: string | null = null;
      let targetBaseQty = row.usableQty;
      let isModified = false;

      if (trimmedQty === '') {
        if (draft && draft.qtyInput !== String(row.usableQty)) {
          error = 'Enter a quantity (0 or greater)';
        }
      } else {
        const parsed = Number(trimmedQty);
        if (!Number.isFinite(parsed) || !/^\d+(\.\d+)?$/.test(trimmedQty)) {
          error = 'Enter a valid non-negative number';
        } else {
          const computedBase = multiplyDecimalStrings(
            trimmedQty,
            unitObj.conversionToBase,
          );
          targetBaseQty = computedBase;
          const baseStr = String(computedBase);

          if (
            (row.quantityPrecision === 0 || !row.allowFractional) &&
            !Number.isInteger(computedBase)
          ) {
            error = 'Whole units only (no decimals)';
          } else if (
            row.quantityPrecision > 0 &&
            countDecimalPlaces(baseStr) > row.quantityPrecision
          ) {
            error = `Max ${row.quantityPrecision} decimal place(s)`;
          } else if (computedBase < row.reservedQty) {
            error = `Below reserved (${formatQty(row.reservedQty)} ${row.baseUnit})`;
          }

          isModified = Math.abs(computedBase - row.usableQty) > 0.00001;
        }
      }

      const deltaBase = Math.round((targetBaseQty - row.usableQty) * 10000) / 10000;
      const newAvailable = Math.max(
        0,
        Math.round((targetBaseQty - row.reservedQty) * 10000) / 10000,
      );
      const isInitialOpening = row.usableQty === 0 && deltaBase > 0;

      return {
        row,
        qtyInput: rawQtyInput,
        unitName: unitObj.unitName,
        conversionToBase: unitObj.conversionToBase,
        note,
        targetBaseQty,
        deltaBase,
        newAvailable,
        isModified,
        isInitialOpening,
        error,
      };
    });
  }, [rows, drafts]);

  const modifiedItems = useMemo(
    () => evaluatedRows.filter((item) => item.isModified || item.error !== null),
    [evaluatedRows],
  );

  const validModifiedItems = useMemo(
    () => evaluatedRows.filter((item) => item.isModified && item.error === null),
    [evaluatedRows],
  );

  const errorCount = useMemo(
    () => evaluatedRows.filter((item) => item.error !== null).length,
    [evaluatedRows],
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => {
      if (r.categoryName) set.add(r.categoryName);
    });
    return Array.from(set).sort();
  }, [rows]);

  const visibleRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return evaluatedRows.filter((item) => {
      const { row } = item;
      const matchesSearch =
        !q ||
        [row.productName, row.brand, row.categoryName, row.subCategoryName].some(
          (val) => val?.toLowerCase().includes(q),
        );
      const matchesCat =
        selectedCategory === 'ALL' || row.categoryName === selectedCategory;
      const matchesChip =
        rowFilter === 'ALL' ||
        (rowFilter === 'UNSTOCKED' && row.usableQty === 0) ||
        (rowFilter === 'MODIFIED' && (item.isModified || item.error !== null));
      return matchesSearch && matchesCat && matchesChip;
    });
  }, [evaluatedRows, searchTerm, selectedCategory, rowFilter]);

  const summary = useMemo(() => {
    let added = 0;
    let deducted = 0;
    let openingCount = 0;
    for (const item of validModifiedItems) {
      if (item.deltaBase > 0) {
        added += item.deltaBase;
        if (item.isInitialOpening) openingCount++;
      } else if (item.deltaBase < 0) {
        deducted += Math.abs(item.deltaBase);
      }
    }
    return {
      modifiedCount: validModifiedItems.length,
      openingCount,
      added: Math.round(added * 10000) / 10000,
      deducted: Math.round(deducted * 10000) / 10000,
    };
  }, [validModifiedItems]);

  const updateRowDraft = useCallback(
    (
      row: DirectStockGridRowDto,
      patch: Partial<RowDraft>,
    ) => {
      setFeedback(null);
      setBatchIdempotencyKey(generateIdempotencyKey());
      setDrafts((prev) => {
        const existing = prev[row.productId] ?? {
          qtyInput: String(row.usableQty),
          unitName: row.baseUnit,
          note: '',
        };
        return {
          ...prev,
          [row.productId]: {
            ...existing,
            ...patch,
          },
        };
      });
    },
    [],
  );

  const revertRow = useCallback((productId: string) => {
    setDrafts((prev) => {
      if (!prev[productId]) return prev;
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  }, []);

  const discardAll = useCallback(() => {
    setDrafts({});
    setFeedback(null);
    setBatchIdempotencyKey(generateIdempotencyKey());
  }, []);

  const handleLocationSwitch = (newLocId: string) => {
    if (newLocId === resolvedLocationId) return;
    if (modifiedItems.length > 0) {
      const confirmed = window.confirm(
        `You have ${modifiedItems.length} unsaved stock change(s). Discard them and switch location?`,
      );
      if (!confirmed) return;
    }
    setDrafts({});
    setFeedback(null);
    setBatchIdempotencyKey(generateIdempotencyKey());
    setSelectedLocationId(newLocId);
  };

  // Focus target cell by row and column, skipping disabled controls horizontally
  const focusCell = useCallback(
    (targetRow: number, targetCol: CellCol, horizontalDir?: -1 | 1) => {
      if (targetRow < 0 || targetRow >= visibleRows.length) return;
      let col: number = targetCol;
      while (col >= 0 && col <= 2) {
        const el = cellRefs.current.get(`${targetRow}:${col}`);
        if (el && !el.hasAttribute('disabled')) {
          el.focus();
          if (el instanceof HTMLInputElement) {
            el.select();
          }
          setActiveCell({ row: targetRow, col: col as CellCol });
          return;
        }
        if (!horizontalDir) break;
        col += horizontalDir;
      }
    },
    [visibleRows.length],
  );

  const handleCellKeyDown = (
    rowIndex: number,
    colIndex: CellCol,
    productId: string,
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusCell(Math.max(0, rowIndex - 1), colIndex);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      focusCell(Math.min(visibleRows.length - 1, rowIndex + 1), colIndex);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      revertRow(productId);
      return;
    }
    if (e.key === 'ArrowLeft') {
      const target = e.currentTarget;
      if (target instanceof HTMLSelectElement) {
        if (colIndex > 0) {
          e.preventDefault();
          focusCell(rowIndex, (colIndex - 1) as CellCol, -1);
        }
        return;
      }
      const val = target.value;
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      const allSelected = val.length > 0 && start === 0 && end === val.length;
      if ((start === 0 && end === 0) || allSelected || val === '') {
        if (colIndex > 0) {
          e.preventDefault();
          focusCell(rowIndex, (colIndex - 1) as CellCol, -1);
        }
      }
      return;
    }
    if (e.key === 'ArrowRight') {
      const target = e.currentTarget;
      if (target instanceof HTMLSelectElement) {
        if (colIndex < 2) {
          e.preventDefault();
          focusCell(rowIndex, (colIndex + 1) as CellCol, 1);
        }
        return;
      }
      const val = target.value;
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      const allSelected = val.length > 0 && start === 0 && end === val.length;
      if ((start === val.length && end === val.length) || allSelected || val === '') {
        if (colIndex < 2) {
          e.preventDefault();
          focusCell(rowIndex, (colIndex + 1) as CellCol, 1);
        }
      }
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const missingReasonRow = validModifiedItems.find(
        (item) => !item.note.trim() && !defaultReason.trim(),
      );
      if (missingReasonRow) {
        throw new Error(
          'Enter a default audit reason above or a row note for every modified item.',
        );
      }

      const lines: DirectStockSetLinePayload[] = validModifiedItems.map((item) => ({
        locationId: item.row.locationId,
        productId: item.row.productId,
        targetUsableQty: Number(item.qtyInput),
        unitName: item.unitName,
        ...(item.note.trim() ? { reason: item.note.trim() } : {}),
      }));

      const hasExistingEdit = validModifiedItems.some(
        (item) => item.row.usableQty > 0,
      );

      return inventoryService.applyDirectStockSet({
        mode: hasExistingEdit ? 'DIRECT_EDIT' : 'INITIAL_SETUP',
        defaultReason: defaultReason.trim() || undefined,
        idempotencyKey: batchIdempotencyKey,
        lines,
      });
    },
    onSuccess: async (res) => {
      setDrafts({});
      setBatchIdempotencyKey(generateIdempotencyKey());
      setFeedback({
        type: 'success',
        message: res.idempotentReplay
          ? `Already posted (${res.updatedCount} item${res.updatedCount === 1 ? '' : 's'}).`
          : `Saved and audited ${res.updatedCount} stock change${res.updatedCount === 1 ? '' : 's'} to the immutable ledger.`,
      });
      await invalidation.afterDirectStockMutation(queryClient);
      await Promise.all([gridQuery.refetch(), auditQuery.refetch()]);
    },
    onError: (err: unknown) => {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Could not save direct stock changes.',
      });
    },
  });

  if (gridQuery.isLoading) {
    return <LoadingState message="Loading Super Admin stock setup table…" />;
  }

  if (gridQuery.error) {
    return (
      <ErrorState
        message={
          gridQuery.error instanceof Error
            ? gridQuery.error.message
            : 'Could not load direct stock editor.'
        }
        onRetry={() => void gridQuery.refetch()}
      />
    );
  }

  const warehouses = locations.filter((l) => l.locationType === 'WAREHOUSE');
  const projects = locations.filter((l) => l.locationType === 'PROJECT');

  return (
    <div className="space-y-4">
      {/* Header & Safety Banner */}
      <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50/90 via-white to-slate-50 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="primary" size="sm">
                Super Admin Only
              </Badge>
              <Badge variant="success" size="sm">
                Ledger &amp; Audit Logged
              </Badge>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Initial Stock Onboarding &amp; Direct Table Editor
              </h2>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">
              Enter opening stock for new products or directly adjust current usable balances in the table below. Every saved change posts to the append-only inventory ledger and records a before/after audit entry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-600 font-medium">
              <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-mono">
                ↑ ↓ ← →
              </kbd>
              <span>Navigate cells</span>
              <span className="text-slate-300">·</span>
              <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-mono">
                Enter
              </kbd>
              <span>Next row</span>
              <span className="text-slate-300">·</span>
              <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-mono">
                Esc
              </kbd>
              <span>Revert row</span>
            </div>
            {onClose && (
              <Button variant="secondary" size="sm" onClick={onClose}>
                Back to Stock View
              </Button>
            )}
          </div>
        </div>

        {/* Location Selector */}
        {locations.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-blue-100">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
              Target Location:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {warehouses.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => handleLocationSwitch(loc.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                    resolvedLocationId === loc.id
                      ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/40'
                  }`}
                >
                  🏢 {loc.name}
                </button>
              ))}
              {projects.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => handleLocationSwitch(loc.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                    resolvedLocationId === loc.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
                  }`}
                >
                  🧪 {loc.name} (Project)
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Feedback Notice */}
      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Toolbar: Search, Category, Filter Chips, Default Audit Reason */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-3">
        <div className="grid gap-2.5 md:grid-cols-12 items-end">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Search Product / Category
            </label>
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter products in table…"
              className="w-full min-h-9 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Category
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            >
              <option value="ALL">All Categories ({availableCategories.length})</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Batch Audit Reason <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={defaultReason}
              onChange={(e) => setDefaultReason(e.target.value)}
              placeholder="e.g., Initial stock onboarding or physical recount"
              className="w-full min-h-9 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', label: `All Products (${rows.length})` },
                {
                  key: 'UNSTOCKED',
                  label: `Unstocked / 0 Qty (${rows.filter((r) => r.usableQty === 0).length})`,
                },
                {
                  key: 'MODIFIED',
                  label: `Modified (${modifiedItems.length})`,
                },
              ] as const
            ).map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setRowFilter(chip.key)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  rowFilter === chip.key
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-500">
            Showing {visibleRows.length} of {rows.length} eligible products for{' '}
            <strong className="text-slate-700">{selectedLocation?.name}</strong>
          </span>
        </div>
      </div>

      {/* Spreadsheet Grid */}
      {!selectedLocation ? (
        <EmptyState
          title="No active warehouse or project locations"
          description="Create an active warehouse or project first before setting initial stock."
        />
      ) : visibleRows.length === 0 ? (
        <EmptyState
          title="No products match your current filter"
          description="Approve catalog products or clear your search/filter chips."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
          <table className="w-full min-w-[980px] text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px] sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-2.5 w-10 text-center">#</th>
                <th className="py-2.5 px-3 min-w-[210px]">Product &amp; Category</th>
                <th className="py-2.5 px-3 text-right w-28">Current Usable</th>
                <th className="py-2.5 px-3 text-right w-24">Reserved</th>
                <th className="py-2.5 px-2.5 w-36 bg-blue-50/70 text-blue-900">
                  New Usable Qty
                </th>
                <th className="py-2.5 px-2.5 w-28 bg-blue-50/70 text-blue-900">
                  Unit
                </th>
                <th className="py-2.5 px-3 text-right w-32">Delta (Base)</th>
                <th className="py-2.5 px-3 text-right w-28">New Available</th>
                <th className="py-2.5 px-2.5 min-w-[190px] bg-blue-50/70 text-blue-900">
                  Row Audit Note
                </th>
                <th className="py-2.5 px-2 w-14 text-center">Reset</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((item, rowIndex) => {
                const { row } = item;
                const hasError = Boolean(item.error);
                const rowBg = hasError
                  ? 'bg-rose-50/60'
                  : item.isModified
                    ? 'bg-emerald-50/40'
                    : rowIndex % 2 === 1
                      ? 'bg-slate-50/30'
                      : 'bg-white';

                return (
                  <tr key={row.productId} className={`${rowBg} hover:bg-blue-50/20 transition-colors`}>
                    <td className="py-2 px-2.5 text-center font-mono text-[11px] text-slate-400">
                      {rowIndex + 1}
                    </td>

                    <td className="py-2 px-3">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{row.productName}</span>
                        {!row.hasBalanceRow && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                            Unstocked
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                        <span>{row.categoryName || 'General'}</span>
                        {row.subCategoryName && <span>/ {row.subCategoryName}</span>}
                        {row.brand && <span>· {row.brand}</span>}
                        <span className="text-[10px] text-slate-400 font-mono">
                          ({row.quantityPrecision === 0 ? 'Whole' : `${row.quantityPrecision} dec`})
                        </span>
                      </div>
                    </td>

                    <td className="py-2 px-3 text-right font-mono text-slate-700">
                      {formatQty(row.usableQty)}{' '}
                      <span className="text-[10px] text-slate-400">{row.baseUnit}</span>
                    </td>

                    <td className="py-2 px-3 text-right font-mono text-amber-700">
                      {row.reservedQty > 0 ? formatQty(row.reservedQty) : <span className="text-slate-300">0</span>}
                    </td>

                    {/* Editable Cell 0: New Usable Qty */}
                    <td className="py-1.5 px-2">
                      <div className="space-y-1">
                        <input
                          ref={registerCellRef(rowIndex, 0)}
                          aria-label={`New usable quantity for ${row.productName}`}
                          type="text"
                          inputMode={row.quantityPrecision > 0 ? 'decimal' : 'numeric'}
                          value={item.qtyInput}
                          onFocus={(e) => {
                            setActiveCell({ row: rowIndex, col: 0 });
                            e.currentTarget.select();
                          }}
                          onChange={(e) =>
                            updateRowDraft(row, { qtyInput: e.target.value })
                          }
                          onKeyDown={(e) =>
                            handleCellKeyDown(rowIndex, 0, row.productId, e)
                          }
                          className={`w-full min-h-8 rounded-md border px-2.5 text-right font-mono text-xs font-semibold transition-shadow focus:outline-none ${
                            hasError
                              ? 'border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-500'
                              : activeCell?.row === rowIndex && activeCell?.col === 0
                                ? 'border-blue-600 bg-white text-slate-900 ring-2 ring-blue-500/40'
                                : item.isModified
                                  ? 'border-emerald-500 bg-white text-emerald-900'
                                  : 'border-slate-300 bg-white text-slate-900'
                          }`}
                        />
                        {item.error && (
                          <p className="text-[10px] font-medium text-rose-600 leading-tight">
                            {item.error}
                          </p>
                        )}
                      </div>
                    </td>

                    {/* Editable Cell 1: Unit */}
                    <td className="py-1.5 px-2">
                      <select
                        ref={registerCellRef(rowIndex, 1)}
                        aria-label={`Unit for ${row.productName}`}
                        value={item.unitName}
                        disabled={row.units.length <= 1}
                        onFocus={() => setActiveCell({ row: rowIndex, col: 1 })}
                        onChange={(e) =>
                          updateRowDraft(row, { unitName: e.target.value })
                        }
                        onKeyDown={(e) =>
                          handleCellKeyDown(rowIndex, 1, row.productId, e)
                        }
                        className={`w-full min-h-8 rounded-md border px-2 text-xs font-medium focus:outline-none disabled:bg-slate-50 disabled:text-slate-500 ${
                          activeCell?.row === rowIndex && activeCell?.col === 1
                            ? 'border-blue-600 ring-2 ring-blue-500/40 bg-white'
                            : 'border-slate-300 bg-white text-slate-800'
                        }`}
                      >
                        {row.units.map((u) => (
                          <option key={u.id} value={u.unitName}>
                            {u.unitName}
                            {u.conversionToBase !== 1 ? ` (×${u.conversionToBase})` : ''}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* Computed Delta */}
                    <td className="py-2 px-3 text-right font-mono font-semibold whitespace-nowrap">
                      {item.error ? (
                        <span className="text-rose-500 text-[11px]">Invalid</span>
                      ) : item.deltaBase === 0 ? (
                        <span className="text-slate-300">—</span>
                      ) : item.deltaBase > 0 ? (
                        <span className="text-emerald-700">
                          +{formatQty(item.deltaBase)} {row.baseUnit}
                          {item.isInitialOpening && (
                            <span className="ml-1 text-[9px] uppercase bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded">
                              Init
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-amber-700">
                          {formatQty(item.deltaBase)} {row.baseUnit}
                        </span>
                      )}
                    </td>

                    {/* Computed New Available */}
                    <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                      <span
                        className={
                          item.error
                            ? 'text-rose-600'
                            : item.newAvailable > 0
                              ? 'text-slate-900'
                              : 'text-slate-400'
                        }
                      >
                        {formatQty(item.newAvailable)}{' '}
                        <span className="text-[10px] font-normal text-slate-400">
                          {row.baseUnit}
                        </span>
                      </span>
                    </td>

                    {/* Editable Cell 2: Row Audit Note */}
                    <td className="py-1.5 px-2">
                      <input
                        ref={registerCellRef(rowIndex, 2)}
                        aria-label={`Audit note for ${row.productName}`}
                        type="text"
                        value={item.note}
                        placeholder={defaultReason || 'Optional row reason…'}
                        onFocus={(e) => {
                          setActiveCell({ row: rowIndex, col: 2 });
                          e.currentTarget.select();
                        }}
                        onChange={(e) =>
                          updateRowDraft(row, { note: e.target.value })
                        }
                        onKeyDown={(e) =>
                          handleCellKeyDown(rowIndex, 2, row.productId, e)
                        }
                        className={`w-full min-h-8 rounded-md border px-2.5 text-xs focus:outline-none ${
                          activeCell?.row === rowIndex && activeCell?.col === 2
                            ? 'border-blue-600 bg-white ring-2 ring-blue-500/40'
                            : 'border-slate-300 bg-white text-slate-800 placeholder:text-slate-400'
                        }`}
                      />
                    </td>

                    <td className="py-2 px-2 text-center">
                      {drafts[row.productId] ? (
                        <button
                          type="button"
                          onClick={() => revertRow(row.productId)}
                          className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 underline"
                          title="Revert row (Esc)"
                        >
                          Reset
                        </button>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Sticky Action Bar */}
      <div className="sticky bottom-3 z-20 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs p-3.5 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-slate-800">
            Pending Edits:{' '}
            <span className="font-mono text-blue-700">
              {summary.modifiedCount}
            </span>
          </span>
          {summary.added > 0 && (
            <span className="font-mono text-emerald-700 font-semibold">
              +{formatQty(summary.added)} added
            </span>
          )}
          {summary.deducted > 0 && (
            <span className="font-mono text-amber-700 font-semibold">
              -{formatQty(summary.deducted)} reduced
            </span>
          )}
          {errorCount > 0 && (
            <Badge variant="danger" size="sm">
              {errorCount} cell error{errorCount > 1 ? 's' : ''} to fix
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <Button
            variant="secondary"
            size="sm"
            onClick={discardAll}
            disabled={modifiedItems.length === 0 || saveMutation.isPending}
          >
            Discard Changes
          </Button>
          <Button
            variant="primary"
            size="sm"
            isLoading={saveMutation.isPending}
            disabled={
              summary.modifiedCount === 0 ||
              errorCount > 0 ||
              saveMutation.isPending
            }
            onClick={() => saveMutation.mutate()}
          >
            Save &amp; Post Stock Changes ({summary.modifiedCount})
          </Button>
        </div>
      </div>

      {/* Super Admin Audit Log Panel */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAuditLog((v) => !v)}
          className="w-full px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between text-left hover:bg-slate-100/70 transition-colors"
        >
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Direct Stock &amp; Opening Balance Audit Trail
            </h3>
            <p className="text-[11px] text-slate-500">
              Immutable before/after audit events recorded for Super Admin direct table updates.
            </p>
          </div>
          <span className="text-xs font-semibold text-blue-600">
            {showAuditLog ? 'Hide' : 'Show'} ({auditQuery.data?.length ?? 0})
          </span>
        </button>

        {showAuditLog && (
          <div className="overflow-x-auto">
            {auditQuery.isLoading ? (
              <div className="p-4 text-xs text-slate-500">Loading audit history…</div>
            ) : !auditQuery.data || auditQuery.data.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500">
                No direct stock edits recorded for this location yet.
              </div>
            ) : (
              <table className="w-full min-w-[760px] text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Timestamp</th>
                    <th className="py-2 px-3">Super Admin</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Location &amp; Product</th>
                    <th className="py-2 px-3 text-right">Before → After</th>
                    <th className="py-2 px-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditQuery.data.map((ev: DirectStockAuditEventDto) => {
                    const before = (ev.beforeJson || {}) as Record<string, unknown>;
                    const after = (ev.afterJson || {}) as Record<string, unknown>;
                    const isOpening =
                      ev.action === 'OPENING_STOCK_POSTED' ||
                      ev.action === 'BULK_OPENING_STOCK_POSTED';
                    const productName = String(
                      after.productName || before.productName || ev.entityType,
                    );
                    const locationName = String(
                      after.locationName || before.locationName || '—',
                    );
                    const unit = String(after.baseUnit || before.baseUnit || '');
                    const prevQty = before.usableQty !== undefined ? String(before.usableQty) : null;
                    const nextQty = after.usableQty !== undefined ? String(after.usableQty) : null;
                    const delta = after.deltaBase !== undefined ? Number(after.deltaBase) : null;

                    return (
                      <tr key={ev.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {new Date(ev.occurredAt).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-800">
                          {ev.actorUser?.username || 'Super Admin'}
                        </td>
                        <td className="py-2 px-3">
                          <Badge variant={isOpening ? 'success' : 'primary'} size="sm">
                            {isOpening ? 'Initial Stock' : 'Direct Edit'}
                          </Badge>
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-800">{productName}</div>
                          <div className="text-[11px] text-slate-500">{locationName}</div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono whitespace-nowrap">
                          {prevQty !== null && nextQty !== null ? (
                            <span>
                              <span className="text-slate-500">{prevQty}</span>
                              {' → '}
                              <span className="font-bold text-slate-900">
                                {nextQty} {unit}
                              </span>
                              {delta !== null && (
                                <span
                                  className={`ml-1.5 text-[10px] ${
                                    delta >= 0 ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  ({delta >= 0 ? `+${delta}` : delta})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400">Batch summary</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600 max-w-xs truncate" title={ev.reason || ''}>
                          {ev.reason || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
