import {
  Injectable,
  ForbiddenException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateProductDto, ProposeProductVersionDto } from './dto/create-product.dto';
import { CreateBulkProductsDto } from './dto/create-bulk-products.dto';
import { ApproveProductDto, ApprovalDecision } from './dto/approve-product.dto';
import { UserRole, CatalogScope, ProductKind, ProductStatus, ProductVersionStatus, UnitStatus, StockCondition, TransactionType, Prisma } from '@prisma/client';
import { LedgerService } from '../inventory/ledger.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';

export function computeDuplicateKey(params: {
  ownerScope: CatalogScope;
  projectId?: string | null;
  name: string;
  categoryId: string;
  brand?: string | null;
  attributes?: { attributeName: string; value: string }[];
}): string {
  const scopePart =
    params.ownerScope === CatalogScope.PROJECT
      ? `project:${params.projectId}`
      : 'company';
  const namePart = params.name.trim().toLowerCase();
  const categoryPart = params.categoryId;
  const brandPart = (params.brand || '').trim().toLowerCase();

  const attrsPart = (params.attributes || [])
    .map(
      (a) =>
        `${a.attributeName.trim().toLowerCase()}=${a.value.trim().toLowerCase()}`,
    )
    .sort()
    .join(';');

  return `${scopePart}::${categoryPart}::${namePart}::${brandPart}::${attrsPart}`;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly ledgerService?: LedgerService,
  ) {}

  private productsCache = new Map<string, { data: any[]; expiresAt: number }>();

  public invalidateCache() {
    this.productsCache.clear();
  }

  private async assertUniqueProductName(
    name: string,
    excludeProductId?: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const normalizedName = name.trim();
    if (!normalizedName || !tx.product.findFirst) return;
    const existingByName = await tx.product.findFirst({
      where: {
        name: { equals: normalizedName, mode: 'insensitive' },
        ...(excludeProductId ? { id: { not: excludeProductId } } : {}),
      },
      select: { id: true, name: true },
    });
    if (existingByName) {
      throw new ConflictException(
        `A product named "${existingByName.name}" already exists. Product names must be unique.`,
      );
    }
  }

  private specificationSnapshot(dto: CreateProductDto): Prisma.InputJsonObject {
    return {
      name: dto.name.trim(),
      kind: dto.isManufactured ? ProductKind.MANUFACTURED_PRODUCT : (dto.kind || ProductKind.RAW_MATERIAL),
      isManufactured: Boolean(dto.isManufactured ?? (dto.kind === ProductKind.MANUFACTURED_PRODUCT)),
      brand: dto.brand?.trim() || null,
      description: dto.description?.trim() || null,
      categoryId: dto.categoryId,
      quantityPrecision: dto.quantityPrecision,
      allowFractional: dto.allowFractional,
      minQuantity: String(dto.minQuantity || 0),
      minOrderQuantity: String(dto.minOrderQuantity || 1),
      attributes: (dto.attributes || []).map((attribute, index) => ({
        attributeName: attribute.attributeName.trim(),
        value: attribute.value.trim(),
        unit: attribute.unit?.trim() || null,
        sortOrder: attribute.sortOrder ?? index,
      })),
      units: dto.units.map((unit) => ({
        unitName: unit.unitName.trim(),
        isBaseUnit: unit.isBaseUnit,
        conversionToBase: String(unit.conversionToBase),
      })),
    };
  }

  private validateUnits(dto: CreateProductDto) {
    if (!dto.allowFractional && dto.quantityPrecision !== 0) {
      throw new BadRequestException('Whole-unit products must have a quantity precision of 0');
    }
    if (!dto.units?.length) {
      throw new BadRequestException('Add at least one unit');
    }
    const baseUnits = dto.units.filter((unit) => unit.isBaseUnit);
    if (baseUnits.length !== 1 || Number(baseUnits[0].conversionToBase) !== 1) {
      throw new BadRequestException('Choose exactly one base unit with a 1:1 conversion');
    }
    for (const unit of dto.units) {
      if (!Number.isFinite(Number(unit.conversionToBase)) || Number(unit.conversionToBase) <= 0) {
        throw new BadRequestException(`Unit "${unit.unitName}" must have a positive conversion`);
      }
    }
  }

  async create(dto: CreateProductDto, user: AuthenticatedUser) {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException('Store Admin cannot create or edit products');
    }
    // Any role (Super Admin, Project Admin) can create standard or manufactured catalog items

    this.validateUnits(dto);

    // Verify category exists
    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
      include: { parent: true },
    });
    if (!category) {
      throw new NotFoundException('Category not found');
    }

    let ownerScope: CatalogScope = CatalogScope.COMPANY;
    let projectId: string | null = null;
    let initialStatus: ProductStatus = ProductStatus.APPROVED; // Super Admin company products are immediately approved

    if (user.role === UserRole.SUPER_ADMIN) {
      if (dto.kind === 'MANUFACTURED_PRODUCT' || dto.projectId) {
        ownerScope = CatalogScope.PROJECT;
        if (dto.projectId) {
          projectId = dto.projectId;
        } else {
          const firstProject = await this.prisma.project.findFirst({
            where: { status: 'ACTIVE' },
            orderBy: { createdAt: 'asc' },
          });
          projectId = firstProject?.id || null;
        }
      }
    } else if (user.role === UserRole.PROJECT_ADMIN) {
      ownerScope = CatalogScope.PROJECT;
      initialStatus = ProductStatus.PENDING_APPROVAL; // Project products require Super Admin approval

      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (!dbUser?.projectId) {
        throw new ForbiddenException('Project Admin must belong to an organization');
      }
      projectId = dbUser.projectId;
    }

    const rootScope = category.parent ? category.parent.ownerScope : category.ownerScope;
    const rootProjectId = category.parent ? category.parent.projectId : category.projectId;
    const isCategoryAllowed =
      ownerScope === CatalogScope.COMPANY
        ? (category.ownerScope === CatalogScope.COMPANY && rootScope === CatalogScope.COMPANY)
        : (
            (category.ownerScope === CatalogScope.COMPANY && rootScope === CatalogScope.COMPANY) ||
            (category.ownerScope === CatalogScope.PROJECT && (!projectId || category.projectId === projectId) && (!projectId || !rootProjectId || rootProjectId === projectId))
          );
    if (!isCategoryAllowed) {
      throw new ForbiddenException('Choose a category available in your catalog');
    }

    // Compute deterministic duplicate key (D-003)
    await this.assertUniqueProductName(dto.name);

    const duplicateKey = computeDuplicateKey({
      ownerScope,
      projectId,
      name: dto.name,
      categoryId: dto.categoryId,
      brand: dto.brand,
      attributes: dto.attributes,
    });

    const existingDuplicate = await this.prisma.product.findUnique({
      where: { duplicateKey },
    });

    if (existingDuplicate) {
      throw new ConflictException(
        `A product with identical name, brand, category, and specifications already exists in this catalog scope`,
      );
    }

    const normalizedName = dto.name.trim();

    const created = await this.prisma.product.create({
      data: {
        name: normalizedName,
        brand: dto.brand?.trim() || null,
        description: dto.description?.trim() || null,
        categoryId: dto.categoryId,
        kind: dto.isManufactured ? ProductKind.MANUFACTURED_PRODUCT : (dto.kind || ProductKind.RAW_MATERIAL),
        isManufactured: Boolean(dto.isManufactured ?? (dto.kind === ProductKind.MANUFACTURED_PRODUCT)),
        ownerScope,
        projectId,
        status: initialStatus,
        quantityPrecision: dto.quantityPrecision,
        allowFractional: dto.allowFractional,
        minQuantity: new Prisma.Decimal(dto.minQuantity || 0),
        minOrderQuantity: new Prisma.Decimal(dto.minOrderQuantity || 1),
        duplicateKey,
        attributes: {
          create: (dto.attributes || []).map((attr, idx) => ({
            attributeName: attr.attributeName.trim(),
            value: attr.value.trim(),
            unit: attr.unit?.trim() || null,
            sortOrder: attr.sortOrder ?? idx,
          })),
        },
        units: {
          create: dto.units.map((u) => ({
            unitName: u.unitName.trim(),
            isBaseUnit: u.isBaseUnit,
            conversionToBase: new Prisma.Decimal(u.conversionToBase),
          })),
        },
        versions: {
          create: {
            versionNumber: 1,
            status: initialStatus === ProductStatus.APPROVED
              ? ProductVersionStatus.APPROVED
              : ProductVersionStatus.PENDING_APPROVAL,
            specification: this.specificationSnapshot(dto),
            submittedById: user.id,
            reviewedById: initialStatus === ProductStatus.APPROVED ? user.id : null,
            reviewedAt: initialStatus === ProductStatus.APPROVED ? new Date() : null,
            effectiveFrom: initialStatus === ProductStatus.APPROVED ? new Date() : null,
          },
        },
      },
      include: {
        category: true,
        attributes: true,
        units: true,
      },
    });
    if (user.role === UserRole.PROJECT_ADMIN) {
      await this.notificationsService.notifySuperAdmins(
        'Product awaiting approval',
        `A project submitted “${created.name}” for catalog approval.`,
        'PRODUCT',
        created.id,
      );
    }
    this.invalidateCache();
    return created;
  }


  async createBulk(dto: CreateBulkProductsDto, user: AuthenticatedUser) {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException('Store Admin cannot create or edit products');
    }
    if (user.role === UserRole.PROJECT_ADMIN) {
      for (const item of dto.items) {
        if (item.kind && item.kind !== 'MANUFACTURED_PRODUCT') {
          throw new BadRequestException('Project Admins can create manufactured products only');
        }
      }
    }

    let defaultOwnerScope: CatalogScope = CatalogScope.COMPANY;
    let defaultProjectId: string | null = null;
    let defaultStatus: ProductStatus = ProductStatus.APPROVED;

    if (user.role === UserRole.PROJECT_ADMIN) {
      defaultOwnerScope = CatalogScope.PROJECT;
      defaultStatus = ProductStatus.PENDING_APPROVAL;
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (!dbUser?.projectId) {
        throw new ForbiddenException('Project Admin must belong to an organization');
      }
      defaultProjectId = dbUser.projectId;
    }

    const created: any[] = [];
    const skipped: { name: string; reason: string }[] = [];
    const stockPostLines: Array<{
      locationId: string;
      productId: string;
      direction: 'IN';
      quantity: number;
      unitName: string;
      condition: StockCondition;
    }> = [];

    await this.prisma.$transaction(async (tx) => {
      const stockLocations = (tx.stockLocation?.findMany
        ? await tx.stockLocation.findMany({
            include: {
              warehouse: { select: { id: true, name: true, status: true } },
              project: { select: { id: true, name: true, status: true } },
            },
          })
        : []) as any[];

      const findStockLocation = (nameOrId?: string): any | undefined => {
        if (!nameOrId) return undefined;
        const clean = nameOrId.trim().toLowerCase();
        return stockLocations.find((loc: any) =>
          loc.id === nameOrId ||
          loc.warehouseId === nameOrId ||
          loc.projectId === nameOrId ||
          loc.warehouse?.name?.trim().toLowerCase() === clean ||
          loc.project?.name?.trim().toLowerCase() === clean
        );
      };

      const defaultLocation = dto.defaultLocationId
        ? findStockLocation(dto.defaultLocationId)
        : dto.defaultFacilityName
          ? findStockLocation(dto.defaultFacilityName)
          : undefined;

      for (const item of dto.items) {
        const productName = item.name?.trim();
        if (!productName) continue;

        let itemOwnerScope = defaultOwnerScope;
        let itemProjectId = defaultProjectId;
        let itemStatus = defaultStatus;

        if (user.role === UserRole.SUPER_ADMIN) {
          if (item.projectId) {
            itemOwnerScope = CatalogScope.PROJECT;
            itemProjectId = item.projectId;
          } else if (item.ownerScope === CatalogScope.PROJECT) {
            itemOwnerScope = CatalogScope.PROJECT;
            if (!itemProjectId) {
              const firstProject = await tx.project.findFirst({
                where: { status: 'ACTIVE' },
                orderBy: { createdAt: 'asc' },
              });
              itemProjectId = firstProject?.id || null;
            }
          }
        }

        let targetCategoryId = item.categoryId;

        if (!targetCategoryId && item.categoryName?.trim()) {
          const catName = item.categoryName.trim();
          let mainCategory = await tx.category.findFirst({
            where: {
              name: { equals: catName, mode: 'insensitive' },
              parentId: null,
              OR: [
                { ownerScope: CatalogScope.COMPANY },
                { ownerScope: itemOwnerScope, projectId: itemProjectId },
              ],
            },
          });
          if (!mainCategory) {
            mainCategory = await tx.category.create({
              data: {
                name: catName,
                parentId: null,
                ownerScope: itemOwnerScope,
                projectId: itemProjectId,
              },
            });
          }
          targetCategoryId = mainCategory.id;

          if (item.subcategoryName?.trim()) {
            const subName = item.subcategoryName.trim();
            let subcategory = await tx.category.findFirst({
              where: {
                name: { equals: subName, mode: 'insensitive' },
                parentId: mainCategory.id,
                OR: [
                  { ownerScope: CatalogScope.COMPANY },
                  { ownerScope: itemOwnerScope, projectId: itemProjectId },
                ],
              },
            });
            if (!subcategory) {
              subcategory = await tx.category.create({
                data: {
                  name: subName,
                  parentId: mainCategory.id,
                  ownerScope: itemOwnerScope,
                  projectId: itemProjectId,
                },
              });
            }
            targetCategoryId = subcategory.id;
          }
        }

        if (!targetCategoryId) {
          let defaultCat = await tx.category.findFirst({
            where: {
              OR: [
                { ownerScope: itemOwnerScope, projectId: itemProjectId },
                { ownerScope: CatalogScope.COMPANY },
              ],
            },
          });
          if (!defaultCat) {
            defaultCat = await tx.category.create({
              data: {
                name: 'General',
                parentId: null,
                ownerScope: itemOwnerScope,
                projectId: itemProjectId,
              },
            });
          }
          targetCategoryId = defaultCat.id;
        }

        const baseUnitName = (item.unitName || 'PIECE').trim().toUpperCase();
        const precision = Number(item.quantityPrecision ?? 0);
        const allowFractional = Boolean(item.allowFractional);
        const minQty = Number(item.minQuantity ?? 0);
        const minOrderQty = Number(item.minOrderQuantity ?? 1);
        const brand = item.brand?.trim() || null;
        const description = item.description?.trim() || null;
        const productKind: ProductKind = itemOwnerScope === CatalogScope.PROJECT
          ? (item.kind || ProductKind.MANUFACTURED_PRODUCT)
          : (item.kind || ProductKind.RAW_MATERIAL);

        const duplicateKey = computeDuplicateKey({
          ownerScope: itemOwnerScope,
          projectId: itemProjectId,
          name: productName,
          categoryId: targetCategoryId,
          brand,
          attributes: [],
        });

        const existing = await tx.product.findUnique({
          where: { duplicateKey },
        });

        const existingByName = tx.product.findFirst
          ? await tx.product.findFirst({
              where: { name: { equals: productName, mode: 'insensitive' } },
              select: { id: true },
            })
          : null;

        if (existing || existingByName) {
          skipped.push({
            name: productName,
            reason: existingByName
              ? 'A product with this name already exists'
              : 'Duplicate product already exists in scope',
          });
          continue;
        }

        const isApproved = itemStatus === ProductStatus.APPROVED;

        const product = await tx.product.create({
          data: {
            ownerScope: itemOwnerScope,
            projectId: itemProjectId,
            categoryId: targetCategoryId,
            name: productName,
            brand,
            description,
            kind: productKind,
            status: itemStatus,
            quantityPrecision: precision,
            allowFractional,
            minQuantity: new Prisma.Decimal(minQty),
            minOrderQuantity: new Prisma.Decimal(minOrderQty),
            duplicateKey,
            approvedById: isApproved ? user.id : null,
            approvedAt: isApproved ? new Date() : null,
            units: {
              create: [
                {
                  unitName: baseUnitName,
                  isBaseUnit: true,
                  conversionToBase: new Prisma.Decimal(1),
                  status: 'ACTIVE',
                },
              ],
            },
          },
          include: {
            category: true,
            units: true,
            project: true,
          },
        });

        await tx.productVersion.create({
          data: {
            productId: product.id,
            versionNumber: 1,
            status: isApproved ? ProductVersionStatus.APPROVED : ProductVersionStatus.PENDING_APPROVAL,
            specification: {
              name: product.name,
              kind: product.kind,
              brand: product.brand,
              description: product.description,
              categoryId: product.categoryId,
              quantityPrecision: product.quantityPrecision,
              allowFractional: product.allowFractional,
              minQuantity: String(product.minQuantity),
              minOrderQuantity: String(product.minOrderQuantity),
              attributes: [],
              units: [{ unitName: baseUnitName, isBaseUnit: true, conversionToBase: '1' }],
            },
            submittedById: user.id,
            reviewedById: isApproved ? user.id : null,
            reviewedAt: isApproved ? new Date() : null,
            effectiveFrom: isApproved ? new Date() : null,
          },
        });

        created.push(product);

        // Collect initial stock opening balance if requested
        const productStockEntries: Array<{ location: any; quantity: number }> = [];

        if (Array.isArray(item.initialStocks) && item.initialStocks.length > 0) {
          for (const s of item.initialStocks) {
            const loc = findStockLocation(s.locationId) || findStockLocation(s.facilityName) || defaultLocation;
            const q = Number(s.quantity);
            if (loc && q > 0) {
              productStockEntries.push({ location: loc, quantity: q });
            }
          }
        } else if (item.initialStockQuantity && Number(item.initialStockQuantity) > 0) {
          const loc = findStockLocation(item.locationId) || findStockLocation(item.facilityName) || defaultLocation || (
            itemProjectId ? findStockLocation(itemProjectId) : undefined
          );
          if (loc) {
            productStockEntries.push({ location: loc, quantity: Number(item.initialStockQuantity) });
          }
        }

        for (const entry of productStockEntries) {
          stockPostLines.push({
            locationId: entry.location.id,
            productId: product.id,
            direction: 'IN',
            quantity: entry.quantity,
            unitName: baseUnitName,
            condition: StockCondition.USABLE,
          });
        }
      }

      if (this.ledgerService && stockPostLines.length > 0) {
        await this.ledgerService.postTransaction(
          {
            transactionType: TransactionType.STOCK_IN,
            reason: 'Initial bulk catalog opening stock import',
            idempotencyKey: `bulk_init_stock_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
            lines: stockPostLines,
          },
          user.id,
          tx,
        );

        if (tx.auditEvent) {
          await tx.auditEvent.create({
            data: {
              actorUserId: user.id,
              action: 'BULK_OPENING_STOCK_POSTED',
              entityType: 'InventoryBalance',
              reason: `Bulk catalog upload posted opening stock for ${stockPostLines.length} product-location balances`,
            },
          });
        }
      }
    });

    this.invalidateCache();
    return {
      totalCreated: created.length,
      totalSkipped: skipped.length,
      totalStocked: stockPostLines.length,
      totalUnitsStocked: stockPostLines.reduce((sum, l) => sum + Number(l.quantity), 0),
      created,
      skipped,
    };
  }

  async proposeVersion(id: string, dto: ProposeProductVersionDto, user: AuthenticatedUser) {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException('Store Admin cannot edit products');
    }
    this.validateUnits(dto);

    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { attributes: true, units: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    if (product.status !== ProductStatus.APPROVED) {
      throw new ConflictException('Only an approved product can be edited');
    }
    // isManufactured is freely editable by Super Admin and Project Admin

    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (product.ownerScope !== CatalogScope.PROJECT || product.projectId !== dbUser?.projectId) {
        throw new ForbiddenException('You can only edit products in your project catalog');
      }
    }

    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
      include: { parent: true },
    });
    if (!category) throw new NotFoundException('Category not found');
    const rootScope = category.parent ? category.parent.ownerScope : category.ownerScope;
    const rootProjectId = category.parent ? category.parent.projectId : category.projectId;
    if (
      (product.ownerScope === CatalogScope.COMPANY && (category.ownerScope !== CatalogScope.COMPANY || rootScope !== CatalogScope.COMPANY)) ||
      (product.ownerScope === CatalogScope.PROJECT && category.id !== product.categoryId &&
        (category.ownerScope !== CatalogScope.PROJECT || category.projectId !== product.projectId || rootProjectId !== product.projectId))
    ) {
      throw new ForbiddenException('Choose a category available in this catalog');
    }

    await this.assertUniqueProductName(dto.name, id);

    const duplicateKey = computeDuplicateKey({
      ownerScope: product.ownerScope,
      projectId: product.projectId,
      name: dto.name,
      categoryId: dto.categoryId,
      brand: dto.brand,
      attributes: dto.attributes,
    });
    const duplicate = await this.prisma.product.findUnique({ where: { duplicateKey } });
    if (duplicate && duplicate.id !== id) {
      throw new ConflictException('An identical product already exists in this catalog');
    }

    const pendingVersion = await this.prisma.productVersion.findFirst({
      where: { productId: id, status: ProductVersionStatus.PENDING_APPROVAL },
      select: { id: true },
    });
    if (pendingVersion) {
      throw new ConflictException('This product already has a change awaiting approval');
    }

    let latestVersion = await this.prisma.productVersion.findFirst({
      where: { productId: id },
      orderBy: { versionNumber: 'desc' },
    });
    if (!latestVersion) {
      const currentSnapshot = {
        name: product.name,
        kind: product.kind,
        isManufactured: product.isManufactured,
        brand: product.brand,
        description: product.description,
        categoryId: product.categoryId,
        quantityPrecision: product.quantityPrecision,
        allowFractional: product.allowFractional,
        minQuantity: product.minQuantity.toString(),
        minOrderQuantity: (product.minOrderQuantity || 1).toString(),
        attributes: product.attributes.map(({ attributeName, value, unit, sortOrder }) => ({ attributeName, value, unit, sortOrder })),
        units: product.units.filter((unit) => unit.status === UnitStatus.ACTIVE).map(({ unitName, isBaseUnit, conversionToBase }) => ({ unitName, isBaseUnit, conversionToBase: conversionToBase.toString() })),
      };
      latestVersion = await this.prisma.productVersion.create({
        data: {
          productId: id,
          versionNumber: 1,
          status: ProductVersionStatus.APPROVED,
          specification: currentSnapshot,
          submittedById: user.id,
          reviewedById: product.approvedById || user.id,
          reviewedAt: product.approvedAt || product.createdAt,
          effectiveFrom: product.approvedAt || product.createdAt,
        },
      });
    }

    const version = await this.prisma.productVersion.create({
      data: {
        productId: id,
        versionNumber: latestVersion.versionNumber + 1,
        status: ProductVersionStatus.PENDING_APPROVAL,
        specification: this.specificationSnapshot(dto),
        changeReason: dto.changeReason?.trim() || null,
        submittedById: user.id,
      },
      select: {
        id: true,
        productId: true,
        versionNumber: true,
        status: true,
        changeReason: true,
        createdAt: true,
      },
    });

    this.invalidateCache();
    return version;
  }

  async reviewVersion(productId: string, versionId: string, dto: ApproveProductDto, approver: AuthenticatedUser) {
    if (approver.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can review product changes');
    }
    if (dto.decision === ApprovalDecision.REJECT && !dto.reason?.trim()) {
      throw new BadRequestException('A reason is required when rejecting product changes');
    }

    const version = await this.prisma.productVersion.findUnique({
      where: { id: versionId },
      include: { product: true },
    });
    if (!version || version.productId !== productId) throw new NotFoundException('Product change not found');
    if (version.status !== ProductVersionStatus.PENDING_APPROVAL) {
      throw new ConflictException('This product change has already been reviewed');
    }

    const now = new Date();
    if (dto.decision === ApprovalDecision.REJECT) {
      return this.prisma.productVersion.update({
        where: { id: versionId },
        data: {
          status: ProductVersionStatus.REJECTED,
          reviewedById: approver.id,
          reviewedAt: now,
          rejectionReason: dto.reason!.trim(),
        },
        select: { id: true, productId: true, versionNumber: true, status: true, rejectionReason: true },
      });
    }

    const specification = version.specification as unknown as {
      name: string; kind: 'RAW_MATERIAL' | 'MANUFACTURED_PRODUCT'; isManufactured?: boolean; brand: string | null; description: string | null; categoryId: string;
      quantityPrecision: number; allowFractional: boolean;
      minQuantity: string; minOrderQuantity?: string; attributes: Array<{ attributeName: string; value: string; unit: string | null; sortOrder: number }>;
      units: Array<{ unitName: string; isBaseUnit: boolean; conversionToBase: string }>;
    };

    const duplicateKey = computeDuplicateKey({
      ownerScope: version.product.ownerScope,
      projectId: version.product.projectId,
      name: specification.name,
      categoryId: specification.categoryId,
      brand: specification.brand,
      attributes: specification.attributes,
    });

    const reviewed = await this.prisma.$transaction(async (tx) => {
      await this.assertUniqueProductName(specification.name, productId, tx);
      const duplicate = await tx.product.findUnique({ where: { duplicateKey } });
      if (duplicate && duplicate.id !== productId) {
        throw new ConflictException('An identical product already exists in this catalog');
      }

      await tx.product.update({
        where: { id: productId },
        data: {
          name: specification.name,
          kind: specification.isManufactured ? ProductKind.MANUFACTURED_PRODUCT : (specification.kind || ProductKind.RAW_MATERIAL),
          isManufactured: Boolean(specification.isManufactured ?? (specification.kind === ProductKind.MANUFACTURED_PRODUCT)),
          brand: specification.brand,
          description: specification.description,
          categoryId: specification.categoryId,
          quantityPrecision: specification.quantityPrecision,
          allowFractional: specification.allowFractional,
          minQuantity: new Prisma.Decimal(specification.minQuantity),
          minOrderQuantity: new Prisma.Decimal(specification.minOrderQuantity || 1),
          duplicateKey,
          attributes: {
            deleteMany: {},
            create: specification.attributes,
          },
          units: {
            updateMany: {
              where: { status: UnitStatus.ACTIVE },
              data: { status: UnitStatus.SUPERSEDED, effectiveTo: now },
            },
            create: specification.units.map((unit) => ({
              ...unit,
              conversionToBase: new Prisma.Decimal(unit.conversionToBase),
              effectiveFrom: now,
            })),
          },
        },
      });

      return tx.productVersion.update({
        where: { id: versionId },
        data: {
          status: ProductVersionStatus.APPROVED,
          reviewedById: approver.id,
          reviewedAt: now,
          effectiveFrom: now,
        },
        select: { id: true, productId: true, versionNumber: true, status: true, effectiveFrom: true },
      });
    });

    this.invalidateCache();
    return reviewed;
  }

  async findAll(
    user: AuthenticatedUser,
    filters?: { status?: ProductStatus; categoryId?: string; search?: string },
  ) {
    const cacheKey = `${user.role}_${user.id}_${filters?.status || ''}_${filters?.categoryId || ''}_${filters?.search || ''}`;
    const cached = this.productsCache.get(cacheKey);
    const now = Date.now();
    if (cached && now < cached.expiresAt) {
      return cached.data;
    }

    const where: Prisma.ProductWhereInput = {};

    if (filters?.status) {
      where.status = filters.status;
    }
    if (filters?.categoryId) {
      where.categoryId = filters.categoryId;
    }
    if (filters?.search) {
      where.name = { contains: filters.search, mode: 'insensitive' };
    }

    let results: any[] = [];
    if (user.role === UserRole.SUPER_ADMIN) {
      // Super Admin sees all
      results = await this.prisma.product.findMany({
        where,
        include: {
          category: true,
          attributes: true,
          units: true,
          project: { select: { id: true, name: true } },
          versions: {
            where: { status: ProductVersionStatus.PENDING_APPROVAL },
            select: { id: true, versionNumber: true, status: true, changeReason: true, createdAt: true },
            orderBy: { versionNumber: 'desc' },
            take: 1,
          },
        },
        orderBy: { name: 'asc' },
      });
    } else if (user.role === UserRole.STORE_ADMIN) {
      const warehouseId = user.warehouseId !== undefined
        ? user.warehouseId
        : (await this.prisma.user.findUnique({
            where: { id: user.id },
            select: { warehouseId: true },
          }))?.warehouseId;
      if (!warehouseId) {
        return [];
      }

      // Store Admins handle approved company raw materials to stock, inspect, and dispatch.
      where.ownerScope = CatalogScope.COMPANY;
      where.status = ProductStatus.APPROVED;

      results = await this.prisma.product.findMany({
        where,
        include: {
          category: true,
          attributes: true,
          units: true,
          versions: {
            where: { status: ProductVersionStatus.PENDING_APPROVAL },
            select: { id: true, versionNumber: true, status: true, changeReason: true, createdAt: true },
            orderBy: { versionNumber: 'desc' },
            take: 1,
          },
        },
        orderBy: { name: 'asc' },
      });
    } else if (user.role === UserRole.PROJECT_ADMIN) {
      const projectOrgId =
        user.projectId ||
        (
          await this.prisma.user.findUnique({
            where: { id: user.id },
            select: { projectId: true },
          })
        )?.projectId ||
        '';

      // Project Admin sees approved company products OR products for their project
      results = await this.prisma.product.findMany({
        where: {
          AND: [
            where,
            {
              OR: [
                { ownerScope: CatalogScope.COMPANY, status: ProductStatus.APPROVED },
                { ownerScope: CatalogScope.PROJECT, projectId: projectOrgId },
              ],
            },
          ],
        },
        include: {
          category: true,
          attributes: true,
          units: true,
          versions: {
            where: { status: ProductVersionStatus.PENDING_APPROVAL },
            select: { id: true, versionNumber: true, status: true, changeReason: true, createdAt: true },
            orderBy: { versionNumber: 'desc' },
            take: 1,
          },
        },
        orderBy: { name: 'asc' },
      });
    }

    // Prune expired entries and cap cache size to prevent unbounded memory growth
    const maxEntries = 200;
    if (this.productsCache.size >= maxEntries) {
      for (const [k, entry] of this.productsCache) {
        if (entry.expiresAt <= now) {
          this.productsCache.delete(k);
        }
      }
      if (this.productsCache.size >= maxEntries) {
        const oldestKey = this.productsCache.keys().next().value;
        if (oldestKey !== undefined) this.productsCache.delete(oldestKey);
      }
    }
    this.productsCache.set(cacheKey, { data: results, expiresAt: now + 30_000 });
    return results;
  }

  async getManufacturingOptions(
    user: AuthenticatedUser,
    explicitProjectId?: string,
  ) {
    if (
      user.role !== UserRole.PROJECT_ADMIN &&
      user.role !== UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Manufacturing options are available to Project Admins and Super Admins',
      );
    }

    let projectId =
      (user.role === UserRole.SUPER_ADMIN ? explicitProjectId : null) ||
      user.projectId ||
      (
        await this.prisma.user.findUnique({
          where: { id: user.id },
          select: { projectId: true },
        })
      )?.projectId;

    if (!projectId && user.role === UserRole.SUPER_ADMIN) {
      projectId = (await this.prisma.project.findFirst({ where: { status: 'ACTIVE' } }))?.id;
    }

    if (!projectId) {
      throw new ForbiddenException('Project Admin must belong to an organization');
    }

    const location = await this.prisma.stockLocation.findUnique({ where: { projectId } });
    const catalogScope: Prisma.ProductWhereInput = {
      OR: [
        { ownerScope: CatalogScope.COMPANY },
        { ownerScope: CatalogScope.PROJECT, projectId },
      ],
    };
    const allApprovedProducts = await this.prisma.product.findMany({
      where: {
        status: ProductStatus.APPROVED,
        ...catalogScope,
      },
      include: { category: true, attributes: true, units: true },
      orderBy: { name: 'asc' },
    });

    return {
      rawMaterials: location ? allApprovedProducts : [],
      manufacturedProducts: allApprovedProducts,
    };
  }

  async findById(id: string, user: AuthenticatedUser) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        attributes: true,
        units: true,
        project: { select: { id: true, name: true } },
        versions: {
          select: { id: true, versionNumber: true, status: true, changeReason: true, createdAt: true, effectiveFrom: true, rejectionReason: true },
          orderBy: { versionNumber: 'desc' },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (
        product.ownerScope === CatalogScope.PROJECT &&
        product.projectId !== dbUser?.projectId
      ) {
        throw new ForbiddenException('Access denied to other project products');
      }
    } else if (user.role === UserRole.STORE_ADMIN) {
      if (
        product.ownerScope !== CatalogScope.COMPANY ||
        product.kind !== ProductKind.RAW_MATERIAL
      ) {
        throw new ForbiddenException('Store Admins can only access company raw materials');
      }
      if (product.status !== ProductStatus.APPROVED) {
        throw new ForbiddenException('Store Admin cannot view unapproved products');
      }
    }

    return product;
  }

  async reviewProduct(id: string, dto: ApproveProductDto, approver: AuthenticatedUser) {
    if (approver.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can approve or reject products');
    }

    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (product.status !== ProductStatus.PENDING_APPROVAL) {
      throw new ConflictException(
        `Product is not in PENDING_APPROVAL state (current state: ${product.status})`,
      );
    }

    if (dto.decision === ApprovalDecision.REJECT && !dto.reason) {
      throw new BadRequestException('Rejection reason is required when rejecting a product');
    }

    const now = new Date();
    const reviewed = await this.prisma.$transaction(async (tx) => {
      const productResult = await tx.product.update({
        where: { id },
        data: {
          status:
            dto.decision === ApprovalDecision.APPROVE
              ? ProductStatus.APPROVED
              : ProductStatus.REJECTED,
          approvedById: dto.decision === ApprovalDecision.APPROVE ? approver.id : null,
          approvedAt: dto.decision === ApprovalDecision.APPROVE ? now : null,
          rejectionReason:
            dto.decision === ApprovalDecision.REJECT ? dto.reason?.trim() : null,
        },
        include: {
          category: true,
          attributes: true,
          units: true,
        },
      });
      await tx.productVersion.updateMany({
        where: { productId: id, versionNumber: 1, status: ProductVersionStatus.PENDING_APPROVAL },
        data: {
          status: dto.decision === ApprovalDecision.APPROVE
            ? ProductVersionStatus.APPROVED
            : ProductVersionStatus.REJECTED,
          reviewedById: approver.id,
          reviewedAt: now,
          effectiveFrom: dto.decision === ApprovalDecision.APPROVE ? now : null,
          rejectionReason: dto.decision === ApprovalDecision.REJECT ? dto.reason?.trim() : null,
        },
      });
      return productResult;
    });
    await this.notificationsService.notifyProjectAdmins(
      product.projectId,
      dto.decision === ApprovalDecision.APPROVE ? 'Product approved' : 'Product rejected',
      dto.decision === ApprovalDecision.APPROVE
        ? `Your product “${product.name}” was approved and is ready to use.`
        : `Your product “${product.name}” was rejected. Reason: ${dto.reason}`,
      'PRODUCT',
      product.id,
    );
    this.invalidateCache();
    return reviewed;
  }

  async delete(id: string, user: AuthenticatedUser) {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException('Store Admin cannot delete products');
    }

    const product = await this.prisma.product.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        ownerScope: true,
        projectId: true,
        categoryId: true,
        status: true,
      },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (
        !dbUser?.projectId ||
        product.ownerScope !== CatalogScope.PROJECT ||
        product.projectId !== dbUser.projectId
      ) {
        throw new ForbiddenException('Project Admin can only delete products owned by their project');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const activeBalances = await tx.inventoryBalance.findMany({
        where: {
          productId: id,
          OR: [
            { usableQty: { gt: 0 } },
            { reservedQty: { gt: 0 } },
          ],
        },
        select: {
          id: true,
          locationId: true,
        },
      });

      if (activeBalances.length > 0) {
        throw new ConflictException(
          `Cannot delete product "${product.name}" because active stock is present in ${activeBalances.length} warehouse/location(s). Clear or transfer all stock before deleting.`,
        );
      }

      if (tx.reservation) {
        const activeReservationsCount = await tx.reservation.count({
          where: {
            productId: id,
            status: 'ACTIVE',
          },
        });
        if (activeReservationsCount > 0) {
          throw new ConflictException(
            `Cannot delete product "${product.name}" because it has ${activeReservationsCount} active stock reservation(s).`,
          );
        }
      }

      const restrictedChecks: Array<{ label: string; count: number }> = [];
      if (tx.ledgerEntry) {
        restrictedChecks.push({ label: 'ledger entries', count: await tx.ledgerEntry.count({ where: { productId: id } }) });
      }
      if (tx.stockRequestLine) {
        restrictedChecks.push({ label: 'stock requests', count: await tx.stockRequestLine.count({ where: { productId: id } }) });
      }
      if (tx.shipmentLine) {
        restrictedChecks.push({ label: 'shipments', count: await tx.shipmentLine.count({ where: { productId: id } }) });
      }
      if (tx.productionInput || tx.productionOutput) {
        const prodIn = tx.productionInput ? await tx.productionInput.count({ where: { productId: id } }) : 0;
        const prodOut = tx.productionOutput ? await tx.productionOutput.count({ where: { productId: id } }) : 0;
        restrictedChecks.push({ label: 'production runs', count: prodIn + prodOut });
      }
      if (tx.departmentIssue || tx.departmentReturn) {
        const deptIssue = tx.departmentIssue ? await tx.departmentIssue.count({ where: { productId: id } }) : 0;
        const deptReturn = tx.departmentReturn ? await tx.departmentReturn.count({ where: { productId: id } }) : 0;
        restrictedChecks.push({ label: 'department issues/returns', count: deptIssue + deptReturn });
      }
      if (tx.reservation) {
        restrictedChecks.push({ label: 'reservations', count: await tx.reservation.count({ where: { productId: id } }) });
      }

      const blockingRefs = restrictedChecks.filter((c) => c.count > 0).map((c) => c.label);
      if (blockingRefs.length > 0) {
        throw new ConflictException(
          `Cannot delete product "${product.name}" because it is referenced by existing ${blockingRefs.join(', ')}.`,
        );
      }

      await tx.product.delete({ where: { id } });

      if (tx.auditEvent) {
        await tx.auditEvent.create({
          data: {
            actorUserId: user.id,
            action: 'PRODUCT_DELETED',
            entityType: 'Product',
            entityId: id,
            beforeJson: {
              id: product.id,
              name: product.name,
              ownerScope: product.ownerScope,
              projectId: product.projectId,
              categoryId: product.categoryId,
              status: product.status,
            },
            reason: `Deleted product "${product.name}"`,
          },
        });
      }
    });

    this.invalidateCache();
    return { success: true, message: `Product "${product.name}" deleted successfully` };
  }
}
