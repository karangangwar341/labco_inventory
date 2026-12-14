import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { UserRole, CatalogScope } from '@prisma/client';
import { AiSettingsService } from './ai-settings.service';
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

  beforeEach(() => {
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

  it('uses OpenRouter Pass 1 + Pass 2 Top-5 reranking and rejects hallucinated product IDs', async () => {
    const encrypted = aiSettingsService.encryptSecret('sk-or-v1-testkey12345');
    mockPrisma.systemSetting.findUnique.mockResolvedValue({
      valueJson: {
        enabled: true,
        model: 'qwen/qwen2.5-vl-32b-instruct:free',
        rerankModel: 'qwen/qwen2.5-72b-instruct:free',
        apiKeyEncrypted: encrypted,
        apiKeyMasked: 'sk-or-...2345',
      },
    });

    const fetchMock = vi
      .fn()
      // Pass 1 extraction
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  invoiceReference: 'INV-9001',
                  items: [
                    { rawName: 'LabSafe Nitrile Gloves L', categoryHint: 'Safety', quantity: 12, unit: 'boxes' },
                    { rawName: 'Unknown Alien Item', categoryHint: null, quantity: 5, unit: 'pcs' },
                  ],
                }),
              },
            },
          ],
        }),
      })
      // Pass 2 Top-5 selection
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  selections: [
                    {
                      lineIndex: 0,
                      selectedProductId: 'p-gloves',
                      selectedUnitId: 'u-box',
                      quantity: 12,
                      confidence: 0.96,
                      reason: 'Matched brand LabSafe & Nitrile Gloves Large',
                    },
                    {
                      lineIndex: 1,
                      selectedProductId: 'hallucinated-id-not-in-top5',
                      selectedUnitId: 'u-fake',
                      quantity: 5,
                      confidence: 0.9,
                      reason: 'Fake',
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
    expect(scanResult.rerankApplied).toBe(true);
    expect(scanResult.invoiceReference).toBe('INV-9001');
    expect(scanResult.lines).toHaveLength(2);
    expect(scanResult.lines[0].selectedProductId).toBe('p-gloves');
    expect(scanResult.lines[0].selectedUnitId).toBe('u-box');
    expect(scanResult.lines[0].matchType).toBe('AI_SELECTED');
    // Hallucinated ID must be rejected
    expect(scanResult.lines[1].selectedProductId).toBeNull();
    expect(scanResult.lines[1].matchType).toBe('UNMATCHED');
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
});
