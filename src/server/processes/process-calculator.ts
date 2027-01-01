import {
  Prisma,
  ProcessConsumableCalcMode,
  ProcessConsumableSource,
} from '@prisma/client';
import { normalizeItemType } from './process-templates';

export interface CalculableConsumableRule {
  id: string;
  productId: string;
  unitId: string;
  calcMode: ProcessConsumableCalcMode;
  matchItemType?: string | null;
  quantityPerUnit: Prisma.Decimal | string | number;
  perQuantity?: Prisma.Decimal | string | number | null;
  label?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface CalculableLogItem {
  itemType: string;
  quantity: Prisma.Decimal | string | number;
  departmentId?: string | null;
}

export interface CalculatedConsumableLine {
  ruleId: string;
  productId: string;
  unitId: string;
  label: string | null;
  calcMode: ProcessConsumableCalcMode;
  matchItemType: string | null;
  plannedQty: Prisma.Decimal;
  source: ProcessConsumableSource;
  sortOrder: number;
}

function toDecimal(value: Prisma.Decimal | string | number | null | undefined): Prisma.Decimal {
  if (value instanceof Prisma.Decimal) return value;
  if (value === null || value === undefined || value === '') return new Prisma.Decimal(0);
  const dec = new Prisma.Decimal(value);
  return dec.isFinite() ? dec : new Prisma.Decimal(0);
}

/**
 * Pure, deterministic Decimal-only calculator that computes planned consumable usage
 * from a ProcessDefinition's active rules and a log's item lines.
 */
export function calculatePlannedConsumables(
  rules: CalculableConsumableRule[],
  items: CalculableLogItem[],
): CalculatedConsumableLine[] {
  const activeRules = rules
    .filter((r) => r.isActive !== false)
    .slice()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  let totalItemsQty = new Prisma.Decimal(0);
  const qtyByItemType = new Map<string, Prisma.Decimal>();

  for (const item of items) {
    const qty = toDecimal(item.quantity);
    if (qty.lte(0)) continue;
    totalItemsQty = totalItemsQty.add(qty);
    const key = normalizeItemType(item.itemType);
    if (key) {
      qtyByItemType.set(key, (qtyByItemType.get(key) ?? new Prisma.Decimal(0)).add(qty));
    }
  }

  return activeRules.map((rule, index) => {
    const multiplier = toDecimal(rule.quantityPerUnit);
    const rawPerQty = toDecimal(rule.perQuantity ?? 1);
    const perQty = rawPerQty.gt(0) ? rawPerQty : new Prisma.Decimal(1);
    let plannedQty = new Prisma.Decimal(0);
    let source: ProcessConsumableSource = ProcessConsumableSource.AUTO_FORMULA;

    switch (rule.calcMode) {
      case ProcessConsumableCalcMode.PER_CYCLE:
        plannedQty = multiplier;
        break;
      case ProcessConsumableCalcMode.PER_ITEM_TOTAL:
        plannedQty = totalItemsQty.mul(multiplier).div(perQty);
        break;
      case ProcessConsumableCalcMode.PER_ITEM_MATCH: {
        const matchKey = normalizeItemType(rule.matchItemType);
        const matchedQty = matchKey ? (qtyByItemType.get(matchKey) ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0);
        plannedQty = matchedQty.mul(multiplier).div(perQty);
        break;
      }
      case ProcessConsumableCalcMode.MANUAL:
        plannedQty = multiplier;
        source = ProcessConsumableSource.MANUAL;
        break;
    }

    return {
      ruleId: rule.id,
      productId: rule.productId,
      unitId: rule.unitId,
      label: rule.label ?? null,
      calcMode: rule.calcMode,
      matchItemType: rule.matchItemType ?? null,
      plannedQty: plannedQty.toDecimalPlaces(4),
      source,
      sortOrder: rule.sortOrder ?? index,
    };
  });
}

export interface MonthlyRollupInputLog {
  id: string;
  logDate: Date | string;
  cycleOrLoadNo?: string | null;
  cartridgeNo?: string | null;
  processDefinition: {
    id: string;
    name: string;
    code: string;
  };
  technicianName?: string | null;
  validationStatus?: string | null;
  items: Array<{
    departmentId?: string | null;
    department?: { id: string; name: string } | null;
    itemType: string;
    quantity: Prisma.Decimal | string | number;
    issuedQuantity?: Prisma.Decimal | string | number | null;
  }>;
  consumables: Array<{
    productId: string;
    product?: { id: string; name: string } | null;
    unitNameSnapshot: string;
    conversionToBaseSnapshot: Prisma.Decimal | string | number;
    plannedQty: Prisma.Decimal | string | number;
    actualQty: Prisma.Decimal | string | number;
    baseQuantity: Prisma.Decimal | string | number;
    varianceReason?: string | null;
    source: string;
  }>;
}

export interface MonthlyConsumablesRollup {
  month: string;
  daysInMonth: number;
  totalCycles: number;
  totalItemsProcessed: string;
  totalVarianceLines: number;
  summaryByConsumable: Array<{
    processId: string;
    processName: string;
    processCode: string;
    productId: string;
    productName: string;
    unitName: string;
    plannedQty: string;
    actualQty: string;
    varianceQty: string;
    baseQuantity: string;
    cycleCount: number;
  }>;
  dailyMatrix: Array<{
    productId: string;
    productName: string;
    processName: string;
    unitName: string;
    days: Record<string, string>;
    total: string;
  }>;
  departmentTotals: Array<{
    processName: string;
    departmentName: string;
    cycleCount: number;
    totalItemsQty: string;
    totalIssuedQty: string;
    itemBreakdown: Record<string, string>;
  }>;
  rawEntries: Array<{
    logDate: string;
    processName: string;
    cycleOrLoadNo: string;
    cartridgeNo: string;
    departments: string;
    itemsSummary: string;
    consumableName: string;
    unitName: string;
    plannedQty: string;
    actualQty: string;
    varianceReason: string;
    technicianName: string;
    validationStatus: string;
  }>;
}

function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function formatDecimal(dec: Prisma.Decimal): string {
  return dec.toDecimalPlaces(4).toString();
}

export function buildMonthlyConsumablesRollup(
  logs: MonthlyRollupInputLog[],
  monthKey: string,
): MonthlyConsumablesRollup {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthStr);
  const daysInMonth =
    Number.isInteger(year) && Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12
      ? getDaysInMonth(year, monthNum - 1)
      : 31;

  let totalItemsProcessed = new Prisma.Decimal(0);
  let totalVarianceLines = 0;

  const summaryMap = new Map<
    string,
    {
      processId: string;
      processName: string;
      processCode: string;
      productId: string;
      productName: string;
      unitName: string;
      plannedQty: Prisma.Decimal;
      actualQty: Prisma.Decimal;
      baseQuantity: Prisma.Decimal;
      cycleIds: Set<string>;
    }
  >();

  const matrixMap = new Map<
    string,
    {
      productId: string;
      productName: string;
      processName: string;
      unitName: string;
      days: Map<number, Prisma.Decimal>;
      total: Prisma.Decimal;
    }
  >();

  const deptMap = new Map<
    string,
    {
      processName: string;
      departmentName: string;
      cycleIds: Set<string>;
      totalItemsQty: Prisma.Decimal;
      totalIssuedQty: Prisma.Decimal;
      itemBreakdown: Map<string, Prisma.Decimal>;
    }
  >();

  const rawEntries: MonthlyConsumablesRollup['rawEntries'] = [];

  for (const log of logs) {
    const dateObj = log.logDate instanceof Date ? log.logDate : new Date(log.logDate);
    const isoDate = dateObj.toISOString().slice(0, 10);
    const dayOfMonth = dateObj.getUTCDate();

    const deptNames = Array.from(
      new Set(log.items.map((item) => item.department?.name || 'General / CSSD')),
    ).join(', ');

    const itemsSummary = log.items
      .map((item) => `${item.itemType} (${toDecimal(item.quantity).toString()})`)
      .join('; ');

    for (const item of log.items) {
      const qty = toDecimal(item.quantity);
      const issuedQty = toDecimal(item.issuedQuantity ?? 0);
      totalItemsProcessed = totalItemsProcessed.add(qty);

      const deptName = item.department?.name || 'General / CSSD';
      const deptKey = `${log.processDefinition.id}__${deptName}`;
      if (!deptMap.has(deptKey)) {
        deptMap.set(deptKey, {
          processName: log.processDefinition.name,
          departmentName: deptName,
          cycleIds: new Set(),
          totalItemsQty: new Prisma.Decimal(0),
          totalIssuedQty: new Prisma.Decimal(0),
          itemBreakdown: new Map(),
        });
      }
      const d = deptMap.get(deptKey)!;
      d.cycleIds.add(log.id);
      d.totalItemsQty = d.totalItemsQty.add(qty);
      d.totalIssuedQty = d.totalIssuedQty.add(issuedQty);
      d.itemBreakdown.set(
        item.itemType,
        (d.itemBreakdown.get(item.itemType) ?? new Prisma.Decimal(0)).add(qty),
      );
    }

    if (log.consumables.length === 0) {
      rawEntries.push({
        logDate: isoDate,
        processName: log.processDefinition.name,
        cycleOrLoadNo: log.cycleOrLoadNo ?? '',
        cartridgeNo: log.cartridgeNo ?? '',
        departments: deptNames,
        itemsSummary,
        consumableName: '-',
        unitName: '-',
        plannedQty: '0',
        actualQty: '0',
        varianceReason: '',
        technicianName: log.technicianName ?? '',
        validationStatus: log.validationStatus ?? '',
      });
    }

    for (const c of log.consumables) {
      const planned = toDecimal(c.plannedQty);
      const actual = toDecimal(c.actualQty);
      const base = toDecimal(c.baseQuantity);
      const productName = c.product?.name || c.productId;
      if (!actual.equals(planned)) {
        totalVarianceLines += 1;
      }

      const sKey = `${log.processDefinition.id}__${c.productId}__${c.unitNameSnapshot}`;
      if (!summaryMap.has(sKey)) {
        summaryMap.set(sKey, {
          processId: log.processDefinition.id,
          processName: log.processDefinition.name,
          processCode: log.processDefinition.code,
          productId: c.productId,
          productName,
          unitName: c.unitNameSnapshot,
          plannedQty: new Prisma.Decimal(0),
          actualQty: new Prisma.Decimal(0),
          baseQuantity: new Prisma.Decimal(0),
          cycleIds: new Set(),
        });
      }
      const s = summaryMap.get(sKey)!;
      s.plannedQty = s.plannedQty.add(planned);
      s.actualQty = s.actualQty.add(actual);
      s.baseQuantity = s.baseQuantity.add(base);
      s.cycleIds.add(log.id);

      const mKey = `${log.processDefinition.id}__${c.productId}__${c.unitNameSnapshot}`;
      if (!matrixMap.has(mKey)) {
        matrixMap.set(mKey, {
          productId: c.productId,
          productName,
          processName: log.processDefinition.name,
          unitName: c.unitNameSnapshot,
          days: new Map(),
          total: new Prisma.Decimal(0),
        });
      }
      const m = matrixMap.get(mKey)!;
      m.days.set(dayOfMonth, (m.days.get(dayOfMonth) ?? new Prisma.Decimal(0)).add(actual));
      m.total = m.total.add(actual);

      rawEntries.push({
        logDate: isoDate,
        processName: log.processDefinition.name,
        cycleOrLoadNo: log.cycleOrLoadNo ?? '',
        cartridgeNo: log.cartridgeNo ?? '',
        departments: deptNames,
        itemsSummary,
        consumableName: productName,
        unitName: c.unitNameSnapshot,
        plannedQty: formatDecimal(planned),
        actualQty: formatDecimal(actual),
        varianceReason: c.varianceReason ?? '',
        technicianName: log.technicianName ?? '',
        validationStatus: log.validationStatus ?? '',
      });
    }
  }

  return {
    month: monthKey,
    daysInMonth,
    totalCycles: logs.length,
    totalItemsProcessed: formatDecimal(totalItemsProcessed),
    totalVarianceLines,
    summaryByConsumable: Array.from(summaryMap.values())
      .sort((a, b) => a.processName.localeCompare(b.processName) || a.productName.localeCompare(b.productName))
      .map((s) => ({
        processId: s.processId,
        processName: s.processName,
        processCode: s.processCode,
        productId: s.productId,
        productName: s.productName,
        unitName: s.unitName,
        plannedQty: formatDecimal(s.plannedQty),
        actualQty: formatDecimal(s.actualQty),
        varianceQty: formatDecimal(s.actualQty.minus(s.plannedQty)),
        baseQuantity: formatDecimal(s.baseQuantity),
        cycleCount: s.cycleIds.size,
      })),
    dailyMatrix: Array.from(matrixMap.values())
      .sort((a, b) => a.processName.localeCompare(b.processName) || a.productName.localeCompare(b.productName))
      .map((m) => {
        const days: Record<string, string> = {};
        for (let day = 1; day <= daysInMonth; day += 1) {
          const val = m.days.get(day);
          if (val && !val.isZero()) {
            days[String(day)] = formatDecimal(val);
          }
        }
        return {
          productId: m.productId,
          productName: m.productName,
          processName: m.processName,
          unitName: m.unitName,
          days,
          total: formatDecimal(m.total),
        };
      }),
    departmentTotals: Array.from(deptMap.values())
      .sort((a, b) => a.processName.localeCompare(b.processName) || a.departmentName.localeCompare(b.departmentName))
      .map((d) => ({
        processName: d.processName,
        departmentName: d.departmentName,
        cycleCount: d.cycleIds.size,
        totalItemsQty: formatDecimal(d.totalItemsQty),
        totalIssuedQty: formatDecimal(d.totalIssuedQty),
        itemBreakdown: Object.fromEntries(
          Array.from(d.itemBreakdown.entries()).map(([k, v]) => [k, formatDecimal(v)]),
        ),
      })),
    rawEntries,
  };
}
