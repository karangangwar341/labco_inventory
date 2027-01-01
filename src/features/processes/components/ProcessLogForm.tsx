'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { DatePicker } from '@/components/ui/DatePicker';
import { focusGridCell, handleGridKeyDown } from '@/lib/utils/grid-keyboard';
import { queryKeys } from '@/lib/query/query-keys';
import { useAuth } from '@/features/auth/auth.store';
import { enqueueOfflineAction, isNavigatorOnline, isOfflineNetworkError } from '@/lib/offline/sync-engine';
import { processesService } from '../processes.service';
import type {
  ProcessConsumableRule,
  ProcessDefinition,
  ProcessLog,
  ProcessValidationStatus,
  SaveProcessLogPayload,
} from '../processes.types';

interface DeptOption {
  id: string;
  name: string;
}

interface StaffOption {
  id: string;
  fullName: string;
  staffNumber: string;
}

interface ProductOption {
  id: string;
  name: string;
  brand?: string | null;
  units?: Array<{ id: string; unitName: string; isBaseUnit?: boolean; conversionToBase?: number | string; status?: string }>;
}

interface BalanceOption {
  productId: string;
  availableQty?: number | string;
  usableQty?: number | string;
  reservedQty?: number | string;
}

interface ItemRowState {
  key: string;
  departmentId: string;
  itemType: string;
  quantity: string;
  issuedQuantity: string;
  notes: string;
}

interface ConsumableRowState {
  key: string;
  ruleId: string | null;
  productId: string;
  unitId: string;
  label: string;
  calcMode: string;
  plannedQty: string;
  actualQty: string;
  actualDirty: boolean;
  source: 'AUTO_FORMULA' | 'MANUAL';
  varianceReason: string;
}

function normType(v: string | null | undefined): string {
  return (v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function calcRulePlanned(rule: ProcessConsumableRule, items: ItemRowState[]): number {
  const mult = Number(rule.quantityPerUnit) || 0;
  const rawPer = Number(rule.perQuantity ?? 1);
  const per = rawPer > 0 ? rawPer : 1;
  if (rule.calcMode === 'PER_CYCLE') return mult;
  if (rule.calcMode === 'MANUAL') return mult;
  if (rule.calcMode === 'PER_ITEM_TOTAL') {
    const sum = items.reduce((acc, row) => acc + Math.max(0, Number(row.quantity) || 0), 0);
    return Number(((sum * mult) / per).toFixed(4));
  }
  const match = normType(rule.matchItemType);
  const matched = items.reduce((acc, row) => {
    if (normType(row.itemType) === match) {
      return acc + Math.max(0, Number(row.quantity) || 0);
    }
    return acc;
  }, 0);
  return Number(((matched * mult) / per).toFixed(4));
}

function formatDateInput(raw: string | null | undefined): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  return String(raw).slice(0, 10);
}

function formatTime12h(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

function formatShortDate(isoDate: string): string {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

let rowSeq = 1;
const nextKey = (prefix: string) => `${prefix}-${rowSeq++}`;

interface ProcessLogFormProps {
  open: boolean;
  onClose: () => void;
  projectId?: string;
  definition: ProcessDefinition;
  existingLog?: ProcessLog | null;
  departments: DeptOption[];
  staffMembers: StaffOption[];
  products: ProductOption[];
  balances: BalanceOption[];
  approvalRequired: boolean;
  suggestedCycleNo?: string;
  onSaved?: (log: ProcessLog | null) => void;
}

export function ProcessLogForm({
  open,
  onClose,
  projectId,
  definition,
  existingLog,
  departments,
  staffMembers,
  products,
  balances,
  approvalRequired,
  suggestedCycleNo,
  onSaved,
}: ProcessLogFormProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const gridRef = useRef<HTMLDivElement>(null);
  const cfg = definition.fieldConfigJson;

  const [logDate, setLogDate] = useState(new Date().toISOString().slice(0, 10));
  const [cycleOrLoadNo, setCycleOrLoadNo] = useState('');
  const [cartridgeNo, setCartridgeNo] = useState('');
  const [cartridgeExpiry, setCartridgeExpiry] = useState('');
  const [receiptTime, setReceiptTime] = useState('');
  const [startTime, setStartTime] = useState('');
  const [sterilizeTime, setSterilizeTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [outTime, setOutTime] = useState('');
  const [outDate, setOutDate] = useState('');
  const [temperature, setTemperature] = useState('');
  const [sterilizationDuration, setSterilizationDuration] = useState('');
  const [errorNote, setErrorNote] = useState('');
  const [validationCode, setValidationCode] = useState('');
  const [validationStatus, setValidationStatus] = useState<string>('PASS');
  const [staffMemberId, setStaffMemberId] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [deptStaffName, setDeptStaffName] = useState('');
  const [remarks, setRemarks] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  const [items, setItems] = useState<ItemRowState[]>([]);
  const [consumables, setConsumables] = useState<ConsumableRowState[]>([]);

  const availableByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of balances) {
      const avail =
        b.availableQty !== undefined
          ? Number(b.availableQty)
          : Math.max(0, (Number(b.usableQty) || 0) - (Number(b.reservedQty) || 0));
      map.set(b.productId, (map.get(b.productId) ?? 0) + avail);
    }
    return map;
  }, [balances]);

  const deptOptions = useMemo(
    () => [
      { value: '', label: 'General / CSSD' },
      ...departments.map((d) => ({ value: d.id, label: d.name })),
    ],
    [departments],
  );

  const productOptions = useMemo(
    () => products.map((p) => ({ value: p.id, label: p.brand ? `${p.name} (${p.brand})` : p.name })),
    [products],
  );

  const staffOptions = useMemo(
    () => [
      { value: '', label: 'Custom / Free-text name' },
      ...staffMembers.map((s) => ({ value: s.id, label: `${s.fullName} (${s.staffNumber})` })),
    ],
    [staffMembers],
  );

  const presets = cfg.itemTypePresets || [];

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setPhotoFile(null);
    setShowDetails(false);

    if (existingLog) {
      setLogDate(formatDateInput(existingLog.logDate));
      setCycleOrLoadNo(existingLog.cycleOrLoadNo ?? '');
      setCartridgeNo(existingLog.cartridgeNo ?? '');
      setCartridgeExpiry(existingLog.cartridgeExpiry ? formatDateInput(existingLog.cartridgeExpiry) : '');
      setReceiptTime(existingLog.receiptTime ?? '');
      setStartTime(existingLog.startTime ?? '');
      setSterilizeTime(existingLog.sterilizeTime ?? '');
      setEndTime(existingLog.endTime ?? '');
      setOutTime(existingLog.outTime ?? '');
      setOutDate(existingLog.outDate ? formatDateInput(existingLog.outDate) : '');
      setTemperature(existingLog.temperature ?? '');
      setSterilizationDuration(existingLog.sterilizationDuration ?? '');
      setErrorNote(existingLog.errorNote ?? '');
      setValidationCode(existingLog.validationCode ?? '');
      setValidationStatus(existingLog.validationStatus ?? 'PASS');
      setStaffMemberId(existingLog.staffMemberId ?? '');
      setTechnicianName(existingLog.technicianName ?? '');
      setDeptStaffName(existingLog.deptStaffName ?? '');
      setRemarks(existingLog.remarks ?? '');
      setItems(
        existingLog.items.map((it) => ({
          key: nextKey('item'),
          departmentId: it.departmentId ?? '',
          itemType: it.itemType,
          quantity: String(it.quantity),
          issuedQuantity: it.issuedQuantity !== null && it.issuedQuantity !== undefined ? String(it.issuedQuantity) : '',
          notes: it.notes ?? '',
        })),
      );
      setConsumables(
        existingLog.consumables.map((c) => ({
          key: nextKey('cons'),
          ruleId: c.ruleId ?? null,
          productId: c.productId,
          unitId: c.unitId,
          label: c.rule?.label || c.product?.name || 'Consumable',
          calcMode: c.rule?.calcMode || 'MANUAL',
          plannedQty: String(c.plannedQty),
          actualQty: String(c.actualQty),
          actualDirty: String(c.actualQty) !== String(c.plannedQty),
          source: c.source === 'AUTO_FORMULA' ? 'AUTO_FORMULA' : 'MANUAL',
          varianceReason: c.varianceReason ?? '',
        })),
      );
      return;
    }

    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const nowTime = formatTime12h(now);
    const endTimeDefault = formatTime12h(
      addMinutes(now, definition.code === 'STEAM' ? 7 : 0),
    );
    const defaultTemp =
      definition.code === 'STEAM'
        ? '134°C'
        : definition.code === 'ETO'
          ? '55°C'
          : definition.code === 'PLASMA'
            ? '50°C'
            : '';

    const normalizedUser = (user?.username ?? '').trim().toLowerCase();
    const matchedStaff = normalizedUser
      ? staffMembers.find(
          (s) =>
            s.fullName.trim().toLowerCase() === normalizedUser ||
            s.staffNumber.trim().toLowerCase() === normalizedUser,
        )
      : staffMembers.length === 1
        ? staffMembers[0]
        : undefined;

    const defaultItems: ItemRowState[] = [
      {
        key: nextKey('item'),
        departmentId: '',
        itemType: presets[0] ?? '',
        quantity: '1',
        issuedQuantity: '',
        notes: '',
      },
    ];
    setLogDate(today);
    setCycleOrLoadNo(cfg.cycleNo ? suggestedCycleNo || '01' : '');
    setCartridgeNo(cfg.cartridgeNo ? definition.lastCartridgeNo ?? '' : '');
    setCartridgeExpiry(
      cfg.cartridgeExpiry && definition.lastCartridgeExpiry
        ? formatDateInput(definition.lastCartridgeExpiry)
        : '',
    );
    setReceiptTime(cfg.receiptTime ? nowTime : '');
    setStartTime(cfg.startTime ? nowTime : '');
    setSterilizeTime(cfg.sterilizeTime ? nowTime : '');
    setEndTime(cfg.endTime ? endTimeDefault : '');
    setOutTime(cfg.outTime ? nowTime : '');
    setOutDate(cfg.outTime ? today : '');
    setTemperature(cfg.temperature ? defaultTemp : '');
    setSterilizationDuration(cfg.sterilizationDuration && definition.code === 'STEAM' ? '07 min' : '');
    setErrorNote(cfg.errorNote ? 'None' : '');
    setValidationCode('');
    setValidationStatus('PASS');
    setStaffMemberId(matchedStaff?.id ?? '');
    setTechnicianName(matchedStaff?.fullName ?? user?.username ?? '');
    setDeptStaffName('');
    setRemarks('');
    setItems(defaultItems);
    setConsumables(
      definition.rules.map((rule) => {
        const planned = calcRulePlanned(rule, defaultItems);
        return {
          key: nextKey('cons'),
          ruleId: rule.id,
          productId: rule.productId,
          unitId: rule.unitId,
          label: rule.label || rule.product?.name || 'Consumable',
          calcMode: rule.calcMode,
          plannedQty: String(planned),
          actualQty: String(planned),
          actualDirty: false,
          source: rule.calcMode === 'MANUAL' ? 'MANUAL' : 'AUTO_FORMULA',
          varianceReason: '',
        };
      }),
    );
  }, [open, existingLog, definition]);

  // Live auto-recalculate rule-backed consumable planned quantities whenever item rows change
  useEffect(() => {
    if (!open || definition.rules.length === 0) return;
    const ruleMap = new Map(definition.rules.map((r) => [r.id, r]));
    setConsumables((prev) =>
      prev.map((row) => {
        if (!row.ruleId) return row;
        const rule = ruleMap.get(row.ruleId);
        if (!rule) return row;
        const nextPlanned = String(calcRulePlanned(rule, items));
        if (nextPlanned === row.plannedQty) return row;
        return {
          ...row,
          plannedQty: nextPlanned,
          actualQty: row.actualDirty || rule.calcMode === 'MANUAL' ? row.actualQty : nextPlanned,
        };
      }),
    );
  }, [items, definition.rules, open]);

  const addItemRow = () => {
    const nextIdx = items.length;
    setItems((prev) => [
      ...prev,
      {
        key: nextKey('item'),
        departmentId: prev[prev.length - 1]?.departmentId ?? '',
        itemType: presets[0] ?? '',
        quantity: '1',
        issuedQuantity: '',
        notes: '',
      },
    ]);
    requestAnimationFrame(() => focusGridCell(gridRef.current, nextIdx, 0));
  };

  const updateItemRow = (key: string, patch: Partial<ItemRowState>) => {
    setItems((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const removeItemRow = (key: string) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : prev));
  };

  const quickAddPreset = (presetName: string) => {
    setItems((prev) => {
      const targetNorm = normType(presetName);
      const lastDept = prev[prev.length - 1]?.departmentId ?? '';
      const existingIdx = prev.findIndex(
        (r) => normType(r.itemType) === targetNorm && r.departmentId === lastDept,
      );
      if (existingIdx >= 0) {
        return prev.map((r, i) =>
          i === existingIdx ? { ...r, quantity: String((Number(r.quantity) || 0) + 1) } : r,
        );
      }
      const emptyIdx = prev.findIndex((r) => !r.itemType.trim());
      if (emptyIdx >= 0) {
        return prev.map((r, i) =>
          i === emptyIdx ? { ...r, itemType: presetName, quantity: r.quantity || '1' } : r,
        );
      }
      return [
        ...prev,
        {
          key: nextKey('item'),
          departmentId: lastDept,
          itemType: presetName,
          quantity: '1',
          issuedQuantity: '',
          notes: '',
        },
      ];
    });
  };

  const addManualConsumable = () => {
    const first = products[0];
    const firstUnit = first?.units?.find((u) => u.status !== 'SUPERSEDED');
    setConsumables((prev) => [
      ...prev,
      {
        key: nextKey('cons'),
        ruleId: null,
        productId: first?.id ?? '',
        unitId: firstUnit?.id ?? '',
        label: 'Extra Consumable',
        calcMode: 'MANUAL',
        plannedQty: '0',
        actualQty: '1',
        actualDirty: true,
        source: 'MANUAL',
        varianceReason: '',
      },
    ]);
  };

  const buildPayload = (): SaveProcessLogPayload => ({
    projectId,
    processDefinitionId: definition.id,
    logDate,
    cycleOrLoadNo: cycleOrLoadNo || null,
    cartridgeNo: cfg.cartridgeNo ? cartridgeNo || null : null,
    cartridgeExpiry: cfg.cartridgeExpiry ? cartridgeExpiry || null : null,
    receiptTime: cfg.receiptTime ? receiptTime || null : null,
    startTime: cfg.startTime ? startTime || null : null,
    sterilizeTime: cfg.sterilizeTime ? sterilizeTime || null : null,
    endTime: cfg.endTime ? endTime || null : null,
    outTime: cfg.outTime ? outTime || null : null,
    outDate: cfg.outTime ? outDate || null : null,
    temperature: cfg.temperature ? temperature || null : null,
    sterilizationDuration: cfg.sterilizationDuration ? sterilizationDuration || null : null,
    errorNote: cfg.errorNote ? errorNote || null : null,
    validationCode: cfg.validationCode ? validationCode || null : null,
    validationStatus: cfg.validationCode ? (validationStatus as ProcessValidationStatus) : null,
    staffMemberId: staffMemberId || null,
    technicianName: technicianName || null,
    deptStaffName: deptStaffName || null,
    remarks: remarks || null,
    items: items
      .filter((r) => r.itemType.trim() && Number(r.quantity) > 0)
      .map((r) => ({
        departmentId: r.departmentId || null,
        itemType: r.itemType.trim(),
        quantity: r.quantity,
        issuedQuantity: cfg.issuedQtyColumn && r.issuedQuantity !== '' ? r.issuedQuantity : null,
        notes: r.notes || null,
      })),
    consumables: consumables
      .filter((c) => c.productId && c.unitId && (Number(c.actualQty) > 0 || Number(c.plannedQty) > 0))
      .map((c) => ({
        ruleId: c.ruleId,
        productId: c.productId,
        unitId: c.unitId,
        actualQty: c.actualQty === '' ? '0' : c.actualQty,
        source: c.source,
        varianceReason: c.varianceReason || null,
      })),
  });

  const saveMutation = useMutation({
    mutationFn: async (submitAfterSave: boolean) => {
      const payload = buildPayload();
      if (payload.items.length === 0) {
        throw new Error('Add at least one item row with a quantity greater than zero.');
      }

      if (!isNavigatorOnline() && user?.id && !existingLog) {
        await enqueueOfflineAction({
          userId: user.id,
          projectId: projectId ?? user.projectId ?? null,
          kind: 'PROCESS_LOG',
          title: `${definition.name}${cycleOrLoadNo ? ` · Cycle ${cycleOrLoadNo}` : ''} (${logDate})`,
          submitImmediately: submitAfterSave,
          payload: payload as unknown as Record<string, unknown>,
          attachment: photoFile,
        });
        return null;
      }

      try {
        let saved = existingLog
          ? await processesService.updateDraft(existingLog.id, payload)
          : await processesService.createDraft(payload);

        if (photoFile) {
          saved = await processesService.uploadValidationPhoto(saved.id, photoFile);
        }

        if (submitAfterSave) {
          saved = await processesService.submitLog(saved.id);
        }

        return saved;
      } catch (err) {
        if (isOfflineNetworkError(err) && user?.id && !existingLog) {
          await enqueueOfflineAction({
            userId: user.id,
            projectId: projectId ?? user.projectId ?? null,
            kind: 'PROCESS_LOG',
            title: `${definition.name}${cycleOrLoadNo ? ` · Cycle ${cycleOrLoadNo}` : ''} (${logDate})`,
            submitImmediately: submitAfterSave,
            payload: payload as unknown as Record<string, unknown>,
            attachment: photoFile,
          });
          return null;
        }
        throw err;
      }
    },
    onSuccess: async (saved) => {
      setErrorMsg(null);
      if (saved) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.processes.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.approvals.all }),
        ]);
        onSaved?.(saved);
      } else {
        onSaved?.(null);
      }
      onClose();
    },
    onError: (err: unknown) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save process log.');
    },
  });

  const totalItemsQty = items.reduce((acc, r) => acc + (Number(r.quantity) || 0), 0);
  const colCount = cfg.issuedQtyColumn ? 5 : 4;

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={`${existingLog ? 'Edit' : 'New'} ${definition.name} Entry`}
      description={
        definition.tracksInventory
          ? approvalRequired
            ? 'Consumables auto-calculate from process rules. Submitting reserves stock and sends this entry to Super Admin approval.'
            : 'Consumables auto-calculate from process rules. Submitting immediately validates and deducts stock.'
          : 'Log-only register (no inventory deduction unless consumables are added).'
      }
      maxWidth="5xl"
    >
      <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700">
            {errorMsg}
          </div>
        )}

        {/* Compact Auto-filled Summary Strip + Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/80 px-3.5 py-2.5 rounded-xl border border-slate-200/80">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800 mr-0.5">Auto-filled:</span>
            <Badge variant="neutral" size="sm">{formatShortDate(logDate)}</Badge>
            {cfg.cycleNo && cycleOrLoadNo && (
              <Badge variant="neutral" size="sm">Cycle #{cycleOrLoadNo}</Badge>
            )}
            {(startTime || endTime || sterilizeTime || receiptTime) && (
              <Badge variant="neutral" size="sm">
                {[startTime || sterilizeTime || receiptTime, endTime].filter(Boolean).join(' – ')}
              </Badge>
            )}
            {cfg.temperature && temperature && (
              <Badge variant="neutral" size="sm">
                {temperature}{cfg.sterilizationDuration && sterilizationDuration ? ` · ${sterilizationDuration}` : ''}
              </Badge>
            )}
            {cfg.cartridgeNo && cartridgeNo && (
              <Badge variant="neutral" size="sm">Cartridge {cartridgeNo}</Badge>
            )}
            {cfg.validationCode && (
              <Badge variant={validationStatus === 'FAIL' ? 'danger' : validationStatus === 'PENDING' ? 'warning' : 'success'} size="sm">
                Indicator: {validationStatus === 'PASS' ? 'Pass' : validationStatus === 'FAIL' ? 'Fail' : 'Pending'}
              </Badge>
            )}
            {cfg.signatures && technicianName && (
              <Badge variant="neutral" size="sm">Tech: {technicianName}</Badge>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowDetails((prev) => !prev)}
          >
            {showDetails ? 'Hide details ▴' : 'Edit details ▾'}
          </Button>
        </div>

        {/* Collapsible Section: Cycle Header Metadata */}
        {showDetails && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Process Date *</label>
            <DatePicker value={logDate} onChange={setLogDate} required size="sm" />
          </div>

          {cfg.cycleNo && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cycle / Load No.</label>
              <input
                type="text"
                value={cycleOrLoadNo}
                onChange={(e) => setCycleOrLoadNo(e.target.value)}
                placeholder="e.g. 04, 117, 2559"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.cartridgeNo && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cartridge No.</label>
              <input
                type="text"
                value={cartridgeNo}
                onChange={(e) => setCartridgeNo(e.target.value)}
                placeholder="Batch / cartridge ID"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.cartridgeExpiry && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cartridge Expiry</label>
              <DatePicker value={cartridgeExpiry} onChange={setCartridgeExpiry} size="sm" />
            </div>
          )}

          {cfg.receiptTime && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Receipt Time</label>
              <input
                type="text"
                value={receiptTime}
                onChange={(e) => setReceiptTime(e.target.value)}
                placeholder="e.g. 06:30 PM"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.startTime && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Time</label>
              <input
                type="text"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                placeholder="e.g. 08:37 AM"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.sterilizeTime && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sterilize Time</label>
              <input
                type="text"
                value={sterilizeTime}
                onChange={(e) => setSterilizeTime(e.target.value)}
                placeholder="e.g. 10:31 AM"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.endTime && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">End / Cycle Out Time</label>
              <input
                type="text"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                placeholder="e.g. 11:29 AM"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.temperature && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Temperature</label>
              <input
                type="text"
                value={temperature}
                onChange={(e) => setTemperature(e.target.value)}
                placeholder="134°C"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.sterilizationDuration && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sterilization Duration</label>
              <input
                type="text"
                value={sterilizationDuration}
                onChange={(e) => setSterilizationDuration(e.target.value)}
                placeholder="e.g. 07 min"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.errorNote && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Error Code / Note</label>
              <input
                type="text"
                value={errorNote}
                onChange={(e) => setErrorNote(e.target.value)}
                placeholder="None / - / code"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          )}

          {cfg.outTime && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Instrument Out Time</label>
                <input
                  type="text"
                  value={outTime}
                  onChange={(e) => setOutTime(e.target.value)}
                  placeholder="e.g. 08:00 AM"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Instrument Out Date</label>
                <DatePicker value={outDate} onChange={setOutDate} size="sm" />
              </div>
            </>
          )}
        </div>
        )}

        {/* Section 2: Load Items Grid (Excel-style arrow + Enter navigation) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">
                Items in Process <span className="text-slate-500 font-normal">({items.length} rows · Total Qty: {totalItemsQty})</span>
              </h4>
              <p className="text-[11px] text-slate-500">Tap a quick-add item below or type in the table. Arrow keys move between cells; Enter adds a row.</p>
            </div>
            <Button variant="secondary" size="sm" onClick={addItemRow}>
              + Add Row
            </Button>
          </div>

          {presets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 mr-0.5">Quick add:</span>
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => quickAddPreset(preset)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 hover:border-blue-300 transition-colors"
                >
                  <span>+</span>
                  <span>{preset}</span>
                </button>
              ))}
            </div>
          )}

          <div ref={gridRef} className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                  <th className="px-2.5 py-2 w-[220px]">Department / Ward</th>
                  <th className="px-2.5 py-2 w-[210px]">Item / Load Detail</th>
                  <th className="px-2.5 py-2 w-[90px]">Qty</th>
                  {cfg.issuedQtyColumn && <th className="px-2.5 py-2 w-[95px]">Qty Issued</th>}
                  <th className="px-2.5 py-2">Notes</th>
                  <th className="px-2 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row, rowIdx) => (
                  <tr key={row.key} className="hover:bg-slate-50/50">
                    <td
                      className="p-1.5"
                      data-grid-row={rowIdx}
                      data-grid-col={0}
                      onKeyDown={(e) =>
                        handleGridKeyDown(e, {
                          container: gridRef.current,
                          row: rowIdx,
                          col: 0,
                          rowCount: items.length,
                          colCount,
                          onEnter: () => (rowIdx === items.length - 1 ? addItemRow() : focusGridCell(gridRef.current, rowIdx + 1, 0)),
                        })
                      }
                    >
                      <Select
                        value={row.departmentId}
                        onChange={(e) => updateItemRow(row.key, { departmentId: e.target.value })}
                        options={deptOptions}
                        size="xs"
                        placeholder="Select dept…"
                      />
                    </td>
                    <td
                      className="p-1.5"
                      data-grid-row={rowIdx}
                      data-grid-col={1}
                      onKeyDown={(e) =>
                        handleGridKeyDown(e, {
                          container: gridRef.current,
                          row: rowIdx,
                          col: 1,
                          rowCount: items.length,
                          colCount,
                          onEnter: () => (rowIdx === items.length - 1 ? addItemRow() : focusGridCell(gridRef.current, rowIdx + 1, 1)),
                        })
                      }
                    >
                      <input
                        type="text"
                        list={`item-presets-${definition.id}`}
                        value={row.itemType}
                        onChange={(e) => updateItemRow(row.key, { itemType: e.target.value })}
                        placeholder="Drum, Tray, BI Test…"
                        className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </td>
                    <td
                      className="p-1.5"
                      data-grid-row={rowIdx}
                      data-grid-col={2}
                      onKeyDown={(e) =>
                        handleGridKeyDown(e, {
                          container: gridRef.current,
                          row: rowIdx,
                          col: 2,
                          rowCount: items.length,
                          colCount,
                          onEnter: () => (rowIdx === items.length - 1 ? addItemRow() : focusGridCell(gridRef.current, rowIdx + 1, 2)),
                        })
                      }
                    >
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={row.quantity}
                        onChange={(e) => updateItemRow(row.key, { quantity: e.target.value })}
                        className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs font-mono text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </td>
                    {cfg.issuedQtyColumn && (
                      <td
                        className="p-1.5"
                        data-grid-row={rowIdx}
                        data-grid-col={3}
                        onKeyDown={(e) =>
                          handleGridKeyDown(e, {
                            container: gridRef.current,
                            row: rowIdx,
                            col: 3,
                            rowCount: items.length,
                            colCount,
                            onEnter: () => (rowIdx === items.length - 1 ? addItemRow() : focusGridCell(gridRef.current, rowIdx + 1, 3)),
                          })
                        }
                      >
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={row.issuedQuantity}
                          onChange={(e) => updateItemRow(row.key, { issuedQuantity: e.target.value })}
                          placeholder="-"
                          className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs font-mono text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      </td>
                    )}
                    <td
                      className="p-1.5"
                      data-grid-row={rowIdx}
                      data-grid-col={cfg.issuedQtyColumn ? 4 : 3}
                      onKeyDown={(e) =>
                        handleGridKeyDown(e, {
                          container: gridRef.current,
                          row: rowIdx,
                          col: cfg.issuedQtyColumn ? 4 : 3,
                          rowCount: items.length,
                          colCount,
                          onEnter: () => (rowIdx === items.length - 1 ? addItemRow() : focusGridCell(gridRef.current, rowIdx + 1, 0)),
                        })
                      }
                    >
                      <input
                        type="text"
                        value={row.notes}
                        onChange={(e) => updateItemRow(row.key, { notes: e.target.value })}
                        placeholder="Optional note…"
                        className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </td>
                    <td className="p-1.5 text-center">
                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeItemRow(row.key)}
                          className="text-slate-400 hover:text-rose-600 p-1"
                          aria-label="Remove item row"
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id={`item-presets-${definition.id}`}>
              {presets.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>
        </div>

        {/* Section 3: Auto-Calculated Consumables Stock-Out */}
        {consumables.length === 0 ? (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/60 text-xs text-slate-600">
            <span>Log-only entry — no consumables configured (0 stock deducted).</span>
            <Button variant="ghost" size="sm" onClick={addManualConsumable}>
              + Add Consumable
            </Button>
          </div>
        ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">Consumables Used (Stock-Out Preview)</h4>
              <p className="text-[11px] text-slate-500">
                Planned quantities update automatically from process rules. Override Actual Qty if extra/fewer sheets or indicators were used.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={addManualConsumable}>
              + Add Consumable
            </Button>
          </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                    <th className="px-2.5 py-2">Consumable Product</th>
                    <th className="px-2.5 py-2 w-[110px]">Rule</th>
                    <th className="px-2.5 py-2 w-[80px] text-right">Planned</th>
                    <th className="px-2.5 py-2 w-[90px]">Actual Qty</th>
                    <th className="px-2.5 py-2 w-[110px]">Unit</th>
                    <th className="px-2.5 py-2 w-[85px] text-right">Available</th>
                    <th className="px-2.5 py-2">Variance Reason</th>
                    <th className="px-2 py-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {consumables.map((c) => {
                    const product = products.find((p) => p.id === c.productId);
                    const unitOptions = (product?.units ?? [])
                      .filter((u) => u.status !== 'SUPERSEDED')
                      .map((u) => ({ value: u.id, label: u.unitName }));
                    const avail = availableByProduct.get(c.productId) ?? 0;
                    const isVariance = Number(c.actualQty || 0) !== Number(c.plannedQty || 0);
                    const isShort = Number(c.actualQty || 0) > avail;

                    return (
                      <tr key={c.key} className="hover:bg-slate-50/50">
                        <td className="p-1.5 min-w-[200px]">
                          {c.ruleId ? (
                            <div className="px-1.5">
                              <div className="font-medium text-slate-900">{product?.name || c.label}</div>
                              {c.label && product?.name && c.label !== product.name && (
                                <div className="text-[10px] text-slate-500">{c.label}</div>
                              )}
                            </div>
                          ) : (
                            <Select
                              value={c.productId}
                              onChange={(e) => {
                                const val = e.target.value;
                                const nextProd = products.find((p) => p.id === val);
                                const nextUnit = nextProd?.units?.find((u) => u.status !== 'SUPERSEDED');
                                setConsumables((prev) =>
                                  prev.map((row) =>
                                    row.key === c.key
                                      ? { ...row, productId: val, unitId: nextUnit?.id ?? '' }
                                      : row,
                                  ),
                                );
                              }}
                              options={productOptions}
                              size="xs"
                              placeholder="Select product…"
                            />
                          )}
                        </td>
                        <td className="p-1.5">
                          <Badge variant={c.source === 'AUTO_FORMULA' ? 'primary' : 'neutral'} size="sm">
                            {c.calcMode.replaceAll('_', ' ').toLowerCase()}
                          </Badge>
                        </td>
                        <td className="p-1.5 text-right font-mono text-slate-600">{c.plannedQty}</td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={c.actualQty}
                            onChange={(e) =>
                              setConsumables((prev) =>
                                prev.map((row) =>
                                  row.key === c.key
                                    ? { ...row, actualQty: e.target.value, actualDirty: true }
                                    : row,
                                ),
                              )
                            }
                            className={`w-full h-8 px-2 rounded-md border text-xs font-mono text-right focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                              isShort
                                ? 'border-rose-400 bg-rose-50 text-rose-800'
                                : isVariance
                                  ? 'border-amber-300 bg-amber-50/60 text-slate-900'
                                  : 'border-slate-200 bg-white text-slate-900'
                            }`}
                          />
                        </td>
                        <td className="p-1.5">
                          {c.ruleId ? (
                            <span className="px-1.5 text-slate-700">
                              {unitOptions.find((u) => u.value === c.unitId)?.label ?? '-'}
                            </span>
                          ) : (
                            <Select
                              value={c.unitId}
                              onChange={(e) => {
                                const val = e.target.value;
                                setConsumables((prev) =>
                                  prev.map((row) => (row.key === c.key ? { ...row, unitId: val } : row)),
                                );
                              }}
                              options={unitOptions}
                              size="xs"
                              placeholder="Unit…"
                            />
                          )}
                        </td>
                        <td className={`p-1.5 text-right font-mono ${isShort ? 'text-rose-600 font-semibold' : 'text-slate-600'}`}>
                          {avail}
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={c.varianceReason}
                            onChange={(e) =>
                              setConsumables((prev) =>
                                prev.map((row) =>
                                  row.key === c.key ? { ...row, varianceReason: e.target.value } : row,
                                ),
                              )
                            }
                            placeholder={isVariance ? 'Reason for difference…' : 'Optional'}
                            className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                          />
                        </td>
                        <td className="p-1.5 text-center">
                          {!c.ruleId && (
                            <button
                              type="button"
                              onClick={() => setConsumables((prev) => prev.filter((r) => r.key !== c.key))}
                              className="text-slate-400 hover:text-rose-600 p-1"
                              aria-label="Remove consumable row"
                            >
                              ×
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
        </div>
        )}

        {/* Section 4: Validation Sticker, Signatures & Remarks (shown when Edit details is expanded) */}
        {showDetails && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80">
          {cfg.validationCode && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Validation Sticker / Lot Code</label>
                <input
                  type="text"
                  value={validationCode}
                  onChange={(e) => setValidationCode(e.target.value)}
                  placeholder="e.g. HB SL-01 117"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Indicator Status</label>
                <Select
                  value={validationStatus}
                  onChange={(e) => setValidationStatus(e.target.value)}
                  size="sm"
                  options={[
                    { value: 'PASS', label: 'Pass' },
                    { value: 'FAIL', label: 'Fail' },
                    { value: 'PENDING', label: 'Pending Check' },
                  ]}
                />
              </div>
            </>
          )}

          {cfg.validationPhoto && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Indicator Sticker Photo (Optional)
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                className="w-full text-[11px] text-slate-600 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border-0 file:text-[11px] file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
              />
              {(photoFile || existingLog?.validationAttachment) && (
                <p className="text-[10px] text-slate-500 mt-1 truncate">
                  {photoFile ? photoFile.name : existingLog?.validationAttachment?.originalName}
                </p>
              )}
            </div>
          )}

          {cfg.signatures && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Technician / Staff</label>
                <Select
                  value={staffMemberId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStaffMemberId(val);
                    const member = staffMembers.find((s) => s.id === val);
                    if (member) setTechnicianName(member.fullName);
                  }}
                  options={staffOptions}
                  size="sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tech Sign / Name</label>
                <input
                  type="text"
                  value={technicianName}
                  onChange={(e) => setTechnicianName(e.target.value)}
                  placeholder="e.g. Shubham, Devendra"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ward / Dept Staff Name</label>
                <input
                  type="text"
                  value={deptStaffName}
                  onChange={(e) => setDeptStaffName(e.target.value)}
                  placeholder="Handover signature name"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            </>
          )}

          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Remarks</label>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={2}
              placeholder="Optional notes, sheet counts, observations…"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
        </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-slate-200">
        <Button variant="ghost" size="md" onClick={onClose} disabled={saveMutation.isPending}>
          Cancel
        </Button>
        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            size="md"
            onClick={() => saveMutation.mutate(false)}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending ? 'Saving…' : 'Save Draft'}
          </Button>
          <Button
            variant="primary"
            size="lg"
            onClick={() => saveMutation.mutate(true)}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending
              ? 'Submitting…'
              : approvalRequired
                ? 'Submit for Approval'
                : 'Submit & Deduct Stock'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
