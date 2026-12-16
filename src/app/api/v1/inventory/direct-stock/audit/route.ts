import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import {
  authenticateUser,
  handleApiError,
  requireRoles,
} from '@/server/auth/auth-guard';

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const { searchParams } = new URL(req.url);
    const locationId = searchParams.get('locationId') || undefined;
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : undefined;
    const data = await container.inventoryService.getDirectStockAuditHistory(user, {
      locationId,
      limit,
    });
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
