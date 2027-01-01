import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CatalogScope,
  Prisma,
  ProcessConsumableCalcMode,
  ProcessConsumableSource,
  ProcessLogStatus,
  ProductStatus,
  TransactionType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from '../inventory/ledger.service';
import { ReservationsService } from '../requests/reservations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import {
  buildMonthlyConsumablesRollup,
  calculatePlannedConsumables,
} from './process-calculator';
import {
  normalizeFieldConfig,
  normalizeProcessCode,
  PROCESS_STARTER_TEMPLATES,
} from './process-templates';
import type {
  CreateProcessDefinitionDto,
  ProcessConsumableRuleInputDto,
  ProcessLogDecisionDto,
  QueryMonthlyConsumablesDto,
  QueryProcessLogsDto,
  ReplaceProcessRulesDto,
  SaveProcessLogDto,
  UpdateProcessDefinitionDto,
} from './dto/process.dto';
import { buildDateFilter } from '../common/date-filter.util';

const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

function sanitizeExcelCell(val: unknown): string | number {
  if (typeof val === 'number') return val;
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function parseDateOnly(raw: string, fieldName: string): Date {
  const trimmed = raw?.trim();
  if (!trimmed) throw new BadRequestException(`${fieldName} is required`);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00.000Z`)
    : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`Invalid ${fieldName} date`);
  }
  return parsed;
}

function parseOptionalDate(raw: string | null | undefined, fieldName: string): Date | null {
  if (!raw || !raw.trim()) return null;
  return parseDateOnly(raw, fieldName);
}

function toPositiveDecimal(value: number | string, label: string, allowZero = false): Prisma.Decimal {
  let dec: Prisma.Decimal;
  try {
    dec = new Prisma.Decimal(value);
  } catch {
    throw new BadRequestException(`Invalid numeric quantity for ${label}`);
  }
  if (!dec.isFinite()) {
    throw new BadRequestException(`Invalid numeric quantity for ${label}`);
  }
  if (allowZero ? dec.isNegative() : dec.lte(0)) {
    throw new BadRequestException(
      allowZero ? `${label} cannot be negative` : `${label} must be greater than zero`,
    );
  }
  return dec.toDecimalPlaces(4);
}

const DEFINITION_INCLUDE = {
  rules: {
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
    include: {
      product: {
        select: {
          id: true,
          name: true,
          brand: true,
          quantityPrecision: true,
          allowFractional: true,
          units: {
            where: { status: 'ACTIVE' as const },
            select: { id: true, unitName: true, isBaseUnit: true, conversionToBase: true },
          },
        },
      },
      unit: {
        select: { id: true, unitName: true, isBaseUnit: true, conversionToBase: true, status: true },
      },
    },
  },
  _count: {
    select: { logs: true },
  },
};

const LOG_INCLUDE = {
  processDefinition: {
    select: {
      id: true,
      name: true,
      code: true,
      tracksInventory: true,
      fieldConfigJson: true,
    },
  },
  project: { select: { id: true, name: true } },
  staffMember: { select: { id: true, staffNumber: true, fullName: true, roleTitle: true } },
  validationAttachment: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } },
  submittedBy: { select: { id: true, username: true, fullName: true, role: true } },
  approvedBy: { select: { id: true, username: true, fullName: true, role: true } },
  items: {
    orderBy: [{ sortOrder: 'asc' as const }],
    include: {
      department: { select: { id: true, name: true } },
    },
  },
  consumables: {
    orderBy: [{ sortOrder: 'asc' as const }],
    include: {
      product: {
        select: { id: true, name: true, brand: true, quantityPrecision: true },
      },
      unit: {
        select: { id: true, unitName: true, isBaseUnit: true, conversionToBase: true },
      },
      rule: {
        select: { id: true, calcMode: true, matchItemType: true, label: true },
      },
    },
  },
};

@Injectable()
export class ProcessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly reservationsService: ReservationsService,
    private readonly notificationsService: NotificationsService,
    private readonly storageService: StorageService,
  ) {}

  private assertAllowedRole(user: AuthenticatedUser): void {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException('Store Admin cannot access project daily process logs');
    }
    if (user.role !== UserRole.PROJECT_ADMIN && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Not authorized to access process logs');
    }
  }

  private async resolveProjectId(
    user: AuthenticatedUser,
    requestedProjectId?: string | null,
    requireProject = true,
  ): Promise<string | undefined> {
    this.assertAllowedRole(user);

    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (!dbUser?.projectId) {
        throw new ForbiddenException('Project Admin is not assigned to any project');
      }
      if (requestedProjectId && requestedProjectId !== dbUser.projectId) {
        throw new ForbiddenException('Access denied to another project’s process logs');
      }
      return dbUser.projectId;
    }

    if (requestedProjectId) {
      return requestedProjectId;
    }
    if (requireProject) {
      throw new BadRequestException('projectId is required');
    }
    return undefined;
  }

  private async getProjectLocationOrThrow(tx: Prisma.TransactionClient, projectId: string) {
    const location = await tx.stockLocation.findUnique({
      where: { projectId },
    });
    if (!location) {
      throw new BadRequestException('This project has no stock location configured');
    }
    return location;
  }

  private async validateProductAndUnit(
    tx: Prisma.TransactionClient,
    projectId: string,
    productId: string,
    unitId: string,
    qty?: Prisma.Decimal,
  ) {
    const product = await tx.product.findUnique({
      where: { id: productId },
      include: { units: true },
    });
    if (!product) {
      throw new NotFoundException('Selected consumable product was not found');
    }
    if (product.status !== ProductStatus.APPROVED) {
      throw new BadRequestException(
        `Consumable "${product.name}" is not approved (status: ${product.status})`,
      );
    }
    if (product.ownerScope === CatalogScope.PROJECT && product.projectId !== projectId) {
      throw new ForbiddenException('Cannot use a consumable product from another project');
    }

    const unit = product.units.find((u) => u.id === unitId && u.status === 'ACTIVE');
    if (!unit) {
      throw new NotFoundException(
        `Selected unit is not active or configured for product "${product.name}"`,
      );
    }

    const conversionToBaseSnapshot = new Prisma.Decimal(unit.conversionToBase);
    let baseQuantity = new Prisma.Decimal(0);
    if (qty !== undefined) {
      baseQuantity = qty.mul(conversionToBaseSnapshot).toDecimalPlaces(4);
      if (product.quantityPrecision === 0 && !baseQuantity.isInteger()) {
        throw new BadRequestException(
          `Product "${product.name}" requires whole-unit quantities. Base quantity ${baseQuantity} is fractional.`,
        );
      }
    }

    return { product, unit, conversionToBaseSnapshot, baseQuantity };
  }

  // ==========================================
  // PROCESS DEFINITIONS & STARTER TEMPLATES
  // ==========================================

  getStarterTemplates() {
    return PROCESS_STARTER_TEMPLATES;
  }

  async listDefinitions(projectIdParam: string | undefined, includeInactive: boolean, user: AuthenticatedUser) {
    const projectId = await this.resolveProjectId(user, projectIdParam, false);
    const where: Prisma.ProcessDefinitionWhereInput = {};
    if (projectId) where.projectId = projectId;
    if (!includeInactive) where.isActive = true;

    return this.prisma.processDefinition.findMany({
      where,
      include: DEFINITION_INCLUDE,
      orderBy: [{ name: 'asc' }],
    });
  }

  async getDefinitionById(id: string, user: AuthenticatedUser) {
    this.assertAllowedRole(user);
    const def = await this.prisma.processDefinition.findUnique({
      where: { id },
      include: DEFINITION_INCLUDE,
    });
    if (!def) {
      throw new NotFoundException('Process definition not found');
    }
    if (user.role === UserRole.PROJECT_ADMIN) {
      const projectId = await this.resolveProjectId(user, undefined, true);
      if (def.projectId !== projectId) {
        throw new ForbiddenException('Cannot access process definitions from another project');
      }
    }
    return def;
  }

  async createDefinition(dto: CreateProcessDefinitionDto, user: AuthenticatedUser) {
    const projectId = (await this.resolveProjectId(user, dto.projectId, true))!;
    const template = dto.starterTemplate
      ? PROCESS_STARTER_TEMPLATES.find((t) => t.key === dto.starterTemplate)
      : undefined;

    if (dto.starterTemplate && !template) {
      throw new BadRequestException(`Unknown starter template: ${dto.starterTemplate}`);
    }

    const name = (dto.name ?? template?.name ?? '').trim();
    if (!name) {
      throw new BadRequestException('Process name is required');
    }
    const rawCode = dto.code ?? template?.code ?? name;
    const code = normalizeProcessCode(rawCode);
    if (!code) {
      throw new BadRequestException('A valid process code is required');
    }

    const existing = await this.prisma.processDefinition.findUnique({
      where: { projectId_code: { projectId, code } },
    });
    if (existing) {
      throw new ConflictException(`A process with code "${code}" already exists in this project`);
    }

    const fieldConfig = normalizeFieldConfig(
      dto.fieldConfig ? { ...(template?.fieldConfig ?? {}), ...dto.fieldConfig } : template?.fieldConfig,
    );

    const created = await this.prisma.processDefinition.create({
      data: {
        projectId,
        name,
        code,
        description: dto.description !== undefined ? dto.description?.trim() || null : template?.description ?? null,
        tracksInventory: dto.tracksInventory ?? template?.tracksInventory ?? true,
        fieldConfigJson: fieldConfig as unknown as Prisma.InputJsonValue,
        createdById: user.id,
      },
      include: DEFINITION_INCLUDE,
    });

    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user.id,
        action: 'PROCESS_DEFINITION_CREATED',
        entityType: 'ProcessDefinition',
        entityId: created.id,
        afterJson: { projectId, name: created.name, code: created.code, tracksInventory: created.tracksInventory },
      },
    });

    return created;
  }

  async updateDefinition(id: string, dto: UpdateProcessDefinitionDto, user: AuthenticatedUser) {
    const existing = await this.getDefinitionById(id, user);

    let nextCode = existing.code;
    if (dto.code !== undefined && dto.code.trim()) {
      nextCode = normalizeProcessCode(dto.code);
      if (!nextCode) throw new BadRequestException('Invalid process code');
      if (nextCode !== existing.code) {
        const conflict = await this.prisma.processDefinition.findUnique({
          where: { projectId_code: { projectId: existing.projectId, code: nextCode } },
        });
        if (conflict && conflict.id !== existing.id) {
          throw new ConflictException(`Process code "${nextCode}" is already used in this project`);
        }
      }
    }

    const mergedFieldConfig = dto.fieldConfig
      ? normalizeFieldConfig({
          ...normalizeFieldConfig(existing.fieldConfigJson),
          ...dto.fieldConfig,
        })
      : normalizeFieldConfig(existing.fieldConfigJson);

    const updated = await this.prisma.processDefinition.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        code: nextCode,
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.tracksInventory !== undefined ? { tracksInventory: dto.tracksInventory } : {}),
        fieldConfigJson: mergedFieldConfig as unknown as Prisma.InputJsonValue,
        ...(dto.lastCartridgeNo !== undefined ? { lastCartridgeNo: dto.lastCartridgeNo?.trim() || null } : {}),
        ...(dto.lastCartridgeExpiry !== undefined
          ? { lastCartridgeExpiry: parseOptionalDate(dto.lastCartridgeExpiry, 'cartridgeExpiry') }
          : {}),
      },
      include: DEFINITION_INCLUDE,
    });

    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user.id,
        action: 'PROCESS_DEFINITION_UPDATED',
        entityType: 'ProcessDefinition',
        entityId: updated.id,
        beforeJson: { name: existing.name, code: existing.code, isActive: existing.isActive, tracksInventory: existing.tracksInventory },
        afterJson: { name: updated.name, code: updated.code, isActive: updated.isActive, tracksInventory: updated.tracksInventory },
      },
    });

    return updated;
  }

  async replaceRules(id: string, dto: ReplaceProcessRulesDto, user: AuthenticatedUser) {
    const def = await this.getDefinitionById(id, user);
    const rules: ProcessConsumableRuleInputDto[] = dto.rules ?? [];

    const updated = await this.prisma.$transaction(async (tx) => {
      // Soft-deactivate old rules so historical ProcessLogConsumable references remain intact
      await tx.processConsumableRule.updateMany({
        where: { processDefinitionId: def.id, isActive: true },
        data: { isActive: false },
      });

      for (let i = 0; i < rules.length; i += 1) {
        const rule = rules[i];
        const qty = toPositiveDecimal(
          rule.quantityPerUnit,
          rule.label || `Rule #${i + 1}`,
          rule.calcMode === ProcessConsumableCalcMode.MANUAL,
        );
        const usesPerQuantity =
          rule.calcMode === ProcessConsumableCalcMode.PER_ITEM_TOTAL ||
          rule.calcMode === ProcessConsumableCalcMode.PER_ITEM_MATCH;
        const perQty = usesPerQuantity
          ? toPositiveDecimal(
              rule.perQuantity ?? 1,
              `${rule.label || `Rule #${i + 1}`} per-item quantity`,
              false,
            )
          : new Prisma.Decimal(1);

        await this.validateProductAndUnit(tx, def.projectId, rule.productId, rule.unitId);

        if (rule.calcMode === ProcessConsumableCalcMode.PER_ITEM_MATCH && !rule.matchItemType?.trim()) {
          throw new BadRequestException(
            `Rule #${i + 1}: matchItemType is required when calcMode is PER_ITEM_MATCH`,
          );
        }

        await tx.processConsumableRule.create({
          data: {
            processDefinitionId: def.id,
            productId: rule.productId,
            unitId: rule.unitId,
            calcMode: rule.calcMode,
            matchItemType:
              rule.calcMode === ProcessConsumableCalcMode.PER_ITEM_MATCH
                ? rule.matchItemType?.trim() || null
                : null,
            quantityPerUnit: qty,
            perQuantity: perQty,
            label: rule.label?.trim() || null,
            sortOrder: rule.sortOrder ?? i,
            isActive: true,
          },
        });
      }

      return tx.processDefinition.findUnique({
        where: { id: def.id },
        include: DEFINITION_INCLUDE,
      });
    });

    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user.id,
        action: 'PROCESS_RULES_UPDATED',
        entityType: 'ProcessDefinition',
        entityId: def.id,
        afterJson: { activeRuleCount: rules.length },
      },
    });

    return updated;
  }

  // ==========================================
  // DAILY PROCESS LOGS
  // ==========================================

  async listLogs(query: QueryProcessLogsDto, user: AuthenticatedUser) {
    const projectId = await this.resolveProjectId(user, query.projectId, false);
    const where: Prisma.ProcessLogWhereInput = {};

    if (projectId) where.projectId = projectId;
    if (query.processDefinitionId) where.processDefinitionId = query.processDefinitionId;
    if (query.status) where.status = query.status;
    if (query.departmentId) {
      where.items = { some: { departmentId: query.departmentId } };
    }
    if (query.startDate || query.endDate) {
      const dateFilter = buildDateFilter(query.startDate, query.endDate);
      if (dateFilter) where.logDate = dateFilter;
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { cycleOrLoadNo: { contains: q, mode: 'insensitive' } },
        { cartridgeNo: { contains: q, mode: 'insensitive' } },
        { validationCode: { contains: q, mode: 'insensitive' } },
        { technicianName: { contains: q, mode: 'insensitive' } },
        { remarks: { contains: q, mode: 'insensitive' } },
        { items: { some: { itemType: { contains: q, mode: 'insensitive' } } } },
        { items: { some: { department: { name: { contains: q, mode: 'insensitive' } } } } },
      ];
    }

    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const page = Math.max(Number(query.page) || 1, 1);

    const [logs, total] = await Promise.all([
      this.prisma.processLog.findMany({
        where,
        include: LOG_INCLUDE,
        orderBy: [{ logDate: 'desc' }, { createdAt: 'desc' }],
        take: limit,
        skip: (page - 1) * limit,
      }),
      this.prisma.processLog.count({ where }),
    ]);

    return { data: logs, total, page, limit };
  }

  async getLogById(id: string, user: AuthenticatedUser) {
    this.assertAllowedRole(user);
    const log = await this.prisma.processLog.findUnique({
      where: { id },
      include: LOG_INCLUDE,
    });
    if (!log) {
      throw new NotFoundException('Process log not found');
    }
    if (user.role === UserRole.PROJECT_ADMIN) {
      const projectId = await this.resolveProjectId(user, undefined, true);
      if (log.projectId !== projectId) {
        throw new ForbiddenException('Cannot access process logs from another project');
      }
    }
    return log;
  }

  private async buildValidatedLogChildren(
    tx: Prisma.TransactionClient,
    projectId: string,
    processDefinition: {
      id: string;
      tracksInventory: boolean;
      rules: Array<{
        id: string;
        productId: string;
        unitId: string;
        calcMode: ProcessConsumableCalcMode;
        matchItemType: string | null;
        quantityPerUnit: Prisma.Decimal;
        perQuantity?: Prisma.Decimal;
        label: string | null;
        sortOrder: number;
        isActive: boolean;
      }>;
    },
    dto: SaveProcessLogDto,
  ) {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Add at least one item row to the process log');
    }

    // Validate departments belong to this project
    const deptIds = Array.from(
      new Set(dto.items.map((item) => item.departmentId).filter((id): id is string => Boolean(id))),
    );
    if (deptIds.length > 0) {
      const depts = await tx.department.findMany({
        where: { id: { in: deptIds }, projectId },
        select: { id: true },
      });
      const validDeptIds = new Set(depts.map((d) => d.id));
      for (const id of deptIds) {
        if (!validDeptIds.has(id)) {
          throw new ForbiddenException('One or more selected departments do not belong to this project');
        }
      }
    }

    const validatedItems = dto.items.map((item, idx) => {
      const itemType = item.itemType?.trim();
      if (!itemType) {
        throw new BadRequestException(`Item row #${idx + 1} is missing an item name/type`);
      }
      const quantity = toPositiveDecimal(item.quantity, `Item row #${idx + 1} qty`, false);
      const issuedQuantity =
        item.issuedQuantity !== undefined && item.issuedQuantity !== null && String(item.issuedQuantity).trim() !== ''
          ? toPositiveDecimal(item.issuedQuantity, `Item row #${idx + 1} issued qty`, true)
          : null;

      return {
        departmentId: item.departmentId || null,
        itemType,
        quantity,
        issuedQuantity,
        notes: item.notes?.trim() || null,
        sortOrder: item.sortOrder ?? idx,
      };
    });

    // Authoritative server-side planned quantity calculation from active rules
    const plannedLines = calculatePlannedConsumables(processDefinition.rules, validatedItems);
    const plannedByRuleId = new Map(plannedLines.map((line) => [line.ruleId, line]));
    const providedConsumables = dto.consumables ?? [];

    const validatedConsumables: Array<{
      ruleId: string | null;
      productId: string;
      unitId: string;
      plannedQty: Prisma.Decimal;
      actualQty: Prisma.Decimal;
      baseQuantity: Prisma.Decimal;
      unitNameSnapshot: string;
      conversionToBaseSnapshot: Prisma.Decimal;
      source: ProcessConsumableSource;
      varianceReason: string | null;
      sortOrder: number;
    }> = [];

    if (providedConsumables.length > 0) {
      for (let idx = 0; idx < providedConsumables.length; idx += 1) {
        const line = providedConsumables[idx];
        const actualQty = toPositiveDecimal(line.actualQty, `Consumable #${idx + 1} actual qty`, true);
        const matchedPlan = line.ruleId ? plannedByRuleId.get(line.ruleId) : undefined;
        const plannedQty = matchedPlan ? matchedPlan.plannedQty : new Prisma.Decimal(0);
        const source = matchedPlan
          ? matchedPlan.source
          : line.source === 'AUTO_FORMULA'
            ? ProcessConsumableSource.MANUAL
            : ProcessConsumableSource.MANUAL;

        if (actualQty.isZero() && plannedQty.isZero()) {
          continue; // skip empty manual rows
        }

        const { unit, conversionToBaseSnapshot, baseQuantity } = await this.validateProductAndUnit(
          tx,
          projectId,
          line.productId,
          line.unitId,
          actualQty,
        );

        validatedConsumables.push({
          ruleId: matchedPlan ? matchedPlan.ruleId : null,
          productId: line.productId,
          unitId: unit.id,
          plannedQty,
          actualQty,
          baseQuantity,
          unitNameSnapshot: unit.unitName,
          conversionToBaseSnapshot,
          source,
          varianceReason: line.varianceReason?.trim() || null,
          sortOrder: line.sortOrder ?? idx,
        });
      }
    } else if (processDefinition.tracksInventory) {
      // Auto-populate directly from server rules if caller omitted explicit consumable array
      for (let idx = 0; idx < plannedLines.length; idx += 1) {
        const line = plannedLines[idx];
        if (line.plannedQty.isZero()) continue;
        const { unit, conversionToBaseSnapshot, baseQuantity } = await this.validateProductAndUnit(
          tx,
          projectId,
          line.productId,
          line.unitId,
          line.plannedQty,
        );
        validatedConsumables.push({
          ruleId: line.ruleId,
          productId: line.productId,
          unitId: unit.id,
          plannedQty: line.plannedQty,
          actualQty: line.plannedQty,
          baseQuantity,
          unitNameSnapshot: unit.unitName,
          conversionToBaseSnapshot,
          source: line.source,
          varianceReason: null,
          sortOrder: idx,
        });
      }
    }

    return { validatedItems, validatedConsumables };
  }

  async createLogDraft(dto: SaveProcessLogDto, user: AuthenticatedUser) {
    const projectId = (await this.resolveProjectId(user, dto.projectId, true))!;
    const logDate = parseDateOnly(dto.logDate, 'logDate');

    return this.prisma.$transaction(async (tx) => {
      const def = await tx.processDefinition.findUnique({
        where: { id: dto.processDefinitionId },
        include: { rules: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }] } },
      });
      if (!def || !def.isActive) {
        throw new NotFoundException('Selected process definition was not found or is inactive');
      }
      if (def.projectId !== projectId) {
        throw new ForbiddenException('Selected process does not belong to this project');
      }

      if (dto.staffMemberId) {
        const staff = await tx.projectStaffMember.findUnique({
          where: { id: dto.staffMemberId },
          select: { projectId: true },
        });
        if (!staff || staff.projectId !== projectId) {
          throw new ForbiddenException('Selected staff member does not belong to this project');
        }
      }

      const { validatedItems, validatedConsumables } = await this.buildValidatedLogChildren(
        tx,
        projectId,
        def,
        dto,
      );

      const cartridgeNo = dto.cartridgeNo?.trim() || null;
      const cartridgeExpiry = parseOptionalDate(dto.cartridgeExpiry, 'cartridgeExpiry');

      const created = await tx.processLog.create({
        data: {
          projectId,
          processDefinitionId: def.id,
          status: ProcessLogStatus.DRAFT,
          logDate,
          cycleOrLoadNo: dto.cycleOrLoadNo?.trim() || null,
          cartridgeNo,
          cartridgeExpiry,
          receiptTime: dto.receiptTime?.trim() || null,
          startTime: dto.startTime?.trim() || null,
          sterilizeTime: dto.sterilizeTime?.trim() || null,
          endTime: dto.endTime?.trim() || null,
          outTime: dto.outTime?.trim() || null,
          outDate: parseOptionalDate(dto.outDate, 'outDate'),
          temperature: dto.temperature?.trim() || null,
          sterilizationDuration: dto.sterilizationDuration?.trim() || null,
          errorNote: dto.errorNote?.trim() || null,
          validationCode: dto.validationCode?.trim() || null,
          validationStatus: dto.validationStatus ?? null,
          technicianName: dto.technicianName?.trim() || null,
          staffMemberId: dto.staffMemberId || null,
          deptStaffName: dto.deptStaffName?.trim() || null,
          remarks: dto.remarks?.trim() || null,
          submittedById: user.id,
          items: { create: validatedItems },
          consumables: { create: validatedConsumables },
        },
        include: LOG_INCLUDE,
      });

      if (cartridgeNo) {
        await tx.processDefinition.update({
          where: { id: def.id },
          data: { lastCartridgeNo: cartridgeNo, lastCartridgeExpiry: cartridgeExpiry },
        });
      }

      return created;
    });
  }

  async updateLogDraft(id: string, dto: SaveProcessLogDto, user: AuthenticatedUser) {
    const existing = await this.getLogById(id, user);
    if (existing.status !== ProcessLogStatus.DRAFT) {
      throw new ConflictException('Only draft process logs can be edited');
    }
    const logDate = parseDateOnly(dto.logDate, 'logDate');

    return this.prisma.$transaction(async (tx) => {
      const fresh = await tx.processLog.findUnique({ where: { id: existing.id } });
      if (!fresh || fresh.status !== ProcessLogStatus.DRAFT) {
        throw new ConflictException('Only draft process logs can be edited');
      }

      const def = await tx.processDefinition.findUnique({
        where: { id: existing.processDefinitionId },
        include: { rules: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }] } },
      });
      if (!def) {
        throw new NotFoundException('Process definition not found');
      }

      if (dto.staffMemberId) {
        const staff = await tx.projectStaffMember.findUnique({
          where: { id: dto.staffMemberId },
          select: { projectId: true },
        });
        if (!staff || staff.projectId !== existing.projectId) {
          throw new ForbiddenException('Selected staff member does not belong to this project');
        }
      }

      const { validatedItems, validatedConsumables } = await this.buildValidatedLogChildren(
        tx,
        existing.projectId,
        def,
        dto,
      );

      await tx.processLogItem.deleteMany({ where: { processLogId: existing.id } });
      await tx.processLogConsumable.deleteMany({ where: { processLogId: existing.id } });

      const cartridgeNo = dto.cartridgeNo?.trim() || null;
      const cartridgeExpiry = parseOptionalDate(dto.cartridgeExpiry, 'cartridgeExpiry');

      const updated = await tx.processLog.update({
        where: { id: existing.id },
        data: {
          logDate,
          cycleOrLoadNo: dto.cycleOrLoadNo?.trim() || null,
          cartridgeNo,
          cartridgeExpiry,
          receiptTime: dto.receiptTime?.trim() || null,
          startTime: dto.startTime?.trim() || null,
          sterilizeTime: dto.sterilizeTime?.trim() || null,
          endTime: dto.endTime?.trim() || null,
          outTime: dto.outTime?.trim() || null,
          outDate: parseOptionalDate(dto.outDate, 'outDate'),
          temperature: dto.temperature?.trim() || null,
          sterilizationDuration: dto.sterilizationDuration?.trim() || null,
          errorNote: dto.errorNote?.trim() || null,
          validationCode: dto.validationCode?.trim() || null,
          validationStatus: dto.validationStatus ?? null,
          technicianName: dto.technicianName?.trim() || null,
          staffMemberId: dto.staffMemberId || null,
          deptStaffName: dto.deptStaffName?.trim() || null,
          remarks: dto.remarks?.trim() || null,
          items: { create: validatedItems },
          consumables: { create: validatedConsumables },
        },
        include: LOG_INCLUDE,
      });

      if (cartridgeNo) {
        await tx.processDefinition.update({
          where: { id: def.id },
          data: { lastCartridgeNo: cartridgeNo, lastCartridgeExpiry: cartridgeExpiry },
        });
      }

      return updated;
    });
  }

  async deleteLogDraft(id: string, user: AuthenticatedUser) {
    const existing = await this.getLogById(id, user);
    if (existing.status !== ProcessLogStatus.DRAFT) {
      throw new ConflictException('Only draft process logs can be deleted');
    }
    await this.prisma.processLog.delete({ where: { id: existing.id } });
    return { success: true };
  }

  private async postConsumablesToLedger(
    tx: Prisma.TransactionClient,
    log: {
      id: string;
      projectId: string;
      cycleOrLoadNo: string | null;
      processDefinition: { name: string };
      consumables: Array<{
        id: string;
        productId: string;
        actualQty: Prisma.Decimal;
        baseQuantity: Prisma.Decimal;
        unitNameSnapshot: string;
      }>;
    },
    locationId: string,
    actorId: string,
  ): Promise<string | null> {
    const nonZeroConsumables = log.consumables.filter((c) => c.actualQty.gt(0));
    if (nonZeroConsumables.length === 0) {
      return null;
    }

    const ledgerTx = await this.ledgerService.postTransaction(
      {
        transactionType: TransactionType.STOCK_OUT,
        sourceRefType: 'PROCESS_LOG',
        sourceRefId: log.id,
        idempotencyKey: `process-log:${log.id}`,
        reason: `Daily process log: ${log.processDefinition.name}${log.cycleOrLoadNo ? ` (Cycle ${log.cycleOrLoadNo})` : ''}`,
        lines: nonZeroConsumables.map((c) => ({
          locationId,
          productId: c.productId,
          condition: 'USABLE' as const,
          quantity: Number(c.actualQty.toString()),
          unitName: c.unitNameSnapshot,
          direction: 'OUT' as const,
        })),
      },
      actorId,
      tx,
    );

    return ledgerTx.id;
  }

  async submitLog(id: string, user: AuthenticatedUser) {
    const existing = await this.getLogById(id, user);
    if (existing.status !== ProcessLogStatus.DRAFT) {
      throw new ConflictException(`Process log is already ${existing.status}`);
    }

    const settings = await this.notificationsService.getSettings();
    const requiresApproval = settings.approvalRequirements.processLog;
    const isLogOnly = !existing.processDefinition.tracksInventory || existing.consumables.every((c) => c.actualQty.lte(0));

    const result = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.processLog.findUnique({
        where: { id: existing.id },
        include: LOG_INCLUDE,
      });
      if (!fresh || fresh.status !== ProcessLogStatus.DRAFT) {
        throw new ConflictException('Process log has already been submitted');
      }

      const now = new Date();
      const idempotencyKey = `process-log:${fresh.id}`;

      // Log-only entries (e.g., Exchange Book) require no inventory reservation/deduction
      if (isLogOnly && !requiresApproval) {
        const posted = await tx.processLog.update({
          where: { id: fresh.id },
          data: {
            status: ProcessLogStatus.POSTED,
            submittedAt: now,
            approvedById: user.id,
            approvedAt: now,
            idempotencyKey,
          },
          include: LOG_INCLUDE,
        });
        await tx.auditEvent.create({
          data: {
            actorUserId: user.id,
            action: 'PROCESS_LOG_POSTED',
            entityType: 'ProcessLog',
            entityId: posted.id,
            afterJson: { process: posted.processDefinition.name, autoPosted: true, logOnly: true },
          },
        });
        return { log: posted, lowStockTargets: [] as Array<{ productId: string; locationId: string }> };
      }

      const location = await this.getProjectLocationOrThrow(tx, fresh.projectId);
      const nonZeroConsumables = fresh.consumables.filter((c) => c.actualQty.gt(0));

      if (nonZeroConsumables.length > 0) {
        await this.reservationsService.reserveProcessLogConsumables(
          tx,
          location.id,
          nonZeroConsumables,
        );
      }

      if (requiresApproval) {
        const pending = await tx.processLog.update({
          where: { id: fresh.id },
          data: {
            status: ProcessLogStatus.PENDING_APPROVAL,
            submittedAt: now,
            idempotencyKey,
          },
          include: LOG_INCLUDE,
        });
        await tx.auditEvent.create({
          data: {
            actorUserId: user.id,
            action: 'PROCESS_LOG_SUBMITTED',
            entityType: 'ProcessLog',
            entityId: pending.id,
            afterJson: {
              process: pending.processDefinition.name,
              consumableCount: nonZeroConsumables.length,
              requiresApproval: true,
            },
          },
        });
        return { log: pending, lowStockTargets: [] as Array<{ productId: string; locationId: string }> };
      }

      // Auto-post path (when Super Admin disabled processLog approval)
      if (nonZeroConsumables.length > 0) {
        await this.reservationsService.consumeReservationsForProcessLog(tx, fresh.id);
      }
      const postedLedgerTxId = await this.postConsumablesToLedger(tx, fresh, location.id, user.id);

      const posted = await tx.processLog.update({
        where: { id: fresh.id },
        data: {
          status: ProcessLogStatus.POSTED,
          submittedAt: now,
          approvedById: user.id,
          approvedAt: now,
          idempotencyKey,
          postedLedgerTxId,
        },
        include: LOG_INCLUDE,
      });

      await tx.auditEvent.create({
        data: {
          actorUserId: user.id,
          action: 'PROCESS_LOG_POSTED',
          entityType: 'ProcessLog',
          entityId: posted.id,
          afterJson: {
            process: posted.processDefinition.name,
            postedLedgerTxId,
            autoPosted: true,
          },
        },
      });

      return {
        log: posted,
        lowStockTargets: nonZeroConsumables.map((c) => ({ productId: c.productId, locationId: location.id })),
      };
    });

    if (result.log.status === ProcessLogStatus.PENDING_APPROVAL) {
      await this.notificationsService.notifySuperAdmins(
        'Daily process log awaiting approval',
        `${result.log.processDefinition.name}${result.log.cycleOrLoadNo ? ` (Cycle ${result.log.cycleOrLoadNo})` : ''} submitted for review.`,
        'PROCESS_LOG',
        result.log.id,
      );
    } else if (result.lowStockTargets.length > 0) {
      const seen = new Set<string>();
      for (const target of result.lowStockTargets) {
        if (seen.has(target.productId)) continue;
        seen.add(target.productId);
        await this.notificationsService.checkLowStockForProduct(target.productId, target.locationId);
      }
    }

    return result.log;
  }

  async approveLog(id: string, user: AuthenticatedUser) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can approve process logs');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.processLog.findUnique({
        where: { id },
        include: LOG_INCLUDE,
      });
      if (!fresh) {
        throw new NotFoundException('Process log not found');
      }
      if (fresh.status === ProcessLogStatus.POSTED) {
        return { log: fresh, lowStockTargets: [] as Array<{ productId: string; locationId: string }>, alreadyPosted: true };
      }
      if (fresh.status !== ProcessLogStatus.PENDING_APPROVAL) {
        throw new ConflictException(`Cannot approve process log in status ${fresh.status}`);
      }

      const nonZeroConsumables = fresh.consumables.filter((c) => c.actualQty.gt(0));
      let postedLedgerTxId: string | null = null;
      let locationId: string | null = null;

      if (nonZeroConsumables.length > 0) {
        const location = await this.getProjectLocationOrThrow(tx, fresh.projectId);
        locationId = location.id;
        await this.reservationsService.consumeReservationsForProcessLog(tx, fresh.id);
        postedLedgerTxId = await this.postConsumablesToLedger(tx, fresh, location.id, user.id);
      }

      const posted = await tx.processLog.update({
        where: { id: fresh.id },
        data: {
          status: ProcessLogStatus.POSTED,
          approvedById: user.id,
          approvedAt: new Date(),
          postedLedgerTxId,
        },
        include: LOG_INCLUDE,
      });

      await tx.auditEvent.create({
        data: {
          actorUserId: user.id,
          action: 'PROCESS_LOG_APPROVED',
          entityType: 'ProcessLog',
          entityId: posted.id,
          afterJson: {
            process: posted.processDefinition.name,
            postedLedgerTxId,
          },
        },
      });

      return {
        log: posted,
        lowStockTargets:
          locationId ? nonZeroConsumables.map((c) => ({ productId: c.productId, locationId: locationId! })) : [],
        alreadyPosted: false,
      };
    });

    if (!result.alreadyPosted) {
      await this.notificationsService.notifyProjectAdmins(
        result.log.projectId,
        'Daily process log approved',
        `${result.log.processDefinition.name}${result.log.cycleOrLoadNo ? ` (Cycle ${result.log.cycleOrLoadNo})` : ''} has been approved and posted.`,
        'PROCESS_LOG',
        result.log.id,
      );

      const seen = new Set<string>();
      for (const target of result.lowStockTargets) {
        if (seen.has(target.productId)) continue;
        seen.add(target.productId);
        await this.notificationsService.checkLowStockForProduct(target.productId, target.locationId);
      }
    }

    return result.log;
  }

  async rejectLog(id: string, dto: ProcessLogDecisionDto, user: AuthenticatedUser) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can reject process logs');
    }
    const reason = dto.reason?.trim() || 'Rejected by Super Admin';

    const rejected = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.processLog.findUnique({
        where: { id },
        include: LOG_INCLUDE,
      });
      if (!fresh) {
        throw new NotFoundException('Process log not found');
      }
      if (fresh.status !== ProcessLogStatus.PENDING_APPROVAL) {
        throw new ConflictException(`Cannot reject process log in status ${fresh.status}`);
      }

      await this.reservationsService.releaseReservationsForProcessLog(tx, fresh.id);

      const updated = await tx.processLog.update({
        where: { id: fresh.id },
        data: {
          status: ProcessLogStatus.REJECTED,
          rejectionReason: reason,
          approvedById: user.id,
          approvedAt: new Date(),
        },
        include: LOG_INCLUDE,
      });

      await tx.auditEvent.create({
        data: {
          actorUserId: user.id,
          action: 'PROCESS_LOG_REJECTED',
          entityType: 'ProcessLog',
          entityId: updated.id,
          reason,
        },
      });

      return updated;
    });

    await this.notificationsService.notifyProjectAdmins(
      rejected.projectId,
      'Daily process log rejected',
      `${rejected.processDefinition.name} was rejected: ${reason}`,
      'PROCESS_LOG',
      rejected.id,
    );

    return rejected;
  }

  async reverseLog(id: string, dto: ProcessLogDecisionDto, user: AuthenticatedUser) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can reverse posted process logs');
    }
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('A reason is required to reverse a posted process log');
    }

    const reversed = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.processLog.findUnique({
        where: { id },
        include: LOG_INCLUDE,
      });
      if (!fresh) {
        throw new NotFoundException('Process log not found');
      }
      if (fresh.status !== ProcessLogStatus.POSTED) {
        throw new ConflictException(`Only POSTED process logs can be reversed (current: ${fresh.status})`);
      }

      let reversalLedgerTxId: string | null = null;
      if (fresh.postedLedgerTxId) {
        const reversalTx = await this.ledgerService.reverseTransaction(
          fresh.postedLedgerTxId,
          user.id,
          `Process log reversal: ${reason}`,
          tx,
        );
        reversalLedgerTxId = reversalTx.id;
      }

      const updated = await tx.processLog.update({
        where: { id: fresh.id },
        data: {
          status: ProcessLogStatus.CANCELLED,
          reversalLedgerTxId,
          reversalReason: reason,
        },
        include: LOG_INCLUDE,
      });

      await tx.auditEvent.create({
        data: {
          actorUserId: user.id,
          action: 'PROCESS_LOG_REVERSED',
          entityType: 'ProcessLog',
          entityId: updated.id,
          reason,
          afterJson: { postedLedgerTxId: fresh.postedLedgerTxId, reversalLedgerTxId },
        },
      });

      return updated;
    });

    await this.notificationsService.notifyProjectAdmins(
      reversed.projectId,
      'Daily process log reversed',
      `${reversed.processDefinition.name} was reversed: ${reason}`,
      'PROCESS_LOG',
      reversed.id,
    );

    return reversed;
  }

  async attachValidationPhoto(
    id: string,
    file: { buffer: Buffer; originalName: string; mimeType: string; sizeBytes: number },
    user: AuthenticatedUser,
  ) {
    const log = await this.getLogById(id, user);
    if (log.status !== ProcessLogStatus.DRAFT) {
      throw new ConflictException('Validation photo can only be uploaded on draft process logs');
    }
    if (!ALLOWED_PHOTO_MIMES.has(file.mimeType)) {
      throw new BadRequestException('Only JPEG, PNG, or WebP indicator photos are allowed');
    }
    if (file.sizeBytes <= 0 || file.sizeBytes > MAX_PHOTO_BYTES) {
      throw new BadRequestException('Indicator photo must be between 1 byte and 5 MB');
    }

    const safeName = file.originalName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'indicator.jpg';
    const storageKey = `process-indicators/${log.projectId}/${log.id}/${Date.now()}_${safeName}`;
    const upload = await this.storageService.uploadFile(
      storageKey,
      file.buffer,
      file.mimeType,
    );

    const attachment = await this.prisma.attachment.create({
      data: {
        storageKey: upload.storageKey,
        originalName: safeName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        checksum: upload.checksum || null,
        uploadedById: user.id,
      },
    });

    return this.prisma.processLog.update({
      where: { id: log.id },
      data: { validationAttachmentId: attachment.id },
      include: LOG_INCLUDE,
    });
  }

  async getValidationPhoto(id: string, user: AuthenticatedUser) {
    const log = await this.getLogById(id, user);
    if (!log.validationAttachmentId) {
      throw new NotFoundException('No indicator photo attached to this process log');
    }
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: log.validationAttachmentId },
    });
    if (!attachment) {
      throw new NotFoundException('Attachment metadata not found');
    }
    const buffer = await this.storageService.getFile(attachment.storageKey);
    return {
      buffer,
      mimeType: attachment.mimeType,
      originalName: attachment.originalName,
    };
  }

  // ==========================================
  // MONTHLY CONSUMABLES ROLLUP & XLSX EXPORT
  // ==========================================

  async getMonthlyConsumables(query: QueryMonthlyConsumablesDto, user: AuthenticatedUser) {
    const projectId = await this.resolveProjectId(user, query.projectId, false);
    const monthKey = query.month?.trim();
    if (!monthKey || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
      throw new BadRequestException('month parameter must be formatted as YYYY-MM');
    }

    const [yearStr, monthStr] = monthKey.split('-');
    const year = Number(yearStr);
    const monthIdx = Number(monthStr) - 1;
    const start = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59, 999));

    const where: Prisma.ProcessLogWhereInput = {
      status: ProcessLogStatus.POSTED,
      logDate: { gte: start, lte: end },
    };
    if (projectId) where.projectId = projectId;
    if (query.processDefinitionId) where.processDefinitionId = query.processDefinitionId;

    const logs = await this.prisma.processLog.findMany({
      where,
      include: {
        processDefinition: { select: { id: true, name: true, code: true } },
        items: {
          orderBy: [{ sortOrder: 'asc' }],
          include: { department: { select: { id: true, name: true } } },
        },
        consumables: {
          orderBy: [{ sortOrder: 'asc' }],
          include: { product: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ logDate: 'asc' }, { createdAt: 'asc' }],
    });

    const rollup = buildMonthlyConsumablesRollup(logs, monthKey);

    if (query.format === 'xlsx') {
      const XLSX = await import('xlsx');
      const workbook = XLSX.utils.book_new();

      const summaryRows = rollup.summaryByConsumable.map((row) => ({
        Process: sanitizeExcelCell(row.processName),
        Consumable: sanitizeExcelCell(row.productName),
        Unit: sanitizeExcelCell(row.unitName),
        Cycles: row.cycleCount,
        'Planned Qty': Number(row.plannedQty),
        'Actual Qty': Number(row.actualQty),
        Variance: Number(row.varianceQty),
        'Base Qty': Number(row.baseQuantity),
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ Message: 'No posted logs for this month' }]),
        'Monthly Summary',
      );

      const matrixRows = rollup.dailyMatrix.map((row) => {
        const entry: Record<string, string | number> = {
          Process: sanitizeExcelCell(row.processName),
          Consumable: sanitizeExcelCell(row.productName),
          Unit: sanitizeExcelCell(row.unitName),
        };
        for (let d = 1; d <= rollup.daysInMonth; d += 1) {
          entry[String(d)] = row.days[String(d)] ? Number(row.days[String(d)]) : '';
        }
        entry.Total = Number(row.total);
        return entry;
      });
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(matrixRows.length ? matrixRows : [{ Message: 'No consumables used' }]),
        'Daily Register',
      );

      const deptRows = rollup.departmentTotals.map((row) => ({
        Process: sanitizeExcelCell(row.processName),
        Department: sanitizeExcelCell(row.departmentName),
        Cycles: row.cycleCount,
        'Total Items Processed': Number(row.totalItemsQty),
        'Total Issued Qty': Number(row.totalIssuedQty),
        Breakdown: sanitizeExcelCell(
          Object.entries(row.itemBreakdown)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; '),
        ),
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(deptRows.length ? deptRows : [{ Message: 'No department activity' }]),
        'Department Totals',
      );

      const rawRows = rollup.rawEntries.map((row) => ({
        Date: sanitizeExcelCell(row.logDate),
        Process: sanitizeExcelCell(row.processName),
        'Cycle/Load No.': sanitizeExcelCell(row.cycleOrLoadNo),
        'Cartridge No.': sanitizeExcelCell(row.cartridgeNo),
        Departments: sanitizeExcelCell(row.departments),
        Items: sanitizeExcelCell(row.itemsSummary),
        Consumable: sanitizeExcelCell(row.consumableName),
        Unit: sanitizeExcelCell(row.unitName),
        'Planned Qty': Number(row.plannedQty),
        'Actual Qty': Number(row.actualQty),
        'Variance Reason': sanitizeExcelCell(row.varianceReason),
        Technician: sanitizeExcelCell(row.technicianName),
        Validation: sanitizeExcelCell(row.validationStatus),
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(rawRows.length ? rawRows : [{ Message: 'No posted entries' }]),
        'Raw Entries',
      );

      const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      return {
        format: 'xlsx' as const,
        filename: `monthly_consumables_${monthKey}.xlsx`,
        buffer,
      };
    }

    return rollup;
  }
}
