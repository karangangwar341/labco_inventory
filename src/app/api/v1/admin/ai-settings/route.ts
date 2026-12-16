import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';
import type { UpdateAiSettingsInput } from '@/server/requests/ai-settings.service';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
};

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const data = await container.aiSettingsService.getPublicSettings(user);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const body = (await req.json().catch(() => ({}))) as UpdateAiSettingsInput;
    const data = await container.aiSettingsService.updateSettings(body, user);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleApiError(error);
  }
}
