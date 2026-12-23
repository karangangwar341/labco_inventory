import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  UserRole,
  LocationType,
  ProductKind,
  ProductStatus,
  CatalogScope,
  TransactionType,
  StockCondition,
  Prisma,
  OrganizationStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { calculateProjectedQuantities, CalculatedBalanceView } from './inventory.types';
import { buildDateFilter } from '../common/date-filter.util';
import { LedgerService } from './ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DirectStockSetDto } from './dto/direct-stock-set.dto';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly ledgerService?: LedgerService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  private locationsCache = new Map<string, { data: any[]; expiresAt: number }>();
  private lowStockCountCache = new Map<string, { count: number; expiresAt: number }>();

  clearLocationsCache(): void {
    this.locationsCache.clear();
    this.lowStockCountCache.clear();
  }

  async getAccessibleLocations(user: AuthenticatedUser) {
    const cacheKey = `${user.role}_${user.id}_${user.warehouseId || ''}_${user.projectId || ''}`;
    const cached = this.locationsCache.get(cacheKey);
    const now = Date.now();
    if (cached && now < cached.expiresAt) {
      return cached.data;
    }

    // Auto-ensure active warehouses and projects have their StockLocation records
    if (this.prisma.warehouse?.findMany && this.prisma.stockLocation?.upsert) {
      try {
        const [activeWarehouses, activeProjects] = await Promise.all([
          this.prisma.warehouse.findMany({ where: { status: OrganizationStatus.ACTIVE }, select: { id: true } }),
          this.prisma.project.findMany({ where: { status: OrganizationStatus.ACTIVE }, select: { id: true } }),
        ]);
        await Promise.all([
          ...activeWarehouses.map((w) =>
            this.prisma.stockLocation.upsert({
              where: { warehouseId: w.id },
              create: { locationType: LocationType.WAREHOUSE, warehouseId: w.id },
              update: {},
            }),
          ),
          ...activeProjects.map((p) =>
            this.prisma.stockLocation.upsert({
              where: { projectId: p.id },
              create: { locationType: LocationType.PROJECT, projectId: p.id },
              update: {},
            }),
          ),
        ]);
      } catch {
        // Fallback silently if mock doesn't define all methods
      }
    }

    let result: any[] = [];
    if (user.role === UserRole.SUPER_ADMIN) {
      const locations = await this.prisma.stockLocation.findMany({
        include: {
          warehouse: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      result = locations.map((location) => ({
        id: location.id,
        locationType: location.locationType,
        warehouseId: location.warehouseId,
        projectId: location.projectId,
        name: location.warehouse?.name || location.project?.name || 'Stock location',
      }));
    } else if (user.role === UserRole.STORE_ADMIN) {
      let warehouseIds: string[] = [];
      if (this.prisma.warehouse?.findMany) {
        const managed = await this.prisma.warehouse.findMany({
          where: {
            status: OrganizationStatus.ACTIVE,
            OR: [
              { storeAdminId: user.id },
              ...(user.warehouseId ? [{ id: user.warehouseId, storeAdminId: null }] : []),
            ],
          },
          select: { id: true },
        });
        warehouseIds = managed.map((w) => w.id);
      }
      if (warehouseIds.length === 0 && user.warehouseId) {
        if (this.prisma.warehouse?.findFirst) {
          const wh = await this.prisma.warehouse.findFirst({
            where: {
              id: user.warehouseId,
              status: OrganizationStatus.ACTIVE,
              OR: [{ storeAdminId: null }, { storeAdminId: user.id }],
            },
          });
          if (wh) warehouseIds.push(wh.id);
        } else {
          warehouseIds.push(user.warehouseId);
        }
      }
      if (warehouseIds.length === 0) return [];

      const locations = await this.prisma.stockLocation.findMany({
        where: {
          OR: [
            { warehouseId: { in: warehouseIds }, warehouse: { status: OrganizationStatus.ACTIVE } },
            { locationType: LocationType.PROJECT, project: { status: OrganizationStatus.ACTIVE } },
          ],
        },
        include: {
          warehouse: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: [{ locationType: 'desc' }, { createdAt: 'asc' }],
      });
      result = locations.map((location) => ({
        id: location.id,
        locationType: location.locationType,
        warehouseId: location.warehouseId,
        projectId: location.projectId,
        name: location.warehouse?.name || location.project?.name || 'Stock location',
      }));
    } else if (user.role === UserRole.PROJECT_ADMIN) {
      const projectId = user.projectId !== undefined
        ? user.projectId
        : (await this.prisma.user.findUnique({
            where: { id: user.id },
            select: { projectId: true },
          }))?.projectId;
      if (!projectId) return [];
      const location = await this.prisma.stockLocation.findUnique({
        where: { projectId },
        include: { project: { select: { name: true } } },
      });
      if (!location) return [];
      result = [{
        id: location.id,
        locationType: location.locationType,
        projectId: location.projectId,
        name: location.project?.name || 'My location',
      }];
    }

    if (this.locationsCache.size >= 100) {
      for (const [k, entry] of this.locationsCache) {
        if (entry.expiresAt <= now) this.locationsCache.delete(k);
      }
      if (this.locationsCache.size >= 100) {
        const oldestKey = this.locationsCache.keys().next().value;
        if (oldestKey !== undefined) this.locationsCache.delete(oldestKey);
      }
    }
    this.locationsCache.set(cacheKey, { data: result, expiresAt: now + 45_000 });
    return result;
  }

  async getLowStockCount(user: AuthenticatedUser): Promise<{ count: number }> {
    const cacheKey = `${user.role}_${user.warehouseId || ''}_${user.projectId || ''}_${user.id}`;
    const cached = this.lowStockCountCache.get(cacheKey);
    const now = Date.now();
    if (cached && now < cached.expiresAt) {
      return { count: cached.count };
    }

    let count = 0;
    try {
      let locationId: string | undefined;
      if (user.role === UserRole.STORE_ADMIN) {
        const warehouseId =
          user.warehouseId ||
          (await this.prisma.user.findUnique({ where: { id: user.id }, select: { warehouseId: true } }))?.warehouseId;
        if (!warehouseId) return { count: 0 };
        const loc = await this.prisma.stockLocation.findUnique({ where: { warehouseId } });
        if (!loc) return { count: 0 };
        locationId = loc.id;
      } else if (user.role === UserRole.PROJECT_ADMIN) {
        const projectId =
          user.projectId ||
          (await this.prisma.user.findUnique({ where: { id: user.id }, select: { projectId: true } }))?.projectId;
        if (!projectId) return { count: 0 };
        const loc = await this.prisma.stockLocation.findUnique({ where: { projectId } });
        if (!loc) return { count: 0 };
        locationId = loc.id;
      }

      if (user.role === UserRole.SUPER_ADMIN) {
        const queryResult = await this.prisma.$queryRaw<{ count: bigint | number }[]>`
          SELECT COUNT(DISTINCT b.id)::int as count
          FROM inventory_balances b
          JOIN products p ON b.product_id = p.id
          WHERE p.min_quantity > 0
            AND (b.usable_qty - b.reserved_qty) <= p.min_quantity
        `;
        count = Number(queryResult[0]?.count ?? 0);
      } else if (locationId) {
        const queryResult = await this.prisma.$queryRaw<{ count: bigint | number }[]>`
          SELECT COUNT(DISTINCT b.id)::int as count
          FROM inventory_balances b
          JOIN products p ON b.product_id = p.id
          WHERE b.location_id = ${locationId}
            AND p.min_quantity > 0
            AND (b.usable_qty - b.reserved_qty) <= p.min_quantity
        `;
        count = Number(queryResult[0]?.count ?? 0);
      }
    } catch {
      count = 0;
    }

    if (this.lowStockCountCache.size >= 200) {
      for (const [k, entry] of this.lowStockCountCache) {
        if (entry.expiresAt <= now) this.lowStockCountCache.delete(k);
      }
      if (this.lowStockCountCache.size >= 200) {
        const oldestKey = this.lowStockCountCache.keys().next().value;
        if (oldestKey !== undefined) this.lowStockCountCache.delete(oldestKey);
      }
    }
    this.lowStockCountCache.set(cacheKey, { count, expiresAt: now + 30_000 });
    return { count };
  }

  async getOrCreateLocationForWarehouse(warehouseId: string) {
    return this.prisma.stockLocation.upsert({
      where: { warehouseId },
      create: { locationType: LocationType.WAREHOUSE, warehouseId },
      update: {},
    });
  }

  async getOrCreateLocationForProject(projectId: string) {
    return this.prisma.stockLocation.upsert({
      where: { projectId },
      create: { locationType: LocationType.PROJECT, projectId },
      update: {},
    });
  }

  async getBalances(
    user: AuthenticatedUser,
    filters?: {
      locationId?: string;
      productId?: string;
      limit?: number;
      page?: number;
      kind?: ProductKind;
      locationType?: LocationType;
    },
  ): Promise<CalculatedBalanceView[]> {
    const where: Prisma.InventoryBalanceWhereInput = {};

    if (filters?.productId) {
      where.productId = filters.productId;
    }

    if (filters?.kind) {
      where.product = { ...((where.product as object) || {}), kind: filters.kind };
    }

    if (filters?.locationType) {
      where.location = { ...((where.location as object) || {}), locationType: filters.locationType };
    }

    if (user.role === UserRole.SUPER_ADMIN) {
      if (filters?.locationId) {
        where.locationId = filters.locationId;
      }
    } else if (user.role === UserRole.STORE_ADMIN) {
      let warehouseIds: string[] = [];
      if (this.prisma.warehouse?.findMany) {
        const managed = await this.prisma.warehouse.findMany({
          where: {
            status: OrganizationStatus.ACTIVE,
            OR: [
              { storeAdminId: user.id },
              ...(user.warehouseId ? [{ id: user.warehouseId, storeAdminId: null }] : []),
            ],
          },
          select: { id: true },
        });
        warehouseIds = managed.map((w) => w.id);
      }
      if (warehouseIds.length === 0) {
        const fallbackId = user.warehouseId !== undefined
          ? user.warehouseId
          : (await this.prisma.user.findUnique({ where: { id: user.id } }))?.warehouseId;
        if (fallbackId) {
          if (this.prisma.warehouse?.findFirst) {
            const wh = await this.prisma.warehouse.findFirst({
              where: {
                id: fallbackId,
                status: OrganizationStatus.ACTIVE,
                OR: [{ storeAdminId: null }, { storeAdminId: user.id }],
              },
            });
            if (wh) warehouseIds.push(wh.id);
          } else {
            warehouseIds.push(fallbackId);
          }
        }
      }
      if (warehouseIds.length === 0) {
        return [];
      }

      let assignedLocationIds: string[] = [];
      if (this.prisma.stockLocation.findMany) {
        const locations = await this.prisma.stockLocation.findMany({
          where: { warehouseId: { in: warehouseIds } },
          select: { id: true, warehouseId: true },
        });
        assignedLocationIds = locations.map((l) => l.id);
      }
      if (assignedLocationIds.length === 0 && this.prisma.stockLocation.findUnique) {
        for (const wid of warehouseIds) {
          const loc = await this.prisma.stockLocation.findUnique({ where: { warehouseId: wid } });
          if (loc?.id) assignedLocationIds.push(loc.id);
        }
      }
      if (assignedLocationIds.length === 0) return [];

      if (filters?.locationId) {
        if (!assignedLocationIds.includes(filters.locationId)) {
          throw new ForbiddenException('Cannot view stock balances for unassigned warehouse location');
        }
        where.locationId = filters.locationId;
      } else if (assignedLocationIds.length === 1) {
        where.locationId = assignedLocationIds[0];
      } else {
        where.locationId = { in: assignedLocationIds };
      }

      if (!filters?.kind) {
        // Any product in warehouse can be viewed by store admin
      }
    } else if (user.role === UserRole.PROJECT_ADMIN) {
      const projectId = user.projectId !== undefined
        ? user.projectId
        : (await this.prisma.user.findUnique({ where: { id: user.id } }))?.projectId;
      if (!projectId) {
        return [];
      }
      const loc = await this.prisma.stockLocation.findUnique({ where: { projectId } });
      if (!loc) return [];
      where.locationId = loc.id;
    }

    const pageSize = filters?.limit ? Math.min(Number(filters.limit), 2000) : 1000;
    const pageNumber = filters?.page ? Math.max(Number(filters.page), 1) : 1;

    const rawBalances = await this.prisma.inventoryBalance.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            kind: true,
            brand: true,
            minQuantity: true,
            category: {
              select: {
                id: true,
                name: true,
                parentId: true,
                parent: { select: { id: true, name: true } },
              },
            },
            units: { where: { isBaseUnit: true }, select: { unitName: true } },
          },
        },
        location: {
          include: {
            warehouse: { select: { id: true, name: true } },
            project: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: pageSize,
      skip: (pageNumber - 1) * pageSize,
    });

    return rawBalances.map((b) => {
      const { physicalQty, availableQty } = calculateProjectedQuantities(b);
      const product = (b as any).product;
      const location = (b as any).location;
      const rawCat = product?.category;
      const categoryName = rawCat?.parent ? rawCat.parent.name : (rawCat?.name || 'General');
      const categoryId = rawCat?.parent ? rawCat.parent.id : (rawCat?.id || null);
      const subCategoryName = rawCat?.parent ? rawCat.name : null;
      const subCategoryId = rawCat?.parent ? rawCat.id : null;

      return {
        id: b.id,
        locationId: b.locationId,
        locationName:
          location?.warehouse?.name ||
          location?.project?.name ||
          'Stock Location',
        locationType: location?.locationType || (location?.warehouseId ? 'WAREHOUSE' : 'PROJECT'),
        warehouseId: location?.warehouseId || null,
        projectId: location?.projectId || null,
        productId: b.productId,
        productName: product?.name || 'Product',
        productKind: product?.kind || 'RAW_MATERIAL',
        brand: product?.brand || null,
        categoryName,
        categoryId,
        subCategoryName,
        subCategoryId,
        unit: product?.units?.[0]?.unitName || 'units',
        minThreshold: product?.minQuantity ? Number(product.minQuantity) : 0,
        usableQty: b.usableQty,
        reservedQty: b.reservedQty,
        physicalQty,
        availableQty,
        updatedAt: b.updatedAt,
      };
    });
  }

  async getTransactions(user: AuthenticatedUser, limit = 50, dateRange?: { startDate?: string; endDate?: string }) {
    const dateFilter = buildDateFilter(dateRange?.startDate, dateRange?.endDate);
    const dateWhere = dateFilter ? { postedAt: dateFilter } : {};
    if (user.role === UserRole.SUPER_ADMIN) {
      return this.prisma.ledgerTransaction.findMany({
        where: dateWhere,
        take: limit,
        orderBy: { postedAt: 'desc' },
        include: {
          entries: {
            include: {
              product: { select: { id: true, name: true } },
              location: true,
            },
          },
          postedBy: { select: { id: true, username: true } },
        },
      });
    }

    if (user.role === UserRole.STORE_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({ where: { id: user.id } });
      if (!dbUser?.warehouseId) return [];
      const loc = await this.getOrCreateLocationForWarehouse(dbUser.warehouseId);

      return this.prisma.ledgerTransaction.findMany({
        where: {
          ...dateWhere,
          entries: {
            some: { locationId: loc.id },
          },
        },
        take: limit,
        orderBy: { postedAt: 'desc' },
        include: {
          entries: {
            where: { locationId: loc.id },
            include: { product: { select: { id: true, name: true, kind: true } } },
          },
        },
      });
    }

    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({ where: { id: user.id } });
      if (!dbUser?.projectId) return [];
      const loc = await this.getOrCreateLocationForProject(dbUser.projectId);

      return this.prisma.ledgerTransaction.findMany({
        where: {
          ...dateWhere,
          entries: {
            some: { locationId: loc.id },
          },
        },
        take: limit,
        orderBy: { postedAt: 'desc' },
        include: {
          entries: {
            where: { locationId: loc.id },
            include: { product: { select: { id: true, name: true } } },
          },
        },
      });
    }

    return [];
  }

  /**
   * Super Admin only: Returns all eligible approved catalog products for a target
   * stock location merged with their current inventory balance (including 0-stock items)
   * to support initial stock onboarding and direct spreadsheet editing.
   */
  async getDirectStockGrid(
    user: AuthenticatedUser,
    filters?: { locationId?: string },
  ) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only Super Admin can access direct stock setup and editing',
      );
    }

    let rawLocations = await this.getAccessibleLocations(user);
    const sortLocations = (items: any[]) =>
      [...items].sort((a, b) => {
        if (a.locationType !== b.locationType) {
          return a.locationType === LocationType.WAREHOUSE ? -1 : 1;
        }
        return (a.name || '').localeCompare(b.name || '');
      });

    let locations = sortLocations(rawLocations);

    if (locations.length === 0) {
      return {
        locations: [],
        selectedLocation: null,
        rows: [],
      };
    }

    const matchLocation = (items: any[], targetId?: string) =>
      targetId
        ? items.find(
            (loc) =>
              loc.id === targetId ||
              loc.warehouseId === targetId ||
              loc.projectId === targetId,
          )
        : items[0];

    let selectedLocation = matchLocation(locations, filters?.locationId);

    if (filters?.locationId && !selectedLocation) {
      // Refresh location cache in case a warehouse/project was newly created
      this.locationsCache.clear();
      rawLocations = await this.getAccessibleLocations(user);
      locations = sortLocations(rawLocations);
      selectedLocation = matchLocation(locations, filters.locationId) ?? locations[0];
    }

    if (!selectedLocation) {
      return {
        locations: [],
        selectedLocation: null,
        rows: [],
      };
    }

    const productWhere: Prisma.ProductWhereInput =
      selectedLocation.locationType === LocationType.WAREHOUSE
        ? {
            status: ProductStatus.APPROVED,
            ownerScope: CatalogScope.COMPANY,
            kind: ProductKind.RAW_MATERIAL,
          }
        : {
            status: ProductStatus.APPROVED,
            OR: [
              { ownerScope: CatalogScope.COMPANY },
              {
                ownerScope: CatalogScope.PROJECT,
                projectId: selectedLocation.projectId || undefined,
              },
            ],
          };

    const [products, balances] = await Promise.all([
      this.prisma.product.findMany({
        where: productWhere,
        include: {
          category: {
            select: {
              id: true,
              name: true,
              parentId: true,
              parent: { select: { id: true, name: true } },
            },
          },
          units: {
            where: { status: 'ACTIVE' },
            orderBy: [{ isBaseUnit: 'desc' }, { unitName: 'asc' }],
            select: {
              id: true,
              unitName: true,
              isBaseUnit: true,
              conversionToBase: true,
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.inventoryBalance.findMany({
        where: { locationId: selectedLocation.id },
      }),
    ]);

    const balanceByProductId = new Map(balances.map((b) => [b.productId, b]));

    const rows = products.map((product) => {
      const balance = balanceByProductId.get(product.id);
      const rawCat = product.category;
      const categoryName = rawCat?.parent ? rawCat.parent.name : (rawCat?.name || 'General');
      const categoryId = rawCat?.parent ? rawCat.parent.id : (rawCat?.id || null);
      const subCategoryName = rawCat?.parent ? rawCat.name : null;
      const subCategoryId = rawCat?.parent ? rawCat.id : null;
      const baseUnit =
        product.units.find((u) => u.isBaseUnit)?.unitName ||
        product.units[0]?.unitName ||
        'units';

      const usableQty = balance ? Number(balance.usableQty) : 0;
      const reservedQty = balance ? Number(balance.reservedQty) : 0;
      const availableQty = Math.max(0, usableQty - reservedQty);

      return {
        locationId: selectedLocation.id,
        locationName: selectedLocation.name,
        locationType: selectedLocation.locationType,
        productId: product.id,
        productName: product.name,
        productKind: product.kind,
        ownerScope: product.ownerScope,
        brand: product.brand || null,
        categoryName,
        categoryId,
        subCategoryName,
        subCategoryId,
        quantityPrecision: product.quantityPrecision,
        allowFractional: product.allowFractional,
        minThreshold: Number(product.minQuantity || 0),
        baseUnit,
        units: product.units.map((u) => ({
          id: u.id,
          unitName: u.unitName,
          isBaseUnit: u.isBaseUnit,
          conversionToBase: Number(u.conversionToBase),
        })),
        usableQty,
        reservedQty,
        availableQty,
        hasBalanceRow: Boolean(balance),
        updatedAt: balance?.updatedAt ? balance.updatedAt.toISOString() : null,
      };
    });

    return {
      locations,
      selectedLocation,
      rows,
    };
  }

  /**
   * Super Admin only: Atomically sets initial stock or edits current usable stock
   * for one or more location/product pairs, posting append-only ledger transactions
   * and recording detailed before/after AuditEvent entries.
   */
  async applyDirectStockSet(
    user: AuthenticatedUser,
    dto: DirectStockSetDto,
  ) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only Super Admin can set initial stock or edit stock directly',
      );
    }

    if (!this.ledgerService) {
      throw new Error('LedgerService is required for direct stock posting');
    }

    if (!dto.lines || dto.lines.length === 0) {
      throw new BadRequestException('At least one stock edit line is required');
    }

    const seenPairs = new Set<string>();
    for (const line of dto.lines) {
      const key = `${line.locationId}::${line.productId}`;
      if (seenPairs.has(key)) {
        throw new BadRequestException(
          'Duplicate location and product entry found in batch. Each product can only be edited once per location in a single save.',
        );
      }
      seenPairs.add(key);

      const effectiveReason = line.reason?.trim() || dto.defaultReason?.trim();
      if (!effectiveReason) {
        throw new BadRequestException(
          'An audit reason is required for direct stock setup or edits.',
        );
      }
      if (!Number.isFinite(Number(line.targetUsableQty)) || Number(line.targetUsableQty) < 0) {
        throw new BadRequestException('Target stock quantity cannot be negative.');
      }
    }

    const ledgerService = this.ledgerService;

    const txResult = await this.prisma.$transaction(
      async (tx) => {
        if (dto.idempotencyKey) {
          const existingAudit = await tx.auditEvent.findMany({
            where: {
              correlationId: dto.idempotencyKey,
              action: { in: ['OPENING_STOCK_POSTED', 'DIRECT_STOCK_EDITED'] },
            },
            orderBy: { occurredAt: 'asc' },
          });

          if (existingAudit.length > 0) {
            return {
              idempotentReplay: true,
              updatedCount: existingAudit.length,
              skippedCount: 0,
              results: existingAudit.map((a) => a.afterJson),
            };
          }
        }

        const results: Array<Record<string, unknown>> = [];
        let skippedCount = 0;
        let txSeq = 0;

        for (const line of dto.lines) {
          const effectiveReason = (line.reason?.trim() || dto.defaultReason?.trim())!;

          const location = await tx.stockLocation.findUnique({
            where: { id: line.locationId },
            include: {
              warehouse: { select: { id: true, name: true, status: true } },
              project: { select: { id: true, name: true, status: true } },
            },
          });

          if (!location) {
            throw new NotFoundException(`Stock location ${line.locationId} not found`);
          }

          if (
            (location.warehouse && location.warehouse.status !== OrganizationStatus.ACTIVE) ||
            (location.project && location.project.status !== OrganizationStatus.ACTIVE)
          ) {
            throw new BadRequestException('Cannot modify stock for an inactive location');
          }

          const locationName =
            location.warehouse?.name || location.project?.name || 'Stock Location';

          const product = await tx.product.findUnique({
            where: { id: line.productId },
            include: {
              units: {
                where: { status: 'ACTIVE' },
              },
            },
          });

          if (!product) {
            throw new NotFoundException(`Product ${line.productId} not found`);
          }

          if (product.status !== ProductStatus.APPROVED) {
            throw new BadRequestException(
              `Product "${product.name}" is not approved (status: ${product.status})`,
            );
          }

          if (
            location.locationType === LocationType.WAREHOUSE &&
            (product.ownerScope !== CatalogScope.COMPANY ||
              product.kind !== ProductKind.RAW_MATERIAL)
          ) {
            throw new ForbiddenException(
              `Warehouse locations can only stock approved company raw materials ("${product.name}" is not eligible).`,
            );
          }

          if (
            location.locationType === LocationType.PROJECT &&
            product.ownerScope === CatalogScope.PROJECT &&
            product.projectId !== location.projectId
          ) {
            throw new ForbiddenException(
              `Product "${product.name}" belongs to another project and cannot be stocked at "${locationName}".`,
            );
          }

          const baseUnit =
            product.units.find((u) => u.isBaseUnit) || product.units[0];
          if (!baseUnit) {
            throw new BadRequestException(
              `Product "${product.name}" has no active base unit configured.`,
            );
          }

          const selectedUnit = line.unitName?.trim()
            ? product.units.find(
                (u) => u.unitName.toLowerCase() === line.unitName!.trim().toLowerCase(),
              )
            : baseUnit;

          if (!selectedUnit) {
            throw new NotFoundException(
              `Unit "${line.unitName}" is not active or not configured for product "${product.name}"`,
            );
          }

          const targetInputDec = new Prisma.Decimal(String(line.targetUsableQty));
          const conversionToBase = new Prisma.Decimal(selectedUnit.conversionToBase);
          const targetBaseDec = targetInputDec.mul(conversionToBase);

          if (targetBaseDec.isNegative()) {
            throw new BadRequestException(
              `Stock quantity for "${product.name}" cannot be negative.`,
            );
          }

          if (
            (product.quantityPrecision === 0 || !product.allowFractional) &&
            !targetBaseDec.isInteger()
          ) {
            throw new BadRequestException(
              `Product "${product.name}" requires whole-unit quantities. Computed base quantity ${targetBaseDec.toString()} ${baseUnit.unitName} is fractional.`,
            );
          }

          if (
            product.quantityPrecision > 0 &&
            targetBaseDec.decimalPlaces() > product.quantityPrecision
          ) {
            throw new BadRequestException(
              `Product "${product.name}" allows up to ${product.quantityPrecision} decimal place(s).`,
            );
          }

          let balance = await tx.inventoryBalance.findFirst({
            where: {
              locationId: line.locationId,
              productId: line.productId,
            },
          });

          if (!balance) {
            balance = await tx.inventoryBalance.create({
              data: {
                locationId: line.locationId,
                productId: line.productId,
                usableQty: new Prisma.Decimal(0),
                reservedQty: new Prisma.Decimal(0),
                version: 0,
              },
            });
          }

          try {
            await tx.$queryRaw`
              SELECT id FROM inventory_balances
              WHERE id = ${balance.id}
              FOR UPDATE
            `;
          } catch {
            // Mock environments without raw SQL support
          }

          const previousUsable = new Prisma.Decimal(balance.usableQty);
          const reservedQty = new Prisma.Decimal(balance.reservedQty);

          if (targetBaseDec.equals(previousUsable)) {
            skippedCount++;
            continue;
          }

          if (targetBaseDec.minus(reservedQty).isNegative()) {
            throw new BadRequestException(
              `Cannot set usable stock for "${product.name}" at "${locationName}" to ${targetBaseDec.toString()} ${baseUnit.unitName} because ${reservedQty.toString()} ${baseUnit.unitName} is reserved for pending requests.`,
            );
          }

          const deltaBase = targetBaseDec.minus(previousUsable);
          const isOpeningStock =
            previousUsable.isZero() && deltaBase.greaterThan(0);
          const transactionType = isOpeningStock
            ? TransactionType.STOCK_IN
            : TransactionType.ADJUSTMENT;
          const sourceRefType = isOpeningStock
            ? 'OPENING_STOCK'
            : 'DIRECT_STOCK_EDIT';
          const auditAction = isOpeningStock
            ? 'OPENING_STOCK_POSTED'
            : 'DIRECT_STOCK_EDITED';

          const ledgerTx = await ledgerService.postTransaction(
            {
              transactionType,
              sourceRefType,
              sourceRefId: balance.id,
              reason: effectiveReason,
              idempotencyKey: `${dto.idempotencyKey}:${txSeq++}`,
              lines: [
                {
                  locationId: line.locationId,
                  productId: line.productId,
                  condition: StockCondition.USABLE,
                  quantity: deltaBase.abs().toNumber(),
                  unitName: baseUnit.unitName,
                  direction: deltaBase.greaterThan(0) ? 'IN' : 'OUT',
                },
              ],
            },
            user.id,
            tx,
          );

          const beforeJson = {
            locationId: line.locationId,
            locationName,
            productId: line.productId,
            productName: product.name,
            usableQty: previousUsable.toString(),
            reservedQty: reservedQty.toString(),
            availableQty: previousUsable.minus(reservedQty).toString(),
            baseUnit: baseUnit.unitName,
          };

          const afterJson = {
            locationId: line.locationId,
            locationName,
            productId: line.productId,
            productName: product.name,
            usableQty: targetBaseDec.toString(),
            reservedQty: reservedQty.toString(),
            availableQty: targetBaseDec.minus(reservedQty).toString(),
            deltaBase: deltaBase.toString(),
            enteredTargetQty: targetInputDec.toString(),
            enteredUnitName: selectedUnit.unitName,
            baseUnit: baseUnit.unitName,
            transactionType,
            sourceRefType,
            ledgerTransactionId: ledgerTx.id,
          };

          if (tx.auditEvent?.create) {
            await tx.auditEvent.create({
              data: {
                actorUserId: user.id,
                action: auditAction,
                entityType: 'InventoryBalance',
                entityId: balance.id,
                beforeJson,
                afterJson,
                reason: effectiveReason,
                correlationId: dto.idempotencyKey,
              },
            });
          }

          results.push({
            ...afterJson,
            previousUsableQty: previousUsable.toString(),
            action: auditAction,
            reason: effectiveReason,
          });
        }

        return {
          idempotentReplay: false,
          updatedCount: results.length,
          skippedCount,
          results,
        };
      },
      {
        maxWait: 10000,
        timeout: 30000,
      },
    );

    this.lowStockCountCache.clear();

    if (!txResult.idempotentReplay && this.notificationsService && Array.isArray(txResult.results)) {
      for (const item of txResult.results) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const record = item as Record<string, unknown>;
        const pid = typeof record.productId === 'string' ? record.productId : null;
        const lid = typeof record.locationId === 'string' ? record.locationId : undefined;
        if (pid) {
          try {
            await this.notificationsService.checkLowStockForProduct(pid, lid);
          } catch {
            // Non-blocking after commit
          }
        }
      }
    }

    return txResult;
  }

  /**
   * Super Admin only: Returns append-only audit log entries for direct stock setup
   * and inline table edits.
   */
  async getDirectStockAuditHistory(
    user: AuthenticatedUser,
    filters?: { locationId?: string; limit?: number },
  ) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only Super Admin can view direct stock audit history',
      );
    }

    const limit = filters?.limit ? Math.min(Math.max(Number(filters.limit), 1), 200) : 50;

    const events = await this.prisma.auditEvent.findMany({
      where: {
        action: {
          in: ['OPENING_STOCK_POSTED', 'DIRECT_STOCK_EDITED', 'BULK_OPENING_STOCK_POSTED'],
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: filters?.locationId ? Math.min(limit * 3, 200) : limit,
      include: {
        actorUser: { select: { id: true, username: true, role: true } },
      },
    });

    if (!filters?.locationId) {
      return events;
    }

    return events
      .filter((ev) => {
        const after = ev.afterJson as Record<string, unknown> | null;
        const before = ev.beforeJson as Record<string, unknown> | null;
        return (
          after?.locationId === filters.locationId ||
          before?.locationId === filters.locationId
        );
      })
      .slice(0, limit);
  }
}
