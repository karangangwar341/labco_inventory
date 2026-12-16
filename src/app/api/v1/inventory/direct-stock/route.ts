import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import {
  authenticateUser,
  handleApiError,
  requireRoles,
  validateDto,
} from '@/server/auth/auth-guard';
import { DirectStockSetDto } from '@/server/inventory/dto/direct-stock-set.dto';

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const { searchParams } = new URL(req.url);
    const locationId = searchParams.get('locationId') || undefined;
    const data = await container.inventoryService.getDirectStockGrid(user, { locationId });
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const body = await req.json();
    const dto = await validateDto(DirectStockSetDto, body);
    const result = await container.inventoryService.applyDirectStockSet(user, dto);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
