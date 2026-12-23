import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, handleApiError } from '@/server/auth/auth-guard';

export async function GET(req: Request) {
  try {
    const health = await container.backupsService.getHealth();

    // Only expose detailed internal diagnostics to authenticated SUPER_ADMIN callers
    let isSuperAdmin = false;
    try {
      const user = await authenticateUser(req);
      isSuperAdmin = user.role === UserRole.SUPER_ADMIN;
    } catch {
      isSuperAdmin = false;
    }

    if (!isSuperAdmin) {
      return NextResponse.json(
        {
          status: health.ready ? 'READY' : 'NOT_READY',
          timestamp: health.timestamp,
        },
        { status: health.ready ? 200 : 503 },
      );
    }

    return NextResponse.json(
      {
        status: health.ready ? 'READY' : 'NOT_READY',
        timestamp: health.timestamp,
        ...health,
      },
      { status: health.ready ? 200 : 503 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
