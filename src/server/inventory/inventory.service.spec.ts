import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LedgerService } from './ledger.service';
import { InventoryService } from './inventory.service';
import { calculateProjectedQuantities } from './inventory.types';
import {
  UserRole,
  LocationType,
  TransactionType,
  StockCondition,
  ProductStatus,
  ProductKind,
  CatalogScope,
  OrganizationStatus,
  Prisma,
} from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

describe('Inventory & Ledger Service (T-006: Immutable Ledger & Balance Projections)', () => {
  let ledgerService: LedgerService;
  let inventoryService: InventoryService;
  let mockPrisma: any;

  const mockProduct = {
    id: 'prod-1',
    name: 'Beaker 500ml',
    quantityPrecision: 0,
    units: [
      {
        id: 'unit-box',
        unitName: 'BOX',
        conversionToBase: new Prisma.Decimal(10),
        isBaseUnit: false,
      },
      {
        id: 'unit-ea',
        unitName: 'EACH',
        conversionToBase: new Prisma.Decimal(1),
        isBaseUnit: true,
      },
    ],
  };

  beforeEach(() => {
    mockPrisma = {
      $transaction: vi.fn(async (cb) => cb(mockPrisma)),
      ledgerTransaction: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn(),
      },
      inventoryBalance: {
        findFirst: vi.fn(),
        create: vi.fn(async (args) => ({
          id: 'bal-1',
          usableQty: new Prisma.Decimal(0),
          reservedQty: new Prisma.Decimal(0),
          version: 0,
          ...args?.data,
        })),
        update: vi.fn(),
        findMany: vi.fn(),
      },
      product: {
        findUnique: vi.fn(),
      },
      stockLocation: {
        findUnique: vi.fn(),
        create: vi.fn(),
        upsert: vi.fn(async (args) => ({
          id: 'loc-wh-1',
          locationType: 'WAREHOUSE',
          warehouseId: args?.where?.warehouseId || 'wh-1',
        })),
      },
      user: {
        findUnique: vi.fn(),
      },
      productUnit: {
        findFirst: vi.fn(async (args) => {
          if (args?.where?.unitName === 'BOX' || args?.where?.id === 'unit-box') {
            return {
              id: 'unit-box',
              unitName: 'BOX',
              conversionToBase: new Prisma.Decimal(10),
              isBaseUnit: false,
            };
          }
          return {
            id: 'unit-ea',
            unitName: 'EACH',
            conversionToBase: new Prisma.Decimal(1),
            isBaseUnit: true,
          };
        }),
      },
    };

    ledgerService = new LedgerService(mockPrisma as any);
    inventoryService = new InventoryService(mockPrisma as any);
  });

  describe('Invariant: Projected Quantities Calculation', () => {
    it('calculates physical = usable, and available = usable - reserved', () => {
      const balance = {
        usableQty: new Prisma.Decimal('100.5'),
        reservedQty: new Prisma.Decimal('20.5'),
      };

      const projected = calculateProjectedQuantities(balance);

      expect(projected.physicalQty.toString()).toBe('100.5');
      expect(projected.availableQty.toString()).toBe('80');
    });

    it('calculates available = 0 when usable == reserved', () => {
      const balance = {
        usableQty: new Prisma.Decimal('50'),
        reservedQty: new Prisma.Decimal('50'),
      };

      const projected = calculateProjectedQuantities(balance);
      expect(projected.availableQty.toString()).toBe('0');
      expect(projected.physicalQty.toString()).toBe('50');
    });
  });

  describe('LedgerService.postTransaction', () => {

    it('returns existing transaction if idempotencyKey has already been posted', async () => {
      const existingTx = {
        id: 'tx-existing',
        idempotencyKey: 'idem-123',
        transactionType: TransactionType.STOCK_IN,
      };
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(existingTx);

      const result = await (ledgerService as any).postTransaction({
        idempotencyKey: 'idem-123',
        transactionType: TransactionType.STOCK_IN,
        lines: [],
      }, 'admin-1');

      expect(result).toBe(existingTx);
      expect(mockPrisma.ledgerTransaction.create).not.toHaveBeenCalled();
    });

    it('successfully posts stock-in transaction with decimal base conversion and creates balance', async () => {
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.product.findUnique.mockResolvedValue(mockProduct);
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue(null);

      const createdBalance = {
        id: 'bal-1',
        usableQty: new Prisma.Decimal(0),
        reservedQty: new Prisma.Decimal(0),
        version: 0,
      };
      mockPrisma.inventoryBalance.create.mockResolvedValue(createdBalance);

      const createdTx = {
        id: 'tx-new',
        idempotencyKey: 'idem-456',
        transactionType: TransactionType.STOCK_IN,
        entries: [],
      };
      mockPrisma.ledgerTransaction.create.mockResolvedValue(createdTx);

      const result = await (ledgerService as any).postTransaction({
        idempotencyKey: 'idem-456',
        transactionType: TransactionType.STOCK_IN,
        lines: [
          {
            locationId: 'loc-1',
            productId: 'prod-1',
            condition: StockCondition.USABLE,
            quantity: 5,
            direction: 'IN',
            unitName: 'BOX',
          },
        ],
      }, 'admin-1');

      expect(result).toBe(createdTx);
      expect(mockPrisma.inventoryBalance.create).toHaveBeenCalled();
      expect(mockPrisma.inventoryBalance.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'bal-1' },
          data: expect.objectContaining({
            usableQty: new Prisma.Decimal(50),
          }),
        }),
      );
    });

    it('rejects deduction when usable stock minus reserved is insufficient (no negative usable stock)', async () => {
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.product.findUnique.mockResolvedValue(mockProduct);

      // Current balance: usable 10, reserved 8 -> available = 2
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        usableQty: new Prisma.Decimal(10),
        reservedQty: new Prisma.Decimal(8),
        version: 1,
      });

      // Attempt to deduct 5 EACH (available is only 2)
      await expect(
        (ledgerService as any).postTransaction({
          idempotencyKey: 'idem-789',
          transactionType: TransactionType.STOCK_OUT,
          lines: [
            {
              locationId: 'loc-1',
              productId: 'prod-1',
              condition: StockCondition.USABLE,
              quantity: 5,
              direction: 'OUT',
              unitName: 'EACH',
            },
          ],
        }, 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('posts damaged stock-out as a usable stock deduction with a damaged ledger flag', async () => {
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.product.findUnique.mockResolvedValue(mockProduct);
      mockPrisma.inventoryBalance.update = vi.fn();
      mockPrisma.ledgerTransaction.create.mockResolvedValue({ id: 'tx-damaged' });

      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        usableQty: new Prisma.Decimal(10),
        reservedQty: new Prisma.Decimal(0),
        version: 1,
      });

      await (ledgerService as any).postTransaction({
          idempotencyKey: 'idem-damaged',
          transactionType: TransactionType.STOCK_OUT,
          reason: 'Container cracked during handling',
          lines: [
            {
              locationId: 'loc-1',
              productId: 'prod-1',
              condition: StockCondition.DAMAGED,
              quantity: 2,
              direction: 'OUT',
              unitName: 'EACH',
            },
          ],
        }, 'admin-1');

      expect(mockPrisma.inventoryBalance.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ usableQty: new Prisma.Decimal(8) }),
      }));
      expect(mockPrisma.ledgerTransaction.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          reason: 'Container cracked during handling',
          entries: expect.objectContaining({
            create: expect.arrayContaining([expect.objectContaining({ condition: StockCondition.DAMAGED })]),
          }),
        }),
      }));
    });

    it('enforces whole-unit precision constraint on base quantity', async () => {
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.product.findUnique.mockResolvedValue(mockProduct);

      // Qty has decimal part for whole-unit product
      await expect(
        (ledgerService as any).postTransaction({
          idempotencyKey: 'idem-prec',
          transactionType: TransactionType.STOCK_IN,
          lines: [
            {
              locationId: 'loc-1',
              productId: 'prod-1',
              condition: StockCondition.USABLE,
              quantity: 1.5,
              direction: 'IN',
              unitName: 'EACH',
            },
          ],
        }, 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('LedgerService.reverseTransaction', () => {
    it('creates compensating entry linked to original transaction and prevents duplicate reversal', async () => {
      const originalTx = {
        id: 'orig-tx-1',
        entries: [
          {
            id: 'entry-1',
            locationId: 'loc-1',
            productId: 'prod-1',
            condition: StockCondition.USABLE,
            qtyDeltaBase: new Prisma.Decimal(20),
            originalQty: new Prisma.Decimal(20),
            unitNameSnapshot: 'EACH',
            conversionToBaseSnapshot: new Prisma.Decimal(1),
          },
        ],
      };

      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(originalTx);
      // Not yet reversed
      mockPrisma.ledgerTransaction.findFirst.mockResolvedValue(null);

      // Balance has enough usable stock (30 usable, 0 reserved -> 30 available)
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        usableQty: new Prisma.Decimal(30),
        reservedQty: new Prisma.Decimal(0),
        version: 1,
      });

      const reversalCreated = {
        id: 'rev-tx-1',
        transactionType: TransactionType.REVERSAL,
        reversalOfTxId: 'orig-tx-1',
      };
      mockPrisma.ledgerTransaction.create.mockResolvedValue(reversalCreated);

      const result = await ledgerService.reverseTransaction('orig-tx-1', 'admin-1', 'Incorrect count');
      expect(result).toBe(reversalCreated);

      // Verify balance was reduced by 20 (negated delta of +20)
      expect(mockPrisma.inventoryBalance.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'bal-1' },
          data: expect.objectContaining({
            usableQty: new Prisma.Decimal(10),
          }),
        }),
      );

      // Verify create recorded compensating entry
      expect(mockPrisma.ledgerTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            transactionType: TransactionType.REVERSAL,
            reversalOfTxId: 'orig-tx-1',
          }),
        }),
      );
    });

    it('rejects reversal if already reversed', async () => {
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue({ id: 'orig-tx-1', entries: [] });
      mockPrisma.ledgerTransaction.findFirst.mockResolvedValue({ id: 'existing-rev' });

      await expect(
        ledgerService.reverseTransaction('orig-tx-1', 'admin-1', 'Duplicate attempt'),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects historical correction if reason is empty', async () => {
      await expect(
        ledgerService.correctTransaction(
          'orig-tx-1',
          { reason: '', replacementLines: [] },
          'admin-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('atomically executes reversal and replacement for historical transaction correction', async () => {
      const originalTx = {
        id: 'orig-tx-1',
        entries: [
          {
            id: 'entry-1',
            locationId: 'loc-1',
            productId: 'prod-1',
            condition: StockCondition.USABLE,
            qtyDeltaBase: new Prisma.Decimal(20),
            originalQty: new Prisma.Decimal(20),
            unitNameSnapshot: 'EACH',
            conversionToBaseSnapshot: new Prisma.Decimal(1),
          },
        ],
      };
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(originalTx);
      mockPrisma.ledgerTransaction.findFirst.mockResolvedValue(null);

      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        usableQty: new Prisma.Decimal(30),
        reservedQty: new Prisma.Decimal(0),
        version: 1,
      });

      const reversalCreated = {
        id: 'rev-tx-1',
        transactionType: TransactionType.REVERSAL,
        reversalOfTxId: 'orig-tx-1',
      };
      const replacementCreated = {
        id: 'rep-tx-1',
        transactionType: TransactionType.ADJUSTMENT,
        sourceRefType: 'CORRECTION_REPLACEMENT',
        sourceRefId: 'orig-tx-1',
      };

      mockPrisma.ledgerTransaction.create
        .mockResolvedValueOnce(reversalCreated)
        .mockResolvedValueOnce(replacementCreated);

      mockPrisma.product.findUnique.mockResolvedValue(mockProduct);

      const result = await ledgerService.correctTransaction(
        'orig-tx-1',
        {
          reason: 'Count miscalculation by shift auditor',
          replacementLines: [
            {
              locationId: 'loc-1',
              productId: 'prod-1',
              condition: StockCondition.USABLE,
              quantity: 25,
              direction: 'IN',
              unitName: 'EACH',
            },
          ],
        },
        'admin-1',
      );

      expect(result.reversal).toBe(reversalCreated);
      expect(result.replacement).toBe(replacementCreated);
    });
  });

  describe('InventoryService.getBalances', () => {
    it('scopes query to assigned warehouse for STORE_ADMIN', async () => {
      const storeAdmin: any = { id: 'user-sm', role: UserRole.STORE_ADMIN };
      mockPrisma.user.findUnique.mockResolvedValue({ warehouseId: 'wh-1' });
      mockPrisma.stockLocation.findUnique.mockResolvedValue({ id: 'loc-wh-1' });

      mockPrisma.inventoryBalance.findMany.mockResolvedValue([
        {
          id: 'b-1',
          locationId: 'loc-wh-1',
          productId: 'prod-1',
          usableQty: new Prisma.Decimal(100),
          reservedQty: new Prisma.Decimal(10),
          updatedAt: new Date(),
        },
      ]);

      const balances = await inventoryService.getBalances(storeAdmin);
      expect(balances).toHaveLength(1);
      expect(balances[0].availableQty.toString()).toBe('90');
      expect(balances[0].physicalQty.toString()).toBe('100');
      expect(mockPrisma.inventoryBalance.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            locationId: 'loc-wh-1',

          },
        }),
      );
    });
  });
  describe('Inventory Transactions Date Filtering (backend-level)', () => {
    it('applies postedAt filter to where clause when startDate and endDate are provided', async () => {
      mockPrisma.ledgerTransaction.findMany.mockResolvedValue([]);

      const superAdminUser = { id: 'sa-1', username: 'superadmin', role: UserRole.SUPER_ADMIN, status: 'ACTIVE', sessionId: 'sess-sa' } as any;
      await inventoryService.getTransactions(superAdminUser, 50, {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
      });

      expect(mockPrisma.ledgerTransaction.findMany).toHaveBeenCalled();
      const callArgs = mockPrisma.ledgerTransaction.findMany.mock.calls[0][0];
      expect(callArgs.where.postedAt).toBeDefined();
      expect(callArgs.where.postedAt.gte).toEqual(new Date('2026-10-01T00:00:00.000Z'));
      expect(callArgs.where.postedAt.lte).toEqual(new Date('2026-10-31T23:59:59.999Z'));
    });
  });

  describe('Super Admin Direct Stock Setup & Inline Table Editing', () => {
    const superAdmin: any = {
      id: 'sa-1',
      username: 'superadmin',
      role: UserRole.SUPER_ADMIN,
      status: 'ACTIVE',
      sessionId: 'sess-sa',
    };
    const storeAdmin: any = {
      id: 'sm-1',
      username: 'storeadmin',
      role: UserRole.STORE_ADMIN,
      status: 'ACTIVE',
      warehouseId: 'wh-1',
    };
    const projectAdmin: any = {
      id: 'pa-1',
      username: 'projectadmin',
      role: UserRole.PROJECT_ADMIN,
      status: 'ACTIVE',
      projectId: 'proj-1',
    };

    let directService: InventoryService;
    let mockNotif: any;

    beforeEach(() => {
      mockPrisma.stockLocation.findMany = vi.fn();
      mockPrisma.product.findMany = vi.fn();
      mockPrisma.auditEvent = {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      };
      mockNotif = {
        checkLowStockForProduct: vi.fn().mockResolvedValue(undefined),
      };
      directService = new InventoryService(
        mockPrisma as any,
        ledgerService,
        mockNotif,
      );
    });

    it('denies getDirectStockGrid, applyDirectStockSet, and getDirectStockAuditHistory to non-Super Admin roles', async () => {
      await expect(directService.getDirectStockGrid(storeAdmin)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(directService.getDirectStockGrid(projectAdmin)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        directService.applyDirectStockSet(storeAdmin, {
          idempotencyKey: 'k-1',
          defaultReason: 'Initial setup',
          lines: [
            {
              locationId: 'loc-wh-1',
              productId: 'prod-1',
              targetUsableQty: 10,
            },
          ],
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        directService.applyDirectStockSet(projectAdmin, {
          idempotencyKey: 'k-2',
          defaultReason: 'Initial setup',
          lines: [
            {
              locationId: 'loc-proj-1',
              productId: 'prod-1',
              targetUsableQty: 10,
            },
          ],
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        directService.getDirectStockAuditHistory(storeAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns all eligible approved products including unstocked 0-qty rows in getDirectStockGrid', async () => {
      mockPrisma.stockLocation.findMany.mockResolvedValue([
        {
          id: 'loc-wh-1',
          locationType: LocationType.WAREHOUSE,
          warehouseId: 'wh-1',
          projectId: null,
          warehouse: { id: 'wh-1', name: 'Main Warehouse' },
          project: null,
        },
      ]);
      mockPrisma.product.findMany.mockResolvedValue([
        {
          id: 'prod-1',
          name: 'Beaker 500ml',
          kind: ProductKind.RAW_MATERIAL,
          ownerScope: CatalogScope.COMPANY,
          brand: 'LabCo',
          quantityPrecision: 0,
          allowFractional: false,
          minQuantity: new Prisma.Decimal(10),
          category: { id: 'cat-1', name: 'Glassware', parentId: null, parent: null },
          units: [
            {
              id: 'u-1',
              unitName: 'EACH',
              isBaseUnit: true,
              conversionToBase: new Prisma.Decimal(1),
            },
          ],
        },
        {
          id: 'prod-2',
          name: 'Pipette Tips',
          kind: ProductKind.RAW_MATERIAL,
          ownerScope: CatalogScope.COMPANY,
          brand: null,
          quantityPrecision: 0,
          allowFractional: false,
          minQuantity: new Prisma.Decimal(5),
          category: { id: 'cat-1', name: 'Glassware', parentId: null, parent: null },
          units: [
            {
              id: 'u-2',
              unitName: 'BOX',
              isBaseUnit: true,
              conversionToBase: new Prisma.Decimal(1),
            },
          ],
        },
      ]);
      mockPrisma.inventoryBalance.findMany.mockResolvedValue([
        {
          id: 'bal-1',
          locationId: 'loc-wh-1',
          productId: 'prod-1',
          usableQty: new Prisma.Decimal(25),
          reservedQty: new Prisma.Decimal(5),
          updatedAt: new Date('2026-10-01T00:00:00Z'),
        },
      ]);

      const grid = await directService.getDirectStockGrid(superAdmin);

      expect(grid.selectedLocation?.id).toBe('loc-wh-1');
      expect(grid.rows).toHaveLength(2);
      expect(grid.rows[0]).toMatchObject({
        productId: 'prod-1',
        usableQty: 25,
        reservedQty: 5,
        availableQty: 20,
        hasBalanceRow: true,
      });
      expect(grid.rows[1]).toMatchObject({
        productId: 'prod-2',
        usableQty: 0,
        reservedQty: 0,
        availableQty: 0,
        hasBalanceRow: false,
      });
    });

    it('posts initial stock (0 -> 50) as STOCK_IN / OPENING_STOCK and creates AuditEvent', async () => {
      mockPrisma.stockLocation.findUnique.mockResolvedValue({
        id: 'loc-wh-1',
        locationType: LocationType.WAREHOUSE,
        warehouseId: 'wh-1',
        projectId: null,
        warehouse: { id: 'wh-1', name: 'Main Warehouse', status: OrganizationStatus.ACTIVE },
        project: null,
      });
      mockPrisma.product.findUnique.mockResolvedValue({
        ...mockProduct,
        status: ProductStatus.APPROVED,
        ownerScope: CatalogScope.COMPANY,
        kind: ProductKind.RAW_MATERIAL,
        allowFractional: false,
        units: [
          {
            id: 'unit-box',
            unitName: 'BOX',
            conversionToBase: new Prisma.Decimal(10),
            isBaseUnit: false,
            status: 'ACTIVE',
          },
          {
            id: 'unit-ea',
            unitName: 'EACH',
            conversionToBase: new Prisma.Decimal(1),
            isBaseUnit: true,
            status: 'ACTIVE',
          },
        ],
      });
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue(null);
      mockPrisma.inventoryBalance.create.mockResolvedValue({
        id: 'bal-new',
        locationId: 'loc-wh-1',
        productId: 'prod-1',
        usableQty: new Prisma.Decimal(0),
        reservedQty: new Prisma.Decimal(0),
        version: 0,
      });
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.ledgerTransaction.create.mockResolvedValue({
        id: 'tx-open-1',
        transactionType: TransactionType.STOCK_IN,
        entries: [],
      });

      const res = await directService.applyDirectStockSet(superAdmin, {
        mode: 'INITIAL_SETUP',
        defaultReason: 'Initial stock onboarding',
        idempotencyKey: 'idem-open-1',
        lines: [
          {
            locationId: 'loc-wh-1',
            productId: 'prod-1',
            targetUsableQty: 5,
            unitName: 'BOX',
          },
        ],
      });

      expect(res.updatedCount).toBe(1);
      expect(mockPrisma.ledgerTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            transactionType: TransactionType.STOCK_IN,
            sourceRefType: 'OPENING_STOCK',
            reason: 'Initial stock onboarding',
          }),
        }),
      );
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorUserId: 'sa-1',
            action: 'OPENING_STOCK_POSTED',
            entityType: 'InventoryBalance',
            entityId: 'bal-new',
            reason: 'Initial stock onboarding',
            correlationId: 'idem-open-1',
            beforeJson: expect.objectContaining({ usableQty: '0' }),
            afterJson: expect.objectContaining({
              usableQty: '50',
              deltaBase: '50',
              enteredTargetQty: '5',
              enteredUnitName: 'BOX',
            }),
          }),
        }),
      );
      expect(mockNotif.checkLowStockForProduct).toHaveBeenCalledWith('prod-1', 'loc-wh-1');
    });

    it('posts direct stock reduction (100 -> 60) as ADJUSTMENT / DIRECT_STOCK_EDIT and audits before/after', async () => {
      mockPrisma.stockLocation.findUnique.mockResolvedValue({
        id: 'loc-wh-1',
        locationType: LocationType.WAREHOUSE,
        warehouseId: 'wh-1',
        projectId: null,
        warehouse: { id: 'wh-1', name: 'Main Warehouse', status: OrganizationStatus.ACTIVE },
        project: null,
      });
      mockPrisma.product.findUnique.mockResolvedValue({
        ...mockProduct,
        status: ProductStatus.APPROVED,
        ownerScope: CatalogScope.COMPANY,
        kind: ProductKind.RAW_MATERIAL,
        allowFractional: false,
        units: [
          {
            id: 'unit-ea',
            unitName: 'EACH',
            conversionToBase: new Prisma.Decimal(1),
            isBaseUnit: true,
            status: 'ACTIVE',
          },
        ],
      });
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        locationId: 'loc-wh-1',
        productId: 'prod-1',
        usableQty: new Prisma.Decimal(100),
        reservedQty: new Prisma.Decimal(20),
        version: 2,
      });
      mockPrisma.ledgerTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.ledgerTransaction.create.mockResolvedValue({
        id: 'tx-adj-1',
        transactionType: TransactionType.ADJUSTMENT,
        entries: [],
      });

      const res = await directService.applyDirectStockSet(superAdmin, {
        mode: 'DIRECT_EDIT',
        idempotencyKey: 'idem-edit-1',
        lines: [
          {
            locationId: 'loc-wh-1',
            productId: 'prod-1',
            targetUsableQty: 60,
            unitName: 'EACH',
            reason: 'Physical shelf recount correction',
          },
        ],
      });

      expect(res.updatedCount).toBe(1);
      expect(mockPrisma.ledgerTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            transactionType: TransactionType.ADJUSTMENT,
            sourceRefType: 'DIRECT_STOCK_EDIT',
            reason: 'Physical shelf recount correction',
          }),
        }),
      );
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'DIRECT_STOCK_EDITED',
            beforeJson: expect.objectContaining({ usableQty: '100', availableQty: '80' }),
            afterJson: expect.objectContaining({
              usableQty: '60',
              availableQty: '40',
              deltaBase: '-40',
            }),
          }),
        }),
      );
    });

    it('rejects setting usable stock below active reserved quantity', async () => {
      mockPrisma.stockLocation.findUnique.mockResolvedValue({
        id: 'loc-wh-1',
        locationType: LocationType.WAREHOUSE,
        warehouseId: 'wh-1',
        warehouse: { id: 'wh-1', name: 'Main Warehouse', status: OrganizationStatus.ACTIVE },
      });
      mockPrisma.product.findUnique.mockResolvedValue({
        ...mockProduct,
        status: ProductStatus.APPROVED,
        ownerScope: CatalogScope.COMPANY,
        kind: ProductKind.RAW_MATERIAL,
        allowFractional: false,
        units: [
          {
            id: 'unit-ea',
            unitName: 'EACH',
            conversionToBase: new Prisma.Decimal(1),
            isBaseUnit: true,
            status: 'ACTIVE',
          },
        ],
      });
      mockPrisma.inventoryBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        locationId: 'loc-wh-1',
        productId: 'prod-1',
        usableQty: new Prisma.Decimal(50),
        reservedQty: new Prisma.Decimal(30),
        version: 1,
      });

      await expect(
        directService.applyDirectStockSet(superAdmin, {
          idempotencyKey: 'idem-under-reserved',
          defaultReason: 'Direct edit',
          lines: [
            {
              locationId: 'loc-wh-1',
              productId: 'prod-1',
              targetUsableQty: 25,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects fractional target quantity for whole-unit products', async () => {
      mockPrisma.stockLocation.findUnique.mockResolvedValue({
        id: 'loc-wh-1',
        locationType: LocationType.WAREHOUSE,
        warehouseId: 'wh-1',
        warehouse: { id: 'wh-1', name: 'Main Warehouse', status: OrganizationStatus.ACTIVE },
      });
      mockPrisma.product.findUnique.mockResolvedValue({
        ...mockProduct,
        status: ProductStatus.APPROVED,
        ownerScope: CatalogScope.COMPANY,
        kind: ProductKind.RAW_MATERIAL,
        quantityPrecision: 0,
        allowFractional: false,
        units: [
          {
            id: 'unit-ea',
            unitName: 'EACH',
            conversionToBase: new Prisma.Decimal(1),
            isBaseUnit: true,
            status: 'ACTIVE',
          },
        ],
      });

      await expect(
        directService.applyDirectStockSet(superAdmin, {
          idempotencyKey: 'idem-frac',
          defaultReason: 'Direct edit',
          lines: [
            {
              locationId: 'loc-wh-1',
              productId: 'prod-1',
              targetUsableQty: 12.5,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('replays idempotently without duplicate ledger posting when correlationId matches', async () => {
      mockPrisma.auditEvent.findMany.mockResolvedValue([
        {
          id: 'audit-prev',
          action: 'OPENING_STOCK_POSTED',
          afterJson: { productId: 'prod-1', usableQty: '50' },
        },
      ]);

      const res = await directService.applyDirectStockSet(superAdmin, {
        idempotencyKey: 'idem-replay-1',
        defaultReason: 'Initial setup',
        lines: [
          {
            locationId: 'loc-wh-1',
            productId: 'prod-1',
            targetUsableQty: 50,
          },
        ],
      });

      expect(res.idempotentReplay).toBe(true);
      expect(res.updatedCount).toBe(1);
      expect(mockPrisma.ledgerTransaction.create).not.toHaveBeenCalled();
    });
  });
});