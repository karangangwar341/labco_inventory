import { NextResponse } from 'next/server';
import JSZip from 'jszip';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';
import { assertRateLimit } from '@/server/common/rate-limiter';

export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

async function parseSnapshotFromFile(file: File): Promise<unknown> {
  if (file.size === 0) {
    throw new Error('Uploaded backup file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Uploaded backup file exceeds the 50 MB limit.');
  }

  const lowerName = (file.name || '').toLowerCase();
  const isZip = lowerName.endsWith('.zip') || file.type.includes('zip');
  const isJson = lowerName.endsWith('.json') || file.type.includes('json');

  if (!isZip && !isJson) {
    throw new Error('Please upload a .json or .zip backup file created by Labco Inventory.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  let jsonText: string;
  if (isZip) {
    const zip = await JSZip.loadAsync(buffer);
    const dumpEntry =
      zip.file('database/complete_database_dump.json') ||
      zip.file(/complete_database_dump\.json$/i)[0] ||
      zip.file(/\.json$/i)[0];

    if (!dumpEntry) {
      throw new Error(
        'No database snapshot (.json) was found inside the uploaded ZIP archive.',
      );
    }
    jsonText = await dumpEntry.async('string');
  } else {
    jsonText = buffer.toString('utf8');
  }

  try {
    return JSON.parse(jsonText);
  } catch {
    throw new Error('The backup file does not contain valid JSON.');
  }
}

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    assertRateLimit({
      namespace: 'backups_restore',
      key: user.id,
      maxRequests: 2,
      windowMs: 60_000,
    });

    const contentType = req.headers.get('content-type') || '';
    let snapshot: unknown;
    let confirmPhrase = '';
    let temporaryPasswordForNewUsers: string | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return NextResponse.json(
          { statusCode: 400, message: 'Please attach a backup .json or .zip file.' },
          { status: 400 },
        );
      }

      confirmPhrase = String(formData.get('confirmPhrase') || '');
      const tempPw = formData.get('temporaryPasswordForNewUsers');
      temporaryPasswordForNewUsers = typeof tempPw === 'string' && tempPw.trim() ? tempPw.trim() : undefined;

      try {
        snapshot = await parseSnapshotFromFile(file);
      } catch (err) {
        return NextResponse.json(
          {
            statusCode: 400,
            message: err instanceof Error ? err.message : 'Invalid backup archive.',
          },
          { status: 400 },
        );
      }
    } else {
      const body = (await req.json().catch(() => null)) as {
        snapshot?: unknown;
        confirmPhrase?: string;
        temporaryPasswordForNewUsers?: string;
      } | null;

      if (!body || !body.snapshot) {
        return NextResponse.json(
          { statusCode: 400, message: 'Request body must include a backup snapshot.' },
          { status: 400 },
        );
      }
      snapshot = body.snapshot;
      confirmPhrase = String(body.confirmPhrase || '');
      temporaryPasswordForNewUsers =
        typeof body.temporaryPasswordForNewUsers === 'string' && body.temporaryPasswordForNewUsers.trim()
          ? body.temporaryPasswordForNewUsers.trim()
          : undefined;
    }

    const result = await container.backupsService.restoreFromSnapshot(
      snapshot,
      { confirmPhrase, temporaryPasswordForNewUsers },
      user,
    );

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return handleApiError(error);
  }
}
