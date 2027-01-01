import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CatalogScope,
  Prisma,
  ProcessConsumableCalcMode,
  ProcessLogStatus,
  ProductStatus,
  UserRole,
} from '@prisma/client';
import { ProcessesService } from './processes.service';

const projectAdmin = { id: 'u-proj-1', username: 'proj1', role: UserRole.PROJECT_ADMIN, projectId: 'proj-1' } as any;
const otherProjectAdmin = { id: 'u-proj-2', username: 'proj2', role: UserRole.PROJECT_ADMIN, projectId: 'proj-2' } as any;
const storeAdmin = { id: 'u-store-1', username: 'store1', role: UserRole.STORE_ADMIN, warehouseId: 'wh-1' } as any;
const superAdmin = { id: 'u-super', username: 'super', role: UserRole.SUPER_ADMIN } as any;

function makeMocks(overrides?: { approvalRequired?: boolean }) {
  const tx: any = {
    processDefinition: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    processConsumableRule: {
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    processLog: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    processLogItem: { deleteMany: vi.fn() },
    processLogConsumable: { deleteMany: vi.fn() },
    department: { findMany: vi.fn().mockResolvedValue([{ id: 'dept-1' }]) },
    product: { findUnique: vi.fn() },
    projectStaffMember: { findUnique: vi.fn() },
    stockLocation: { findUnique: vi.fn().mockResolvedValue({ id: 'loc-proj-1' }) },
    auditEvent: { create: vi.fn() },
  };

  const prisma: any = {
    user: {
      findUnique: vi.fn(({ where }) => {
        if (where.id === 'u-proj-1') return Promise.resolve({ projectId: 'proj-1' });
        if (where.id === 'u-proj-2') return Promise.resolve({ projectId: 'proj-2' });
        return Promise.resolve({ projectId: null });
      }),
    },
    processDefinition: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
    },
    processLog: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      delete: vi.fn(),
    },
    auditEvent: { create: vi.fn() },
    attachment: { create: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn((cb: any) => cb(tx)),
  };

  const ledgerService: any = {
    postTransaction: vi.fn().mockResolvedValue({ id: 'tx-posted-1' }),
    reverseTransaction: vi.fn().mockResolvedValue({ id: 'tx-rev-1' }),
  };

  const reservationsService: any = {
    reserveProcessLogConsumables: vi.fn().mockResolvedValue(undefined),
    consumeReservationsForProcessLog: vi.fn().mockResolvedValue(undefined),
    releaseReservationsForProcessLog: vi.fn().mockResolvedValue(undefined),
  };

  const notificationsService: any = {
    getSettings: vi.fn().mockResolvedValue({
      approvalRequirements: {
        processLog: overrides?.approvalRequired ?? true,
      },
    }),
    notifySuperAdmins: vi.fn().mockResolvedValue(undefined),
    notifyProjectAdmins: vi.fn().mockResolvedValue(undefined),
    checkLowStockForProduct: vi.fn().mockResolvedValue(undefined),
  };

  const storageService: any = {
    uploadFile: vi.fn().mockResolvedValue({ storageKey: 'k', checksum: 'abc' }),
    getFile: vi.fn().mockResolvedValue(Buffer.from('img')),
  };

  const service = new ProcessesService(
    prisma,
    ledgerService,
    reservationsService,
    notificationsService,
    storageService,
  );

  return { service, prisma, tx, ledgerService, reservationsService, notificationsService, storageService };
}

describe('ProcessesService', () => {
  it('blocks STORE_ADMIN from accessing process definitions or logs', async () => {
    const { service } = makeMocks();
    await expect(service.listDefinitions(undefined, false, storeAdmin)).rejects.toThrow(ForbiddenException);
    await expect(service.listLogs({}, storeAdmin)).rejects.toThrow(ForbiddenException);
  });

  it('blocks cross-project access by PROJECT_ADMIN', async () => {
    const { service, prisma } = makeMocks();
    prisma.processLog.findUnique.mockResolvedValue({
      id: 'log-1',
      projectId: 'proj-1',
      status: ProcessLogStatus.DRAFT,
    });

    await expect(service.getLogById('log-1', otherProjectAdmin)).rejects.toThrow(ForbiddenException);
  });

  it('creates draft with server-calculated plannedQty and preserves actualQty override without altering stock', async () => {
    const { service, tx, ledgerService, reservationsService } = makeMocks();

    tx.processDefinition.findUnique.mockResolvedValue({
      id: 'def-1',
      projectId: 'proj-1',
      isActive: true,
      tracksInventory: true,
      rules: [
        {
          id: 'rule-1',
          productId: 'prod-90',
          unitId: 'unit-sheet',
          calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
          matchItemType: 'Drum',
          quantityPerUnit: new Prisma.Decimal(1),
          label: '90x90 Sheet',
          sortOrder: 0,
          isActive: true,
        },
      ],
    });
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-90',
      name: '90x90 Wrapping Sheet',
      status: ProductStatus.APPROVED,
      ownerScope: CatalogScope.COMPANY,
      projectId: null,
      quantityPrecision: 0,
      units: [{ id: 'unit-sheet', unitName: 'Sheet', conversionToBase: new Prisma.Decimal(1), status: 'ACTIVE' }],
    });
    tx.processLog.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'log-new', ...data }));

    const created: any = await service.createLogDraft(
      {
        processDefinitionId: 'def-1',
        logDate: '2026-12-24',
        cycleOrLoadNo: '06',
        items: [{ departmentId: 'dept-1', itemType: 'Drum', quantity: 5 }],
        consumables: [
          {
            ruleId: 'rule-1',
            productId: 'prod-90',
            unitId: 'unit-sheet',
            actualQty: 6,
            varianceReason: 'Extra double-wrap',
          },
        ],
      },
      projectAdmin,
    );

    expect(created.status).toBe(ProcessLogStatus.DRAFT);
    expect(created.consumables.create[0].plannedQty.toString()).toBe('5');
    expect(created.consumables.create[0].actualQty.toString()).toBe('6');
    expect(created.consumables.create[0].varianceReason).toBe('Extra double-wrap');
    expect(ledgerService.postTransaction).not.toHaveBeenCalled();
    expect(reservationsService.reserveProcessLogConsumables).not.toHaveBeenCalled();
  });

  it('rejects fractional base quantity on integer-only consumable product', async () => {
    const { service, tx } = makeMocks();
    tx.processDefinition.findUnique.mockResolvedValue({
      id: 'def-1',
      projectId: 'proj-1',
      isActive: true,
      tracksInventory: true,
      rules: [],
    });
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-strip',
      name: 'Class 5 Indicator',
      status: ProductStatus.APPROVED,
      ownerScope: CatalogScope.COMPANY,
      projectId: null,
      quantityPrecision: 0,
      units: [{ id: 'unit-pc', unitName: 'Piece', conversionToBase: new Prisma.Decimal(1), status: 'ACTIVE' }],
    });

    await expect(
      service.createLogDraft(
        {
          processDefinitionId: 'def-1',
          logDate: '2026-12-24',
          items: [{ itemType: 'Tray', quantity: 1 }],
          consumables: [{ productId: 'prod-strip', unitId: 'unit-pc', actualQty: 1.5 }],
        },
        projectAdmin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('routes submission to PENDING_APPROVAL when approval policy is ON (default) and reserves stock', async () => {
    const { service, prisma, tx, ledgerService, reservationsService, notificationsService } = makeMocks({
      approvalRequired: true,
    });
    const draftLog = {
      id: 'log-1',
      projectId: 'proj-1',
      status: ProcessLogStatus.DRAFT,
      cycleOrLoadNo: '117',
      processDefinition: { id: 'def-1', name: 'Plasma Sterilization', tracksInventory: true },
      consumables: [
        { id: 'c-1', productId: 'prod-1', actualQty: new Prisma.Decimal(2), baseQuantity: new Prisma.Decimal(2), unitNameSnapshot: 'Piece' },
      ],
    };
    prisma.processLog.findUnique.mockResolvedValue(draftLog);
    tx.processLog.findUnique.mockResolvedValue(draftLog);
    tx.processLog.update.mockImplementation(({ data }: any) => Promise.resolve({ ...draftLog, ...data }));

    const submitted = await service.submitLog('log-1', projectAdmin);

    expect(submitted.status).toBe(ProcessLogStatus.PENDING_APPROVAL);
    expect(reservationsService.reserveProcessLogConsumables).toHaveBeenCalledTimes(1);
    expect(ledgerService.postTransaction).not.toHaveBeenCalled();
    expect(notificationsService.notifySuperAdmins).toHaveBeenCalledTimes(1);
  });

  it('atomically posts STOCK_OUT ledger transaction with idempotency key when approval policy is OFF', async () => {
    const { service, prisma, tx, ledgerService, reservationsService, notificationsService } = makeMocks({
      approvalRequired: false,
    });
    const draftLog = {
      id: 'log-2',
      projectId: 'proj-1',
      status: ProcessLogStatus.DRAFT,
      cycleOrLoadNo: '118',
      processDefinition: { id: 'def-1', name: 'Plasma Sterilization', tracksInventory: true },
      consumables: [
        { id: 'c-1', productId: 'prod-1', actualQty: new Prisma.Decimal(3), baseQuantity: new Prisma.Decimal(3), unitNameSnapshot: 'Sheet' },
      ],
    };
    prisma.processLog.findUnique.mockResolvedValue(draftLog);
    tx.processLog.findUnique.mockResolvedValue(draftLog);
    tx.processLog.update.mockImplementation(({ data }: any) => Promise.resolve({ ...draftLog, ...data }));

    const posted = await service.submitLog('log-2', projectAdmin);

    expect(posted.status).toBe(ProcessLogStatus.POSTED);
    expect(reservationsService.reserveProcessLogConsumables).toHaveBeenCalledTimes(1);
    expect(reservationsService.consumeReservationsForProcessLog).toHaveBeenCalledWith(tx, 'log-2');
    expect(ledgerService.postTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionType: 'STOCK_OUT',
        sourceRefType: 'PROCESS_LOG',
        sourceRefId: 'log-2',
        idempotencyKey: 'process-log:log-2',
      }),
      'u-proj-1',
      tx,
    );
    expect(notificationsService.checkLowStockForProduct).toHaveBeenCalledWith('prod-1', 'loc-proj-1');
  });

  it('allows idempotent double-approve without double-posting ledger entries', async () => {
    const { service, tx, ledgerService } = makeMocks();
    tx.processLog.findUnique.mockResolvedValue({
      id: 'log-3',
      projectId: 'proj-1',
      status: ProcessLogStatus.POSTED,
      postedLedgerTxId: 'tx-existing',
      processDefinition: { name: 'Steam Sterilization' },
      consumables: [],
    });

    const res = await service.approveLog('log-3', superAdmin);
    expect(res.postedLedgerTxId).toBe('tx-existing');
    expect(ledgerService.postTransaction).not.toHaveBeenCalled();
  });

  it('releases reservations on reject and reverses ledger on reverse', async () => {
    const { service, tx, reservationsService, ledgerService } = makeMocks();
    const pendingLog = {
      id: 'log-4',
      projectId: 'proj-1',
      status: ProcessLogStatus.PENDING_APPROVAL,
      processDefinition: { name: 'ETO Sterilization' },
      consumables: [],
    };
    tx.processLog.findUnique.mockResolvedValueOnce(pendingLog);
    tx.processLog.update.mockImplementationOnce(({ data }: any) => Promise.resolve({ ...pendingLog, ...data }));

    const rejected = await service.rejectLog('log-4', { reason: 'Wrong qty' }, superAdmin);
    expect(rejected.status).toBe(ProcessLogStatus.REJECTED);
    expect(reservationsService.releaseReservationsForProcessLog).toHaveBeenCalledWith(tx, 'log-4');

    const postedLog = {
      id: 'log-5',
      projectId: 'proj-1',
      status: ProcessLogStatus.POSTED,
      postedLedgerTxId: 'tx-orig',
      processDefinition: { name: 'ETO Sterilization' },
      consumables: [],
    };
    tx.processLog.findUnique.mockResolvedValueOnce(postedLog);
    tx.processLog.update.mockImplementationOnce(({ data }: any) => Promise.resolve({ ...postedLog, ...data }));

    const reversed = await service.reverseLog('log-5', { reason: 'Duplicate cycle' }, superAdmin);
    expect(reversed.status).toBe(ProcessLogStatus.CANCELLED);
    expect(reversed.reversalLedgerTxId).toBe('tx-rev-1');
    expect(ledgerService.reverseTransaction).toHaveBeenCalledWith('tx-orig', 'u-super', 'Process log reversal: Duplicate cycle', tx);
  });

  it('posts log-only Exchange Book entries without ledger transactions when approval is OFF', async () => {
    const { service, prisma, tx, ledgerService } = makeMocks({ approvalRequired: false });
    const exchangeLog = {
      id: 'log-ex',
      projectId: 'proj-1',
      status: ProcessLogStatus.DRAFT,
      processDefinition: { name: 'Exchange Book', tracksInventory: false },
      consumables: [],
    };
    prisma.processLog.findUnique.mockResolvedValue(exchangeLog);
    tx.processLog.findUnique.mockResolvedValue(exchangeLog);
    tx.processLog.update.mockImplementation(({ data }: any) => Promise.resolve({ ...exchangeLog, ...data }));

    const posted = await service.submitLog('log-ex', projectAdmin);
    expect(posted.status).toBe(ProcessLogStatus.POSTED);
    expect(ledgerService.postTransaction).not.toHaveBeenCalled();
  });

  it('persists perQuantity in replaceRules and rejects non-positive perQuantity', async () => {
    const { service, prisma, tx } = makeMocks();
    const def = { id: 'def-1', projectId: 'proj-1', rules: [] };
    prisma.processDefinition.findUnique.mockResolvedValue(def);
    tx.processDefinition.findUnique.mockResolvedValue(def);
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-raw',
      name: 'Gauze Swab',
      scope: CatalogScope.COMPANY,
      projectId: null,
      status: ProductStatus.APPROVED,
      units: [{ id: 'unit-pc', status: 'ACTIVE', conversionToBase: new Prisma.Decimal(1) }],
    });

    await service.replaceRules(
      'def-1',
      {
        rules: [
          {
            productId: 'prod-raw',
            unitId: 'unit-pc',
            calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
            matchItemType: 'Item B',
            quantityPerUnit: 4,
            perQuantity: 10,
            label: '4 per 10 Item B',
          },
        ],
      },
      projectAdmin,
    );

    expect(tx.processConsumableRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          matchItemType: 'Item B',
          quantityPerUnit: new Prisma.Decimal(4),
          perQuantity: new Prisma.Decimal(10),
        }),
      }),
    );

    await expect(
      service.replaceRules(
        'def-1',
        {
          rules: [
            {
              productId: 'prod-raw',
              unitId: 'unit-pc',
              calcMode: ProcessConsumableCalcMode.PER_ITEM_MATCH,
              matchItemType: 'Item B',
              quantityPerUnit: 4,
              perQuantity: 0,
            },
          ],
        },
        projectAdmin,
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
