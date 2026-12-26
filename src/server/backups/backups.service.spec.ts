import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BackupsService } from './backups.service';
import {
  BackupStatus,
  DrillStatus,
  NotificationEventType,
  UserRole,
} from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('BackupsService', () => {
  let service: BackupsService;
  let mockPrisma: any;
  let mockNotificationsService: any;

  const mockSuperAdmin = {
    id: 'user-sa-1',
    role: UserRole.SUPER_ADMIN,
    username: 'superadmin',
    status: 'ACTIVE',
  };

  beforeEach(() => {
    mockPrisma = {
      backupRecord: {
        create: vi.fn(),
        update: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        findFirst: vi.fn(),
        count: vi.fn(),
      },
      systemSetting: {
        findUnique: vi.fn(),
        upsert: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditEvent: {
        create: vi.fn(),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      inventoryBalance: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      stockRequest: {
        count: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      stockAlertState: {
        count: vi.fn(),
      },
      warehouse: { findMany: vi.fn().mockResolvedValue([]) },
      project: { findMany: vi.fn().mockResolvedValue([]) },
      category: { findMany: vi.fn().mockResolvedValue([]) },
      product: { findMany: vi.fn().mockResolvedValue([]) },
      productUnit: { findMany: vi.fn().mockResolvedValue([]) },
      stockLocation: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerTransaction: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerEntry: { findMany: vi.fn().mockResolvedValue([]) },
      stockRequestLine: { findMany: vi.fn().mockResolvedValue([]) },
      shipment: { findMany: vi.fn().mockResolvedValue([]) },
      shipmentLine: { findMany: vi.fn().mockResolvedValue([]) },
      productionRun: { findMany: vi.fn().mockResolvedValue([]) },
      department: { findMany: vi.fn().mockResolvedValue([]) },
      departmentIssue: { findMany: vi.fn().mockResolvedValue([]) },
      departmentReturn: { findMany: vi.fn().mockResolvedValue([]) },
      projectStaffMember: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn(),
    };

    mockNotificationsService = {
      createNotification: vi.fn(),
    };

    service = new BackupsService(mockPrisma as any, mockNotificationsService as any);
  });

  describe('triggerBackup (REQ-019 & Test Plan Item 18)', () => {
    it('creates a completed backup record with 90-day retention and clears persistent warning on success', async () => {
      const createdRecord = {
        id: 'backup-123',
        status: BackupStatus.STARTED,
        retentionUntil: new Date(),
        retryCount: 0,
      };

      const updatedCompletedRecord = {
        ...createdRecord,
        status: BackupStatus.COMPLETED,
        completedAt: new Date(),
        storageReference: 'backups/db-backup-123-1000.sql.gz',
        checksum: 'a'.repeat(64),
        sizeBytes: 15485760,
      };

      mockPrisma.backupRecord.create.mockResolvedValue(createdRecord);
      mockPrisma.backupRecord.update.mockResolvedValue(updatedCompletedRecord);
      mockPrisma.systemSetting.upsert.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.triggerBackup({ retentionDays: 90 }, {
        id: 'user-sa-1',
        role: UserRole.SUPER_ADMIN,
        username: 'superadmin',
        status: 'ACTIVE',
        sessionId: 'sess-sa-1',
      });

      expect(mockPrisma.backupRecord.create).toHaveBeenCalled();
      expect(mockPrisma.backupRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'backup-123' },
          data: expect.objectContaining({
            status: BackupStatus.COMPLETED,
            checksum: expect.any(String),
          }),
        }),
      );

      // Verify persistent warning cleared in system_settings
      expect(mockPrisma.systemSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: 'backup_persistent_warning' },
          update: expect.objectContaining({
            valueJson: expect.objectContaining({ activeWarning: false }),
          }),
        }),
      );

      // Verify audit event logged
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'BACKUP_COMPLETED',
            entityType: 'BackupRecord',
            entityId: 'backup-123',
          }),
        }),
      );

      expect(result.status).toBe(BackupStatus.COMPLETED);
    });

    it('retries up to 3 times on failure, alerts Super Admin, logs audit event, and sets persistent warning (Item 18)', async () => {
      const createdRecord = {
        id: 'backup-fail-1',
        status: BackupStatus.STARTED,
        retentionUntil: new Date(),
        retryCount: 0,
      };

      const failedRecord = {
        ...createdRecord,
        status: BackupStatus.FAILED,
        completedAt: new Date(),
        retryCount: 3,
        errorSummary:
          'Backup execution failed after 3 automated retry attempts: Storage target unreachable / write verification failure',
      };

      mockPrisma.backupRecord.create.mockResolvedValue(createdRecord);
      mockPrisma.backupRecord.update.mockResolvedValue(failedRecord);
      mockPrisma.systemSetting.upsert.mockResolvedValue({});
      mockPrisma.user.findMany.mockResolvedValue([mockSuperAdmin]);
      mockNotificationsService.createNotification.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.triggerBackup(
        { simulateFailure: true, retentionDays: 90 },
        { id: 'user-sa-1', role: UserRole.SUPER_ADMIN, username: 'superadmin', status: 'ACTIVE', sessionId: 'sess-sa-1' },
      );

      expect(mockPrisma.backupRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'backup-fail-1' },
          data: expect.objectContaining({
            status: BackupStatus.FAILED,
            retryCount: 3,
          }),
        }),
      );

      // Verify persistent warning active in system_settings
      expect(mockPrisma.systemSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: 'backup_persistent_warning' },
          update: expect.objectContaining({
            valueJson: expect.objectContaining({ activeWarning: true }),
          }),
        }),
      );

      // Verify Super Admin alert
      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        'user-sa-1',
        NotificationEventType.BACKUP_FAILED,
        expect.stringContaining('CRITICAL'),
        expect.stringContaining('failed after 3 retry attempts'),
        'BackupRecord',
        'backup-fail-1',
      );

      // Verify audit event
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'BACKUP_FAILED',
            entityType: 'BackupRecord',
            entityId: 'backup-fail-1',
          }),
        }),
      );

      expect(result.status).toBe(BackupStatus.FAILED);
      expect(result.retryCount).toBe(3);
    });
  });

  describe('runRestoreDrill (REQ-023 & Test Plan Item 68)', () => {
    it('successfully validates completed backup checksum and inventory invariants in isolated drill sandbox', async () => {
      const backup = {
        id: 'backup-good',
        status: BackupStatus.COMPLETED,
        checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      };

      const validBalances = [
        {
          id: 'balance-1',
          usableQty: 80,
          reservedQty: 20, // Available = 80 - 20 = 60 >= 0
        },
      ];

      mockPrisma.backupRecord.findUnique.mockResolvedValue(backup);
      mockPrisma.inventoryBalance.findMany.mockResolvedValue(validBalances);
      mockPrisma.backupRecord.update.mockResolvedValue({
        ...backup,
        drillStatus: DrillStatus.SUCCESSFUL,
        drillAt: new Date(),
        drillNotes: 'Drill passed',
      });
      mockPrisma.user.findMany.mockResolvedValue([mockSuperAdmin]);
      mockNotificationsService.createNotification.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.runRestoreDrill('backup-good', {
        targetEnvironment: 'isolated-drill-sandbox',
        verifyLedgerConsistency: true,
      });

      expect(result.success).toBe(true);
      expect(mockPrisma.backupRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'backup-good' },
          data: expect.objectContaining({
            drillStatus: DrillStatus.SUCCESSFUL,
          }),
        }),
      );

      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        'user-sa-1',
        NotificationEventType.RESTORE_DRILL_PASSED,
        expect.stringContaining('Restore Drill Passed'),
        expect.any(String),
        'BackupRecord',
        'backup-good',
      );
    });

    it('rejects restore drill if backup status is not COMPLETED', async () => {
      mockPrisma.backupRecord.findUnique.mockResolvedValue({
        id: 'backup-started',
        status: BackupStatus.STARTED,
      });

      await expect(
        service.runRestoreDrill('backup-started', {}),
      ).rejects.toThrow(BadRequestException);
    });

    it('fails restore drill and alerts Super Admin if checksum is missing or corrupted', async () => {
      const corruptBackup = {
        id: 'backup-bad-chk',
        status: BackupStatus.COMPLETED,
        checksum: 'short', // Invalid SHA-256
      };

      mockPrisma.backupRecord.findUnique.mockResolvedValue(corruptBackup);
      mockPrisma.backupRecord.update.mockResolvedValue({});
      mockPrisma.user.findMany.mockResolvedValue([mockSuperAdmin]);
      mockNotificationsService.createNotification.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      await expect(
        service.runRestoreDrill('backup-bad-chk', {}),
      ).rejects.toThrow('Corrupted or missing SHA-256 archive checksum');

      expect(mockPrisma.backupRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'backup-bad-chk' },
          data: expect.objectContaining({
            drillStatus: DrillStatus.FAILED,
          }),
        }),
      );

      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        'user-sa-1',
        NotificationEventType.RESTORE_DRILL_FAILED,
        expect.stringContaining('ALERT: Restore Drill Verification Failed'),
        expect.any(String),
        'BackupRecord',
        'backup-bad-chk',
      );
    });

    it('fails restore drill if non-negative bucket invariant is violated (e.g. negative usable or damaged)', async () => {
      const backup = {
        id: 'backup-inv-fail',
        status: BackupStatus.COMPLETED,
        checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      };

      const corruptedBalances = [
        {
          id: 'balance-corrupt',
          usableQty: -10, // Negative bucket violates invariant!
          reservedQty: 0,
        },
      ];

      mockPrisma.backupRecord.findUnique.mockResolvedValue(backup);
      mockPrisma.inventoryBalance.findMany.mockResolvedValue(corruptedBalances);
      mockPrisma.backupRecord.update.mockResolvedValue({});
      mockPrisma.user.findMany.mockResolvedValue([mockSuperAdmin]);
      mockNotificationsService.createNotification.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      await expect(
        service.runRestoreDrill('backup-inv-fail', { verifyLedgerConsistency: true }),
      ).rejects.toThrow('Negative inventory bucket detected');

      expect(mockPrisma.backupRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'backup-inv-fail' },
          data: expect.objectContaining({
            drillStatus: DrillStatus.FAILED,
          }),
        }),
      );

      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        'user-sa-1',
        NotificationEventType.RESTORE_DRILL_FAILED,
        expect.stringContaining('ALERT: Restore Drill Verification Failed'),
        expect.stringContaining('Negative inventory bucket detected'),
        'BackupRecord',
        'backup-inv-fail',
      );
    });

    it('fails restore drill if Available < 0 invariant is violated (negative usable stock)', async () => {
      const backup = {
        id: 'backup-neg-avail',
        status: BackupStatus.COMPLETED,
        checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      };

      const corruptedBalances = [
        {
          id: 'balance-neg',
          usableQty: 10,
          reservedQty: 15, // Available = 10 - 15 = -5 < 0 !
        },
      ];

      mockPrisma.backupRecord.findUnique.mockResolvedValue(backup);
      mockPrisma.inventoryBalance.findMany.mockResolvedValue(corruptedBalances);
      mockPrisma.backupRecord.update.mockResolvedValue({});
      mockPrisma.user.findMany.mockResolvedValue([mockSuperAdmin]);
      mockNotificationsService.createNotification.mockResolvedValue({});
      mockPrisma.auditEvent.create.mockResolvedValue({});

      await expect(
        service.runRestoreDrill('backup-neg-avail', { verifyLedgerConsistency: true }),
      ).rejects.toThrow('Negative available stock detected');
    });
  });

  describe('getHealth and monitoring', () => {
    it('returns HEALTHY status when database is connected and no backup persistent warning exists', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([{ 1: 1 }]);
      mockPrisma.backupRecord.findFirst.mockResolvedValue({
        id: 'bk-last',
        status: BackupStatus.COMPLETED,
        completedAt: new Date(),
      });
      mockPrisma.backupRecord.count.mockResolvedValue(10);
      mockPrisma.systemSetting.findUnique.mockResolvedValue({
        key: 'backup_persistent_warning',
        valueJson: { activeWarning: false },
      });
      mockPrisma.stockRequest.count.mockResolvedValue(2);
      mockPrisma.stockAlertState.count.mockResolvedValue(0);

      const health = await service.getHealth();

      expect(health.status).toBe('HEALTHY');
      expect(health.database).toBe('CONNECTED');
      expect(health.backups.healthy).toBe(true);
      expect(health.backups.hasPersistentWarning).toBe(false);
      expect(health.monitoring.pendingApprovalsCount).toBe(2);
    });

    it('returns DEGRADED status when a persistent backup warning is active', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([{ 1: 1 }]);
      mockPrisma.backupRecord.findFirst.mockResolvedValue(null);
      mockPrisma.backupRecord.count.mockResolvedValue(1);
      mockPrisma.systemSetting.findUnique.mockResolvedValue({
        key: 'backup_persistent_warning',
        valueJson: { activeWarning: true, errorSummary: 'Storage down' },
      });
      mockPrisma.stockRequest.count.mockResolvedValue(0);
      mockPrisma.stockAlertState.count.mockResolvedValue(0);

      const health = await service.getHealth();

      expect(health.status).toBe('DEGRADED');
      expect(health.backups.healthy).toBe(false);
      expect(health.backups.hasPersistentWarning).toBe(true);
    });
  });
  describe('exportFullDatabase and exportFullReportsZip', () => {
    it('exports a sanitized JSON snapshot of all database tables', async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 'u1', username: 'superadmin', role: UserRole.SUPER_ADMIN, status: 'ACTIVE' },
      ]);
      mockPrisma.warehouse.findMany.mockResolvedValue([{ id: 'wh1', name: 'Main' }]);

      const result = await service.exportFullDatabase(mockSuperAdmin as any);

      expect(result.filename).toMatch(/^labco_database_dump_\d{4}-\d{2}-\d{2}\.json$/);
      expect(result.data.users).toHaveLength(1);
      expect(result.counts.users).toBe(1);
      expect(result.counts.warehouses).toBe(1);
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'DATABASE_DUMP_EXPORTED',
            entityType: 'DatabaseSnapshot',
          }),
        }),
      );
    });

    it('redacts all encrypted and masked AI API keys from exported database dumps', async () => {
      mockPrisma.systemSetting.findMany.mockResolvedValue([
        {
          key: 'ai_openrouter_settings',
          valueJson: {
            enabled: true,
            providerPreference: 'AUTO',
            geminiModel: 'gemini-2.5-flash',
            apiKeyEncrypted: 'enc-openrouter-secret',
            apiKeyMasked: 'sk-or-...1234',
            geminiApiKeyEncrypted: 'enc-gemini-secret',
            geminiApiKeyMasked: 'AIzaSy...5678',
            openaiApiKeyEncrypted: 'enc-openai-secret',
            openaiApiKeyMasked: 'sk-pro...9012',
          },
        },
      ]);

      const result = await service.exportFullDatabase(mockSuperAdmin as any);
      const exportedAiSetting = result.data.systemSettings[0].valueJson as Record<string, unknown>;

      expect(exportedAiSetting.enabled).toBe(true);
      expect(exportedAiSetting.geminiModel).toBe('gemini-2.5-flash');
      expect(exportedAiSetting.apiKeyEncrypted).toBeUndefined();
      expect(exportedAiSetting.apiKeyMasked).toBeUndefined();
      expect(exportedAiSetting.geminiApiKeyEncrypted).toBeUndefined();
      expect(exportedAiSetting.geminiApiKeyMasked).toBeUndefined();
      expect(exportedAiSetting.openaiApiKeyEncrypted).toBeUndefined();
      expect(exportedAiSetting.openaiApiKeyMasked).toBeUndefined();
      expect(result.jsonString).not.toContain('enc-gemini-secret');
      expect(result.jsonString).not.toContain('enc-openai-secret');
      expect(result.jsonString).not.toContain('enc-openrouter-secret');
    });

    it('generates a ZIP archive containing all 6 Excel operational reports and database dump', async () => {
      const mockReportsService = {
        generateReport: vi.fn().mockResolvedValue({
          buffer: Buffer.from('mock-excel-binary'),
          filename: 'report.xlsx',
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      };
      (service as any).reportsService = mockReportsService;

      const result = await service.exportFullReportsZip(mockSuperAdmin as any);

      expect(result.filename).toMatch(/^labco_complete_backup_\d{4}-\d{2}-\d{2}\.zip$/);
      expect(Buffer.isBuffer(result.buffer)).toBe(true);
      expect(mockReportsService.generateReport).toHaveBeenCalledTimes(6);
      expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'BACKUP_ARCHIVE_DOWNLOADED',
            entityType: 'BackupArchive',
          }),
        }),
      );
    });
  });

  describe('restoreFromSnapshot', () => {
    it('rejects non-SUPER_ADMIN callers', async () => {
      await expect(
        service.restoreFromSnapshot(
          { metadata: { formatVersion: '2.0' }, data: {} },
          { confirmPhrase: 'RESTORE DATABASE' },
          { ...mockSuperAdmin, role: UserRole.PROJECT_ADMIN } as any,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects missing or wrong confirmation phrase', async () => {
      await expect(
        service.restoreFromSnapshot(
          { metadata: { formatVersion: '2.0' }, data: {} },
          { confirmPhrase: 'yes' },
          mockSuperAdmin as any,
        ),
      ).rejects.toThrow('RESTORE DATABASE');
    });

    it('rejects snapshot with negative available stock before starting a transaction', async () => {
      mockPrisma.$transaction = vi.fn();

      await expect(
        service.restoreFromSnapshot(
          {
            metadata: { formatVersion: '2.0' },
            data: {
              inventoryBalances: [{ id: 'bal-1', locationId: 'loc-1', productId: 'p-1', usableQty: '5', reservedQty: '8' }],
            },
          },
          { confirmPhrase: 'RESTORE DATABASE' },
          mockSuperAdmin as any,
        ),
      ).rejects.toThrow('negative available stock');

      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('restores a v2.0 snapshot atomically, remaps username collisions, preserves AI secrets, and logs audit event', async () => {
      const tx = {
        user: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'user-sa-1', username: 'superadmin', role: UserRole.SUPER_ADMIN },
          ]),
          updateMany: vi.fn().mockResolvedValue({}),
          update: vi.fn().mockResolvedValue({}),
          create: vi.fn().mockResolvedValue({}),
        },
        systemSetting: {
          findMany: vi.fn().mockResolvedValue([
            {
              key: 'ai_openrouter_settings',
              valueJson: {
                enabled: true,
                geminiApiKeyEncrypted: 'live-encrypted-key',
                geminiApiKeyMasked: 'AIza...LIVE',
              },
            },
          ]),
          upsert: vi.fn().mockResolvedValue({}),
        },
        reservation: { deleteMany: vi.fn(), createMany: vi.fn() },
        ledgerEntry: { deleteMany: vi.fn(), createMany: vi.fn() },
        ledgerTransaction: { deleteMany: vi.fn(), createMany: vi.fn() },
        approval: { deleteMany: vi.fn(), createMany: vi.fn() },
        shipmentLine: { deleteMany: vi.fn(), createMany: vi.fn() },
        shipment: { deleteMany: vi.fn(), createMany: vi.fn() },
        stockRequestLine: { deleteMany: vi.fn(), createMany: vi.fn() },
        stockRequest: { deleteMany: vi.fn(), createMany: vi.fn() },
        productionInput: { deleteMany: vi.fn(), createMany: vi.fn() },
        productionOutput: { deleteMany: vi.fn(), createMany: vi.fn() },
        productionRun: { deleteMany: vi.fn(), createMany: vi.fn() },
        processLogConsumable: { deleteMany: vi.fn(), createMany: vi.fn() },
        processLogItem: { deleteMany: vi.fn(), createMany: vi.fn() },
        processLog: { deleteMany: vi.fn(), createMany: vi.fn() },
        processConsumableRule: { deleteMany: vi.fn(), createMany: vi.fn() },
        processDefinition: { deleteMany: vi.fn(), createMany: vi.fn() },
        departmentReturn: { deleteMany: vi.fn(), createMany: vi.fn() },
        departmentIssue: { deleteMany: vi.fn(), createMany: vi.fn() },
        departmentIssueBatch: { deleteMany: vi.fn(), createMany: vi.fn() },
        department: { deleteMany: vi.fn(), createMany: vi.fn() },
        projectStaffWorkLog: { deleteMany: vi.fn(), createMany: vi.fn() },
        projectStaffMember: { deleteMany: vi.fn(), createMany: vi.fn() },
        importRow: { deleteMany: vi.fn(), createMany: vi.fn() },
        importBatch: { deleteMany: vi.fn(), createMany: vi.fn() },
        attachment: { deleteMany: vi.fn(), createMany: vi.fn() },
        stockAlertState: { deleteMany: vi.fn(), createMany: vi.fn() },
        inventoryBalance: { deleteMany: vi.fn(), createMany: vi.fn() },
        productVersion: { deleteMany: vi.fn(), createMany: vi.fn() },
        productAttribute: { deleteMany: vi.fn(), createMany: vi.fn() },
        productUnit: { deleteMany: vi.fn(), createMany: vi.fn() },
        product: { deleteMany: vi.fn(), createMany: vi.fn() },
        category: { deleteMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), createMany: vi.fn() },
        stockLocation: { deleteMany: vi.fn(), createMany: vi.fn() },
        projectWarehouseAssignment: { deleteMany: vi.fn(), createMany: vi.fn() },
        warehouse: { deleteMany: vi.fn(), update: vi.fn(), createMany: vi.fn() },
        project: { deleteMany: vi.fn(), createMany: vi.fn() },
        auditEvent: { create: vi.fn().mockResolvedValue({}) },
      };

      mockPrisma.$transaction = vi.fn(async (cb: any) => cb(tx));
      mockNotificationsService.createNotification.mockResolvedValue({});

      const result = await service.restoreFromSnapshot(
        {
          metadata: { formatVersion: '2.0', exportedAt: '2026-12-26T18:00:00.000Z' },
          data: {
            users: [
              // Same username as current DB superadmin, different old UUID -> should remap to user-sa-1
              { id: 'old-sa-uuid', username: 'superadmin', role: UserRole.SUPER_ADMIN, status: 'ACTIVE' },
              // Brand-new user missing from target DB -> should be created
              { id: 'u-proj-1', username: 'projadmin', role: UserRole.PROJECT_ADMIN, status: 'ACTIVE', projectId: 'proj-1' },
            ],
            projects: [{ id: 'proj-1', name: 'Hospital A', status: 'ACTIVE' }],
            warehouses: [{ id: 'wh-1', name: 'Main Depot', status: 'ACTIVE', storeAdminId: 'old-sa-uuid' }],
            stockLocations: [{ id: 'loc-1', locationType: 'PROJECT', projectId: 'proj-1' }],
            categories: [{ id: 'cat-1', name: 'Reagents', ownerScope: 'COMPANY' }],
            products: [{ id: 'p-1', categoryId: 'cat-1', name: 'Saline', duplicateKey: 'saline', ownerScope: 'COMPANY' }],
            productUnits: [{ id: 'unit-1', productId: 'p-1', unitName: 'Bottle', isBaseUnit: true, conversionToBase: '1' }],
            inventoryBalances: [{ id: 'bal-1', locationId: 'loc-1', productId: 'p-1', usableQty: '10', reservedQty: '2' }],
            ledgerTransactions: [{ id: 'tx-1', transactionType: 'STOCK_IN', postedById: 'old-sa-uuid', postedAt: '2026-12-26T10:00:00.000Z' }],
            ledgerEntries: [{ id: 'le-1', transactionId: 'tx-1', locationId: 'loc-1', productId: 'p-1', qtyDeltaBase: '10', originalQty: '10', unitNameSnapshot: 'Bottle', conversionToBaseSnapshot: '1' }],
            systemSettings: [{ key: 'ai_openrouter_settings', valueJson: { enabled: true, geminiModel: 'gemini-2.5-flash' } }],
          },
        },
        { confirmPhrase: 'RESTORE DATABASE' },
        mockSuperAdmin as any,
      );

      expect(result.success).toBe(true);
      expect(result.restoredCounts.projects).toBe(1);
      expect(result.restoredCounts.products).toBe(1);
      expect(result.restoredCounts.inventoryBalances).toBe(1);
      expect(result.restoredCounts.ledgerTransactions).toBe(1);
      expect(result.newUsersRequiringPasswordReset).toBe(1);

      // Warehouse storeAdminId should have remapped old-sa-uuid -> user-sa-1
      expect(tx.warehouse.update).toHaveBeenCalledWith({
        where: { id: 'wh-1' },
        data: { storeAdminId: 'user-sa-1' },
      });

      // Ledger transaction postedById should have remapped old-sa-uuid -> user-sa-1
      expect(tx.ledgerTransaction.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ id: 'tx-1', postedById: 'user-sa-1' })],
        }),
      );

      // Live AI API key secrets should be preserved during settings restore
      expect(tx.systemSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: 'ai_openrouter_settings' },
          update: expect.objectContaining({
            valueJson: expect.objectContaining({
              enabled: true,
              geminiModel: 'gemini-2.5-flash',
              geminiApiKeyEncrypted: 'live-encrypted-key',
              geminiApiKeyMasked: 'AIza...LIVE',
            }),
          }),
        }),
      );

      expect(tx.auditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'DATABASE_RESTORED',
            entityType: 'DatabaseSnapshot',
          }),
        }),
      );
    });
  });

});
