import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { container } from '../container';
import { UserRole, Prisma } from '@prisma/client';
import {
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthenticatedUser } from './decorators/current-user.decorator';
import { structuredLogger } from '../common/logger';

export type { AuthenticatedUser };

/**
 * Safely resolve client IP without blindly trusting a spoofable leading
 * X-Forwarded-For entry. When TRUST_PROXY_HOPS is configured (e.g. 1 on a
 * single reverse proxy / Vercel), select the IP appended by the trusted proxy.
 */
export function getClientIp(req: Request): string {
  const realIp = req.headers.get('x-real-ip')?.trim();
  const hopsEnv = process.env.TRUST_PROXY_HOPS;
  const trustedHops = hopsEnv ? Number.parseInt(hopsEnv, 10) : 0;
  const forwarded = req.headers.get('x-forwarded-for');

  if (forwarded && Number.isInteger(trustedHops) && trustedHops > 0) {
    const chain = forwarded
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (chain.length > 0) {
      const idx = Math.max(0, chain.length - trustedHops);
      return chain[idx];
    }
  }

  if (realIp) return realIp;

  const vercelIp = req.headers.get('x-vercel-forwarded-for')?.split(',').pop()?.trim();
  if (vercelIp) return vercelIp;

  if (forwarded) {
    const chain = forwarded
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (chain.length > 0) {
      return chain[chain.length - 1];
    }
  }

  return '127.0.0.1';
}

export function getClientUserAgent(req: Request): string {
  return req.headers.get('user-agent') || 'Unknown User-Agent';
}

export function getDeviceId(req: Request): string | undefined {
  return (
    req.headers.get('x-device-id') ||
    req.headers.get('X-Device-Id') ||
    undefined
  );
}

export async function authenticateUser(req: Request): Promise<AuthenticatedUser> {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  let token: string | undefined;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  } else {
    const cookieHeader = req.headers.get('cookie') || '';
    const match = cookieHeader.match(new RegExp('(^| )session_token=([^;]+)'));
    if (match) {
      token = match[2];
    }
  }

  if (!token) {
    throw new UnauthorizedException('Authentication required');
  }
  let payload: { sub: string; sessionId: string };
  try {
    payload = container.jwtService.verify(token);
  } catch {
    throw new UnauthorizedException('Invalid or expired token');
  }

  const deviceId = getDeviceId(req);
  const userAgent = getClientUserAgent(req);
  const ipAddress = getClientIp(req);

  const user = await container.authService.validateSession(payload.sub, payload.sessionId, {
    deviceId,
    userAgent,
    ipAddress,
  });

  if (!user) {
    throw new UnauthorizedException(
      'Session expired, revoked, replaced by another login, or used on an unauthorized device',
    );
  }

  return {
    id: user.id,
    username: user.username,
    role: user.role,
    status: user.status,
    sessionId: payload.sessionId,
    warehouseId: user.warehouseId ?? null,
    projectId: user.projectId ?? null,
  };
}

export function requireRoles(user: AuthenticatedUser, allowedRoles: UserRole[]): void {
  if (!user || !user.role) {
    throw new ForbiddenException('Access denied: user role is missing');
  }
  if (!allowedRoles.includes(user.role as UserRole)) {
    throw new ForbiddenException(
      `Access denied: required role ${allowedRoles.join(' or ')}`,
    );
  }
}

export async function validateDto<T extends object>(
  cls: new () => T,
  body: unknown,
): Promise<T> {
  const instance = plainToInstance(cls, body || {});
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  if (errors.length > 0) {
    const messages = errors.flatMap((e) =>
      e.constraints ? Object.values(e.constraints) : [`Validation failed for ${e.property}`],
    );
    throw new BadRequestException(messages);
  }
  return instance;
}

export function handleApiError(error: unknown, requestId?: string) {
  const reqId = requestId || randomUUID();
  const headers = { 'x-request-id': reqId };

  if (error instanceof HttpException) {
    const status = error.getStatus();
    const res = error.getResponse();
    const body = typeof res === 'object' ? res : { statusCode: status, message: res };
    return NextResponse.json(body, { status, headers });
  }

  if (error instanceof Prisma.PrismaClientInitializationError) {
    structuredLogger.error('api.prisma_init_error', {
      requestId: reqId,
      errorCode: error.errorCode,
    });
    return NextResponse.json(
      {
        statusCode: 503,
        message:
          'Database service is temporarily unreachable. Please check your network or DNS connection and try again.',
        error: 'SERVICE_UNAVAILABLE',
      },
      { status: 503, headers },
    );
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P1001' || error.code === 'P1002' || error.code === 'P1008' || error.code === 'P1017') {
      structuredLogger.error('api.prisma_connection_error', {
        requestId: reqId,
        code: error.code,
      });
      return NextResponse.json(
        {
          statusCode: 503,
          message:
            'Database service is temporarily unreachable. Please check your network or DNS connection and try again.',
          error: 'SERVICE_UNAVAILABLE',
        },
        { status: 503, headers },
      );
    }
    if (error.code === 'P2002') {
      return NextResponse.json(
        {
          statusCode: 409,
          message: 'A record with this value already exists.',
          error: 'CONFLICT',
        },
        { status: 409, headers },
      );
    }
    if (error.code === 'P2025') {
      return NextResponse.json(
        {
          statusCode: 404,
          message: 'The requested record could not be found.',
          error: 'NOT_FOUND',
        },
        { status: 404, headers },
      );
    }
    if (error.code === 'P2003') {
      return NextResponse.json(
        {
          statusCode: 400,
          message: 'This action references a record that does not exist or cannot be modified.',
          error: 'BAD_REQUEST',
        },
        { status: 400, headers },
      );
    }
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    structuredLogger.error('api.prisma_validation_error', {
      requestId: reqId,
    });
    return NextResponse.json(
      {
        statusCode: 400,
        message: 'Invalid request data.',
        error: 'BAD_REQUEST',
      },
      { status: 400, headers },
    );
  }

  structuredLogger.error('api.unhandled_error', {
    requestId: reqId,
    error,
  });
  return NextResponse.json(
    {
      statusCode: 500,
      message: 'Internal server error',
      error: 'Internal Server Error',
    },
    { status: 500, headers },
  );
}
