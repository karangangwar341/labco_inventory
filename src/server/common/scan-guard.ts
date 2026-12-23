import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '@/server/auth/auth-guard';

const ALLOWED_SCAN_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
]);

const MAX_ATTACHMENTS = 10;
const MAX_TOTAL_PAYLOAD_BYTES = 18 * 1024 * 1024; // ~18MB base64 payload ceiling
const MAX_EXTRACTED_TEXT_CHARS = 200_000;
const MAX_STRUCTURED_ITEMS = 500;

const SCAN_WINDOW_MS = 60_000;
const SCAN_MAX_REQUESTS_PER_USER = 20;
const SCAN_MAX_TRACKED_USERS = 2000;

const scanRateBuckets = new Map<string, number[]>();

export function assertScanRequestAllowed(
  user: AuthenticatedUser,
  body: Record<string, unknown>,
): void {
  // 1. Per-user sliding window rate limit
  const now = Date.now();
  if (scanRateBuckets.size >= SCAN_MAX_TRACKED_USERS) {
    for (const [k, ts] of scanRateBuckets) {
      if (ts.every((t) => now - t >= SCAN_WINDOW_MS)) {
        scanRateBuckets.delete(k);
      }
    }
    if (scanRateBuckets.size >= SCAN_MAX_TRACKED_USERS) {
      const oldest = scanRateBuckets.keys().next().value;
      if (oldest !== undefined) scanRateBuckets.delete(oldest);
    }
  }
  const existing = (scanRateBuckets.get(user.id) || []).filter((t) => now - t < SCAN_WINDOW_MS);
  if (existing.length >= SCAN_MAX_REQUESTS_PER_USER) {
    throw new HttpException(
      'Too many document scan requests. Please wait a minute and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  existing.push(now);
  scanRateBuckets.set(user.id, existing);

  // 2. Validate files & images arrays
  const files = Array.isArray(body.files) ? body.files : [];
  const images = Array.isArray(body.images) ? body.images : [];
  if (files.length > MAX_ATTACHMENTS || images.length > MAX_ATTACHMENTS) {
    throw new BadRequestException(`Maximum ${MAX_ATTACHMENTS} files or images allowed per scan request.`);
  }

  let totalBytes = 0;
  for (const rawFile of files) {
    if (!rawFile || typeof rawFile !== 'object') {
      throw new BadRequestException('Invalid file entry in scan request.');
    }
    const f = rawFile as { mimeType?: unknown; dataUrl?: unknown; base64?: unknown };
    if (typeof f.mimeType === 'string' && !ALLOWED_SCAN_MIME_TYPES.has(f.mimeType.toLowerCase())) {
      throw new BadRequestException(`Unsupported file type: ${f.mimeType}`);
    }
    if (typeof f.dataUrl === 'string') {
      if (!f.dataUrl.startsWith('data:')) {
        throw new BadRequestException('File dataUrl must be a base64 data URI.');
      }
      totalBytes += f.dataUrl.length;
    }
    if (typeof f.base64 === 'string') {
      totalBytes += f.base64.length;
    }
  }

  for (const rawImg of images) {
    if (typeof rawImg === 'string') {
      if (!rawImg.startsWith('data:image/')) {
        throw new BadRequestException('Scan images must be image data URIs.');
      }
      totalBytes += rawImg.length;
    } else if (rawImg && typeof rawImg === 'object') {
      const img = rawImg as { dataUrl?: unknown; base64?: unknown };
      if (typeof img.dataUrl === 'string') {
        if (!img.dataUrl.startsWith('data:image/')) {
          throw new BadRequestException('Scan images must be image data URIs.');
        }
        totalBytes += img.dataUrl.length;
      }
      if (typeof img.base64 === 'string') {
        totalBytes += img.base64.length;
      }
    }
  }

  if (totalBytes > MAX_TOTAL_PAYLOAD_BYTES) {
    throw new BadRequestException('Total uploaded scan payload exceeds the maximum allowed size.');
  }

  // 3. Validate extractedText & structuredItems bounds
  if (typeof body.extractedText === 'string' && body.extractedText.length > MAX_EXTRACTED_TEXT_CHARS) {
    throw new BadRequestException('Extracted text exceeds maximum length.');
  }
  if (Array.isArray(body.structuredItems) && body.structuredItems.length > MAX_STRUCTURED_ITEMS) {
    throw new BadRequestException(`Maximum ${MAX_STRUCTURED_ITEMS} structured items allowed per scan.`);
  }

  // 4. Enforce admin textOnlyOcrMode policy: only SUPER_ADMIN may force vision fallback override
  if (body.allowVisionFallback === true && user.role !== UserRole.SUPER_ADMIN) {
    body.allowVisionFallback = false;
  }
}
