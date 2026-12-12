import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CategoriesService } from './categories.service';
import { ProductsService, computeDuplicateKey } from './products.service';
import { ApprovalDecision } from './dto/approve-product.dto';
import { UserRole, CatalogScope, ProductKind, ProductStatus } from '@prisma/client';
import {
  ForbiddenException,
  ConflictException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';

describe('Catalog Services (T-005: Categories, Products, Units & Duplicate Detection)', () => {
  let categoriesService: CategoriesService;
  let productsService: ProductsService;
  let mockPrisma: any;
  let mockNotificationsService: any;

  beforeEach(() => {
    mockPrisma = {
      $transaction: vi.fn().mockImplementation((cb) => cb(mockPrisma)),
      category: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
      product: {
        findUnique: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      productVersion: {
        updateMany: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
      inventoryBalance: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      reservation: {
        count: vi.fn().mockResolvedValue(0),
      },
      ledgerEntry: {
        count: vi.fn().mockResolvedValue(0),
      },
      stockRequestLine: {
        count: vi.fn().mockResolvedValue(0),
      },
      shipmentLine: {
        count: vi.fn().mockResolvedValue(0),
      },
      productionInput: {
        count: vi.fn().mockResolvedValue(0),
      },
      productionOutput: {
        count: vi.fn().mockResolvedValue(0),
      },
      departmentIssue: {
        count: vi.fn().mockResolvedValue(0),
      },
      departmentReturn: {
        count: vi.fn().mockResolvedValue(0),
      },
      stockLocation: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({}),
      },
    };
    mockNotificationsService = {
      notifySuperAdmins: vi.fn(),
      notifyProjectAdmins: vi.fn(),
    };

    categoriesService = new CategoriesService(mockPrisma as any);
    productsService = new ProductsService(mockPrisma as any, mockNotificationsService as any);
  });

  describe('CategoriesService', () => {
    it('blocks Store Admin from creating categories', async () => {
      const storeAdmin: any = { id: 'sa-1', role: UserRole.STORE_ADMIN };
      await expect(
        categoriesService.create({ name: 'Glassware' }, storeAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates company category for Super Admin', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findFirst.mockResolvedValue(null);
      mockPrisma.category.create.mockResolvedValue({
        id: 'cat-1',
        name: 'Chemicals',
        ownerScope: CatalogScope.COMPANY,
      });

      const res = await categoriesService.create({ name: 'Chemicals' }, superAdmin);

      expect(res.name).toBe('Chemicals');
      expect(mockPrisma.category.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerScope: CatalogScope.COMPANY,
            projectId: null,
          }),
        }),
      );
    });

    it('creates project category for Project Admin', async () => {
      const projectAdmin: any = { id: 'ca-1', role: UserRole.PROJECT_ADMIN };
      mockPrisma.user.findUnique.mockResolvedValue({ projectId: 'project-apex' });
      mockPrisma.category.findFirst.mockResolvedValue(null);
      mockPrisma.category.create.mockResolvedValue({
        id: 'cat-c1',
        name: 'Custom Reagents',
        ownerScope: CatalogScope.PROJECT,
        projectId: 'project-apex',
      });

      const res = await categoriesService.create({ name: 'Custom Reagents' }, projectAdmin);

      expect(res.name).toBe('Custom Reagents');
      expect(mockPrisma.category.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ownerScope: CatalogScope.PROJECT,
            projectId: 'project-apex',
          }),
        }),
      );
    });

    it('updates category name for Super Admin', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'cat-1',
        name: 'Chemicals',
        ownerScope: CatalogScope.COMPANY,
        parentId: null,
        children: [],
      });
      mockPrisma.category.findFirst.mockResolvedValue(null);
      mockPrisma.category.update.mockResolvedValue({
        id: 'cat-1',
        name: 'Fine Chemicals',
        ownerScope: CatalogScope.COMPANY,
        parentId: null,
      });

      const res = await categoriesService.update('cat-1', { name: 'Fine Chemicals' }, superAdmin);
      expect(res.name).toBe('Fine Chemicals');
      expect(mockPrisma.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cat-1' },
          data: expect.objectContaining({ name: 'Fine Chemicals' }),
        }),
      );
    });

    it('blocks Project Admin from editing company category', async () => {
      const projectAdmin: any = { id: 'ca-1', role: UserRole.PROJECT_ADMIN };
      mockPrisma.user.findUnique.mockResolvedValue({ projectId: 'project-apex' });
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'cat-1',
        name: 'Chemicals',
        ownerScope: CatalogScope.COMPANY,
        parentId: null,
        children: [],
      });

      await expect(
        categoriesService.update('cat-1', { name: 'New Name' }, projectAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('deletes empty category successfully', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'cat-empty',
        name: 'Unused Category',
        ownerScope: CatalogScope.COMPANY,
        products: [],
        children: [],
      });
      mockPrisma.category.delete.mockResolvedValue({ id: 'cat-empty' });

      const res = await categoriesService.delete('cat-empty', superAdmin);
      expect(res.success).toBe(true);
      expect(mockPrisma.category.delete).toHaveBeenCalledWith({ where: { id: 'cat-empty' } });
    });

    it('blocks deleting category when products are assigned', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'cat-used',
        name: 'Active Category',
        ownerScope: CatalogScope.COMPANY,
        products: [{ id: 'prod-1', name: 'Product 1' }],
        children: [],
      });

      await expect(
        categoriesService.delete('cat-used', superAdmin),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('ProductsService & Duplicate Detection', () => {
    const validProductDto = {
      kind: ProductKind.RAW_MATERIAL,
      name: 'Beaker 250ml',
      brand: 'Borosil',
      categoryId: 'cat-glass',
      quantityPrecision: 0,
      allowFractional: false,
      attributes: [
        { attributeName: 'Volume', value: '250', unit: 'ml' },
        { attributeName: 'Material', value: 'Borosilicate Glass' },
      ],
      units: [
        { unitName: 'Piece', isBaseUnit: true, conversionToBase: 1 },
        { unitName: 'Box of 10', isBaseUnit: false, conversionToBase: 10 },
      ],
    };

    it('limits Store Admin catalog results to approved company products', async () => {
      const storeAdmin: any = { id: 'store-list-user', role: UserRole.STORE_ADMIN, warehouseId: 'wh-test' };
      mockPrisma.product.findMany.mockResolvedValue([]);

      await productsService.findAll(storeAdmin);

      expect(mockPrisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          ownerScope: CatalogScope.COMPANY,
          status: ProductStatus.APPROVED,
        }),
      }));
    });

    it('blocks Store Admin from viewing project product', async () => {
      const storeAdmin: any = { id: 'store-list-user', role: UserRole.STORE_ADMIN, warehouseId: 'wh-test' };
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'p-proj',
        name: 'Project Product',
        kind: ProductKind.RAW_MATERIAL,
        ownerScope: CatalogScope.PROJECT,
      });

      await expect(productsService.findById('p-proj', storeAdmin)).rejects.toThrow(
        'Store Admins can only access company raw materials',
      );
    });

    it('blocks Store Admin from creating products', async () => {
      const storeAdmin: any = { id: 'sm-1', role: UserRole.STORE_ADMIN };
      await expect(productsService.create(validProductDto as any, storeAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects whole-unit product with nonzero decimal precision (REQ-011)', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      const invalidPrecisionDto = {
        ...validProductDto,
        allowFractional: false,
        quantityPrecision: 2, // invalid
      };

      await expect(
        productsService.create(invalidPrecisionDto as any, superAdmin),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects product without a base unit (REQ-010)', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      const noBaseUnitDto = {
        ...validProductDto,
        units: [{ unitName: 'Box of 10', isBaseUnit: false, conversionToBase: 10 }],
      };

      await expect(productsService.create(noBaseUnitDto as any, superAdmin)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('computes identical duplicate keys for normalized specifications (D-003)', () => {
      const key1 = computeDuplicateKey({
        ownerScope: CatalogScope.COMPANY,
        name: '  Beaker 250ml  ',
        categoryId: 'cat-1',
        brand: 'Pyrex',
        attributes: [
          { attributeName: 'Volume', value: '250ml' },
          { attributeName: 'Material', value: 'Glass' },
        ],
      });

      const key2 = computeDuplicateKey({
        ownerScope: CatalogScope.COMPANY,
        name: 'beaker 250ml',
        categoryId: 'cat-1',
        brand: 'PYREX',
        attributes: [
          // Order reversed
          { attributeName: 'Material', value: 'glass' },
          { attributeName: 'Volume', value: '250ml' },
        ],
      });

      expect(key1).toBe(key2);
    });

    it('blocks exact duplicate product creation with ConflictException', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findUnique.mockResolvedValue({ id: 'cat-glass', ownerScope: CatalogScope.COMPANY });
      mockPrisma.product.findUnique.mockResolvedValue({ id: 'existing-p-1' });

      await expect(
        productsService.create(validProductDto as any, superAdmin),
      ).rejects.toThrow(ConflictException);
    });

    it('creates project product in PENDING_APPROVAL status', async () => {
      const projectAdmin: any = { id: 'ca-1', role: UserRole.PROJECT_ADMIN };
      const projectProductDto = { ...validProductDto, kind: ProductKind.MANUFACTURED_PRODUCT };
      mockPrisma.category.findUnique.mockResolvedValue({ id: 'cat-glass', ownerScope: CatalogScope.PROJECT, projectId: 'project-1' });
      mockPrisma.user.findUnique.mockResolvedValue({ projectId: 'project-1' });
      mockPrisma.product.findUnique.mockResolvedValue(null);
      mockPrisma.product.create.mockResolvedValue({
        id: 'new-prod-1',
        name: 'Beaker 250ml',
        ownerScope: CatalogScope.PROJECT,
        projectId: 'project-1',
        status: ProductStatus.PENDING_APPROVAL,
      });

      const res = await productsService.create(projectProductDto as any, projectAdmin);

      expect(res.status).toBe(ProductStatus.PENDING_APPROVAL);
      expect(mockPrisma.product.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ProductStatus.PENDING_APPROVAL,
            ownerScope: CatalogScope.PROJECT,
          }),
        }),
      );
    });

    it('approves pending product when reviewed by Super Admin', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'p-1',
        status: ProductStatus.PENDING_APPROVAL,
      });
      mockPrisma.product.update.mockResolvedValue({
        id: 'p-1',
        status: ProductStatus.APPROVED,
        approvedById: 'su-1',
      });

      const res = await productsService.reviewProduct(
        'p-1',
        { decision: ApprovalDecision.APPROVE },
        superAdmin,
      );

      expect(res.status).toBe(ProductStatus.APPROVED);
      expect(mockPrisma.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'p-1' },
          data: expect.objectContaining({
            status: ProductStatus.APPROVED,
            approvedById: 'su-1',
          }),
        }),
      );
    });

    it('rejects pending product with reason', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'p-1',
        status: ProductStatus.PENDING_APPROVAL,
      });
      mockPrisma.product.update.mockResolvedValue({
        id: 'p-1',
        status: ProductStatus.REJECTED,
        rejectionReason: 'Substandard grade',
      });

      const res = await productsService.reviewProduct(
        'p-1',
        { decision: ApprovalDecision.REJECT, reason: 'Substandard grade' },
        superAdmin,
      );

      expect(res.status).toBe(ProductStatus.REJECTED);
      expect(mockPrisma.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'p-1' },
          data: expect.objectContaining({
            status: ProductStatus.REJECTED,
            rejectionReason: 'Substandard grade',
          }),
        }),
      );
    });
  
    it('creates categories in bulk for Super Admin', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findFirst.mockResolvedValue(null);
      mockPrisma.category.create.mockImplementation(({ data }: any) => ({
        id: 'cat-' + Math.random(),
        ...data,
      }));

      const res = await categoriesService.createBulk({
        items: [
          { name: 'Reagents' },
          { name: 'Acids', parentName: 'Reagents' },
        ],
      }, superAdmin);

      expect(res.totalCreated).toBeGreaterThanOrEqual(2);
      expect(mockPrisma.category.create).toHaveBeenCalled();
    });

    it('creates products in bulk with immediate approval for Super Admin', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findFirst.mockResolvedValue({ id: 'cat-reagents' });
      mockPrisma.product.findUnique.mockResolvedValue(null);
      mockPrisma.product.create.mockImplementation(({ data }: any) => ({
        id: 'prod-new',
        ...data,
      }));
      mockPrisma.productVersion.create = vi.fn().mockResolvedValue({ id: 'pv-1' });

      const res = await productsService.createBulk({
        items: [
          {
            name: 'Hydrochloric Acid 37%',
            categoryName: 'Reagents',
            subcategoryName: 'Acids',
            brand: 'Merck',
            unitName: 'BOTTLE',
            minQuantity: 10,
          },
        ],
      }, superAdmin);

      expect(res.totalCreated).toBe(1);
      expect(mockPrisma.product.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ProductStatus.APPROVED,
            name: 'Hydrochloric Acid 37%',
          }),
        }),
      );
    });

    it('creates products in bulk AND atomically posts opening stock when initialStock is provided', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      const mockLedger = { postTransaction: vi.fn().mockResolvedValue({}) };
      (productsService as any).ledgerService = mockLedger;

      mockPrisma.stockLocation.findMany.mockResolvedValue([
        { id: 'loc-wh-1', warehouseId: 'wh-1', warehouse: { name: 'Kursi Road Factory' }, project: null },
        { id: 'loc-wh-2', warehouseId: 'wh-2', warehouse: { name: 'Vikas Nagar Office' }, project: null },
      ]);
      mockPrisma.category.findFirst.mockResolvedValue({ id: 'cat-reagents' });
      mockPrisma.product.findUnique.mockResolvedValue(null);
      mockPrisma.product.create.mockImplementation(({ data }: any) => ({
        id: 'prod-new-1',
        ...data,
      }));
      mockPrisma.productVersion.create = vi.fn().mockResolvedValue({ id: 'pv-1' });

      const res = await productsService.createBulk({
        items: [
          {
            name: 'Hydrochloric Acid 37%',
            categoryName: 'Reagents',
            unitName: 'BOTTLE',
            facilityName: 'Kursi Road Factory',
            initialStockQuantity: 250,
          },
        ],
      }, superAdmin);

      expect(res.totalCreated).toBe(1);
      expect(res.totalStocked).toBe(1);
      expect(res.totalUnitsStocked).toBe(250);
      expect(mockLedger.postTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionType: 'STOCK_IN',
          reason: 'Initial bulk catalog opening stock import',
          lines: [
            expect.objectContaining({
              locationId: 'loc-wh-1',
              productId: 'prod-new-1',
              direction: 'IN',
              quantity: 250,
              unitName: 'BOTTLE',
            }),
          ],
        }),
        'su-1',
        expect.anything(),
      );
    });

    it('blocks Store Admin from deleting products', async () => {
      const storeAdmin: any = { id: 'sa-1', role: UserRole.STORE_ADMIN };
      await expect(productsService.delete('prod-1', storeAdmin)).rejects.toThrow(ForbiddenException);
    });

    it('blocks Project Admin from deleting company or other project products', async () => {
      const projectAdmin: any = { id: 'pa-1', role: UserRole.PROJECT_ADMIN };
      mockPrisma.user.findUnique.mockResolvedValue({ projectId: 'project-1' });
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'prod-1',
        name: 'Company Solvent',
        ownerScope: CatalogScope.COMPANY,
        projectId: null,
        categoryId: 'cat-1',
        status: ProductStatus.APPROVED,
      });

      await expect(productsService.delete('prod-1', projectAdmin)).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when deleting a non-existent product', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.product.findUnique.mockResolvedValue(null);

      await expect(productsService.delete('missing-prod', superAdmin)).rejects.toThrow(NotFoundException);
    });

    it('blocks product deletion when active stock is present in any warehouse', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'prod-1',
        name: 'Acetone',
        ownerScope: CatalogScope.COMPANY,
        projectId: null,
        categoryId: 'cat-1',
        status: ProductStatus.APPROVED,
      });
      mockPrisma.inventoryBalance.findMany.mockResolvedValue([
        { id: 'bal-1', locationId: 'loc-wh-1' },
      ]);

      await expect(productsService.delete('prod-1', superAdmin)).rejects.toThrow(ConflictException);
      expect(mockPrisma.product.delete).not.toHaveBeenCalled();
    });

    it('blocks product deletion when historical ledger entries exist', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'prod-1',
        name: 'Acetone',
        ownerScope: CatalogScope.COMPANY,
        projectId: null,
        categoryId: 'cat-1',
        status: ProductStatus.APPROVED,
      });
      mockPrisma.inventoryBalance.findMany.mockResolvedValue([]);
      mockPrisma.ledgerEntry.count.mockResolvedValue(3);

      await expect(productsService.delete('prod-1', superAdmin)).rejects.toThrow(ConflictException);
      expect(mockPrisma.product.delete).not.toHaveBeenCalled();
    });

    it('deletes product when no active stock and no historical references exist', async () => {
      const projectAdmin: any = { id: 'pa-1', role: UserRole.PROJECT_ADMIN };
      mockPrisma.user.findUnique.mockResolvedValue({ projectId: 'project-1' });
      mockPrisma.product.findUnique.mockResolvedValue({
        id: 'prod-1',
        name: 'Custom Reagent',
        ownerScope: CatalogScope.PROJECT,
        projectId: 'project-1',
        categoryId: 'cat-1',
        status: ProductStatus.APPROVED,
      });
      mockPrisma.inventoryBalance.findMany.mockResolvedValue([]);
      mockPrisma.product.delete.mockResolvedValue({ id: 'prod-1' });

      const res = await productsService.delete('prod-1', projectAdmin);

      expect(res).toEqual({
        success: true,
        message: 'Product "Custom Reagent" deleted successfully',
      });
      expect(mockPrisma.product.delete).toHaveBeenCalledWith({ where: { id: 'prod-1' } });
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PRODUCT_DELETED',
            entityType: 'Product',
            entityId: 'prod-1',
          }),
        }),
      );
    });

    it('blocks creating a product with a duplicate name (case-insensitive)', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'cat-1',
        ownerScope: CatalogScope.COMPANY,
        projectId: null,
        parent: null,
      });
      mockPrisma.product.findFirst.mockResolvedValue({ id: 'prod-existing', name: 'Acetone' });

      await expect(
        productsService.create(
          {
            name: '  acetone ',
            categoryId: 'cat-1',
            kind: ProductKind.RAW_MATERIAL,
            quantityPrecision: 0,
            allowFractional: false,
            minQuantity: 0,
            units: [{ unitName: 'Bottle', isBaseUnit: true, conversionToBase: 1 }],
          },
          superAdmin,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('skips bulk product creation when a product with the same name already exists', async () => {
      const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
      mockPrisma.category.findFirst.mockResolvedValue({ id: 'cat-reagents' });
      mockPrisma.product.findUnique.mockResolvedValue(null);
      mockPrisma.product.findFirst.mockResolvedValue({ id: 'prod-existing' });

      const res = await productsService.createBulk(
        {
          items: [
            {
              name: 'Hydrochloric Acid 37%',
              categoryName: 'Reagents',
              unitName: 'BOTTLE',
            },
          ],
        },
        superAdmin,
      );

      expect(res.totalCreated).toBe(0);
      expect(res.totalSkipped).toBe(1);
      expect(res.skipped[0].reason).toBe('A product with this name already exists');
    });
});
});
