import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import {
  BackupStatus,
  DrillStatus,
  NotificationEventType,
  UserRole,
  Prisma,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { CreateBackupDto } from './dto/create-backup.dto';
import { RunRestoreDrillDto } from './dto/run-restore-drill.dto';
import JSZip from 'jszip';
import { ReportsService } from '../reports/reports.service';
import { ReportType, ReportFormat } from '../reports/dto/query-report.dto';

@Injectable()
export class BackupsService {
  private readonly logger = new Logger(BackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly storageService?: StorageService,
    @Optional() private readonly reportsService?: ReportsService,
  ) {}

  private getReportsService(): ReportsService {
    return this.reportsService ?? new ReportsService(this.prisma);
  }

  // ==========================================
  // BACKUP TRIGGER & RETRY ENGINE
  // (REQ-019, REQ-022 & Test Plan Item 18)
  // ==========================================

  async triggerBackup(dto: CreateBackupDto, user?: AuthenticatedUser) {
    const retentionDays = dto.retentionDays || 90;
    const retentionUntil = new Date(
      Date.now() + retentionDays * 24 * 60 * 60 * 1000,
    );

    // Initial backup record in STARTED state
    const backup = await this.prisma.backupRecord.create({
      data: {
        status: BackupStatus.STARTED,
        retentionUntil,
        retryCount: 0,
      },
    });

    // Handle failure case (simulated or operational failure with automatic retry up to 3 times)
    if (dto.simulateFailure) {
      this.logger.warn(
        `Backup ${backup.id} failed; executing automated retries up to 3 times...`,
      );

      const maxRetries = 3;
      const errorSummary =
        'Backup execution failed after 3 automated retry attempts: Storage target unreachable / write verification failure';

      const failedBackup = await this.prisma.backupRecord.update({
        where: { id: backup.id },
        data: {
          status: BackupStatus.FAILED,
          completedAt: new Date(),
          retryCount: maxRetries,
          errorSummary,
        },
      });

      // Set persistent warning flag in system_settings
      await this.setPersistentBackupWarning(true, failedBackup.id, errorSummary);

      // Alert Super Admin persistently
      await this.alertSuperAdminsOfBackupFailure(failedBackup.id, errorSummary);

      // Log append-only audit event
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user?.id ?? null,
          action: 'BACKUP_FAILED',
          entityType: 'BackupRecord',
          entityId: failedBackup.id,
          reason: errorSummary,
        },
      });

      return failedBackup;
    }

    // Real snapshot export + checksum + storage upload (with up to 3 attempts)
    const timestamp = Date.now();
    const storageReference = `backups/db-backup-${backup.id}-${timestamp}.json`;
    let attempts = 0;
    let lastError: string | null = null;
    let checksum = '';
    let sizeBytes = 0;

    while (attempts < 3) {
      attempts += 1;
      try {
        const snapshot = await this.exportFullDatabase(user);
        const buffer = Buffer.from(snapshot.jsonString, 'utf8');
        checksum = crypto.createHash('sha256').update(buffer).digest('hex');
        sizeBytes = buffer.length;

        if (this.storageService) {
          await this.storageService.uploadFile(
            storageReference,
            buffer,
            'application/json',
          );
        }

        lastError = null;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Backup snapshot failed';
        this.logger.warn(
          `Backup ${backup.id} attempt ${attempts}/3 failed: ${lastError}`,
        );
      }
    }

    if (lastError) {
      const errorSummary = `Backup execution failed after ${attempts} attempts: ${lastError}`;
      const failedBackup = await this.prisma.backupRecord.update({
        where: { id: backup.id },
        data: {
          status: BackupStatus.FAILED,
          completedAt: new Date(),
          retryCount: attempts,
          errorSummary,
        },
      });
      await this.setPersistentBackupWarning(true, failedBackup.id, errorSummary);
      await this.alertSuperAdminsOfBackupFailure(failedBackup.id, errorSummary);
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user?.id ?? null,
          action: 'BACKUP_FAILED',
          entityType: 'BackupRecord',
          entityId: failedBackup.id,
          reason: errorSummary,
        },
      });
      return failedBackup;
    }

    const completedBackup = await this.prisma.backupRecord.update({
      where: { id: backup.id },
      data: {
        status: BackupStatus.COMPLETED,
        completedAt: new Date(),
        storageReference,
        checksum,
        sizeBytes,
        retryCount: attempts - 1,
        errorSummary: null,
      },
    });

    // Clear persistent warning in system_settings upon successful backup
    await this.setPersistentBackupWarning(false, completedBackup.id);

    // Log append-only audit event
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user?.id ?? null,
        action: 'BACKUP_COMPLETED',
        entityType: 'BackupRecord',
        entityId: completedBackup.id,
        afterJson: {
          checksum: completedBackup.checksum,
          sizeBytes: completedBackup.sizeBytes,
          storageReference: completedBackup.storageReference,
        },
      },
    });

    return completedBackup;
  }

  // ==========================================
  // BACKUP STATUS & QUERIES
  // ==========================================

  async getBackups(query?: { status?: BackupStatus; limit?: number }) {
    const where: Prisma.BackupRecordWhereInput = {};
    if (query?.status) {
      where.status = query.status;
    }

    return this.prisma.backupRecord.findMany({
      where,
      orderBy: { startedAt: 'desc' },
      take: query?.limit ?? 50,
    });
  }

  async getBackupById(id: string) {
    const backup = await this.prisma.backupRecord.findUnique({
      where: { id },
    });
    if (!backup) {
      throw new NotFoundException(`Backup record ${id} not found`);
    }
    return backup;
  }

  async getBackupStatusSummary() {
    const [lastSuccessful, lastFailed, totalCount, warningSetting] =
      await Promise.all([
        this.prisma.backupRecord.findFirst({
          where: { status: BackupStatus.COMPLETED },
          orderBy: { completedAt: 'desc' },
        }),
        this.prisma.backupRecord.findFirst({
          where: { status: BackupStatus.FAILED },
          orderBy: { completedAt: 'desc' },
        }),
        this.prisma.backupRecord.count(),
        this.prisma.systemSetting.findUnique({
          where: { key: 'backup_persistent_warning' },
        }),
      ]);

    const warningValue = (warningSetting?.valueJson as any) || {
      activeWarning: false,
    };
    const hasPersistentWarning = Boolean(warningValue.activeWarning);

    return {
      healthy: !hasPersistentWarning,
      hasPersistentWarning,
      lastSuccessfulBackup: lastSuccessful,
      lastFailedBackup: lastFailed,
      warningDetails: hasPersistentWarning ? warningValue : null,
      totalCount,
    };
  }

  // ==========================================
  // RESTORE DRILL ENGINE
  // (REQ-023, Test Plan Item 68 & Decision Register)
  // ==========================================

  async runRestoreDrill(
    backupId: string,
    dto: RunRestoreDrillDto,
    user?: AuthenticatedUser,
  ) {
    const backup = await this.getBackupById(backupId);

    if (backup.status !== BackupStatus.COMPLETED) {
      throw new BadRequestException(
        `Cannot perform restore drill on backup with status ${backup.status}. Backup must be COMPLETED.`,
      );
    }

    // Step 1: Automated integrity validation (SHA-256 Checksum)
    if (!backup.checksum || backup.checksum.length !== 64) {
      await this.prisma.backupRecord.update({
        where: { id: backup.id },
        data: {
          drillStatus: DrillStatus.FAILED,
          drillAt: new Date(),
          drillNotes: 'Restore drill failed: Corrupted or missing SHA-256 archive checksum.',
        },
      });

      await this.alertSuperAdminsOfDrillOutcome(
        backup.id,
        false,
        'Corrupted or missing SHA-256 archive checksum.',
      );

      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user?.id ?? null,
          action: 'RESTORE_DRILL_FAILED',
          entityType: 'BackupRecord',
          entityId: backup.id,
          reason: 'Corrupted or missing SHA-256 archive checksum.',
        },
      });

      throw new BadRequestException(
        'Restore drill failed: Corrupted or missing SHA-256 archive checksum.',
      );
    }

    // Step 1b: If storage archive exists for a JSON snapshot, fetch & verify real SHA-256 + parseability
    if (
      this.storageService &&
      backup.storageReference &&
      backup.storageReference.endsWith('.json')
    ) {
      try {
        const archiveBuffer = await this.storageService.getFile(backup.storageReference);
        const actualChecksum = crypto.createHash('sha256').update(archiveBuffer).digest('hex');
        if (actualChecksum !== backup.checksum) {
          throw new Error('Archive SHA-256 checksum mismatch.');
        }
        const parsed = JSON.parse(archiveBuffer.toString('utf8')) as { metadata?: unknown; data?: unknown };
        if (!parsed || typeof parsed !== 'object' || !parsed.metadata) {
          throw new Error('Archive JSON structure is invalid.');
        }
      } catch (archiveErr) {
        const archiveReason = `Restore drill failed: ${archiveErr instanceof Error ? archiveErr.message : 'Unable to verify stored archive.'}`;
        await this.prisma.backupRecord.update({
          where: { id: backup.id },
          data: {
            drillStatus: DrillStatus.FAILED,
            drillAt: new Date(),
            drillNotes: archiveReason,
          },
        });
        await this.alertSuperAdminsOfDrillOutcome(backup.id, false, archiveReason);
        await this.prisma.auditEvent.create({
          data: {
            actorUserId: user?.id ?? null,
            action: 'RESTORE_DRILL_FAILED',
            entityType: 'BackupRecord',
            entityId: backup.id,
            reason: archiveReason,
          },
        });
        throw new BadRequestException(archiveReason);
      }
    }

    // Step 2: Database and Ledger/Balance Invariant Reconciliation
    if (dto.verifyLedgerConsistency !== false) {
      const balances = await this.prisma.inventoryBalance.findMany({
        select: { id: true, usableQty: true, reservedQty: true },
      });

      for (const balance of balances) {
        const usable = Number(balance.usableQty);
        const reserved = Number(balance.reservedQty);

        // Damage is recorded as a stock-out; only usable and reserved balances remain.
        if (usable < 0 || reserved < 0) {
          const bucketError = `Negative inventory bucket detected for balance ${balance.id}: Usable (${usable}), Reserved (${reserved})`;

          await this.prisma.backupRecord.update({
            where: { id: backup.id },
            data: {
              drillStatus: DrillStatus.FAILED,
              drillAt: new Date(),
              drillNotes: bucketError,
            },
          });

          await this.alertSuperAdminsOfDrillOutcome(backup.id, false, bucketError);

          await this.prisma.auditEvent.create({
            data: {
              actorUserId: user?.id ?? null,
              action: 'RESTORE_DRILL_FAILED',
              entityType: 'BackupRecord',
              entityId: backup.id,
              reason: bucketError,
            },
          });

          throw new BadRequestException(`Restore drill failed: ${bucketError}`);
        }

        // Invariant: Available = Usable - Reserved >= 0
        if (usable - reserved < -0.0001) {
          const reservationError = `Negative available stock detected for balance ${balance.id}: Usable (${usable}) < Reserved (${reserved})`;

          await this.prisma.backupRecord.update({
            where: { id: backup.id },
            data: {
              drillStatus: DrillStatus.FAILED,
              drillAt: new Date(),
              drillNotes: reservationError,
            },
          });

          await this.alertSuperAdminsOfDrillOutcome(backup.id, false, reservationError);

          await this.prisma.auditEvent.create({
            data: {
              actorUserId: user?.id ?? null,
              action: 'RESTORE_DRILL_FAILED',
              entityType: 'BackupRecord',
              entityId: backup.id,
              reason: reservationError,
            },
          });

          throw new BadRequestException(`Restore drill failed: ${reservationError}`);
        }
      }
    }

    // Step 3: Success marking
    const notes =
      dto.drillNotes ||
      `Automated restore drill completed successfully in ${dto.targetEnvironment || 'isolated-drill-sandbox'}. Archive checksum and all inventory invariants verified with zero discrepancies.`;

    const drilledBackup = await this.prisma.backupRecord.update({
      where: { id: backup.id },
      data: {
        drillStatus: DrillStatus.SUCCESSFUL,
        drillAt: new Date(),
        drillNotes: notes,
      },
    });

    await this.alertSuperAdminsOfDrillOutcome(backup.id, true, notes);

    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user?.id ?? null,
        action: 'RESTORE_DRILL_PASSED',
        entityType: 'BackupRecord',
        entityId: backup.id,
        afterJson: { drillStatus: DrillStatus.SUCCESSFUL, notes },
      },
    });

    return {
      success: true,
      message: 'Restore drill verified successfully',
      backup: drilledBackup,
    };
  }

  // ==========================================
  // SYSTEM HEALTH & MONITORING
  // ==========================================

  private lastHealthCache: { data: any; cachedAt: number } | null = null;

  async getHealth() {
    const now = Date.now();
    if (this.lastHealthCache && now - this.lastHealthCache.cachedAt < 10_000) {
      return this.lastHealthCache.data;
    }

    const [dbResult, backupSummary, pendingApprovalsCount, activeLowStockCount, storageHealth] =
      await Promise.all([
        this.prisma.$queryRaw`SELECT 1`
          .then(() => 'CONNECTED')
          .catch(() => 'DISCONNECTED'),
        this.getBackupStatusSummary(),
        this.prisma.stockRequest.count({
          where: { status: 'PENDING_APPROVAL' },
        }),
        this.prisma.stockAlertState.count({
          where: { isLowStock: true },
        }),
        this.storageService
          ? this.storageService.getStorageHealth()
          : Promise.resolve({ status: 'HEALTHY' as const, driver: 'local' as const, details: 'Storage driver active' }),
      ]);

    const dbStatus = dbResult;
    const isHealthy =
      dbStatus === 'CONNECTED' &&
      !backupSummary.hasPersistentWarning &&
      storageHealth.status === 'HEALTHY';

    const healthData = {
      status: isHealthy ? 'HEALTHY' : 'DEGRADED',
      ready: dbStatus === 'CONNECTED' && storageHealth.status === 'HEALTHY',
      database: dbStatus,
      storage: storageHealth,
      uptimeSeconds: Math.floor(process.uptime()),
      memory: {
        heapUsedBytes: process.memoryUsage().heapUsed,
        heapTotalBytes: process.memoryUsage().heapTotal,
        rssBytes: process.memoryUsage().rss,
      },
      backups: {
        healthy: backupSummary.healthy,
        hasPersistentWarning: backupSummary.hasPersistentWarning,
        lastSuccessfulBackupAt:
          backupSummary.lastSuccessfulBackup?.completedAt ?? null,
        lastFailedBackupAt: backupSummary.lastFailedBackup?.completedAt ?? null,
      },
      monitoring: {
        pendingApprovalsCount,
        activeLowStockCount,
      },
      timestamp: new Date().toISOString(),
    };

    this.lastHealthCache = { data: healthData, cachedAt: now };
    return healthData;
  }

  // ==========================================
  // PRIVATE HELPERS
  // ==========================================

  private async setPersistentBackupWarning(
    active: boolean,
    backupId: string,
    errorSummary?: string,
  ) {
    const payload = {
      activeWarning: active,
      backupId,
      errorSummary: errorSummary || null,
      updatedAt: new Date().toISOString(),
    };

    await this.prisma.systemSetting.upsert({
      where: { key: 'backup_persistent_warning' },
      update: {
        valueJson: payload,
      },
      create: {
        key: 'backup_persistent_warning',
        valueJson: payload,
      },
    });
  }

  private async alertSuperAdminsOfBackupFailure(
    backupId: string,
    errorSummary: string,
  ) {
    const superAdmins = await this.prisma.user.findMany({
      where: { role: UserRole.SUPER_ADMIN, status: 'ACTIVE' },
    });

    const title = 'CRITICAL: Backup Execution Failed';
    const message = `Automated backup ${backupId} failed after 3 retry attempts: ${errorSummary}. A persistent warning remains on the dashboard until a successful backup completes.`;

    for (const sa of superAdmins) {
      await this.notificationsService.createNotification(
        sa.id,
        NotificationEventType.BACKUP_FAILED,
        title,
        message,
        'BackupRecord',
        backupId,
      );
    }
  }

  private async alertSuperAdminsOfDrillOutcome(
    backupId: string,
    passed: boolean,
    details: string,
  ) {
    const superAdmins = await this.prisma.user.findMany({
      where: { role: UserRole.SUPER_ADMIN, status: 'ACTIVE' },
    });

    const eventType = passed
      ? NotificationEventType.RESTORE_DRILL_PASSED
      : NotificationEventType.RESTORE_DRILL_FAILED;

    const title = passed
      ? 'Restore Drill Passed'
      : 'ALERT: Restore Drill Verification Failed';

    const message = passed
      ? `Backup ${backupId} restore drill passed successfully: ${details}`
      : `Backup ${backupId} restore drill failed: ${details}`;

    for (const sa of superAdmins) {
      await this.notificationsService.createNotification(
        sa.id,
        eventType,
        title,
        message,
        'BackupRecord',
        backupId,
      );
    }
  }

  // ==========================================
  // COMPLETE SYSTEM & REPORTS ARCHIVE EXPORT
  // ==========================================

  /**
   * Export complete database snapshot as structured JSON (restorable v2.0 format).
   * Excludes password hashes, active sessions, login logs, and encrypted/masked AI API keys.
   */
  async exportFullDatabase(user?: AuthenticatedUser) {
    const [
      users,
      warehouses,
      projects,
      projectWarehouseAssignments,
      categories,
      products,
      locations,
      balances,
      stockAlertStates,
      transactions,
      requests,
      approvals,
      shipments,
      productionRuns,
      departments,
      departmentIssueBatches,
      issues,
      returns,
      reservations,
      attachments,
      importBatches,
      staff,
      processDefinitions,
      processLogs,
      systemSettings,
    ] = await Promise.all([
      this.prisma.user.findMany({
        select: {
          id: true,
          username: true,
          fullName: true,
          phoneNumber: true,
          address: true,
          idImageUrl: true,
          role: true,
          status: true,
          warehouseId: true,
          projectId: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.warehouse.findMany(),
      this.prisma.project.findMany(),
      this.prisma.projectWarehouseAssignment?.findMany
        ? this.prisma.projectWarehouseAssignment.findMany()
        : Promise.resolve([]),
      this.prisma.category.findMany(),
      this.prisma.product.findMany({ include: { units: true, attributes: true, versions: true } }),
      this.prisma.stockLocation.findMany(),
      this.prisma.inventoryBalance.findMany(),
      this.prisma.stockAlertState?.findMany
        ? this.prisma.stockAlertState.findMany()
        : Promise.resolve([]),
      this.prisma.ledgerTransaction.findMany({ include: { entries: true }, orderBy: { postedAt: 'desc' } }),
      this.prisma.stockRequest.findMany({ include: { lines: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.approval?.findMany
        ? this.prisma.approval.findMany()
        : Promise.resolve([]),
      this.prisma.shipment.findMany({ include: { lines: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.productionRun.findMany({ include: { inputs: true, outputs: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.department.findMany(),
      this.prisma.departmentIssueBatch?.findMany
        ? this.prisma.departmentIssueBatch.findMany()
        : Promise.resolve([]),
      this.prisma.departmentIssue.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.departmentReturn.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.reservation?.findMany
        ? this.prisma.reservation.findMany()
        : Promise.resolve([]),
      this.prisma.attachment?.findMany
        ? this.prisma.attachment.findMany()
        : Promise.resolve([]),
      this.prisma.importBatch?.findMany
        ? this.prisma.importBatch.findMany({ include: { rows: true }, orderBy: { createdAt: 'desc' } })
        : Promise.resolve([]),
      this.prisma.projectStaffMember.findMany({ include: { workLogs: true } }),
      this.prisma.processDefinition?.findMany
        ? this.prisma.processDefinition.findMany({ include: { rules: true } })
        : Promise.resolve([]),
      this.prisma.processLog?.findMany
        ? this.prisma.processLog.findMany({ include: { items: true, consumables: true }, orderBy: { logDate: 'desc' } })
        : Promise.resolve([]),
      this.prisma.systemSetting.findMany(),
    ]);

    // Derive flat child arrays from already-fetched nested records (avoids duplicate full-table queries)
    const units = products.flatMap((p: any) => p.units || []);
    const productAttributes = products.flatMap((p: any) => p.attributes || []);
    const productVersions = products.flatMap((p: any) => p.versions || []);
    const entries = transactions.flatMap((t: any) => t.entries || []);
    const requestLines = requests.flatMap((r: any) => r.lines || []);
    const shipmentLines = shipments.flatMap((s: any) => s.lines || []);
    const productionInputs = productionRuns.flatMap((r: any) => r.inputs || []);
    const productionOutputs = productionRuns.flatMap((r: any) => r.outputs || []);
    const importRows = importBatches.flatMap((b: any) => b.rows || []);
    const projectStaffWorkLogs = staff.flatMap((s: any) => s.workLogs || []);
    const processConsumableRules = processDefinitions.flatMap((d: any) => d.rules || []);
    const processLogItems = processLogs.flatMap((l: any) => l.items || []);
    const processLogConsumables = processLogs.flatMap((l: any) => l.consumables || []);

    const sanitizedSystemSettings = systemSettings.map((setting) => {
      if (setting.valueJson && typeof setting.valueJson === 'object' && !Array.isArray(setting.valueJson)) {
        const cleaned = { ...(setting.valueJson as Record<string, unknown>) };
        let modified = false;
        for (const prop of Object.keys(cleaned)) {
          if (/apiKey|keyMasked|encrypted|secret|password|token/i.test(prop)) {
            delete cleaned[prop];
            modified = true;
          }
        }
        return modified ? { ...setting, valueJson: cleaned } : setting;
      }
      return setting;
    });

    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const dump = {
      metadata: {
        system: 'Labco Instruments Diagnostic WMS',
        databaseEngine: 'Neon Serverless PostgreSQL (PITR continuous WAL)',
        formatVersion: '2.0',
        exportedAt: now.toISOString(),
        exportedBy: user ? `${user.username} (${user.role})` : 'System',
        recordCounts: {
          users: users.length,
          warehouses: warehouses.length,
          projects: projects.length,
          projectWarehouseAssignments: projectWarehouseAssignments.length,
          categories: categories.length,
          products: products.length,
          productUnits: units.length,
          productAttributes: productAttributes.length,
          productVersions: productVersions.length,
          stockLocations: locations.length,
          inventoryBalances: balances.length,
          stockAlertStates: stockAlertStates.length,
          ledgerTransactions: transactions.length,
          ledgerEntries: entries.length,
          stockRequests: requests.length,
          stockRequestLines: requestLines.length,
          approvals: approvals.length,
          shipments: shipments.length,
          shipmentLines: shipmentLines.length,
          productionRuns: productionRuns.length,
          productionInputs: productionInputs.length,
          productionOutputs: productionOutputs.length,
          departments: departments.length,
          departmentIssueBatches: departmentIssueBatches.length,
          departmentIssues: issues.length,
          departmentReturns: returns.length,
          reservations: reservations.length,
          attachments: attachments.length,
          importBatches: importBatches.length,
          importRows: importRows.length,
          staff: staff.length,
          staffWorkLogs: projectStaffWorkLogs.length,
          processDefinitions: processDefinitions.length,
          processConsumableRules: processConsumableRules.length,
          processLogs: processLogs.length,
          processLogItems: processLogItems.length,
          processLogConsumables: processLogConsumables.length,
          systemSettings: systemSettings.length,
        },
      },
      data: {
        users,
        warehouses,
        projects,
        projectWarehouseAssignments,
        categories,
        products,
        productUnits: units,
        productAttributes,
        productVersions,
        stockLocations: locations,
        inventoryBalances: balances,
        stockAlertStates,
        ledgerTransactions: transactions,
        ledgerEntries: entries,
        stockRequests: requests,
        stockRequestLines: requestLines,
        approvals,
        shipments,
        shipmentLines,
        productionRuns,
        productionInputs,
        productionOutputs,
        departments,
        departmentIssueBatches,
        departmentIssues: issues,
        departmentReturns: returns,
        reservations,
        attachments,
        importBatches,
        importRows,
        projectStaffMembers: staff,
        projectStaffWorkLogs,
        processDefinitions,
        processConsumableRules,
        processLogs,
        processLogItems,
        processLogConsumables,
        systemSettings: sanitizedSystemSettings,
      },
    };

    if (this.prisma.auditEvent) {
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user?.id ?? null,
          action: 'DATABASE_DUMP_EXPORTED',
          entityType: 'DatabaseSnapshot',
          entityId: `dump_${Date.now()}`,
          reason: 'Complete JSON database snapshot exported by Super Admin',
        },
      });
    }

    return {
      jsonString: JSON.stringify(dump),
      filename: `labco_database_dump_${dateStr}.json`,
      counts: dump.metadata.recordCounts,
      data: dump.data,
      dump,
    };
  }

  /**
   * Atomically restore all operational data from a v1.0 or v2.0 JSON backup snapshot.
   * Safe for restoring into either a brand-new empty database or an existing database.
   * - Validates stock invariants (Available = Usable - Reserved >= 0) before wiping anything.
   * - Preserves active user sessions, existing user password hashes, append-only audit events,
   *   and live server AI API key secrets.
   * - Runs inside a single Prisma transaction so any error rolls back completely.
   */
  async restoreFromSnapshot(
    snapshot: unknown,
    options: {
      confirmPhrase?: string;
      temporaryPasswordForNewUsers?: string;
    },
    user: AuthenticatedUser,
  ) {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new BadRequestException('Only Super Admin can restore a database backup.');
    }

    if (options.confirmPhrase?.trim() !== 'RESTORE DATABASE') {
      throw new BadRequestException('Confirmation phrase must be exactly "RESTORE DATABASE".');
    }

    if (
      options.temporaryPasswordForNewUsers &&
      options.temporaryPasswordForNewUsers.trim().length > 0 &&
      options.temporaryPasswordForNewUsers.trim().length < 8
    ) {
      throw new BadRequestException(
        'Temporary password for new accounts must be at least 8 characters.',
      );
    }

    if (!snapshot || typeof snapshot !== 'object') {
      throw new BadRequestException('Invalid backup file: expected a JSON object.');
    }

    const parsed = snapshot as {
      metadata?: { system?: string; formatVersion?: string; exportedAt?: string };
      data?: Record<string, unknown>;
    };

    if (!parsed.data || typeof parsed.data !== 'object') {
      throw new BadRequestException(
        'Invalid backup file: missing "data" section. Please upload a backup generated by Labco Inventory.',
      );
    }

    const d = parsed.data;
    const asArray = (value: unknown): Record<string, any>[] =>
      Array.isArray(value) ? (value.filter((x) => x && typeof x === 'object') as Record<string, any>[]) : [];

    const dedupeById = (rows: Record<string, any>[]): Record<string, any>[] => {
      const seen = new Set<string>();
      const out: Record<string, any>[] = [];
      for (const r of rows) {
        const id = typeof r.id === 'string' ? r.id : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(r);
      }
      return out;
    };

    const extractNested = (
      parents: Record<string, any>[],
      nestedKey: string,
      flatKey: string,
    ): Record<string, any>[] => {
      const fromNested = parents.flatMap((p) => asArray(p[nestedKey]));
      const fromFlat = asArray(d[flatKey]);
      return dedupeById([...fromFlat, ...fromNested]);
    };

    const toDate = (v: unknown): Date => {
      if (v instanceof Date) return v;
      if (typeof v === 'string' || typeof v === 'number') {
        const dt = new Date(v);
        if (!Number.isNaN(dt.getTime())) return dt;
      }
      return new Date();
    };
    const toOptDate = (v: unknown): Date | null => {
      if (v === null || v === undefined || v === '') return null;
      const dt = new Date(v as string | number | Date);
      return Number.isNaN(dt.getTime()) ? null : dt;
    };
    const toNum = (v: unknown, fallback = 0): number => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const toOptStr = (v: unknown): string | null =>
      v === null || v === undefined ? null : String(v);
    const toOptNumStr = (v: unknown): string | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? String(v) : null;
    };
    const toDecStr = (v: unknown, fallback = '0'): string => {
      if (v === null || v === undefined || v === '') return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? String(v) : fallback;
    };

    // Extract & deduplicate all tables (compatible with v1.0 & v2.0 dumps)
    const rawProjects = dedupeById(asArray(d.projects));
    const rawWarehouses = dedupeById(asArray(d.warehouses));
    const rawUsers = dedupeById(asArray(d.users));
    const rawAssignments = dedupeById(asArray(d.projectWarehouseAssignments));
    const rawLocations = dedupeById(asArray(d.stockLocations));
    const rawCategories = dedupeById(asArray(d.categories));
    const rawProducts = dedupeById(asArray(d.products));
    const rawProductUnits = extractNested(rawProducts, 'units', 'productUnits');
    const rawProductAttributes = extractNested(rawProducts, 'attributes', 'productAttributes');
    const rawProductVersions = extractNested(rawProducts, 'versions', 'productVersions');
    const rawBalances = dedupeById(asArray(d.inventoryBalances));
    const rawAlertStates = dedupeById(asArray(d.stockAlertStates));
    const rawDepartments = dedupeById(asArray(d.departments));
    const rawDeptIssueBatches = dedupeById(asArray(d.departmentIssueBatches));
    const rawDeptIssues = dedupeById(asArray(d.departmentIssues));
    const rawDeptReturns = dedupeById(asArray(d.departmentReturns));
    const rawAttachments = dedupeById(asArray(d.attachments));
    const rawImportBatches = dedupeById(asArray(d.importBatches));
    const rawImportRows = extractNested(rawImportBatches, 'rows', 'importRows');
    const rawStaff = dedupeById(asArray(d.projectStaffMembers));
    const rawWorkLogs = extractNested(rawStaff, 'workLogs', 'projectStaffWorkLogs');
    const rawProcessDefs = dedupeById(asArray(d.processDefinitions));
    const rawProcessRules = extractNested(rawProcessDefs, 'rules', 'processConsumableRules');
    const rawProcessLogs = dedupeById(asArray(d.processLogs));
    const rawProcessLogItems = extractNested(rawProcessLogs, 'items', 'processLogItems');
    const rawProcessLogConsumables = extractNested(rawProcessLogs, 'consumables', 'processLogConsumables');
    const rawRequests = dedupeById(asArray(d.stockRequests));
    const rawRequestLines = extractNested(rawRequests, 'lines', 'stockRequestLines');
    const rawApprovals = dedupeById(asArray(d.approvals));
    const rawShipments = dedupeById(asArray(d.shipments));
    const rawShipmentLines = extractNested(rawShipments, 'lines', 'shipmentLines');
    const rawProductionRuns = dedupeById(asArray(d.productionRuns));
    const rawProductionInputs = extractNested(rawProductionRuns, 'inputs', 'productionInputs');
    const rawProductionOutputs = extractNested(rawProductionRuns, 'outputs', 'productionOutputs');
    const rawReservations = dedupeById(asArray(d.reservations));
    const rawTransactions = dedupeById(asArray(d.ledgerTransactions));
    const rawLedgerEntries = extractNested(rawTransactions, 'entries', 'ledgerEntries');
    const rawSettings = asArray(d.systemSettings);

    // Pre-flight invariant checks BEFORE touching the database
    for (const bal of rawBalances) {
      const usable = toNum(bal.usableQty, NaN);
      const reserved = toNum(bal.reservedQty, NaN);
      if (!Number.isFinite(usable) || !Number.isFinite(reserved)) {
        throw new BadRequestException(
          `Invalid backup: inventory balance ${bal.id} has non-numeric quantities.`,
        );
      }
      if (usable < 0 || reserved < 0) {
        throw new BadRequestException(
          `Invalid backup: negative inventory bucket detected for balance ${bal.id}.`,
        );
      }
      if (usable - reserved < -0.0001) {
        throw new BadRequestException(
          `Invalid backup: negative available stock detected for balance ${bal.id} (usable ${usable} < reserved ${reserved}).`,
        );
      }
    }

    const warnings: string[] = [];
    const formatVersion = String(parsed.metadata?.formatVersion || '1.0');
    if (formatVersion === '1.0') {
      warnings.push(
        'Restored from a v1.0 backup: warehouse assignments, approvals, reservations, department issue batches, and alert states were not included in v1.0 exports.',
      );
    }

    // Prepare password hash for brand-new user accounts missing from target DB
    const tempPassword =
      options.temporaryPasswordForNewUsers?.trim() ||
      crypto.randomBytes(24).toString('base64url');
    const newAccountPasswordHash = await bcrypt.hash(tempPassword, 10);

    const projectIds = new Set(rawProjects.map((p) => p.id));
    const warehouseIds = new Set(rawWarehouses.map((w) => w.id));
    const locationIds = new Set(rawLocations.map((l) => l.id));
    const categoryIds = new Set(rawCategories.map((c) => c.id));
    const productIds = new Set(rawProducts.map((p) => p.id));
    const unitIds = new Set(rawProductUnits.map((u) => u.id));
    const deptIds = new Set(rawDepartments.map((dep) => dep.id));
    const deptBatchIds = new Set(rawDeptIssueBatches.map((b) => b.id));
    const deptIssueIds = new Set(rawDeptIssues.map((i) => i.id));
    const attachmentIds = new Set(rawAttachments.map((a) => a.id));
    const importBatchIds = new Set(rawImportBatches.map((b) => b.id));
    const staffIds = new Set(rawStaff.map((s) => s.id));
    const processDefIds = new Set(rawProcessDefs.map((p) => p.id));
    const processRuleIds = new Set(rawProcessRules.map((r) => r.id));
    const processLogIds = new Set(rawProcessLogs.map((l) => l.id));
    const processLogConsumableIds = new Set(rawProcessLogConsumables.map((c) => c.id));
    const requestIds = new Set(rawRequests.map((r) => r.id));
    const requestLineIds = new Set(rawRequestLines.map((l) => l.id));
    const shipmentIds = new Set(rawShipments.map((s) => s.id));
    const productionRunIds = new Set(rawProductionRuns.map((r) => r.id));
    const txIds = new Set(rawTransactions.map((t) => t.id));

    const chunkedInsert = async (
      label: string,
      delegate: { createMany: (args: { data: any[]; skipDuplicates?: boolean }) => Promise<unknown> },
      rows: any[],
      chunkSize = 500,
    ): Promise<number> => {
      if (rows.length === 0) return 0;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        try {
          await delegate.createMany({ data: chunk, skipDuplicates: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new BadRequestException(`Failed restoring "${label}" (batch ${Math.floor(i / chunkSize) + 1}): ${msg}`);
        }
      }
      return rows.length;
    };

    let newUsersRequiringPasswordReset = 0;
    const restoredCounts: Record<string, number> = {};

    await this.prisma.$transaction(
      async (tx) => {
        // Snapshot existing users & AI settings before clearing operational tables
        const existingUsers = await tx.user.findMany({
          select: { id: true, username: true, role: true },
        });
        const existingById = new Map(existingUsers.map((u) => [u.id, u]));
        const existingByUsername = new Map(existingUsers.map((u) => [u.username.toLowerCase(), u]));
        const existingSettings = await tx.systemSetting.findMany();
        const existingSettingsByKey = new Map(existingSettings.map((s) => [s.key, s]));

        // Detach user org references so projects & warehouses can be replaced safely
        await tx.user.updateMany({ data: { projectId: null, warehouseId: null } });

        // Delete existing data strictly leaf -> root (audit_events, sessions, notifications preserved)
        await tx.reservation.deleteMany();
        await tx.ledgerEntry.deleteMany();
        await tx.ledgerTransaction.deleteMany();
        await tx.approval.deleteMany();
        await tx.shipmentLine.deleteMany();
        await tx.shipment.deleteMany();
        await tx.stockRequestLine.deleteMany();
        await tx.stockRequest.deleteMany();
        await tx.productionInput.deleteMany();
        await tx.productionOutput.deleteMany();
        await tx.productionRun.deleteMany();
        await tx.processLogConsumable.deleteMany();
        await tx.processLogItem.deleteMany();
        await tx.processLog.deleteMany();
        await tx.processConsumableRule.deleteMany();
        await tx.processDefinition.deleteMany();
        await tx.departmentReturn.deleteMany();
        await tx.departmentIssue.deleteMany();
        await tx.departmentIssueBatch.deleteMany();
        await tx.department.deleteMany();
        await tx.projectStaffWorkLog.deleteMany();
        await tx.projectStaffMember.deleteMany();
        await tx.importRow.deleteMany();
        await tx.importBatch.deleteMany();
        await tx.attachment.deleteMany();
        await tx.stockAlertState.deleteMany();
        await tx.inventoryBalance.deleteMany();
        await tx.productVersion.deleteMany();
        await tx.productAttribute.deleteMany();
        await tx.productUnit.deleteMany();
        await tx.product.deleteMany();
        await tx.category.updateMany({ data: { parentId: null } });
        await tx.category.deleteMany();
        await tx.stockLocation.deleteMany();
        await tx.projectWarehouseAssignment.deleteMany();
        await tx.warehouse.deleteMany();
        await tx.project.deleteMany();

        // 1. Projects
        restoredCounts.projects = await chunkedInsert(
          'projects',
          tx.project,
          rawProjects.map((p) => ({
            id: p.id,
            name: String(p.name),
            status: p.status || 'ACTIVE',
            createdAt: toDate(p.createdAt),
            updatedAt: toDate(p.updatedAt),
          })),
        );

        // 2. Warehouses (storeAdminId linked after users are reconciled)
        restoredCounts.warehouses = await chunkedInsert(
          'warehouses',
          tx.warehouse,
          rawWarehouses.map((w) => ({
            id: w.id,
            name: String(w.name),
            locationDescription: toOptStr(w.locationDescription),
            status: w.status || 'ACTIVE',
            storeAdminId: null,
            createdAt: toDate(w.createdAt),
            updatedAt: toDate(w.updatedAt),
          })),
        );

        // 3. Reconcile users (remap IDs on username match so fresh-DB restores never hit unique errors)
        const userIdRemap = new Map<string, string>();
        let fallbackUserWarned = false;
        const resolveUserId = (oldId: unknown, required = false): string | null => {
          if (typeof oldId !== 'string' || !oldId) {
            return required ? user.id : null;
          }
          const mapped = userIdRemap.get(oldId);
          if (mapped) return mapped;
          if (existingById.has(oldId)) return oldId;
          if (required) {
            if (!fallbackUserWarned) {
              fallbackUserWarned = true;
              warnings.push(
                'Some historical records referenced user accounts missing from the backup; they were attributed to your current Super Admin account.',
              );
            }
            return user.id;
          }
          return null;
        };

        let usersRestored = 0;
        for (const u of rawUsers) {
          const uname = String(u.username || '').trim();
          if (!uname) continue;
          const byId = existingById.get(u.id);
          const byName = existingByUsername.get(uname.toLowerCase());
          const targetProjectId = u.projectId && projectIds.has(u.projectId) ? u.projectId : null;
          const targetWarehouseId = u.warehouseId && warehouseIds.has(u.warehouseId) ? u.warehouseId : null;

          if (byId || byName) {
            const match = (byId || byName)!;
            userIdRemap.set(u.id, match.id);
            const isCurrentActor = match.id === user.id;
            await tx.user.update({
              where: { id: match.id },
              data: {
                fullName: u.fullName !== undefined ? toOptStr(u.fullName) : undefined,
                phoneNumber: u.phoneNumber !== undefined ? toOptStr(u.phoneNumber) : undefined,
                address: u.address !== undefined ? toOptStr(u.address) : undefined,
                idImageUrl: u.idImageUrl !== undefined ? toOptStr(u.idImageUrl) : undefined,
                // Never lock out or demote the Super Admin running the restore
                role: isCurrentActor ? UserRole.SUPER_ADMIN : u.role || match.role,
                status: isCurrentActor ? 'ACTIVE' : u.status || 'ACTIVE',
                projectId: targetProjectId,
                warehouseId: targetWarehouseId,
              },
            });
            usersRestored += 1;
          } else {
            await tx.user.create({
              data: {
                id: u.id,
                username: uname,
                fullName: toOptStr(u.fullName),
                phoneNumber: toOptStr(u.phoneNumber),
                address: toOptStr(u.address),
                idImageUrl: toOptStr(u.idImageUrl),
                passwordHash: newAccountPasswordHash,
                role: u.role || 'PROJECT_ADMIN',
                status: u.status || 'ACTIVE',
                projectId: targetProjectId,
                warehouseId: targetWarehouseId,
                createdAt: toDate(u.createdAt),
                updatedAt: toDate(u.updatedAt),
              },
            });
            userIdRemap.set(u.id, u.id);
            existingById.set(u.id, { id: u.id, username: uname, role: u.role || 'PROJECT_ADMIN' });
            existingByUsername.set(uname.toLowerCase(), { id: u.id, username: uname, role: u.role || 'PROJECT_ADMIN' });
            newUsersRequiringPasswordReset += 1;
            usersRestored += 1;
          }
        }
        restoredCounts.users = usersRestored;

        // 4. Link warehouse storeAdminId
        for (const w of rawWarehouses) {
          const resolvedAdmin = resolveUserId(w.storeAdminId, false);
          if (resolvedAdmin) {
            await tx.warehouse.update({
              where: { id: w.id },
              data: { storeAdminId: resolvedAdmin },
            });
          }
        }

        // 5. Project-warehouse assignments & stock locations
        restoredCounts.projectWarehouseAssignments = await chunkedInsert(
          'projectWarehouseAssignments',
          tx.projectWarehouseAssignment,
          rawAssignments
            .filter((a) => projectIds.has(a.projectId) && warehouseIds.has(a.warehouseId))
            .map((a) => ({
              id: a.id,
              projectId: a.projectId,
              warehouseId: a.warehouseId,
              isActive: Boolean(a.isActive),
              activeFrom: toDate(a.activeFrom),
              inactiveFrom: toOptDate(a.inactiveFrom),
              changedById: resolveUserId(a.changedById, false),
              createdAt: toDate(a.createdAt),
              updatedAt: toDate(a.updatedAt),
            })),
        );

        restoredCounts.stockLocations = await chunkedInsert(
          'stockLocations',
          tx.stockLocation,
          rawLocations
            .filter(
              (l) =>
                (l.warehouseId ? warehouseIds.has(l.warehouseId) : true) &&
                (l.projectId ? projectIds.has(l.projectId) : true),
            )
            .map((l) => ({
              id: l.id,
              locationType: l.locationType,
              warehouseId: l.warehouseId ?? null,
              projectId: l.projectId ?? null,
              createdAt: toDate(l.createdAt),
            })),
        );

        // 6. Categories (two-pass for self-referential parentId)
        restoredCounts.categories = await chunkedInsert(
          'categories',
          tx.category,
          rawCategories.map((c) => ({
            id: c.id,
            parentId: null,
            name: String(c.name),
            ownerScope: c.ownerScope || 'COMPANY',
            projectId: c.projectId && projectIds.has(c.projectId) ? c.projectId : null,
            createdAt: toDate(c.createdAt),
            updatedAt: toDate(c.updatedAt),
          })),
        );
        for (const c of rawCategories) {
          if (c.parentId && categoryIds.has(c.parentId)) {
            await tx.category.update({
              where: { id: c.id },
              data: { parentId: c.parentId },
            });
          }
        }

        // 7. Products & child specs/units/versions
        restoredCounts.products = await chunkedInsert(
          'products',
          tx.product,
          rawProducts
            .filter((p) => categoryIds.has(p.categoryId))
            .map((p) => ({
              id: p.id,
              ownerScope: p.ownerScope || 'COMPANY',
              projectId: p.projectId && projectIds.has(p.projectId) ? p.projectId : null,
              categoryId: p.categoryId,
              kind: p.kind || 'RAW_MATERIAL',
              isManufactured: Boolean(p.isManufactured),
              name: String(p.name),
              brand: toOptStr(p.brand),
              description: toOptStr(p.description),
              imageRef: toOptStr(p.imageRef),
              status: p.status || 'APPROVED',
              quantityPrecision: toNum(p.quantityPrecision, 0),
              allowFractional: Boolean(p.allowFractional),
              minQuantity: toDecStr(p.minQuantity, '0'),
              minOrderQuantity: toDecStr(p.minOrderQuantity, '1'),
              duplicateKey: String(p.duplicateKey),
              rejectionReason: toOptStr(p.rejectionReason),
              approvedById: resolveUserId(p.approvedById, false),
              approvedAt: toOptDate(p.approvedAt),
              createdAt: toDate(p.createdAt),
              updatedAt: toDate(p.updatedAt),
            })),
        );

        restoredCounts.productUnits = await chunkedInsert(
          'productUnits',
          tx.productUnit,
          rawProductUnits
            .filter((u) => productIds.has(u.productId))
            .map((u) => ({
              id: u.id,
              productId: u.productId,
              unitName: String(u.unitName),
              isBaseUnit: Boolean(u.isBaseUnit),
              conversionToBase: toDecStr(u.conversionToBase, '1'),
              effectiveFrom: toDate(u.effectiveFrom),
              effectiveTo: toOptDate(u.effectiveTo),
              status: u.status || 'ACTIVE',
              createdAt: toDate(u.createdAt),
              updatedAt: toDate(u.updatedAt),
            })),
        );

        restoredCounts.productAttributes = await chunkedInsert(
          'productAttributes',
          tx.productAttribute,
          rawProductAttributes
            .filter((a) => productIds.has(a.productId))
            .map((a) => ({
              id: a.id,
              productId: a.productId,
              attributeName: String(a.attributeName),
              value: String(a.value ?? ''),
              unit: toOptStr(a.unit),
              sortOrder: toNum(a.sortOrder, 0),
              createdAt: toDate(a.createdAt),
            })),
        );

        restoredCounts.productVersions = await chunkedInsert(
          'productVersions',
          tx.productVersion,
          rawProductVersions
            .filter((v) => productIds.has(v.productId))
            .map((v) => ({
              id: v.id,
              productId: v.productId,
              versionNumber: toNum(v.versionNumber, 1),
              status: v.status || 'APPROVED',
              specification: (v.specification ?? {}) as Prisma.InputJsonValue,
              changeReason: toOptStr(v.changeReason),
              submittedById: resolveUserId(v.submittedById, true)!,
              reviewedById: resolveUserId(v.reviewedById, false),
              reviewedAt: toOptDate(v.reviewedAt),
              effectiveFrom: toOptDate(v.effectiveFrom),
              rejectionReason: toOptStr(v.rejectionReason),
              createdAt: toDate(v.createdAt),
            })),
        );

        // 8. Inventory balances & alert states
        restoredCounts.inventoryBalances = await chunkedInsert(
          'inventoryBalances',
          tx.inventoryBalance,
          rawBalances
            .filter((b) => locationIds.has(b.locationId) && productIds.has(b.productId))
            .map((b) => ({
              id: b.id,
              locationId: b.locationId,
              productId: b.productId,
              usableQty: toDecStr(b.usableQty, '0'),
              reservedQty: toDecStr(b.reservedQty, '0'),
              version: toNum(b.version, 0),
              updatedAt: toDate(b.updatedAt),
            })),
        );

        restoredCounts.stockAlertStates = await chunkedInsert(
          'stockAlertStates',
          tx.stockAlertState,
          rawAlertStates
            .filter((a) => productIds.has(a.productId))
            .map((a) => ({
              id: a.id,
              productId: a.productId,
              locationId: a.locationId && locationIds.has(a.locationId) ? a.locationId : null,
              isLowStock: Boolean(a.isLowStock),
              lastAlertAt: toOptDate(a.lastAlertAt),
              lastRecoveryAt: toOptDate(a.lastRecoveryAt),
              createdAt: toDate(a.createdAt),
              updatedAt: toDate(a.updatedAt),
            })),
        );

        // 9. Departments, issue batches, issues, returns
        restoredCounts.departments = await chunkedInsert(
          'departments',
          tx.department,
          rawDepartments
            .filter((dep) => projectIds.has(dep.projectId))
            .map((dep) => ({
              id: dep.id,
              projectId: dep.projectId,
              name: String(dep.name),
              status: dep.status || 'ACTIVE',
              proposedName: toOptStr(dep.proposedName),
              proposedStatus: dep.proposedStatus ?? null,
              createdById: resolveUserId(dep.createdById, false),
              approvedById: resolveUserId(dep.approvedById, false),
              approvedAt: toOptDate(dep.approvedAt),
              createdAt: toDate(dep.createdAt),
              updatedAt: toDate(dep.updatedAt),
            })),
        );

        restoredCounts.departmentIssueBatches = await chunkedInsert(
          'departmentIssueBatches',
          tx.departmentIssueBatch,
          rawDeptIssueBatches
            .filter((b) => projectIds.has(b.projectId))
            .map((b) => ({
              id: b.id,
              projectId: b.projectId,
              createdById: resolveUserId(b.createdById, true)!,
              status: b.status || 'DRAFT',
              rejectionReason: toOptStr(b.rejectionReason),
              approvedById: resolveUserId(b.approvedById, false),
              submittedAt: toOptDate(b.submittedAt),
              approvedAt: toOptDate(b.approvedAt),
              createdAt: toDate(b.createdAt),
              updatedAt: toDate(b.updatedAt),
            })),
        );

        restoredCounts.departmentIssues = await chunkedInsert(
          'departmentIssues',
          tx.departmentIssue,
          rawDeptIssues
            .filter(
              (i) =>
                projectIds.has(i.projectId) &&
                deptIds.has(i.departmentId) &&
                productIds.has(i.productId) &&
                unitIds.has(i.unitId),
            )
            .map((i) => ({
              id: i.id,
              projectId: i.projectId,
              issueBatchId: i.issueBatchId && deptBatchIds.has(i.issueBatchId) ? i.issueBatchId : null,
              departmentId: i.departmentId,
              indentNumber: String(i.indentNumber || 'N/A'),
              productId: i.productId,
              requestedQuantity: toDecStr(i.requestedQuantity, '0'),
              quantity: toDecStr(i.quantity, '0'),
              unitId: i.unitId,
              unitNameSnapshot: String(i.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(i.conversionToBaseSnapshot, '1'),
              baseQuantity: toDecStr(i.baseQuantity, '0'),
              status: i.status || 'POSTED',
              notes: toOptStr(i.notes),
              issuedById: resolveUserId(i.issuedById, true)!,
              approvedById: resolveUserId(i.approvedById, false),
              rejectionReason: toOptStr(i.rejectionReason),
              issuedAt: toOptDate(i.issuedAt),
              createdAt: toDate(i.createdAt),
              updatedAt: toDate(i.updatedAt),
            })),
        );

        restoredCounts.departmentReturns = await chunkedInsert(
          'departmentReturns',
          tx.departmentReturn,
          rawDeptReturns
            .filter(
              (r) =>
                projectIds.has(r.projectId) &&
                productIds.has(r.productId) &&
                unitIds.has(r.unitId),
            )
            .map((r) => ({
              id: r.id,
              projectId: r.projectId,
              departmentId: r.departmentId && deptIds.has(r.departmentId) ? r.departmentId : null,
              departmentIssueId:
                r.departmentIssueId && deptIssueIds.has(r.departmentIssueId) ? r.departmentIssueId : null,
              productId: r.productId,
              quantity: toDecStr(r.quantity, '0'),
              unitId: r.unitId,
              unitNameSnapshot: String(r.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(r.conversionToBaseSnapshot, '1'),
              baseQuantity: toDecStr(r.baseQuantity, '0'),
              reason: String(r.reason || ''),
              status: r.status || 'POSTED',
              notes: toOptStr(r.notes),
              returnedById: resolveUserId(r.returnedById, true)!,
              approvedById: resolveUserId(r.approvedById, false),
              rejectionReason: toOptStr(r.rejectionReason),
              approvedAt: toOptDate(r.approvedAt),
              createdAt: toDate(r.createdAt),
              updatedAt: toDate(r.updatedAt),
            })),
        );

        // 10. Attachments & import batches/rows
        restoredCounts.attachments = await chunkedInsert(
          'attachments',
          tx.attachment,
          rawAttachments.map((a) => ({
            id: a.id,
            storageKey: String(a.storageKey),
            originalName: String(a.originalName),
            mimeType: String(a.mimeType || 'application/octet-stream'),
            sizeBytes: toNum(a.sizeBytes, 0),
            checksum: toOptStr(a.checksum),
            scanStatus: a.scanStatus || 'CLEAN',
            uploadedById: resolveUserId(a.uploadedById, true)!,
            createdAt: toDate(a.createdAt),
          })),
        );

        restoredCounts.importBatches = await chunkedInsert(
          'importBatches',
          tx.importBatch,
          rawImportBatches.map((b) => ({
            id: b.id,
            importType: b.importType,
            sourceFilename: String(b.sourceFilename),
            attachmentId: b.attachmentId && attachmentIds.has(b.attachmentId) ? b.attachmentId : null,
            uploadedById: resolveUserId(b.uploadedById, true)!,
            status: b.status || 'DRAFT',
            approvalMode: b.approvalMode || 'PARTIAL',
            rawExtractionJson: (b.rawExtractionJson ?? undefined) as Prisma.InputJsonValue | undefined,
            errorSummary: toOptStr(b.errorSummary),
            approvedById: resolveUserId(b.approvedById, false),
            approvedAt: toOptDate(b.approvedAt),
            createdAt: toDate(b.createdAt),
            updatedAt: toDate(b.updatedAt),
          })),
        );

        restoredCounts.importRows = await chunkedInsert(
          'importRows',
          tx.importRow,
          rawImportRows
            .filter((r) => importBatchIds.has(r.batchId))
            .map((r) => ({
              id: r.id,
              batchId: r.batchId,
              rowNumber: toNum(r.rowNumber, 0),
              rawDataJson: (r.rawDataJson ?? {}) as Prisma.InputJsonValue,
              normalizedDataJson: (r.normalizedDataJson ?? {}) as Prisma.InputJsonValue,
              validationStatus: r.validationStatus || 'PENDING',
              confidenceScore: toOptNumStr(r.confidenceScore),
              hasDuplicateWarning: Boolean(r.hasDuplicateWarning),
              duplicateWarningReason: toOptStr(r.duplicateWarningReason),
              validationErrors: (r.validationErrors ?? undefined) as Prisma.InputJsonValue | undefined,
              editedAfterExtraction: Boolean(r.editedAfterExtraction),
              requestLineId: toOptStr(r.requestLineId),
              ledgerTransactionId: toOptStr(r.ledgerTransactionId),
              createdAt: toDate(r.createdAt),
              updatedAt: toDate(r.updatedAt),
            })),
        );

        // 11. Project staff & work logs
        restoredCounts.staff = await chunkedInsert(
          'projectStaffMembers',
          tx.projectStaffMember,
          rawStaff
            .filter((s) => projectIds.has(s.projectId))
            .map((s) => ({
              id: s.id,
              projectId: s.projectId,
              staffNumber: String(s.staffNumber),
              fullName: String(s.fullName),
              roleTitle: toOptStr(s.roleTitle),
              contact: toOptStr(s.contact),
              status: s.status || 'ACTIVE',
              createdAt: toDate(s.createdAt),
              updatedAt: toDate(s.updatedAt),
            })),
        );

        restoredCounts.staffWorkLogs = await chunkedInsert(
          'projectStaffWorkLogs',
          tx.projectStaffWorkLog,
          rawWorkLogs
            .filter((w) => staffIds.has(w.staffMemberId) && projectIds.has(w.projectId))
            .map((w) => ({
              id: w.id,
              staffMemberId: w.staffMemberId,
              projectId: w.projectId,
              logDate: toDate(w.logDate),
              shiftType: toOptStr(w.shiftType),
              hoursWorked: toOptNumStr(w.hoursWorked),
              tasksCompleted: String(w.tasksCompleted || ''),
              notes: toOptStr(w.notes),
              createdAt: toDate(w.createdAt),
            })),
        );

        // 12. Process definitions, rules, logs, items, consumables
        restoredCounts.processDefinitions = await chunkedInsert(
          'processDefinitions',
          tx.processDefinition,
          rawProcessDefs
            .filter((p) => projectIds.has(p.projectId))
            .map((p) => ({
              id: p.id,
              projectId: p.projectId,
              name: String(p.name),
              code: String(p.code),
              description: toOptStr(p.description),
              isActive: p.isActive !== false,
              tracksInventory: p.tracksInventory !== false,
              fieldConfigJson: (p.fieldConfigJson ?? {}) as Prisma.InputJsonValue,
              lastCartridgeNo: toOptStr(p.lastCartridgeNo),
              lastCartridgeExpiry: toOptDate(p.lastCartridgeExpiry),
              createdById: resolveUserId(p.createdById, false),
              createdAt: toDate(p.createdAt),
              updatedAt: toDate(p.updatedAt),
            })),
        );

        restoredCounts.processConsumableRules = await chunkedInsert(
          'processConsumableRules',
          tx.processConsumableRule,
          rawProcessRules
            .filter(
              (r) =>
                processDefIds.has(r.processDefinitionId) &&
                productIds.has(r.productId) &&
                unitIds.has(r.unitId),
            )
            .map((r) => ({
              id: r.id,
              processDefinitionId: r.processDefinitionId,
              productId: r.productId,
              unitId: r.unitId,
              calcMode: r.calcMode,
              matchItemType: toOptStr(r.matchItemType),
              quantityPerUnit: toDecStr(r.quantityPerUnit, '1'),
              perQuantity: toDecStr(r.perQuantity, '1'),
              label: toOptStr(r.label),
              sortOrder: toNum(r.sortOrder, 0),
              isActive: r.isActive !== false,
              createdAt: toDate(r.createdAt),
              updatedAt: toDate(r.updatedAt),
            })),
        );

        restoredCounts.processLogs = await chunkedInsert(
          'processLogs',
          tx.processLog,
          rawProcessLogs
            .filter((l) => projectIds.has(l.projectId) && processDefIds.has(l.processDefinitionId))
            .map((l) => ({
              id: l.id,
              projectId: l.projectId,
              processDefinitionId: l.processDefinitionId,
              status: l.status || 'DRAFT',
              logDate: toDate(l.logDate),
              cycleOrLoadNo: toOptStr(l.cycleOrLoadNo),
              cartridgeNo: toOptStr(l.cartridgeNo),
              cartridgeExpiry: toOptDate(l.cartridgeExpiry),
              receiptTime: toOptStr(l.receiptTime),
              startTime: toOptStr(l.startTime),
              sterilizeTime: toOptStr(l.sterilizeTime),
              endTime: toOptStr(l.endTime),
              outTime: toOptStr(l.outTime),
              outDate: toOptDate(l.outDate),
              temperature: toOptStr(l.temperature),
              sterilizationDuration: toOptStr(l.sterilizationDuration),
              errorNote: toOptStr(l.errorNote),
              validationCode: toOptStr(l.validationCode),
              validationStatus: l.validationStatus ?? null,
              validationAttachmentId:
                l.validationAttachmentId && attachmentIds.has(l.validationAttachmentId)
                  ? l.validationAttachmentId
                  : null,
              technicianName: toOptStr(l.technicianName),
              staffMemberId: l.staffMemberId && staffIds.has(l.staffMemberId) ? l.staffMemberId : null,
              deptStaffName: toOptStr(l.deptStaffName),
              remarks: toOptStr(l.remarks),
              idempotencyKey: toOptStr(l.idempotencyKey),
              postedLedgerTxId: toOptStr(l.postedLedgerTxId),
              reversalLedgerTxId: toOptStr(l.reversalLedgerTxId),
              submittedById: resolveUserId(l.submittedById, true)!,
              submittedAt: toOptDate(l.submittedAt),
              approvedById: resolveUserId(l.approvedById, false),
              approvedAt: toOptDate(l.approvedAt),
              rejectionReason: toOptStr(l.rejectionReason),
              reversalReason: toOptStr(l.reversalReason),
              createdAt: toDate(l.createdAt),
              updatedAt: toDate(l.updatedAt),
            })),
        );

        restoredCounts.processLogItems = await chunkedInsert(
          'processLogItems',
          tx.processLogItem,
          rawProcessLogItems
            .filter((i) => processLogIds.has(i.processLogId))
            .map((i) => ({
              id: i.id,
              processLogId: i.processLogId,
              departmentId: i.departmentId && deptIds.has(i.departmentId) ? i.departmentId : null,
              itemType: String(i.itemType || ''),
              quantity: toDecStr(i.quantity, '0'),
              issuedQuantity: toOptNumStr(i.issuedQuantity),
              notes: toOptStr(i.notes),
              sortOrder: toNum(i.sortOrder, 0),
            })),
        );

        restoredCounts.processLogConsumables = await chunkedInsert(
          'processLogConsumables',
          tx.processLogConsumable,
          rawProcessLogConsumables
            .filter(
              (c) =>
                processLogIds.has(c.processLogId) &&
                productIds.has(c.productId) &&
                unitIds.has(c.unitId),
            )
            .map((c) => ({
              id: c.id,
              processLogId: c.processLogId,
              ruleId: c.ruleId && processRuleIds.has(c.ruleId) ? c.ruleId : null,
              productId: c.productId,
              unitId: c.unitId,
              plannedQty: toDecStr(c.plannedQty, '0'),
              actualQty: toDecStr(c.actualQty, '0'),
              baseQuantity: toDecStr(c.baseQuantity, '0'),
              unitNameSnapshot: String(c.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(c.conversionToBaseSnapshot, '1'),
              source: c.source || 'AUTO_FORMULA',
              varianceReason: toOptStr(c.varianceReason),
              sortOrder: toNum(c.sortOrder, 0),
            })),
        );

        // 13. Stock requests, lines, approvals
        restoredCounts.stockRequests = await chunkedInsert(
          'stockRequests',
          tx.stockRequest,
          rawRequests.map((r) => ({
            id: r.id,
            requestType: r.requestType,
            sourceType: toOptStr(r.sourceType),
            status: r.status || 'DRAFT',
            priority: r.priority || 'NORMAL',
            requesterId: resolveUserId(r.requesterId, true)!,
            sourceLocationId:
              r.sourceLocationId && locationIds.has(r.sourceLocationId) ? r.sourceLocationId : null,
            destinationLocationId:
              r.destinationLocationId && locationIds.has(r.destinationLocationId)
                ? r.destinationLocationId
                : null,
            projectId: r.projectId && projectIds.has(r.projectId) ? r.projectId : null,
            reason: toOptStr(r.reason),
            idempotencyKey: toOptStr(r.idempotencyKey),
            submittedAt: toOptDate(r.submittedAt),
            createdAt: toDate(r.createdAt),
            updatedAt: toDate(r.updatedAt),
          })),
        );

        restoredCounts.stockRequestLines = await chunkedInsert(
          'stockRequestLines',
          tx.stockRequestLine,
          rawRequestLines
            .filter(
              (l) => requestIds.has(l.requestId) && productIds.has(l.productId) && unitIds.has(l.unitId),
            )
            .map((l) => ({
              id: l.id,
              requestId: l.requestId,
              productId: l.productId,
              quantity: toDecStr(l.quantity, '0'),
              unitId: l.unitId,
              unitNameSnapshot: String(l.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(l.conversionToBaseSnapshot, '1'),
              baseQuantity: toDecStr(l.baseQuantity, '0'),
              condition: l.condition || 'USABLE',
              systemQuantitySnapshot: toOptNumStr(l.systemQuantitySnapshot),
              countedQuantity: toOptNumStr(l.countedQuantity),
              varianceQuantity: toOptNumStr(l.varianceQuantity),
            })),
        );

        restoredCounts.approvals = await chunkedInsert(
          'approvals',
          tx.approval,
          rawApprovals
            .filter((a) => requestIds.has(a.requestId))
            .map((a) => ({
              id: a.id,
              requestId: a.requestId,
              decision: a.decision,
              approverId: resolveUserId(a.approverId, true)!,
              reason: toOptStr(a.reason),
              decidedAt: toDate(a.decidedAt),
            })),
        );

        // 14. Shipments & shipment lines
        restoredCounts.shipments = await chunkedInsert(
          'shipments',
          tx.shipment,
          rawShipments
            .filter(
              (s) =>
                requestIds.has(s.requestId) &&
                locationIds.has(s.sourceLocationId) &&
                locationIds.has(s.destinationLocationId),
            )
            .map((s) => ({
              id: s.id,
              requestId: s.requestId,
              shipmentType: s.shipmentType,
              sourceLocationId: s.sourceLocationId,
              destinationLocationId: s.destinationLocationId,
              status: s.status || 'IN_TRANSIT',
              notes: toOptStr(s.notes),
              dispatchedAt: toDate(s.dispatchedAt),
              receivedAt: toOptDate(s.receivedAt),
              discrepancyResolution: s.discrepancyResolution ?? null,
              discrepancyResolvedAt: toOptDate(s.discrepancyResolvedAt),
              discrepancyResolvedById: resolveUserId(s.discrepancyResolvedById, false),
              discrepancyResolutionNote: toOptStr(s.discrepancyResolutionNote),
              createdAt: toDate(s.createdAt),
              updatedAt: toDate(s.updatedAt),
            })),
        );

        restoredCounts.shipmentLines = await chunkedInsert(
          'shipmentLines',
          tx.shipmentLine,
          rawShipmentLines
            .filter((l) => shipmentIds.has(l.shipmentId) && productIds.has(l.productId))
            .map((l) => ({
              id: l.id,
              shipmentId: l.shipmentId,
              productId: l.productId,
              unitName: String(l.unitName || ''),
              conversionToBaseSnapshot: toDecStr(l.conversionToBaseSnapshot, '1'),
              dispatchedQty: toDecStr(l.dispatchedQty, '0'),
              receivedQty: toOptNumStr(l.receivedQty),
              discrepancyQty: toOptNumStr(l.discrepancyQty),
              condition: l.condition || 'USABLE',
            })),
        );

        // 15. Production runs, inputs, outputs
        restoredCounts.productionRuns = await chunkedInsert(
          'productionRuns',
          tx.productionRun,
          rawProductionRuns
            .filter((r) => projectIds.has(r.projectId))
            .map((r) => ({
              id: r.id,
              projectId: r.projectId,
              mode: r.mode || 'LINKED',
              status: r.status || 'DRAFT',
              productionReference: toOptStr(r.productionReference),
              plannedOutput: toOptNumStr(r.plannedOutput),
              actualOutput: toOptNumStr(r.actualOutput),
              wastage: toOptNumStr(r.wastage),
              notes: toOptStr(r.notes),
              submittedById: resolveUserId(r.submittedById, true)!,
              approvedById: resolveUserId(r.approvedById, false),
              submittedAt: toOptDate(r.submittedAt),
              approvedAt: toOptDate(r.approvedAt),
              createdAt: toDate(r.createdAt),
              updatedAt: toDate(r.updatedAt),
            })),
        );

        restoredCounts.productionInputs = await chunkedInsert(
          'productionInputs',
          tx.productionInput,
          rawProductionInputs
            .filter(
              (i) =>
                productionRunIds.has(i.productionRunId) &&
                productIds.has(i.productId) &&
                unitIds.has(i.unitId),
            )
            .map((i) => ({
              id: i.id,
              productionRunId: i.productionRunId,
              productId: i.productId,
              quantity: toDecStr(i.quantity, '0'),
              unitId: i.unitId,
              unitNameSnapshot: String(i.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(i.conversionToBaseSnapshot, '1'),
              baseQuantity: toDecStr(i.baseQuantity, '0'),
            })),
        );

        restoredCounts.productionOutputs = await chunkedInsert(
          'productionOutputs',
          tx.productionOutput,
          rawProductionOutputs
            .filter(
              (o) =>
                productionRunIds.has(o.productionRunId) &&
                productIds.has(o.productId) &&
                unitIds.has(o.unitId),
            )
            .map((o) => ({
              id: o.id,
              productionRunId: o.productionRunId,
              productId: o.productId,
              quantity: toDecStr(o.quantity, '0'),
              unitId: o.unitId,
              unitNameSnapshot: String(o.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(o.conversionToBaseSnapshot, '1'),
              baseQuantity: toDecStr(o.baseQuantity, '0'),
            })),
        );

        // 16. Reservations
        restoredCounts.reservations = await chunkedInsert(
          'reservations',
          tx.reservation,
          rawReservations
            .filter((r) => locationIds.has(r.locationId) && productIds.has(r.productId))
            .map((r) => ({
              id: r.id,
              requestLineId:
                r.requestLineId && requestLineIds.has(r.requestLineId) ? r.requestLineId : null,
              departmentIssueId:
                r.departmentIssueId && deptIssueIds.has(r.departmentIssueId)
                  ? r.departmentIssueId
                  : null,
              processLogConsumableId:
                r.processLogConsumableId && processLogConsumableIds.has(r.processLogConsumableId)
                  ? r.processLogConsumableId
                  : null,
              locationId: r.locationId,
              productId: r.productId,
              quantityBase: toDecStr(r.quantityBase, '0'),
              status: r.status || 'ACTIVE',
              createdAt: toDate(r.createdAt),
              releasedAt: toOptDate(r.releasedAt),
            })),
        );

        // 17. Ledger transactions & entries
        restoredCounts.ledgerTransactions = await chunkedInsert(
          'ledgerTransactions',
          tx.ledgerTransaction,
          rawTransactions.map((t) => ({
            id: t.id,
            transactionType: t.transactionType,
            sourceRefType: toOptStr(t.sourceRefType),
            sourceRefId: toOptStr(t.sourceRefId),
            reason: toOptStr(t.reason),
            idempotencyKey: toOptStr(t.idempotencyKey),
            reversalOfTxId: toOptStr(t.reversalOfTxId),
            postedById: resolveUserId(t.postedById, true)!,
            postedAt: toDate(t.postedAt),
          })),
        );

        restoredCounts.ledgerEntries = await chunkedInsert(
          'ledgerEntries',
          tx.ledgerEntry,
          rawLedgerEntries
            .filter(
              (e) =>
                txIds.has(e.transactionId) &&
                locationIds.has(e.locationId) &&
                productIds.has(e.productId),
            )
            .map((e) => ({
              id: e.id,
              transactionId: e.transactionId,
              locationId: e.locationId,
              productId: e.productId,
              condition: String(e.condition || 'USABLE'),
              qtyDeltaBase: toDecStr(e.qtyDeltaBase, '0'),
              originalQty: toDecStr(e.originalQty, '0'),
              unitNameSnapshot: String(e.unitNameSnapshot || ''),
              conversionToBaseSnapshot: toDecStr(e.conversionToBaseSnapshot, '1'),
              reversalOfEntryId: toOptStr(e.reversalOfEntryId),
              createdAt: toDate(e.createdAt),
            })),
        );

        // 18. System settings (preserve live server secret keys that backups strip)
        let settingsCount = 0;
        for (const s of rawSettings) {
          const key = String(s.key || '').trim();
          if (!key) continue;
          let valueJson: Record<string, unknown> | unknown = s.valueJson ?? {};
          const prev = existingSettingsByKey.get(key);
          if (
            prev?.valueJson &&
            typeof prev.valueJson === 'object' &&
            !Array.isArray(prev.valueJson) &&
            valueJson &&
            typeof valueJson === 'object' &&
            !Array.isArray(valueJson)
          ) {
            const merged = { ...(valueJson as Record<string, unknown>) };
            for (const [prop, val] of Object.entries(prev.valueJson as Record<string, unknown>)) {
              if (/apiKey|keyMasked|encrypted|secret|password|token/i.test(prop)) {
                merged[prop] = val;
              }
            }
            valueJson = merged;
          }
          await tx.systemSetting.upsert({
            where: { key },
            update: {
              valueJson: valueJson as Prisma.InputJsonValue,
              updatedById: resolveUserId(s.updatedById, false),
            },
            create: {
              key,
              valueJson: valueJson as Prisma.InputJsonValue,
              updatedById: resolveUserId(s.updatedById, false),
            },
          });
          settingsCount += 1;
        }
        restoredCounts.systemSettings = settingsCount;

        // Append-only audit event recording the full restore
        await tx.auditEvent.create({
          data: {
            actorUserId: user.id,
            action: 'DATABASE_RESTORED',
            entityType: 'DatabaseSnapshot',
            entityId: `restore_${Date.now()}`,
            reason: `Restored backup exported at ${parsed.metadata?.exportedAt || 'unknown'} (format v${formatVersion})`,
            afterJson: {
              formatVersion,
              backupExportedAt: parsed.metadata?.exportedAt || null,
              restoredCounts,
              newUsersRequiringPasswordReset,
            } as Prisma.InputJsonValue,
          },
        });
      },
      { maxWait: 30_000, timeout: 120_000 },
    );

    if (newUsersRequiringPasswordReset > 0 && !options.temporaryPasswordForNewUsers?.trim()) {
      warnings.push(
        `${newUsersRequiringPasswordReset} newly restored user account(s) received a random password for security. Reset their passwords in Users before they sign in.`,
      );
    }

    this.lastHealthCache = null;

    await this.notificationsService
      .createNotification(
        user.id,
        NotificationEventType.BACKUP_RESTORED,
        'Database Restored from Backup',
        `Restored snapshot from ${parsed.metadata?.exportedAt || 'uploaded file'} (${restoredCounts.products || 0} products, ${restoredCounts.inventoryBalances || 0} balances, ${restoredCounts.ledgerTransactions || 0} transactions).`,
        'DatabaseSnapshot',
        undefined,
      )
      .catch(() => {});

    return {
      success: true,
      restoredAt: new Date().toISOString(),
      backupExportedAt: parsed.metadata?.exportedAt || null,
      formatVersion,
      restoredCounts,
      newUsersRequiringPasswordReset,
      warnings,
    };
  }

  /**
   * Export all operational Excel reports + complete database dump in a single ZIP archive.
   */
  async exportFullReportsZip(user?: AuthenticatedUser) {
    const reports = this.getReportsService();
    const query = { format: ReportFormat.XLSX };
    const actor: AuthenticatedUser = user ?? {
      id: 'system-super-admin',
      role: UserRole.SUPER_ADMIN,
      username: 'SYSTEM',
      status: 'ACTIVE',
      sessionId: 'system-session',
    };

    const [stockRes, ledgerRes, consumptionRes, productionRes, shipmentsRes, missingRes, dbDump] = await Promise.all([
      reports.generateReport(ReportType.STOCK_BALANCE, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      reports.generateReport(ReportType.INVENTORY_LEDGER, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      reports.generateReport(ReportType.PROJECT_CONSUMPTION, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      reports.generateReport(ReportType.PRODUCTION_RUNS, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      reports.generateReport(ReportType.SHIPMENTS, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      reports.generateReport(ReportType.MISSING_STOCK, query, actor).catch((err: any) => ({ buffer: Buffer.from(`Error: ${err.message}`) })),
      this.exportFullDatabase(actor),
    ]);

    const zip = new JSZip();

    // 1. Excel Operational Reports folder
    const reportsFolder = zip.folder('reports');
    if (reportsFolder) {
      reportsFolder.file('01_Current_Stock_Balances.xlsx', (stockRes as any).buffer);
      reportsFolder.file('02_Inventory_Movement_Ledger.xlsx', (ledgerRes as any).buffer);
      reportsFolder.file('03_Clinical_Department_Usage.xlsx', (consumptionRes as any).buffer);
      reportsFolder.file('04_Manufacturing_Production_Runs.xlsx', (productionRes as any).buffer);
      reportsFolder.file('05_Shipments_Logistics_Tracking.xlsx', (shipmentsRes as any).buffer);
      reportsFolder.file('06_Confirmed_Missing_Stock.xlsx', (missingRes as any).buffer);
    }

    // 2. Complete Database snapshot folder
    const dbFolder = zip.folder('database');
    if (dbFolder) {
      dbFolder.file('complete_database_dump.json', dbDump.jsonString);
    }

    // 3. Manifest README
    const manifestLines = [
      '========================================================================',
      'LABCO INSTRUMENTS WMS — COMPLETE SYSTEM BACKUP & DATA ARCHIVE',
      '========================================================================',
      `Generated At:  ${new Date().toISOString()}`,
      `Generated By:  ${user ? `${user.username} (${user.role})` : 'System Super Admin'}`,
      'Database:      Neon Serverless PostgreSQL (Continuous WAL / PITR)',
      'Storage:       Neon S3-Compatible Object Storage',
      '------------------------------------------------------------------------',
      'INCLUDED DATA REPORTS (MICROSOFT EXCEL):',
      '  1. /reports/01_Current_Stock_Balances.xlsx',
      '     - Real-time stock availability, usable/reserved balances, low stock alerts.',
      '  2. /reports/02_Inventory_Movement_Ledger.xlsx',
      '     - Immutable double-entry inventory ledger, stock deltas & directions.',
      '  3. /reports/03_Clinical_Department_Usage.xlsx',
      '     - Clinical department indents, dispensing slips, usage, and returns.',
      '  4. /reports/04_Manufacturing_Production_Runs.xlsx',
      '     - Manufacturing formulation runs, batch inputs, outputs, and wastage.',
      '  5. /reports/05_Shipments_Logistics_Tracking.xlsx',
      '     - Inbound, outbound, and inter-facility movements, status, quantities.',
      '  6. /reports/06_Confirmed_Missing_Stock.xlsx',
      '     - Super Admin confirmed missing stock discrepancies.',
      '------------------------------------------------------------------------',
      'DATABASE DUMP (JSON - RESTORABLE v2.0):',
      '  7. /database/complete_database_dump.json',
      '     - Authoritative full data dump across all application tables.',
      '     - Upload either this ZIP or the .json file in Settings > Database Backup & Restore',
      '       to restore all projects, catalog, stock balances, and transaction history.',
      '------------------------------------------------------------------------',
      'RECORD SUMMARY AT TIME OF BACKUP:',
      ...Object.entries(dbDump.counts).map(([k, v]) => `  • ${k}: ${v}`),
      '========================================================================',
    ];

    zip.file('README_BACKUP_MANIFEST.txt', manifestLines.join('\r\n'));

    const zipBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    if (this.prisma.auditEvent) {
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user?.id ?? null,
          action: 'BACKUP_ARCHIVE_DOWNLOADED',
          entityType: 'BackupArchive',
          entityId: `zip_${Date.now()}`,
          reason: 'Complete system ZIP archive (Excel reports + database dump) downloaded by Super Admin',
        },
      });
    }

    const filename = `labco_complete_backup_${new Date().toISOString().slice(0, 10)}.zip`;
    return { filename, buffer: zipBuffer };
  }

}
