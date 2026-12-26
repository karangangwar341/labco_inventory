import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HttpException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';
import { getClientIp } from '../auth/auth-guard';
import { assertRateLimit, resetRateLimitStore } from './rate-limiter';
import { structuredLogger } from './logger';
import { ManufacturingService } from '../manufacturing/manufacturing.service';
import { UsersService } from '../users/users.service';

describe('Security & Production Hardening Suite', () => {
  const originalHops = process.env.TRUST_PROXY_HOPS;

  beforeEach(() => {
    resetRateLimitStore();
    delete process.env.TRUST_PROXY_HOPS;
  });

  afterEach(() => {
    if (originalHops === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = originalHops;
    vi.restoreAllMocks();
  });

  describe('getClientIp (anti-spoofing)', () => {
    it('does not trust spoofed leading X-Forwarded-For entry when no TRUST_PROXY_HOPS is set', () => {
      const req = new Request('http://localhost/api/v1/auth/login', {
        headers: {
          'x-forwarded-for': '1.2.3.4, 10.0.0.1',
          'x-real-ip': '198.51.100.22',
        },
      });
      expect(getClientIp(req)).toBe('198.51.100.22');
    });

    it('uses the right-most proxy-appended hop when TRUST_PROXY_HOPS is configured', () => {
      process.env.TRUST_PROXY_HOPS = '1';
      const req = new Request('http://localhost/api/v1/auth/login', {
        headers: {
          'x-forwarded-for': 'spoofed.ip, 203.0.113.9',
        },
      });
      expect(getClientIp(req)).toBe('203.0.113.9');
    });

    it('falls back to the last X-Forwarded-For IP when x-real-ip is absent', () => {
      const req = new Request('http://localhost/api/v1/auth/login', {
        headers: {
          'x-forwarded-for': '1.1.1.1, 203.0.113.55',
        },
      });
      expect(getClientIp(req)).toBe('203.0.113.55');
    });
  });

  describe('assertRateLimit', () => {
    it('throws HTTP 429 once maxRequests is exceeded within the window', () => {
      for (let i = 0; i < 3; i++) {
        assertRateLimit({ namespace: 'test_ns', key: 'user-1', maxRequests: 3, windowMs: 60_000 });
      }
      expect(() =>
        assertRateLimit({ namespace: 'test_ns', key: 'user-1', maxRequests: 3, windowMs: 60_000 }),
      ).toThrow(HttpException);
    });
  });

  describe('structuredLogger secret redaction', () => {
    it('redacts sensitive fields in JSON logs', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      structuredLogger.error('test.event', {
        username: 'admin',
        password: 'super-secret-value',
        apiKey: 'AIzaSecret123456',
      });
      expect(spy).toHaveBeenCalledTimes(1);
      const output = String(spy.mock.calls[0][0]);
      expect(output).not.toContain('super-secret-value');
      expect(output).not.toContain('AIzaSecret123456');
      expect(output).toContain('[REDACTED]');
    });
  });

  describe('ManufacturingService.toggleCycleStatus', () => {
    it('blocks an unassigned PROJECT_ADMIN from mutating disabled_cycles_global', async () => {
      const mockPrisma = {
        user: { findUnique: vi.fn().mockResolvedValue({ id: 'pa-1', projectId: null }) },
        systemSetting: { findUnique: vi.fn(), upsert: vi.fn() },
      };
      const service = new ManufacturingService(mockPrisma as never, {} as never, {} as never);
      await expect(
        service.toggleCycleStatus(
          { id: 'pa-1', username: 'pa', role: UserRole.PROJECT_ADMIN, status: 'ACTIVE', sessionId: 's1' },
          'cycle-1',
          true,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPrisma.systemSetting.upsert).not.toHaveBeenCalled();
    });
  });

  describe('UsersService.disable self & last Super Admin protection', () => {
    it('prevents a Super Admin from disabling their own account', async () => {
      const mockPrisma = {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'sa-1',
            role: UserRole.SUPER_ADMIN,
            status: UserStatus.ACTIVE,
          }),
          count: vi.fn(),
        },
      };
      const service = new UsersService(mockPrisma as never, { revokeAllUserSessions: vi.fn() } as never);
      await expect(service.disable('sa-1', 'sa-1')).rejects.toThrow(BadRequestException);
    });

    it('prevents disabling the last active Super Admin', async () => {
      const mockPrisma = {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'sa-2',
            role: UserRole.SUPER_ADMIN,
            status: UserStatus.ACTIVE,
          }),
          count: vi.fn().mockResolvedValue(1),
        },
      };
      const service = new UsersService(mockPrisma as never, { revokeAllUserSessions: vi.fn() } as never);
      await expect(service.disable('sa-2', 'sa-1')).rejects.toThrow(BadRequestException);
    });
  });
});
