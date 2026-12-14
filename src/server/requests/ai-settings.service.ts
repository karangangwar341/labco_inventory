import { Injectable, ForbiddenException, BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';

export const AI_OPENROUTER_SETTING_KEY = 'ai_openrouter_settings';
export const DEFAULT_OPENROUTER_VISION_MODEL = 'openrouter/free';
export const DEFAULT_OPENROUTER_RERANK_MODEL = 'openrouter/free';

export interface StoredAiSettings {
  enabled: boolean;
  model: string;
  rerankModel: string;
  apiKeyEncrypted?: string | null;
  apiKeyMasked?: string | null;
}

export interface PublicAiSettings {
  enabled: boolean;
  model: string;
  rerankModel: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasEnvFallback: boolean;
}

export interface UpdateAiSettingsInput {
  enabled?: boolean;
  model?: string;
  rerankModel?: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

export interface RuntimeOpenRouterConfig {
  enabled: boolean;
  apiKey: string | null;
  model: string;
  rerankModel: string;
}

@Injectable()
export class AiSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private getEncryptionKey(): Buffer {
    const secret =
      process.env.JWT_SECRET ||
      'super_secret_jwt_signing_key_change_in_production';
    return createHash('sha256').update(secret).digest();
  }

  encryptSecret(plainText: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  decryptSecret(payload: string): string | null {
    try {
      const parts = payload.split('.');
      if (parts.length !== 3) return null;
      const [ivB64, tagB64, dataB64] = parts;
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.getEncryptionKey(),
        Buffer.from(ivB64, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64')),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }

  maskApiKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.length <= 8) return '****';
    const prefix = trimmed.slice(0, Math.min(6, trimmed.length - 4));
    const suffix = trimmed.slice(-4);
    return `${prefix}...${suffix}`;
  }

  private async readStored(): Promise<StoredAiSettings> {
    const record = await this.prisma.systemSetting.findUnique({
      where: { key: AI_OPENROUTER_SETTING_KEY },
    });
    const raw = (record?.valueJson as Partial<StoredAiSettings> | null) || {};
    return {
      enabled: raw.enabled ?? true,
      model: (raw.model || process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_VISION_MODEL).trim(),
      rerankModel: (raw.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL).trim(),
      apiKeyEncrypted: raw.apiKeyEncrypted ?? null,
      apiKeyMasked: raw.apiKeyMasked ?? null,
    };
  }

  async getPublicSettings(user: AuthenticatedUser): Promise<PublicAiSettings> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can view AI provider settings');
    }
    const stored = await this.readStored();
    return {
      enabled: stored.enabled,
      model: stored.model,
      rerankModel: stored.rerankModel,
      hasApiKey: Boolean(stored.apiKeyEncrypted),
      apiKeyMasked: stored.apiKeyMasked || null,
      hasEnvFallback: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    };
  }

  async updateSettings(
    input: UpdateAiSettingsInput,
    user: AuthenticatedUser,
  ): Promise<PublicAiSettings> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can update AI provider settings');
    }

    const current = await this.readStored();
    let nextEncrypted = current.apiKeyEncrypted ?? null;
    let nextMasked = current.apiKeyMasked ?? null;

    if (input.clearApiKey) {
      nextEncrypted = null;
      nextMasked = null;
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      const trimmedKey = input.apiKey.trim();
      if (trimmedKey.length < 10) {
        throw new BadRequestException('OpenRouter API key appears invalid');
      }
      nextEncrypted = this.encryptSecret(trimmedKey);
      nextMasked = this.maskApiKey(trimmedKey);
    }

    const nextValue: StoredAiSettings = {
      enabled: typeof input.enabled === 'boolean' ? input.enabled : current.enabled,
      model: input.model?.trim() || current.model || DEFAULT_OPENROUTER_VISION_MODEL,
      rerankModel: input.rerankModel?.trim() || current.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL,
      apiKeyEncrypted: nextEncrypted,
      apiKeyMasked: nextMasked,
    };

    await this.prisma.systemSetting.upsert({
      where: { key: AI_OPENROUTER_SETTING_KEY },
      create: {
        key: AI_OPENROUTER_SETTING_KEY,
        valueJson: nextValue as any,
        updatedById: user.id,
      },
      update: {
        valueJson: nextValue as any,
        updatedById: user.id,
      },
    });

    if (this.prisma.auditEvent) {
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: user.id,
          action: 'AI_SETTINGS_UPDATED',
          entityType: 'SystemSetting',
          entityId: AI_OPENROUTER_SETTING_KEY,
          afterJson: {
            enabled: nextValue.enabled,
            model: nextValue.model,
            rerankModel: nextValue.rerankModel,
            hasApiKey: Boolean(nextValue.apiKeyEncrypted),
            apiKeyMasked: nextValue.apiKeyMasked,
          },
          reason: 'Updated OpenRouter AI scanning configuration',
        },
      });
    }

    return {
      enabled: nextValue.enabled,
      model: nextValue.model,
      rerankModel: nextValue.rerankModel,
      hasApiKey: Boolean(nextValue.apiKeyEncrypted),
      apiKeyMasked: nextValue.apiKeyMasked || null,
      hasEnvFallback: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    };
  }

  async getRuntimeConfig(): Promise<RuntimeOpenRouterConfig> {
    const stored = await this.readStored();
    const decrypted = stored.apiKeyEncrypted ? this.decryptSecret(stored.apiKeyEncrypted) : null;
    const envKey = process.env.OPENROUTER_API_KEY?.trim() || null;
    const apiKey = decrypted || envKey;
    return {
      enabled: stored.enabled && Boolean(apiKey),
      apiKey,
      model: stored.model || DEFAULT_OPENROUTER_VISION_MODEL,
      rerankModel: stored.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL,
    };
  }

  async testConnection(
    user: AuthenticatedUser,
    overrideApiKey?: string,
  ): Promise<{ ok: boolean; message: string; label?: string }> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can test AI provider keys');
    }
    const runtime = await this.getRuntimeConfig();
    const keyToTest = overrideApiKey?.trim() || runtime.apiKey;
    if (!keyToTest) {
      return { ok: false, message: 'No OpenRouter API key is configured.' };
    }

    try {
      const response = await fetch('https://openrouter.ai/api/v1/auth/key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${keyToTest}`,
        },
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        return {
          ok: false,
          message: `OpenRouter rejected the key (HTTP ${response.status}).`,
        };
      }

      const payload = (await response.json().catch(() => ({}))) as {
        data?: { label?: string; is_free_tier?: boolean };
      };
      return {
        ok: true,
        message: 'OpenRouter API key is valid and ready.',
        label: payload?.data?.label,
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Failed to reach OpenRouter.',
      };
    }
  }
}
