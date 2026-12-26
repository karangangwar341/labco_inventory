import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { handleApiError } from './auth-guard';

describe('handleApiError', () => {
  it('preserves status and message for NestJS HttpException', async () => {
    const res = handleApiError(new UnauthorizedException('Invalid credentials'));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.message).toBe('Invalid credentials');
  });

  it('preserves array validation messages for BadRequestException', async () => {
    const res = handleApiError(new BadRequestException(['field is required']));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toEqual(['field is required']);
  });

  it('returns 503 SERVICE_UNAVAILABLE without leaking DB host for PrismaClientInitializationError', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Prisma.PrismaClientInitializationError(
      "Can't reach database server at `ep-secret-host.neon.tech:5432`",
      '6.19.3',
      'P1001',
    );
    const res = handleApiError(err);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({
      statusCode: 503,
      message:
        'Database service is temporarily unreachable. Please check your network or DNS connection and try again.',
      error: 'SERVICE_UNAVAILABLE',
    });
    expect(JSON.stringify(body)).not.toContain('ep-secret-host');
    consoleSpy.mockRestore();
  });

  it('returns 503 SERVICE_UNAVAILABLE for Prisma P1001 connection errors', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Prisma.PrismaClientKnownRequestError(
      "Can't reach database server",
      { code: 'P1001', clientVersion: '6.19.3' },
    );
    const res = handleApiError(err);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe('SERVICE_UNAVAILABLE');
    consoleSpy.mockRestore();
  });

  it('maps P2002 to 409, P2025 to 404, and P2003 to 400', async () => {
    const p2002 = handleApiError(
      new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: '6.19.3',
      }),
    );
    expect(p2002.status).toBe(409);

    const p2025 = handleApiError(
      new Prisma.PrismaClientKnownRequestError('Not found', {
        code: 'P2025',
        clientVersion: '6.19.3',
      }),
    );
    expect(p2025.status).toBe(404);

    const p2003 = handleApiError(
      new Prisma.PrismaClientKnownRequestError('FK', {
        code: 'P2003',
        clientVersion: '6.19.3',
      }),
    );
    expect(p2003.status).toBe(400);
  });

  it('returns 400 for PrismaClientValidationError', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Prisma.PrismaClientValidationError('Invalid field', {
      clientVersion: '6.19.3',
    });
    const res = handleApiError(err);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('BAD_REQUEST');
    consoleSpy.mockRestore();
  });

  it('returns generic 500 without leaking raw internal error message', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = handleApiError(new Error('sensitive internal detail'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({
      statusCode: 500,
      message: 'Internal server error',
      error: 'Internal Server Error',
    });
    consoleSpy.mockRestore();
  });
});
