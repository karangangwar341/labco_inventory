import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AiSettingsService } from '../requests/ai-settings.service';
import { BillTableParserService } from '../requests/bill-table-parser.service';
import { CatalogMatcherService } from '../requests/catalog-matcher.service';
import { OpenRouterBillExtractorService } from '../requests/openrouter-bill-extractor.service';
import { IndentScanService } from './indent-scan.service';

describe('IndentScanService (Physical Department Indent Scanning)', () => {
  let mockPrisma: any;
  let aiSettingsService: AiSettingsService;
  let tableParser: BillTableParserService;
  let catalogMatcher: CatalogMatcherService;
  let openRouterExtractor: OpenRouterBillExtractorService;
  let indentScanService: IndentScanService;

  const projectAdmin: any = { id: 'pa-1', role: UserRole.PROJECT_ADMIN, projectId: 'proj-1' };
  const storeAdmin: any = { id: 'sa-1', role: UserRole.STORE_ADMIN, warehouseId: 'wh-1' };

  const originalEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  };

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalEnv.GEMINI_API_KEY;
    process.env.OPENAI_API_KEY = originalEnv.OPENAI_API_KEY;
    process.env.OPENROUTER_API_KEY = originalEnv.OPENROUTER_API_KEY;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    mockPrisma = {
      systemSetting: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
      user: { findUnique: vi.fn().mockResolvedValue({ projectId: 'proj-1' }) },
      project: { findUnique: vi.fn().mockResolvedValue({ id: 'proj-1' }), findFirst: vi.fn().mockResolvedValue({ id: 'proj-1' }) },
      department: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'dept-heme', name: 'Hematology' },
          { id: 'dept-bio', name: 'Biochemistry' },
        ]),
      },
      stockLocation: {
        findFirst: vi.fn().mockResolvedValue({ id: 'loc-proj-1' }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'loc-proj-1',
            locationType: 'PROJECT',
            warehouseId: null,
            projectId: 'proj-1',
            warehouse: null,
            project: { id: 'proj-1', name: 'RML Lucknow', status: 'ACTIVE' },
          },
        ]),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'p-edta',
            name: 'EDTA K3 Vacutainer 2ml',
            brand: 'BD',
            categoryId: 'cat-1',
            category: { id: 'cat-1', name: 'Tubes', parent: null },
            units: [{ id: 'u-pcs', unitName: 'Piece', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-reag',
            name: 'Glucose Reagent 500ml',
            brand: 'Erba',
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'Reagents', parent: null },
            units: [{ id: 'u-btl', unitName: 'Bottle', isBaseUnit: true, conversionToBase: 1 }],
          },
        ]),
      },
      inventoryBalance: {
        findMany: vi.fn().mockResolvedValue([
          { locationId: 'loc-proj-1', productId: 'p-edta', usableQty: 100, reservedQty: 10 },
          { locationId: 'loc-proj-1', productId: 'p-reag', usableQty: 3, reservedQty: 0 },
        ]),
      },
    };

    aiSettingsService = new AiSettingsService(mockPrisma as any);
    tableParser = new BillTableParserService();
    catalogMatcher = new CatalogMatcherService(mockPrisma as any);
    openRouterExtractor = new OpenRouterBillExtractorService();
    indentScanService = new IndentScanService(
      mockPrisma as any,
      aiSettingsService,
      openRouterExtractor,
      tableParser,
      catalogMatcher,
    );
  });

  it('forbids STORE_ADMIN and cross-project PROJECT_ADMIN access', async () => {
    await expect(
      indentScanService.scanIndent({ extractedText: 'EDTA 10' }, storeAdmin),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      indentScanService.scanIndent(
        { projectId: 'other-project', extractedText: 'EDTA 10' },
        projectAdmin,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('extracts indentNumber, department, requested/supplied qty, and over-stock warnings via AI', async () => {
    const geminiEnc = aiSettingsService.encryptSecret('AIzaSyTestGeminiKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: { enabled: true, providerPreference: 'GEMINI', geminiApiKeyEncrypted: geminiEnc },
    });

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    indentNumber: 'IND-405',
                    departmentIndex: 0,
                    departmentNameRaw: 'Haematology',
                    items: [
                      {
                        rawName: 'EDTA Tubes 2ml',
                        departmentIndex: 0,
                        requestedQuantity: 50,
                        suppliedQuantity: 40,
                        unit: 'Piece',
                        productIndex: 0,
                        unitIndex: 0,
                        confidence: 0.96,
                        notes: 'Partial issue',
                      },
                      {
                        rawName: 'Glucose Reagent',
                        departmentIndex: 1,
                        requestedQuantity: 5,
                        suppliedQuantity: 5,
                        unit: 'Bottle',
                        productIndex: 1,
                        unitIndex: 0,
                        confidence: 0.92,
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 120, totalTokenCount: 1620 },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await indentScanService.scanIndent(
      { images: ['data:image/jpeg;base64,/9j/4AAQ'] },
      projectAdmin,
    );

    expect(res.provider).toBe('gemini');
    expect(res.indentNumber).toBe('IND-405');
    expect(res.suggestedDepartmentId).toBe('dept-heme');
    expect(res.tokenUsage?.totalTokens).toBe(1620);
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0].selectedProductId).toBe('p-edta');
    expect(res.lines[0].requestedQuantity).toBe(50);
    expect(res.lines[0].suppliedQuantity).toBe(40);
    expect(res.lines[0].availableInSelectedUnit).toBe(90);
    expect(res.lines[0].selectedDepartmentId).toBe('dept-heme');
    // Line 1 requests 5 but store only has 3 -> emits warning
    expect(res.lines[1].selectedDepartmentId).toBe('dept-bio');
    expect(res.lines[1].warnings.some((w) => w.includes('exceeds available stock'))).toBe(true);
  });

  it('triggers vision retry on >10% OCR failure and redacts telemetry in production', async () => {
    const openaiEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        textOnlyOcrMode: true,
        openaiModel: 'gpt-4.1-mini',
        openaiApiKeyEncrypted: openaiEnc,
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  indentNumber: 'IND-12',
                  departmentIndex: 0,
                  items: [
                    { rawName: 'EDTA', requestedQuantity: 10, suppliedQuantity: 10, productIndex: 0, unitIndex: 0 },
                    { rawName: 'Unreadable Ink', requestedQuantity: 2, suppliedQuantity: 2, productIndex: null, unitIndex: null },
                  ],
                }),
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  indentNumber: 'IND-12',
                  departmentIndex: 0,
                  items: [
                    { rawName: 'EDTA K3 Vacutainer 2ml', requestedQuantity: 10, suppliedQuantity: 10, productIndex: 0, unitIndex: 0, confidence: 0.99 },
                    { rawName: 'Glucose Reagent 500ml', requestedQuantity: 2, suppliedQuantity: 2, productIndex: 1, unitIndex: 0, confidence: 0.98 },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 1900, completion_tokens: 80, total_tokens: 1980 },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const ocrStep = await indentScanService.scanIndent(
      { extractedText: 'Indent No: IND-12\nDepartment: Hematology\nEDTA 10\nUnreadable Ink 2' },
      projectAdmin,
    );
    expect(ocrStep.needsVisionRetry).toBe(true);

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'prod-jwt-secret-at-least-32-characters-long');
    const prodEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        textOnlyOcrMode: true,
        openaiModel: 'gpt-4.1-mini',
        openaiApiKeyEncrypted: prodEnc,
      },
    });

    const retryStep = await indentScanService.scanIndent(
      { images: ['data:image/jpeg;base64,/9j/4AAQ'], allowVisionFallback: true },
      projectAdmin,
    );

    expect(retryStep.needsVisionRetry).toBeUndefined();
    expect(retryStep.model).toBe('ai');
    expect(retryStep.directFullCatalog).toBe(false);
    expect(retryStep.tokenUsage).toBeUndefined();
    expect(retryStep.lines).toHaveLength(2);
    expect(retryStep.lines[1].selectedProductId).toBe('p-reag');
  });

  it('handles structured CSV/Excel indent uploads locally without AI', async () => {
    const res = await indentScanService.scanIndent(
      {
        structuredItems: [
          {
            indentNumber: 'XL-88',
            department: 'Biochemistry',
            rawName: 'Glucose Reagent 500ml',
            requestedQuantity: 4,
            suppliedQuantity: 3,
            quantity: 3,
            unit: 'Bottle',
            notes: 'Urgent',
          },
        ],
      },
      projectAdmin,
    );

    expect(res.provider).toBe('local-fallback');
    expect(res.indentNumber).toBe('XL-88');
    expect(res.suggestedDepartmentId).toBe('dept-bio');
    expect(res.lines[0].selectedProductId).toBe('p-reag');
    expect(res.lines[0].requestedQuantity).toBe(4);
    expect(res.lines[0].suppliedQuantity).toBe(3);
    expect(res.lines[0].notes).toBe('Urgent');
  });

  it('rejects PROJECT_ADMIN indent scan when project AI feature is disabled by Super Admin', async () => {
    mockPrisma.systemSetting.findUnique.mockImplementation(async ({ where }: any) => {
      if (where?.key === 'ai_project_access') {
        return { valueJson: { byProjectId: { 'proj-1': false } } };
      }
      return null;
    });

    await expect(
      indentScanService.scanIndent(
        { extractedText: 'Department: Biochemistry\n1 Glucose Reagent 500ml 4 3 Bottle' },
        projectAdmin,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
