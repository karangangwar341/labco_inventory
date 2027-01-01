import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { StaffService } from './staff.service';

describe('StaffService', () => {
  let service: StaffService;
  let prisma: {
    project: { findFirst: ReturnType<typeof vi.fn> };
    projectStaffMember: {
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
    };
    projectStaffWorkLog: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
  };

  const superAdmin = {
    id: 'sa-1',
    username: 'superadmin',
    role: UserRole.SUPER_ADMIN,
    status: 'ACTIVE',
    sessionId: 's1',
    warehouseId: null,
    projectId: null,
  } as any;

  const projectAdmin = {
    id: 'pa-1',
    username: 'rmladmin',
    role: UserRole.PROJECT_ADMIN,
    status: 'ACTIVE',
    sessionId: 's2',
    warehouseId: null,
    projectId: 'proj-1',
  } as any;

  const storeAdmin = {
    id: 'st-1',
    username: 'storeadmin',
    role: UserRole.STORE_ADMIN,
    status: 'ACTIVE',
    sessionId: 's3',
    warehouseId: 'wh-1',
    projectId: null,
  } as any;

  beforeEach(() => {
    prisma = {
      project: { findFirst: vi.fn() },
      projectStaffMember: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      projectStaffWorkLog: {
        create: vi.fn(),
        findMany: vi.fn(),
      },
    };
    service = new StaffService(prisma as any);
  });

  it('denies STORE_ADMIN and PROJECT_ADMIN without projectId', async () => {
    await expect(service.listStaffMembers(storeAdmin)).rejects.toThrow(ForbiddenException);
    await expect(
      service.createStaffMember({ fullName: 'Alice' } as any, storeAdmin),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.listStaffMembers({ ...projectAdmin, projectId: null }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lists staff scoped to projectId with totalLogsCount and latestLog', async () => {
    prisma.projectStaffMember.findMany.mockResolvedValue([
      {
        id: 'm1',
        projectId: 'proj-1',
        project: { id: 'proj-1', name: 'RML' },
        staffNumber: 'STF-001',
        fullName: 'Alice',
        roleTitle: 'Nurse',
        contact: '999',
        status: 'ACTIVE',
        createdAt: new Date(),
        updatedAt: new Date(),
        _count: { workLogs: 3 },
        workLogs: [{ id: 'log-1', tasksCompleted: 'Sterilization' }],
      },
    ]);

    const res = await service.listStaffMembers(projectAdmin, undefined, { page: 1, limit: 20 });
    expect(prisma.projectStaffMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: 'proj-1' }, take: 20, skip: 0 }),
    );
    expect(res[0]).toMatchObject({
      id: 'm1',
      projectName: 'RML',
      totalLogsCount: 3,
      latestLog: { id: 'log-1' },
    });
  });

  it('enforces project isolation and not-found in getStaffMember', async () => {
    prisma.projectStaffMember.findUnique.mockResolvedValueOnce(null);
    await expect(service.getStaffMember('missing', projectAdmin)).rejects.toThrow(NotFoundException);

    prisma.projectStaffMember.findUnique.mockResolvedValueOnce({
      id: 'm2',
      projectId: 'proj-other',
      workLogs: [],
    });
    await expect(service.getStaffMember('m2', projectAdmin)).rejects.toThrow(ForbiddenException);

    prisma.projectStaffMember.findUnique.mockResolvedValueOnce({
      id: 'm2',
      projectId: 'proj-other',
      workLogs: [],
    });
    await expect(service.getStaffMember('m2', superAdmin)).resolves.toMatchObject({ id: 'm2' });
  });

  it('auto-generates staffNumber when omitted and rejects duplicates', async () => {
    prisma.projectStaffMember.findMany.mockResolvedValue([{ staffNumber: 'STF-001' }]);
    prisma.projectStaffMember.findUnique.mockResolvedValue(null);
    prisma.projectStaffMember.create.mockImplementation(async ({ data }: any) => ({
      id: 'm-new',
      ...data,
    }));

    const created = await service.createStaffMember({ fullName: 'Bob' } as any, projectAdmin);
    expect(created.staffNumber).toBe('STF-002');

    prisma.projectStaffMember.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(
      service.createStaffMember({ fullName: 'Bob', staffNumber: 'STF-001' } as any, projectAdmin),
    ).rejects.toThrow(ConflictException);
  });

  it('falls back to first active project for SUPER_ADMIN or throws BadRequestException', async () => {
    prisma.project.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.createStaffMember({ fullName: 'Bob' } as any, superAdmin),
    ).rejects.toThrow(BadRequestException);

    prisma.project.findFirst.mockResolvedValueOnce({ id: 'proj-first' });
    prisma.projectStaffMember.findMany.mockResolvedValue([]);
    prisma.projectStaffMember.findUnique.mockResolvedValue(null);
    prisma.projectStaffMember.create.mockImplementation(async ({ data }: any) => ({
      id: 'm-sa',
      ...data,
    }));
    const created = await service.createStaffMember({ fullName: 'Bob' } as any, superAdmin);
    expect(created.projectId).toBe('proj-first');
  });

  it('updates and deletes staff members while checking staffNumber conflicts', async () => {
    prisma.projectStaffMember.findUnique
      .mockResolvedValueOnce({ id: 'm1', projectId: 'proj-1', staffNumber: 'STF-001', workLogs: [] })
      .mockResolvedValueOnce({ id: 'm2', projectId: 'proj-1', staffNumber: 'STF-002' });

    await expect(
      service.updateStaffMember('m1', { staffNumber: 'STF-002' } as any, projectAdmin),
    ).rejects.toThrow(ConflictException);

    prisma.projectStaffMember.findUnique.mockResolvedValueOnce({
      id: 'm1',
      projectId: 'proj-1',
      staffNumber: 'STF-001',
      workLogs: [],
    });
    prisma.projectStaffMember.update.mockResolvedValue({ id: 'm1', fullName: 'Alice Updated' });
    const updated = await service.updateStaffMember(
      'm1',
      { fullName: ' Alice Updated ' } as any,
      projectAdmin,
    );
    expect(updated.fullName).toBe('Alice Updated');

    prisma.projectStaffMember.findUnique.mockResolvedValueOnce({
      id: 'm1',
      projectId: 'proj-1',
      workLogs: [],
    });
    prisma.projectStaffMember.delete.mockResolvedValue({ id: 'm1' });
    const deleted = await service.deleteStaffMember('m1', projectAdmin);
    expect(deleted.success).toBe(true);
  });

  it('creates and lists work logs with default and custom values', async () => {
    prisma.projectStaffMember.findUnique.mockResolvedValue({
      id: 'm1',
      projectId: 'proj-1',
      workLogs: [],
    });
    prisma.projectStaffWorkLog.create.mockImplementation(async ({ data }: any) => data);

    const log = await service.createWorkLog(
      'm1',
      { tasksCompleted: '  Packing swabs  ' } as any,
      projectAdmin,
    );
    expect(log.shiftType).toBe('GENERAL');
    expect(Number(log.hoursWorked)).toBe(8);
    expect(log.tasksCompleted).toBe('Packing swabs');

    prisma.projectStaffWorkLog.findMany.mockResolvedValue([{ id: 'wl-1' }]);
    const staffLogs = await service.listWorkLogsForStaff('m1', projectAdmin);
    expect(staffLogs).toHaveLength(1);

    prisma.projectStaffWorkLog.findMany.mockResolvedValue([
      { id: 'wl-1', staffMember: { project: { id: 'proj-1', name: 'RML' } } },
    ]);
    const allLogs = await service.listAllProjectWorkLogs(projectAdmin);
    expect(allLogs[0].projectName).toBe('RML');
  });
});
