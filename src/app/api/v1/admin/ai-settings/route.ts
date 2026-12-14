import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const data = await container.aiSettingsService.getPublicSettings(user);
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const body = (await req.json().catch(() => ({}))) as {
      enabled?: boolean;
      model?: string;
      rerankModel?: string;
      apiKey?: string;
      clearApiKey?: boolean;
    };
    const data = await container.aiSettingsService.updateSettings(body, user);
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
