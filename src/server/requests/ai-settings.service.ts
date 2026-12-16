import { Injectable, ForbiddenException, BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'crypto';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';

export const AI_OPENROUTER_SETTING_KEY = 'ai_openrouter_settings';
export const AI_PROJECT_ACCESS_SETTING_KEY = 'ai_project_access';
export const DEFAULT_OPENROUTER_VISION_MODEL = 'openrouter/free';
export const DEFAULT_OPENROUTER_RERANK_MODEL = 'openrouter/free';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4.1-mini';

const DEV_ONLY_FALLBACK_SECRET = 'super_secret_jwt_signing_key_change_in_production';
const ALLOWED_MODEL_ID_REGEX = /^[A-Za-z0-9._:/-]{1,120}$/;

function isPlaceholderSecret(input: string): boolean {
  return /your_|change[_ -]?in[_ -]?production|super[_ -]?secret|placeholder|\[[^\]]+\]/i.test(input);
}

/**
 * Redacts API keys and Authorization/query credentials before logging or returning errors.
 */
export function redactApiKeys(text: string): string {
  return text
    .replace(/AIza[A-Za-z0-9_-]{8,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/sk-(?:or-v1-|proj-|svcacct-)?[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+/gi, '$1[REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

export type AiProviderPreference = 'AUTO' | 'GEMINI' | 'OPENAI' | 'OPENROUTER' | 'LOCAL';
export type ActiveAiProvider = 'gemini' | 'openai' | 'openrouter';

export interface StoredAiSettings {
  enabled: boolean;
  providerPreference?: AiProviderPreference;
  textOnlyOcrMode?: boolean;
  model: string;
  rerankModel: string;
  apiKeyEncrypted?: string | null;
  apiKeyMasked?: string | null;
  geminiModel?: string;
  geminiApiKeyEncrypted?: string | null;
  geminiApiKeyMasked?: string | null;
  openaiModel?: string;
  openaiApiKeyEncrypted?: string | null;
  openaiApiKeyMasked?: string | null;
}

export interface PublicAiSettings {
  enabled: boolean;
  providerPreference: AiProviderPreference;
  textOnlyOcrMode: boolean;
  model: string;
  rerankModel: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasEnvFallback: boolean;
  geminiModel: string;
  hasGeminiKey: boolean;
  geminiKeyMasked: string | null;
  hasGeminiEnvFallback: boolean;
  openaiModel: string;
  hasOpenaiKey: boolean;
  openaiKeyMasked: string | null;
  hasOpenaiEnvFallback: boolean;
}

export interface UpdateAiSettingsInput {
  enabled?: boolean;
  providerPreference?: AiProviderPreference;
  textOnlyOcrMode?: boolean;
  model?: string;
  rerankModel?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  geminiModel?: string;
  geminiApiKey?: string;
  clearGeminiApiKey?: boolean;
  openaiModel?: string;
  openaiApiKey?: string;
  clearOpenaiApiKey?: boolean;
}

export interface RuntimeOpenRouterConfig {
  enabled: boolean;
  providerPreference: AiProviderPreference;
  textOnlyOcrMode: boolean;
  providerOrder: ActiveAiProvider[];
  apiKey: string | null;
  model: string;
  rerankModel: string;
  geminiApiKey: string | null;
  geminiModel: string;
  openaiApiKey: string | null;
  openaiModel: string;
}

export interface StoredProjectAiAccess {
  byProjectId?: Record<string, boolean>;
}

export async function getProjectAiAccessMap(prisma: PrismaService): Promise<Record<string, boolean>> {
  if (!prisma?.systemSetting?.findUnique) {
    return {};
  }
  const record = await prisma.systemSetting.findUnique({
    where: { key: AI_PROJECT_ACCESS_SETTING_KEY },
  });
  const raw = (record?.valueJson as StoredProjectAiAccess | null) || {};
  if (!raw.byProjectId || typeof raw.byProjectId !== 'object' || Array.isArray(raw.byProjectId)) {
    return {};
  }
  const clean: Record<string, boolean> = {};
  for (const [projectId, val] of Object.entries(raw.byProjectId)) {
    if (typeof val === 'boolean') {
      clean[projectId] = val;
    }
  }
  return clean;
}

export async function isProjectAiEnabled(prisma: PrismaService, projectId: string): Promise<boolean> {
  if (!projectId) return true;
  const map = await getProjectAiAccessMap(prisma);
  return map[projectId] !== false;
}

export async function setProjectAiEnabled(
  prisma: PrismaService,
  projectId: string,
  enabled: boolean,
  actorUserId?: string,
): Promise<boolean> {
  const normalized = Boolean(enabled);
  if (!prisma?.systemSetting?.upsert) {
    return normalized;
  }

  const currentMap = await getProjectAiAccessMap(prisma);
  const previousEnabled = currentMap[projectId] !== false;
  const nextMap: Record<string, boolean> = {
    ...currentMap,
    [projectId]: normalized,
  };

  await prisma.systemSetting.upsert({
    where: { key: AI_PROJECT_ACCESS_SETTING_KEY },
    create: {
      key: AI_PROJECT_ACCESS_SETTING_KEY,
      valueJson: { byProjectId: nextMap } as any,
      updatedById: actorUserId,
    },
    update: {
      valueJson: { byProjectId: nextMap } as any,
      updatedById: actorUserId,
    },
  });

  if (actorUserId && prisma.auditEvent?.create && previousEnabled !== normalized) {
    await prisma.auditEvent.create({
      data: {
        actorUserId,
        action: 'PROJECT_AI_ACCESS_UPDATED',
        entityType: 'Project',
        entityId: projectId,
        beforeJson: { aiFeatureEnabled: previousEnabled } as any,
        afterJson: { aiFeatureEnabled: normalized } as any,
      },
    });
  }

  return normalized;
}

@Injectable()
export class AiSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private isProductionRuntime(): boolean {
    return (
      process.env.NODE_ENV === 'production' &&
      process.env.NEXT_PHASE !== 'phase-production-build'
    );
  }

  private getMasterSecrets(): { primary: string; candidates: string[] } {
    const configured = [
      process.env.AI_SETTINGS_ENCRYPTION_KEY?.trim(),
      process.env.SETTINGS_ENCRYPTION_KEY?.trim(),
      process.env.JWT_SECRET?.trim(),
    ].filter((s): s is string => Boolean(s));

    const strongConfigured = configured.filter(
      (s) => s.length >= 16 && !isPlaceholderSecret(s),
    );

    if (this.isProductionRuntime()) {
      if (strongConfigured.length === 0) {
        throw new Error(
          'Production requires AI_SETTINGS_ENCRYPTION_KEY or JWT_SECRET (>= 16 chars, non-placeholder) to protect AI provider keys.',
        );
      }
      return {
        primary: strongConfigured[0],
        candidates: Array.from(new Set(strongConfigured)),
      };
    }

    const candidates = Array.from(new Set([...configured, DEV_ONLY_FALLBACK_SECRET]));
    return {
      primary: configured[0] || DEV_ONLY_FALLBACK_SECRET,
      candidates,
    };
  }

  private deriveKeyV2(secret: string): Buffer {
    return Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(secret, 'utf8'),
        Buffer.from('labco-wms-ai-settings-v2-salt', 'utf8'),
        Buffer.from('aes-256-gcm-ai-settings', 'utf8'),
        32,
      ),
    );
  }

  private deriveKeyLegacy(secret: string): Buffer {
    return createHash('sha256').update(secret).digest();
  }

  encryptSecret(plainText: string): string {
    const { primary } = this.getMasterSecrets();
    const key = this.deriveKeyV2(primary);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `v2:${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  decryptSecret(payload: string): string | null {
    try {
      const isV2 = payload.startsWith('v2:');
      const body = isV2 ? payload.slice(3) : payload;
      const parts = body.split('.');
      if (parts.length !== 3) return null;
      const [ivB64, tagB64, dataB64] = parts;
      const iv = Buffer.from(ivB64, 'base64');
      const authTag = Buffer.from(tagB64, 'base64');
      const cipherData = Buffer.from(dataB64, 'base64');

      const { candidates } = this.getMasterSecrets();
      for (const secret of candidates) {
        const keysToTry = isV2 ? [this.deriveKeyV2(secret)] : [this.deriveKeyLegacy(secret)];
        for (const key of keysToTry) {
          try {
            const decipher = createDecipheriv('aes-256-gcm', key, iv);
            decipher.setAuthTag(authTag);
            const decrypted = Buffer.concat([decipher.update(cipherData), decipher.final()]);
            return decrypted.toString('utf8');
          } catch {
            // Try next candidate secret
          }
        }
      }
      return null;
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

  private normalizePreference(pref?: string): AiProviderPreference {
    if (
      pref === 'AUTO' ||
      pref === 'GEMINI' ||
      pref === 'OPENAI' ||
      pref === 'OPENROUTER' ||
      pref === 'LOCAL'
    ) {
      return pref;
    }
    return 'AUTO';
  }

  private async readStored(): Promise<StoredAiSettings> {
    const record = await this.prisma.systemSetting.findUnique({
      where: { key: AI_OPENROUTER_SETTING_KEY },
    });
    const raw = (record?.valueJson as Partial<StoredAiSettings> | null) || {};
    return {
      enabled: raw.enabled ?? true,
      providerPreference: this.normalizePreference(raw.providerPreference),
      textOnlyOcrMode: Boolean(raw.textOnlyOcrMode),
      model: (raw.model || process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_VISION_MODEL).trim(),
      rerankModel: (raw.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL).trim(),
      apiKeyEncrypted: raw.apiKeyEncrypted ?? null,
      apiKeyMasked: raw.apiKeyMasked ?? null,
      geminiModel: (raw.geminiModel || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
      geminiApiKeyEncrypted: raw.geminiApiKeyEncrypted ?? null,
      geminiApiKeyMasked: raw.geminiApiKeyMasked ?? null,
      openaiModel: (raw.openaiModel || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL).trim(),
      openaiApiKeyEncrypted: raw.openaiApiKeyEncrypted ?? null,
      openaiApiKeyMasked: raw.openaiApiKeyMasked ?? null,
    };
  }

  private toPublicSettings(stored: StoredAiSettings): PublicAiSettings {
    return {
      enabled: stored.enabled,
      providerPreference: this.normalizePreference(stored.providerPreference),
      textOnlyOcrMode: Boolean(stored.textOnlyOcrMode),
      model: stored.model,
      rerankModel: stored.rerankModel,
      hasApiKey: Boolean(stored.apiKeyEncrypted),
      apiKeyMasked: stored.apiKeyMasked || null,
      hasEnvFallback: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      geminiModel: stored.geminiModel || DEFAULT_GEMINI_MODEL,
      hasGeminiKey: Boolean(stored.geminiApiKeyEncrypted),
      geminiKeyMasked: stored.geminiApiKeyMasked || null,
      hasGeminiEnvFallback: Boolean(process.env.GEMINI_API_KEY?.trim()),
      openaiModel: stored.openaiModel || DEFAULT_OPENAI_MODEL,
      hasOpenaiKey: Boolean(stored.openaiApiKeyEncrypted),
      openaiKeyMasked: stored.openaiApiKeyMasked || null,
      hasOpenaiEnvFallback: Boolean(process.env.OPENAI_API_KEY?.trim()),
    };
  }

  async getPublicSettings(user: AuthenticatedUser): Promise<PublicAiSettings> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can view AI provider settings');
    }
    const stored = await this.readStored();
    return this.toPublicSettings(stored);
  }

  private validateModelId(raw: string | undefined, fallback: string, label: string): string {
    const trimmed = raw?.trim() || fallback;
    if (
      !ALLOWED_MODEL_ID_REGEX.test(trimmed) ||
      trimmed.includes('..') ||
      trimmed.includes('//') ||
      trimmed.startsWith('/') ||
      trimmed.endsWith('/') ||
      trimmed.startsWith('.')
    ) {
      throw new BadRequestException(`${label} model identifier contains invalid characters`);
    }
    return trimmed;
  }

  private resolveKeyUpdate(params: {
    clear?: boolean;
    nextKey?: string;
    currentEncrypted?: string | null;
    currentMasked?: string | null;
    label: string;
  }): { encrypted: string | null; masked: string | null } {
    if (params.clear) {
      return { encrypted: null, masked: null };
    }
    if (typeof params.nextKey === 'string' && params.nextKey.trim().length > 0) {
      const trimmed = params.nextKey.trim();
      if (trimmed.length < 10 || /\s/.test(trimmed) || isPlaceholderSecret(trimmed)) {
        throw new BadRequestException(`${params.label} API key appears invalid`);
      }
      return {
        encrypted: this.encryptSecret(trimmed),
        masked: this.maskApiKey(trimmed),
      };
    }
    return {
      encrypted: params.currentEncrypted ?? null,
      masked: params.currentMasked ?? null,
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
    const openrouterKey = this.resolveKeyUpdate({
      clear: input.clearApiKey,
      nextKey: input.apiKey,
      currentEncrypted: current.apiKeyEncrypted,
      currentMasked: current.apiKeyMasked,
      label: 'OpenRouter',
    });
    const geminiKey = this.resolveKeyUpdate({
      clear: input.clearGeminiApiKey,
      nextKey: input.geminiApiKey,
      currentEncrypted: current.geminiApiKeyEncrypted,
      currentMasked: current.geminiApiKeyMasked,
      label: 'Gemini',
    });
    const openaiKey = this.resolveKeyUpdate({
      clear: input.clearOpenaiApiKey,
      nextKey: input.openaiApiKey,
      currentEncrypted: current.openaiApiKeyEncrypted,
      currentMasked: current.openaiApiKeyMasked,
      label: 'OpenAI',
    });

    const nextPreference = input.providerPreference
      ? this.normalizePreference(input.providerPreference)
      : this.normalizePreference(current.providerPreference);

    const nextValue: StoredAiSettings = {
      enabled: typeof input.enabled === 'boolean' ? input.enabled : current.enabled,
      providerPreference: nextPreference,
      textOnlyOcrMode:
        typeof input.textOnlyOcrMode === 'boolean'
          ? input.textOnlyOcrMode
          : Boolean(current.textOnlyOcrMode),
      model: this.validateModelId(input.model, current.model || DEFAULT_OPENROUTER_VISION_MODEL, 'OpenRouter'),
      rerankModel: this.validateModelId(input.rerankModel, current.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL, 'OpenRouter rerank'),
      apiKeyEncrypted: openrouterKey.encrypted,
      apiKeyMasked: openrouterKey.masked,
      geminiModel: this.validateModelId(input.geminiModel, current.geminiModel || DEFAULT_GEMINI_MODEL, 'Gemini'),
      geminiApiKeyEncrypted: geminiKey.encrypted,
      geminiApiKeyMasked: geminiKey.masked,
      openaiModel: this.validateModelId(input.openaiModel, current.openaiModel || DEFAULT_OPENAI_MODEL, 'OpenAI'),
      openaiApiKeyEncrypted: openaiKey.encrypted,
      openaiApiKeyMasked: openaiKey.masked,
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
            providerPreference: nextValue.providerPreference,
            textOnlyOcrMode: nextValue.textOnlyOcrMode,
            model: nextValue.model,
            rerankModel: nextValue.rerankModel,
            geminiModel: nextValue.geminiModel,
            openaiModel: nextValue.openaiModel,
            hasApiKey: Boolean(nextValue.apiKeyEncrypted),
            hasGeminiKey: Boolean(nextValue.geminiApiKeyEncrypted),
            hasOpenaiKey: Boolean(nextValue.openaiApiKeyEncrypted),
          },
          reason: 'Updated AI bill scanning configuration',
        },
      });
    }

    return this.toPublicSettings(nextValue);
  }

  async getRuntimeConfig(): Promise<RuntimeOpenRouterConfig> {
    const stored = await this.readStored();
    const openrouterDecrypted = stored.apiKeyEncrypted
      ? this.decryptSecret(stored.apiKeyEncrypted)
      : null;
    const geminiDecrypted = stored.geminiApiKeyEncrypted
      ? this.decryptSecret(stored.geminiApiKeyEncrypted)
      : null;
    const openaiDecrypted = stored.openaiApiKeyEncrypted
      ? this.decryptSecret(stored.openaiApiKeyEncrypted)
      : null;

    const apiKey = openrouterDecrypted || process.env.OPENROUTER_API_KEY?.trim() || null;
    const geminiApiKey = geminiDecrypted || process.env.GEMINI_API_KEY?.trim() || null;
    const openaiApiKey = openaiDecrypted || process.env.OPENAI_API_KEY?.trim() || null;

    const pref = this.normalizePreference(stored.providerPreference);
    const hasKey: Record<ActiveAiProvider, boolean> = {
      gemini: Boolean(geminiApiKey),
      openai: Boolean(openaiApiKey),
      openrouter: Boolean(apiKey),
    };

    let candidateOrder: ActiveAiProvider[] = [];
    if (stored.enabled && pref !== 'LOCAL') {
      if (pref === 'GEMINI') {
        candidateOrder = ['gemini', 'openrouter', 'openai'];
      } else if (pref === 'OPENAI') {
        candidateOrder = ['openai', 'gemini', 'openrouter'];
      } else if (pref === 'OPENROUTER') {
        candidateOrder = ['openrouter', 'gemini', 'openai'];
      } else {
        // AUTO: use Gemini if key present, otherwise OpenRouter (or OpenAI if configured), else local fuzzy
        candidateOrder = ['gemini', 'openai', 'openrouter'];
      }
    }

    const providerOrder = candidateOrder.filter((p) => hasKey[p]);

    return {
      enabled: stored.enabled && pref !== 'LOCAL' && providerOrder.length > 0,
      providerPreference: pref,
      textOnlyOcrMode: Boolean(stored.textOnlyOcrMode),
      providerOrder,
      apiKey,
      model: stored.model || DEFAULT_OPENROUTER_VISION_MODEL,
      rerankModel: stored.rerankModel || DEFAULT_OPENROUTER_RERANK_MODEL,
      geminiApiKey,
      geminiModel: stored.geminiModel || DEFAULT_GEMINI_MODEL,
      openaiApiKey,
      openaiModel: stored.openaiModel || DEFAULT_OPENAI_MODEL,
    };
  }

  async getProjectAiAccessMap(): Promise<Record<string, boolean>> {
    return getProjectAiAccessMap(this.prisma);
  }

  async isProjectAiEnabled(projectId: string): Promise<boolean> {
    return isProjectAiEnabled(this.prisma, projectId);
  }

  async setProjectAiEnabled(
    projectId: string,
    enabled: boolean,
    actorUserId?: string,
  ): Promise<boolean> {
    return setProjectAiEnabled(this.prisma, projectId, enabled, actorUserId);
  }

  async testConnection(
    user: AuthenticatedUser,
    overrideOrOptions?: string | { provider?: ActiveAiProvider; apiKey?: string; model?: string },
  ): Promise<{ ok: boolean; message: string; label?: string }> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Super Admin can test AI provider keys');
    }

    const runtime = await this.getRuntimeConfig();
    const opts =
      typeof overrideOrOptions === 'string'
        ? { provider: 'openrouter' as ActiveAiProvider, apiKey: overrideOrOptions }
        : (overrideOrOptions || {});

    const provider =
      opts.provider ||
      (runtime.providerOrder[0] ?? (runtime.geminiApiKey ? 'gemini' : runtime.openaiApiKey ? 'openai' : 'openrouter'));

    if (provider !== 'gemini' && provider !== 'openai' && provider !== 'openrouter') {
      throw new BadRequestException('Unsupported AI provider');
    }

    if (provider === 'gemini') {
      const key = opts.apiKey?.trim() || runtime.geminiApiKey;
      if (!key) {
        return { ok: false, message: 'No Gemini API key is configured.' };
      }
      if (/\s/.test(key) || key.length < 10) {
        return { ok: false, message: 'Gemini API key format is invalid.' };
      }
      const model = this.validateModelId(opts.model, runtime.geminiModel || DEFAULT_GEMINI_MODEL, 'Gemini');
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`,
          {
            method: 'GET',
            headers: { 'x-goog-api-key': key },
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!response.ok) {
          return {
            ok: false,
            message: `Gemini rejected the key or model "${model}" (HTTP ${response.status}).`,
          };
        }
        return {
          ok: true,
          message: `Gemini API key is valid and ready (model: ${model}).`,
        };
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? redactApiKeys(error.message) : 'Failed to reach Gemini API.',
        };
      }
    }

    if (provider === 'openai') {
      const key = opts.apiKey?.trim() || runtime.openaiApiKey;
      if (!key) {
        return { ok: false, message: 'No OpenAI (ChatGPT) API key is configured.' };
      }
      if (/\s/.test(key) || key.length < 10) {
        return { ok: false, message: 'OpenAI API key format is invalid.' };
      }
      const model = this.validateModelId(opts.model, runtime.openaiModel || DEFAULT_OPENAI_MODEL, 'OpenAI');
      try {
        const response = await fetch('https://api.openai.com/v1/models', {
          method: 'GET',
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          return {
            ok: false,
            message: `OpenAI rejected the key (HTTP ${response.status}).`,
          };
        }
        return {
          ok: true,
          message: `OpenAI (ChatGPT) API key is valid and ready (model: ${model}).`,
        };
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? redactApiKeys(error.message) : 'Failed to reach OpenAI API.',
        };
      }
    }

    const keyToTest = opts.apiKey?.trim() || runtime.apiKey;
    if (!keyToTest) {
      return { ok: false, message: 'No OpenRouter API key is configured.' };
    }
    if (/\s/.test(keyToTest) || keyToTest.length < 10) {
      return { ok: false, message: 'OpenRouter API key format is invalid.' };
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
        message: error instanceof Error ? redactApiKeys(error.message) : 'Failed to reach OpenRouter.',
      };
    }
  }
}
