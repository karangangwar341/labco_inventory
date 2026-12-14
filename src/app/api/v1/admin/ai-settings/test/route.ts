import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const body = (await req.json().catch(() => ({}))) as { apiKey?: string };
    const data = await container.aiSettingsService.testConnection(user, body.apiKey);
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
