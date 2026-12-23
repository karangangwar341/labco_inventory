import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';
import { assertScanRequestAllowed } from '@/server/common/scan-guard';
import type { ScanIndentRequestDto } from '@/server/departments/indent-scan.service';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
};

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN]);
    const body = (await req.json().catch(() => ({}))) as ScanIndentRequestDto & Record<string, unknown>;
    assertScanRequestAllowed(user, body);
    const data = await container.indentScanService.scanIndent(body, user);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleApiError(error);
  }
}
