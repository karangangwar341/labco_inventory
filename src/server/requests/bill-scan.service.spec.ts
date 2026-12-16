import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole, CatalogScope } from '@prisma/client';
import { AiSettingsService, redactApiKeys } from './ai-settings.service';
import { BillTableParserService } from './bill-table-parser.service';
import { CatalogMatcherService } from './catalog-matcher.service';
import { OpenRouterBillExtractorService } from './openrouter-bill-extractor.service';
import { BillScanService } from './bill-scan.service';

describe('Bill Scanning, OpenRouter Settings & Top-5 Catalog Matching', () => {
  let mockPrisma: any;
  let aiSettingsService: AiSettingsService;
  let tableParser: BillTableParserService;
  let catalogMatcher: CatalogMatcherService;
  let openRouterExtractor: OpenRouterBillExtractorService;
  let billScanService: BillScanService;

  const superAdmin: any = { id: 'su-1', role: UserRole.SUPER_ADMIN };
  const storeAdmin: any = { id: 'sa-1', role: UserRole.STORE_ADMIN };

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
      systemSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({}),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ projectId: 'proj-1' }),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'p-hcl',
            name: 'Hydrochloric Acid 37%',
            brand: 'Merck',
            categoryId: 'cat-chem',
            category: { id: 'cat-chem', name: 'Reagents', parent: null },
            units: [{ id: 'u-btl', unitName: 'Bottle', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-h2so4',
            name: 'Sulfuric Acid 98%',
            brand: 'Merck',
            categoryId: 'cat-chem',
            category: { id: 'cat-chem', name: 'Reagents', parent: null },
            units: [{ id: 'u-btl2', unitName: 'Bottle', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-naoh',
            name: 'Sodium Hydroxide Pellets',
            brand: 'Sigma',
            categoryId: 'cat-chem',
            category: { id: 'cat-chem', name: 'Reagents', parent: null },
            units: [{ id: 'u-kg', unitName: 'kg', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-gloves',
            name: 'Nitrile Examination Gloves Large',
            brand: 'LabSafe',
            categoryId: 'cat-ppe',
            category: { id: 'cat-ppe', name: 'Safety Gear', parent: null },
            units: [{ id: 'u-box', unitName: 'Box', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-beaker',
            name: 'Borosilicate Beaker 250ml',
            brand: 'Borosil',
            categoryId: 'cat-glass',
            category: { id: 'cat-glass', name: 'Glassware', parent: null },
            units: [{ id: 'u-pcs', unitName: 'pcs', isBaseUnit: true, conversionToBase: 1 }],
          },
          {
            id: 'p-flask',
            name: 'Conical Flask 500ml',
            brand: 'Borosil',
            categoryId: 'cat-glass',
            category: { id: 'cat-glass', name: 'Glassware', parent: null },
            units: [{ id: 'u-pcs2', unitName: 'pcs', isBaseUnit: true, conversionToBase: 1 }],
          },
        ]),
      },
      inventoryBalance: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    aiSettingsService = new AiSettingsService(mockPrisma as any);
    tableParser = new BillTableParserService();
    catalogMatcher = new CatalogMatcherService(mockPrisma as any);
    openRouterExtractor = new OpenRouterBillExtractorService();
    billScanService = new BillScanService(
      aiSettingsService,
      openRouterExtractor,
      tableParser,
      catalogMatcher,
    );
  });

  it('encrypts OpenRouter API key at rest and returns masked view only to Super Admin', async () => {
    await expect(aiSettingsService.getPublicSettings(storeAdmin)).rejects.toThrow(ForbiddenException);

    const saved = await aiSettingsService.updateSettings(
      { enabled: true, apiKey: 'sk-or-v1-1234567890abcdef', model: 'qwen/qwen2.5-vl-32b-instruct:free' },
      superAdmin,
    );

    expect(saved.hasApiKey).toBe(true);
    expect(saved.apiKeyMasked).toBe('sk-or-...cdef');

    const upsertCall = mockPrisma.systemSetting.upsert.mock.calls[0][0];
    const storedEncrypted = upsertCall.create.valueJson.apiKeyEncrypted;
    expect(storedEncrypted).not.toContain('sk-or-v1-1234567890abcdef');
    expect(aiSettingsService.decryptSecret(storedEncrypted)).toBe('sk-or-v1-1234567890abcdef');
  });

  it('reconstructs 20+ product rows from coordinate tokens and strips prices', () => {
    const tokens: any[] = [
      { text: 'Item', x: 10, y: 10, width: 40, height: 12, page: 1 },
      { text: 'Qty', x: 250, y: 10, width: 30, height: 12, page: 1 },
      { text: 'Unit', x: 320, y: 10, width: 30, height: 12, page: 1 },
      { text: 'Amount', x: 420, y: 10, width: 50, height: 12, page: 1 },
    ];
    for (let i = 1; i <= 20; i++) {
      const y = 30 + i * 20;
      tokens.push(
        { text: `Hydrochloric Acid 37% Batch ${i}`, x: 10, y, width: 180, height: 12, page: 1 },
        { text: String(i * 2), x: 250, y, width: 25, height: 12, page: 1 },
        { text: 'btl', x: 320, y, width: 25, height: 12, page: 1 },
        { text: '999.00', x: 420, y, width: 40, height: 12, page: 1 },
      );
    }

    const parsed = tableParser.parseFromTokensOrText({ tokens });
    expect(parsed.items).toHaveLength(20);
    expect(parsed.items[0].quantity).toBe(2);
    expect(parsed.items[0].unit).toBe('btl');
    expect(parsed.items[19].quantity).toBe(40);
  });

  it('returns Top-5 nearest catalog candidates and enforces Store Admin company scope', async () => {
    const result = await catalogMatcher.findTopCandidatesForItems({
      items: [
        { lineIndex: 0, rawText: 'HCL Acid 37% 10 btl', rawName: 'Hydrochloric Acid 37', categoryHint: 'Reagents', quantity: 10, unit: 'btl' },
      ],
      user: storeAdmin,
      topK: 5,
    });

    expect(result).toHaveLength(1);
    expect(result[0].topCandidates).toHaveLength(5);
    expect(result[0].topCandidates[0].productId).toBe('p-hcl');
    expect(result[0].topCandidates[0].matchedUnitId).toBe('u-btl');
    expect(mockPrisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ ownerScope: CatalogScope.COMPANY }),
      }),
    );
  });

  it('uses OpenRouter 1-shot full-catalog extraction when only OpenRouter key is configured and rejects out-of-bounds indices', async () => {
    const encrypted = aiSettingsService.encryptSecret('sk-or-v1-testkey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'AUTO',
        model: 'qwen/qwen2.5-vl-32b-instruct:free',
        rerankModel: 'qwen/qwen2.5-72b-instruct:free',
        apiKeyEncrypted: encrypted,
        apiKeyMasked: 'sk-or-...2345',
      },
    });

    // Catalog order (by findMany) has p-gloves at index 3
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                invoiceReference: 'INV-9001',
                items: [
                  {
                    rawName: 'LabSafe Nitrile Gloves L',
                    categoryHint: 'Safety',
                    quantity: 12,
                    unit: 'boxes',
                    productIndex: 3,
                    unitIndex: 0,
                    confidence: 0.96,
                    reason: 'Matched brand LabSafe & Nitrile Gloves Large',
                  },
                  {
                    rawName: 'Unknown Alien Item',
                    categoryHint: null,
                    quantity: 5,
                    unit: 'pcs',
                    productIndex: 999,
                    unitIndex: 0,
                    confidence: 0.9,
                    reason: 'Out of bounds index',
                  },
                ],
              }),
            },
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    const scanResult = await billScanService.scanBill(
      { images: ['data:image/jpeg;base64,/9j/4AAQ'] },
      superAdmin,
    );

    vi.unstubAllGlobals();

    expect(scanResult.provider).toBe('openrouter');
    expect(scanResult.directFullCatalog).toBe(true);
    expect(scanResult.rerankApplied).toBe(true);
    expect(scanResult.invoiceReference).toBe('INV-9001');
    expect(scanResult.lines).toHaveLength(2);
    expect(scanResult.lines[0].selectedProductId).toBe('p-gloves');
    expect(scanResult.lines[0].selectedUnitId).toBe('u-box');
    expect(scanResult.lines[0].matchType).toBe('AI_SELECTED');
    // Out-of-bounds index must be rejected safely
    expect(scanResult.lines[1].selectedProductId).toBeNull();
    expect(scanResult.lines[1].matchType).toBe('UNMATCHED');
  });

  it('prefers Gemini over OpenRouter in AUTO mode and sends raw PDF inline_data directly', async () => {
    const geminiEnc = aiSettingsService.encryptSecret('AIzaSyTestGeminiKey12345');
    const openRouterEnc = aiSettingsService.encryptSecret('sk-or-v1-testkey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'AUTO',
        geminiModel: 'gemini-2.5-flash',
        geminiApiKeyEncrypted: geminiEnc,
        apiKeyEncrypted: openRouterEnc,
      },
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
                    invoiceReference: 'GEM-101',
                    items: [
                      {
                        rawName: 'HCL 37% Acid',
                        categoryHint: 'Reagents',
                        quantity: 4,
                        unit: 'Bottle',
                        productIndex: 0,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Exact catalog match',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    const scanResult = await billScanService.scanBill(
      {
        files: [
          {
            mimeType: 'application/pdf',
            dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
            filename: 'bill.pdf',
          },
        ],
      },
      superAdmin,
    );

    vi.unstubAllGlobals();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
    const reqInit = fetchMock.mock.calls[0][1] as RequestInit;
    const reqBody = JSON.parse(String(reqInit.body));
    expect(reqBody.contents[0].parts[0]).toEqual({
      inline_data: { mime_type: 'application/pdf', data: 'JVBERi0xLjQK' },
    });
    expect(scanResult.provider).toBe('gemini');
    expect(scanResult.directFullCatalog).toBe(true);
    expect(scanResult.lines[0].selectedProductId).toBe('p-hcl');
    expect(scanResult.lines[0].matchType).toBe('EXACT');
  });

  it('asks client to render PDF pages when only OpenRouter is configured and raw PDF was uploaded', async () => {
    const openRouterEnc = aiSettingsService.encryptSecret('sk-or-v1-testkey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENROUTER',
        apiKeyEncrypted: openRouterEnc,
      },
    });

    const scanResult = await billScanService.scanBill(
      {
        files: [
          {
            mimeType: 'application/pdf',
            dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
            filename: 'bill.pdf',
          },
        ],
      },
      superAdmin,
    );

    expect(scanResult.needsRenderedPdfImages).toBe(true);
    expect(scanResult.lines).toHaveLength(0);
  });

  it('auto-selects warehouse based on stock availability across multiple warehouses for STOCK_OUT and STOCK_IN', async () => {
    const geminiEnc = aiSettingsService.encryptSecret('AIzaSyTestGeminiKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'AUTO',
        geminiApiKeyEncrypted: geminiEnc,
      },
    });
    mockPrisma.stockLocation = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'loc-wh-1',
          locationType: 'WAREHOUSE',
          warehouseId: 'wh-1',
          projectId: null,
          warehouse: { id: 'wh-1', name: 'Warehouse North', status: 'ACTIVE', storeAdminId: null },
          project: null,
        },
        {
          id: 'loc-wh-2',
          locationType: 'WAREHOUSE',
          warehouseId: 'wh-2',
          projectId: null,
          warehouse: { id: 'wh-2', name: 'Warehouse South', status: 'ACTIVE', storeAdminId: null },
          project: null,
        },
      ]),
    };
    mockPrisma.inventoryBalance.findMany.mockResolvedValue([
      { locationId: 'loc-wh-1', productId: 'p-hcl', usableQty: 2, reservedQty: 0 },
      { locationId: 'loc-wh-2', productId: 'p-hcl', usableQty: 25, reservedQty: 5 },
      { locationId: 'loc-wh-1', productId: 'p-beaker', usableQty: 30, reservedQty: 0 },
      { locationId: 'loc-wh-2', productId: 'p-beaker', usableQty: 45, reservedQty: 0 },
    ]);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    invoiceReference: 'OUT-22',
                    items: [
                      {
                        rawName: 'Hydrochloric Acid 37%',
                        quantity: 10,
                        unit: 'Bottle',
                        productIndex: 0,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Matched HCL',
                      },
                      {
                        rawName: 'Borosilicate Beaker 250ml',
                        quantity: 10,
                        unit: 'pcs',
                        productIndex: 1,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Matched Beaker',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    const outResult = await billScanService.scanBill(
      {
        images: ['data:image/jpeg;base64,/9j/4AAQ'],
        direction: 'STOCK_OUT',
        locationIds: ['loc-wh-1', 'loc-wh-2'],
      },
      superAdmin,
    );

    expect(outResult.lines).toHaveLength(2);
    // p-hcl has >=10 only in loc-wh-2 -> auto-selects loc-wh-2
    expect(outResult.lines[0].suggestedLocationId).toBe('loc-wh-2');
    expect(outResult.lines[0].stockByLocation).toHaveLength(2);
    // p-beaker has sufficient stock in both (30 vs 45) -> auto-selects highest stock (loc-wh-2)
    expect(outResult.lines[1].suggestedLocationId).toBe('loc-wh-2');

    // STOCK_IN also auto-selects warehouse holding stock (`allProducts` order: 0=p-hcl, 1=p-h2so4, 4=p-beaker)
    mockPrisma.inventoryBalance.findMany.mockResolvedValue([
      { locationId: 'loc-wh-1', productId: 'p-hcl', usableQty: 15, reservedQty: 0 },
      { locationId: 'loc-wh-2', productId: 'p-beaker', usableQty: 40, reservedQty: 0 },
    ]);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    invoiceReference: 'IN-22',
                    items: [
                      {
                        rawName: 'Hydrochloric Acid 37%',
                        quantity: 10,
                        unit: 'Bottle',
                        productIndex: 0,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Matched HCL',
                      },
                      {
                        rawName: 'Borosilicate Beaker 250ml',
                        quantity: 10,
                        unit: 'pcs',
                        productIndex: 4,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Matched Beaker',
                      },
                      {
                        rawName: 'Sulfuric Acid 98%',
                        quantity: 5,
                        unit: 'Bottle',
                        productIndex: 1,
                        unitIndex: 0,
                        confidence: 0.99,
                        reason: 'Matched H2SO4',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });

    const inResult = await billScanService.scanBill(
      {
        images: ['data:image/jpeg;base64,/9j/4AAQ'],
        direction: 'STOCK_IN',
        locationIds: ['loc-wh-1', 'loc-wh-2'],
      },
      superAdmin,
    );

    vi.unstubAllGlobals();

    expect(inResult.lines).toHaveLength(3);
    expect(inResult.lines[0].suggestedLocationId).toBe('loc-wh-1');
    expect(inResult.lines[1].suggestedLocationId).toBe('loc-wh-2');
    // Unstocked new item defaults cleanly to first selected warehouse instead of leaving blank
    expect(inResult.lines[2].suggestedLocationId).toBe('loc-wh-1');
  });

  it('rejects STORE_ADMIN scanning an unassigned warehouse location', async () => {
    mockPrisma.stockLocation = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'loc-wh-other',
          locationType: 'WAREHOUSE',
          warehouseId: 'wh-other',
          projectId: null,
          warehouse: { id: 'wh-other', name: 'Other WH', status: 'ACTIVE', storeAdminId: 'other-admin' },
          project: null,
        },
      ]),
    };
    mockPrisma.warehouse = {
      findMany: vi.fn().mockResolvedValue([{ id: 'wh-1' }]),
    };

    await expect(
      billScanService.scanBill(
        {
          extractedText: 'Beaker 250ml 5 pcs',
          locationIds: ['loc-wh-other'],
        },
        storeAdmin,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('normalizes medical/packaging abbreviations (XRay, 12P, T17, (5s), Abd Spng) for high-confidence matching', () => {
    const scoreSwab = catalogMatcher.computeSimilarity(
      'Gauze Swab XRay 10x10 12P T17 (5s)',
      null,
      '(X-Ray) Gauze Swab 10x10 cm, 12 Ply (T-17) (Pouch of 5)',
    );
    const scoreSponge = catalogMatcher.computeSimilarity(
      'Abd Spng 25x25 8P T-13',
      null,
      'Abd Sponge 25x25 cm, 8 Ply (T-13)',
    );
    expect(scoreSwab).toBeGreaterThanOrEqual(0.8);
    expect(scoreSponge).toBeGreaterThanOrEqual(0.85);
  });

  it('extracts correct qty and Piece/Pouch units (not serial numbers) in plain-text fallback', () => {
    const parsed = tableParser.parsePlainTextLines([
      '2 3005 XRay Gauze Swab 10x10 12Ply T13 Pkt of 5 45 Pouch 58.00 2610.00',
      '6 3005 Abdominal Sponge 25x25 12Ply T17 75 Piece 27.00 2025.00',
    ].join('\n'));

    expect(parsed).toHaveLength(2);
    expect(parsed[0].quantity).toBe(45);
    expect(parsed[0].unit).toBe('Pouch');
    expect(parsed[1].quantity).toBe(75);
    expect(parsed[1].unit).toBe('Piece');
  });

  it('extracts qty before integer price columns and handles centered coordinate headers', () => {
    const plain = tableParser.parsePlainTextLines(
      '1. Gauze Swab 10x10 12Ply T13 200 Nos. 15 3000',
    );
    expect(plain).toHaveLength(1);
    expect(plain[0].rawName).toBe('Gauze Swab 10x10 12Ply T13');
    expect(plain[0].quantity).toBe(200);
    expect(plain[0].unit).toBe('Nos');

    // Centered "Particulars" at x=220 while row text starts at x=80
    const coord = tableParser.parseFromTokensOrText({
      tokens: [
        { text: 'Sr.', x: 20, y: 10, width: 20, height: 12, page: 1 },
        { text: 'Particulars', x: 220, y: 10, width: 70, height: 12, page: 1 },
        { text: 'Qty', x: 400, y: 10, width: 30, height: 12, page: 1 },
        { text: 'Unit', x: 470, y: 10, width: 30, height: 12, page: 1 },
        { text: 'Amount', x: 560, y: 10, width: 50, height: 12, page: 1 },
        { text: '1', x: 20, y: 40, width: 10, height: 12, page: 1 },
        { text: 'Borosilicate', x: 80, y: 40, width: 70, height: 12, page: 1 },
        { text: 'Beaker', x: 155, y: 40, width: 45, height: 12, page: 1 },
        { text: '250ml', x: 205, y: 40, width: 40, height: 12, page: 1 },
        { text: '24', x: 402, y: 40, width: 20, height: 12, page: 1 },
        { text: 'Pcs', x: 472, y: 40, width: 25, height: 12, page: 1 },
        { text: '1200', x: 565, y: 40, width: 35, height: 12, page: 1 },
      ],
    });
    expect(coord.items).toHaveLength(1);
    expect(coord.items[0].rawName).toBe('Borosilicate Beaker 250ml');
    expect(coord.items[0].quantity).toBe(24);
    expect(coord.items[0].unit).toBe('Pcs');
  });

  it('penalizes conflicting T-codes and dimensions so T-13 beats T-17', () => {
    const scoreT13 = catalogMatcher.computeSimilarity(
      'XRay Gauze Swab 10 x 10 12P T13',
      null,
      '(X-Ray) Gauze Swab 10x10 cm, 12 Ply (T-13)',
    );
    const scoreT17 = catalogMatcher.computeSimilarity(
      'XRay Gauze Swab 10 x 10 12P T13',
      null,
      '(X-Ray) Gauze Swab 10x10 cm, 12 Ply (T-17)',
    );
    expect(scoreT13).toBeGreaterThan(scoreT17);
  });

  it('encrypts with v2 HKDF format, supports dedicated AI_SETTINGS_ENCRYPTION_KEY across JWT rotation, fails closed in production, and redacts leaked keys', async () => {
    const encryptedV2 = aiSettingsService.encryptSecret('AIzaSySuperSecretGeminiKey999');
    expect(encryptedV2.startsWith('v2:')).toBe(true);
    expect(aiSettingsService.decryptSecret(encryptedV2)).toBe('AIzaSySuperSecretGeminiKey999');

    // Dedicated AI_SETTINGS_ENCRYPTION_KEY keeps keys readable even if JWT_SECRET rotates
    vi.stubEnv('AI_SETTINGS_ENCRYPTION_KEY', 'dedicated-encryption-secret-over-32-chars!!');
    vi.stubEnv('JWT_SECRET', 'jwt-secret-one-at-least-32-characters-long');
    const encryptedWithDedicated = aiSettingsService.encryptSecret('sk-proj-secret1234567890');
    vi.stubEnv('JWT_SECRET', 'jwt-secret-rotated-new-value-over-32-chars');
    expect(aiSettingsService.decryptSecret(encryptedWithDedicated)).toBe('sk-proj-secret1234567890');

    // Production must fail closed if neither AI_SETTINGS_ENCRYPTION_KEY nor valid JWT_SECRET exists
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_SETTINGS_ENCRYPTION_KEY', '');
    vi.stubEnv('SETTINGS_ENCRYPTION_KEY', '');
    vi.stubEnv('JWT_SECRET', '');
    vi.stubEnv('NEXT_PHASE', '');
    expect(() => aiSettingsService.encryptSecret('AIzaSyShouldFailWithoutProdKey')).toThrow(
      /Production requires AI_SETTINGS_ENCRYPTION_KEY or JWT_SECRET/,
    );
    vi.unstubAllEnvs();

    // Model ID & key format validation
    await expect(
      aiSettingsService.updateSettings({ geminiModel: '../evil-path' }, superAdmin),
    ).rejects.toThrow(BadRequestException);
    await expect(
      aiSettingsService.updateSettings({ geminiApiKey: 'AIzaSy key with spaces' }, superAdmin),
    ).rejects.toThrow(BadRequestException);
    await expect(
      aiSettingsService.testConnection(superAdmin, { provider: 'evil-host' as any }),
    ).rejects.toThrow(BadRequestException);

    // Log/error redaction strips raw keys, Bearer headers, and query params
    const redacted = redactApiKeys(
      'Failed Bearer sk-or-v1-abcdef12345678 https://example.com?key=AIzaSy1234567890abcd sk-proj-999988887777',
    );
    expect(redacted).not.toContain('sk-or-v1-abcdef12345678');
    expect(redacted).not.toContain('AIzaSy1234567890abcd');
    expect(redacted).not.toContain('sk-proj-999988887777');
  });

  it('deduplicates identical image dataUrls sent in files + images for OpenAI and records tokenUsage', async () => {
    const openaiEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        openaiModel: 'gpt-4.1-mini',
        openaiApiKeyEncrypted: openaiEnc,
      },
    });

    const dupImage = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                invoiceReference: 'OAI-77',
                items: [
                  {
                    rawName: 'Hydrochloric Acid 37%',
                    quantity: 3,
                    unit: 'Bottle',
                    productIndex: 0,
                    unitIndex: 0,
                    confidence: 0.98,
                  },
                ],
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 2450,
          completion_tokens: 95,
          total_tokens: 2545,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const scanResult = await billScanService.scanBill(
      {
        images: [dupImage],
        files: [{ mimeType: 'image/jpeg', dataUrl: dupImage, filename: 'bill.jpg' }],
      },
      superAdmin,
    );

    vi.unstubAllGlobals();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.messages[0].content).toContain('Tolerate spelling mistakes, OCR typos, abbreviations');
    const userParts = body.messages[1].content as Array<{ type: string }>;
    const imageParts = userParts.filter((p) => p.type === 'image_url');
    expect(imageParts).toHaveLength(1);
    expect(scanResult.provider).toBe('openai');
    expect(scanResult.tokenUsage).toEqual({
      promptTokens: 2450,
      completionTokens: 95,
      totalTokens: 2545,
    });
  });

  it('requests client OCR and strips images when textOnlyOcrMode is enabled', async () => {
    const openaiEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        textOnlyOcrMode: true,
        openaiModel: 'gpt-4o-mini',
        openaiApiKeyEncrypted: openaiEnc,
      },
    });

    // Step 1: Image uploaded without OCR text -> asks browser to extract OCR text first
    const step1 = await billScanService.scanBill(
      { images: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='] },
      superAdmin,
    );
    expect(step1.needsClientOcr).toBe(true);
    expect(step1.lines).toHaveLength(0);

    // Step 2: Client sends extractedText -> sends text-only to OpenAI (0 image_url parts!)
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                invoiceReference: 'TXT-9',
                items: [
                  {
                    rawName: 'Hydrochloric Acid 37%',
                    quantity: 2,
                    unit: 'Bottle',
                    productIndex: 0,
                    unitIndex: 0,
                    confidence: 0.97,
                  },
                ],
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 2100,
          completion_tokens: 60,
          total_tokens: 2160,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const step2 = await billScanService.scanBill(
      {
        images: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
        extractedText: '1 Hydrochloric Acid 37% 2 Bottle',
      },
      superAdmin,
    );

    vi.unstubAllGlobals();

    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.messages[0].content).toContain('Tolerate spelling mistakes, OCR typos, abbreviations');
    const userParts = body.messages[1].content as Array<{ type: string }>;
    expect(userParts.some((p) => p.type === 'image_url')).toBe(false);
    expect(step2.provider).toBe('openai');
    expect(step2.lines[0].selectedProductId).toBe('p-hcl');
    expect(step2.tokenUsage?.totalTokens).toBe(2160);
  });

  it('hides model, directFullCatalog, and tokenUsage in production while keeping them in non-production', async () => {
    const openaiEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        openaiModel: 'gpt-4.1-mini',
        openaiApiKeyEncrypted: openaiEnc,
      },
    });

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'prod-jwt-secret-at-least-32-characters-long');
    const prodEnc = aiSettingsService.encryptSecret('sk-proj-OpenAiTestKey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        providerPreference: 'OPENAI',
        openaiModel: 'gpt-4.1-mini',
        openaiApiKeyEncrypted: prodEnc,
      },
    });

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                invoiceReference: 'PROD-1',
                items: [
                  {
                    rawName: 'Hydrochloric Acid 37%',
                    quantity: 1,
                    unit: 'Bottle',
                    productIndex: 0,
                    unitIndex: 0,
                    confidence: 0.99,
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 1800, completion_tokens: 45, total_tokens: 1845 },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const prodResult = await billScanService.scanBill(
      { images: ['data:image/jpeg;base64,/9j/4AAQ'] },
      superAdmin,
    );

    vi.unstubAllGlobals();
    vi.unstubAllEnvs();

    expect(prodResult.model).toBe('ai');
    expect(prodResult.directFullCatalog).toBe(false);
    expect(prodResult.tokenUsage).toBeUndefined();
    expect(prodResult.invoiceReference).toBe('PROD-1');
    expect(prodResult.lines[0].selectedProductId).toBe('p-hcl');
  });

  it('flags needsVisionRetry when textOnlyOcrMode has >10% unmatched lines and passes image on allowVisionFallback', async () => {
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
      // 1st call: text-only OCR returns 1 matched + 1 unmatched = 50% (>10%) failure
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  invoiceReference: 'OCR-1',
                  items: [
                    { rawName: 'Hydrochloric Acid 37%', quantity: 2, unit: 'Bottle', productIndex: 0, unitIndex: 0, confidence: 0.95 },
                    { rawName: 'Garbled Ocr Noise', quantity: 1, unit: 'pcs', productIndex: null, unitIndex: null, confidence: 0 },
                  ],
                }),
              },
            },
          ],
        }),
      })
      // 2nd call: allowVisionFallback=true passes image directly and matches 2/2
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  invoiceReference: 'VIS-1',
                  items: [
                    { rawName: 'Hydrochloric Acid 37%', quantity: 2, unit: 'Bottle', productIndex: 0, unitIndex: 0, confidence: 0.99 },
                    { rawName: 'Borosilicate Beaker 250ml', quantity: 1, unit: 'pcs', productIndex: 4, unitIndex: 0, confidence: 0.98 },
                  ],
                }),
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const ocrResult = await billScanService.scanBill(
      { extractedText: '1 Hydrochloric Acid 37% 2 Bottle\n2 Garbled Ocr Noise 1 pcs' },
      superAdmin,
    );
    expect(ocrResult.needsVisionRetry).toBe(true);

    const visionRetryResult = await billScanService.scanBill(
      {
        images: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
        allowVisionFallback: true,
      },
      superAdmin,
    );

    vi.unstubAllGlobals();

    const retryBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body));
    const retryParts = retryBody.messages[1].content as Array<{ type: string }>;
    expect(retryParts.some((p) => p.type === 'image_url')).toBe(true);
    expect(visionRetryResult.needsVisionRetry).toBeUndefined();
    expect(visionRetryResult.lines).toHaveLength(2);
    expect(visionRetryResult.lines[1].selectedProductId).toBe('p-beaker');
  });

  it('rejects PROJECT_ADMIN bill scan when project AI feature is disabled by Super Admin', async () => {
    const projectAdmin: any = {
      id: 'pa-1',
      role: UserRole.PROJECT_ADMIN,
      projectId: 'proj-1',
    };
    mockPrisma.systemSetting.findUnique.mockImplementation(async ({ where }: any) => {
      if (where?.key === 'ai_project_access') {
        return { valueJson: { byProjectId: { 'proj-1': false } } };
      }
      return null;
    });

    await expect(
      billScanService.scanBill(
        { extractedText: '1 Hydrochloric Acid 37% 2 Bottle' },
        projectAdmin,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
