import { describe, expect, it } from 'vitest';
import { Prisma, ProcessConsumableCalcMode } from '@prisma/client';
import {
  buildMonthlyConsumablesRollup,
  calculatePlannedConsumables,
} from './process-calculator';

describe('process-calculator', () => {
  const rules = [
    {
      id: 'rule-bi',
      productId: 'prod-bi',
      unitId: 'unit-pc',
      calcMode: ProcessConsumableCalcMode.PER_CYCLE,
      quantityPerUnit: 1,
      label: 'BI Test',
      sortOrder: 0,
    },
    {
      id: 'rule-class5',
      productId: 'prod-c5',
      unitId: 'unit-strip',
      calcMode: ProcessConsumableCalcMode.PER_ITEM_TOTAL,
      quantityPerUnit: 1,
      label: 'Class-5 Strip',
      sortOrder: 1,
    },
    {
      id: 'rule-90x90',
      productId: 'prod-90',
      unitId: 'unit-sheet',
      calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
      matchItemType: 'Drum',
      quantityPerUnit: 1,
      label: '90x90 Sheet',
      sortOrder: 2,
    },
    {
      id: 'rule-75x75',
      productId: 'prod-75',
      unitId: 'unit-sheet',
      calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
      matchItemType: '  tray ',
      quantityPerUnit: 0.5,
      label: '75x75 Sheet',
      sortOrder: 3,
    },
    {
      id: 'rule-cartridge',
      productId: 'prod-cart',
      unitId: 'unit-pc',
      calcMode: ProcessConsumableCalcMode.MANUAL,
      quantityPerUnit: 0,
      label: 'Cartridge (manual when replaced)',
      sortOrder: 4,
    },
    {
      id: 'rule-inactive',
      productId: 'prod-old',
      unitId: 'unit-pc',
      calcMode: ProcessConsumableCalcMode.PER_CYCLE,
      quantityPerUnit: 99,
      isActive: false,
    },
  ];

  it('computes PER_CYCLE, PER_ITEM_TOTAL, case-insensitive PER_ITEM_MATCH, and MANUAL accurately with Decimal precision', () => {
    const result = calculatePlannedConsumables(rules, [
      { itemType: 'Drum', quantity: 11 },
      { itemType: 'drum', quantity: 2 },
      { itemType: 'Tray', quantity: 3 },
      { itemType: 'Instrument Set', quantity: 4 },
    ]);

    expect(result).toHaveLength(5);
    expect(result[0].plannedQty.toString()).toBe('1'); // PER_CYCLE
    expect(result[1].plannedQty.toString()).toBe('20'); // 11 + 2 + 3 + 4 = 20
    expect(result[2].plannedQty.toString()).toBe('13'); // 11 + 2 Drums
    expect(result[3].plannedQty.toString()).toBe('1.5'); // 3 * 0.5 Trays
    expect(result[4].plannedQty.toString()).toBe('0'); // MANUAL default
    expect(result[4].source).toBe('MANUAL');
  });

  it('handles empty item list safely while retaining PER_CYCLE defaults', () => {
    const result = calculatePlannedConsumables(rules, []);
    expect(result[0].plannedQty.toString()).toBe('1');
    expect(result[1].plannedQty.toString()).toBe('0');
    expect(result[2].plannedQty.toString()).toBe('0');
    expect(result[3].plannedQty.toString()).toBe('0');
  });

  it('aggregates monthly summary, daily matrix, department totals, and variances accurately', () => {
    const rollup = buildMonthlyConsumablesRollup(
      [
        {
          id: 'log-1',
          logDate: new Date('2026-12-17T00:00:00.000Z'),
          cycleOrLoadNo: '04',
          processDefinition: { id: 'p-steam', name: 'Steam Sterilization', code: 'STEAM' },
          technicianName: 'Shubham',
          validationStatus: 'PASS',
          items: [
            { departmentId: 'd1', department: { id: 'd1', name: 'G.S. OPD' }, itemType: 'Drum', quantity: new Prisma.Decimal(2) },
            { departmentId: 'd2', department: { id: 'd2', name: 'ENT OPD' }, itemType: 'Tray', quantity: new Prisma.Decimal(3) },
          ],
          consumables: [
            {
              productId: 'prod-90',
              product: { id: 'prod-90', name: '90x90 Sheet' },
              unitNameSnapshot: 'Sheet',
              conversionToBaseSnapshot: new Prisma.Decimal(1),
              plannedQty: new Prisma.Decimal(2),
              actualQty: new Prisma.Decimal(3),
              baseQuantity: new Prisma.Decimal(3),
              varianceReason: 'Torn sheet replaced',
              source: 'AUTO_FORMULA',
            },
          ],
        },
        {
          id: 'log-2',
          logDate: new Date('2026-12-18T00:00:00.000Z'),
          cycleOrLoadNo: '05',
          processDefinition: { id: 'p-steam', name: 'Steam Sterilization', code: 'STEAM' },
          items: [
            { departmentId: 'd1', department: { id: 'd1', name: 'G.S. OPD' }, itemType: 'Drum', quantity: new Prisma.Decimal(4) },
          ],
          consumables: [
            {
              productId: 'prod-90',
              product: { id: 'prod-90', name: '90x90 Sheet' },
              unitNameSnapshot: 'Sheet',
              conversionToBaseSnapshot: new Prisma.Decimal(1),
              plannedQty: new Prisma.Decimal(4),
              actualQty: new Prisma.Decimal(4),
              baseQuantity: new Prisma.Decimal(4),
              source: 'AUTO_FORMULA',
            },
          ],
        },
      ],
      '2026-12',
    );

    expect(rollup.month).toBe('2026-12');
    expect(rollup.daysInMonth).toBe(31);
    expect(rollup.totalCycles).toBe(2);
    expect(rollup.totalItemsProcessed).toBe('9');
    expect(rollup.totalVarianceLines).toBe(1);
    expect(rollup.summaryByConsumable[0]).toMatchObject({
      processName: 'Steam Sterilization',
      productName: '90x90 Sheet',
      plannedQty: '6',
      actualQty: '7',
      varianceQty: '1',
      cycleCount: 2,
    });
    expect(rollup.dailyMatrix[0].days['17']).toBe('3');
    expect(rollup.dailyMatrix[0].days['18']).toBe('4');
    expect(rollup.dailyMatrix[0].total).toBe('7');
    expect(rollup.departmentTotals.find((d) => d.departmentName === 'G.S. OPD')?.totalItemsQty).toBe('6');
  });

  it('computes X-per-Y ratio rules accurately (e.g. 4 pieces per 10 of Item B, 1 per 3 exact)', () => {
    const ratioRules = [
      {
        id: 'rule-b',
        productId: 'prod-raw',
        unitId: 'unit-pc',
        calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
        matchItemType: 'Item B',
        quantityPerUnit: 4,
        perQuantity: 10,
        label: '4 per 10 Item B',
        sortOrder: 0,
      },
      {
        id: 'rule-total',
        productId: 'prod-total',
        unitId: 'unit-pc',
        calcMode: ProcessConsumableCalcMode.PER_ITEM_TOTAL,
        quantityPerUnit: 2,
        perQuantity: 5,
        label: '2 per 5 total',
        sortOrder: 1,
      },
      {
        id: 'rule-third',
        productId: 'prod-third',
        unitId: 'unit-pc',
        calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
        matchItemType: 'Drum',
        quantityPerUnit: 1,
        perQuantity: 3,
        label: '1 per 3 Drum',
        sortOrder: 2,
      },
    ];

    const res = calculatePlannedConsumables(ratioRules, [
      { itemType: 'Item B', quantity: 10 },
      { itemType: 'Other', quantity: 2 },
      { itemType: 'Drum', quantity: 3 },
    ]);

    expect(res[0].plannedQty.toString()).toBe('4'); // 10 * 4 / 10 = 4
    expect(res[1].plannedQty.toString()).toBe('6'); // (10 + 2 + 3) * 2 / 5 = 6
    expect(res[2].plannedQty.toString()).toBe('1'); // 3 * 1 / 3 = 1 (no 0.9999 drift)

    const fractionalRes = calculatePlannedConsumables(ratioRules, [
      { itemType: 'Item B', quantity: 25 },
      { itemType: 'Drum', quantity: 1 },
    ]);
    expect(fractionalRes[0].plannedQty.toString()).toBe('10'); // 25 * 4 / 10 = 10
    expect(fractionalRes[2].plannedQty.toString()).toBe('0.3333');
  });
});
