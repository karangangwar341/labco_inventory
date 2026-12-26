import { NextResponse } from 'next/server';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';
import { UserRole } from '@prisma/client';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    const { id } = await params;

    const backup = await container.backupsService.getBackupById(id);
    const shortId = backup.id.slice(0, 8);
    const dateStr = (backup.completedAt ?? backup.startedAt ?? new Date()).toISOString().slice(0, 10);

    // Serve the exact stored JSON snapshot when available
    if (backup.storageReference && backup.storageReference.endsWith('.json')) {
      try {
        const buffer = await container.storageService.getFile(backup.storageReference);
        return new NextResponse(buffer as unknown as BodyInit, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="backup_${shortId}_${dateStr}.json"`,
            'Content-Length': String(buffer.length),
          },
        });
      } catch {
        // Fall through to live ZIP export if historical blob is unavailable
      }
    }

    const archive = await container.backupsService.exportFullReportsZip(user);
    const filename = `backup_${shortId}_${dateStr}.zip`;

    return new NextResponse(archive.buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(archive.buffer.length),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
