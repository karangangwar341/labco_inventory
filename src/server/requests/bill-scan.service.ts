import { Injectable, BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import type { ActiveAiProvider } from './ai-settings.service';
import { AiSettingsService } from './ai-settings.service';
import { BillTableParserService, type CoordinateToken, type ParsedBillResult } from './bill-table-parser.service';
import {
  CatalogMatcherService,
  type CatalogCandidate,
  type LocationStockAvailability,
  type ScopedCatalogContext,
} from './catalog-matcher.service';
import {
  OpenRouterBillExtractorService,
  type AiTokenUsage,
  type DirectBillFileInput,
} from './openrouter-bill-extractor.service';

export interface ScanBillRequestDto {
  files?: DirectBillFileInput[];
  images?: string[];
  extractedText?: string;
  tokens?: CoordinateToken[];
  structuredItems?: Array<{
    rawName: string;
    categoryHint?: string | null;
    quantity: number;
    unit?: string | null;
  }>;
  direction?: 'STOCK_IN' | 'STOCK_OUT';
  locationId?: string;
  locationIds?: string[];
  allowVisionFallback?: boolean;
}

export interface ScannedBillLineDto {
  lineIndex: number;
  rawName: string;
  categoryHint: string | null;
  extractedQuantity: number;
  extractedUnit: string | null;
  selectedProductId: string | null;
  selectedProductName: string | null;
  selectedCategoryId: string | null;
  selectedSubcategoryId: string | null;
  selectedCategoryLabel: string | null;
  selectedUnitId: string | null;
  selectedUnitName: string | null;
  suggestedLocationId: string | null;
  stockByLocation: LocationStockAvailability[];
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  selectionReason: string | null;
  warnings: string[];
  topCandidates: CatalogCandidate[];
}

export interface ScanBillResponseDto {
  provider: ActiveAiProvider | 'local-fallback';
  model: string;
  rerankApplied: boolean;
  directFullCatalog: boolean;
  needsClientOcr: boolean;
  needsRenderedPdfImages: boolean;
  needsVisionRetry?: boolean;
  invoiceReference: string | null;
  totalLinesParsed: number;
  tokenUsage?: AiTokenUsage;
  lines: ScannedBillLineDto[];
}

const DIRECT_FULL_CATALOG_MAX_PRODUCTS = 450;

@Injectable()
export class BillScanService {
  constructor(
    private readonly aiSettingsService: AiSettingsService,
    private readonly openRouterExtractor: OpenRouterBillExtractorService,
    private readonly tableParser: BillTableParserService,
    private readonly catalogMatcher: CatalogMatcherService,
  ) {}

  private formatResponseForEnv(
    res: ScanBillResponseDto,
    options?: { checkVisionRetry?: boolean },
  ): ScanBillResponseDto {
    let enriched = res;
    if (options?.checkVisionRetry) {
      const unmatchedCount = res.lines.filter((l) => !l.selectedProductId).length;
      const failureRate = res.lines.length === 0 ? 1 : unmatchedCount / res.lines.length;
      if (failureRate > 0.1) {
        enriched = { ...res, needsVisionRetry: true };
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      return enriched;
    }
    const { tokenUsage: _omitUsage, ...rest } = enriched;
    void _omitUsage;
    return {
      ...rest,
      model: enriched.provider === 'local-fallback' ? 'local' : 'ai',
      directFullCatalog: false,
    };
  }

  private resolveWarehouseSuggestion(params: {
    direction?: 'STOCK_IN' | 'STOCK_OUT';
    targetLocations: ScopedCatalogContext['targetLocations'];
    stockByLocation: LocationStockAvailability[];
    requiredBaseQty: number;
    warnings: string[];
    hasSelectedProduct: boolean;
  }): string | null {
    const {
      direction,
      targetLocations,
      stockByLocation,
      requiredBaseQty,
      warnings,
      hasSelectedProduct,
    } = params;

    if (targetLocations.length === 1) {
      const single = targetLocations[0];
      if (direction === 'STOCK_OUT' && hasSelectedProduct) {
        const avail = stockByLocation.find((s) => s.locationId === single.id)?.availableQty ?? 0;
        if (avail < requiredBaseQty) {
          warnings.push(
            `Available stock at ${single.name} is ${avail} (requested ${requiredBaseQty} base units).`,
          );
        }
      }
      return single.id;
    }

    if (targetLocations.length > 1 && direction === 'STOCK_OUT' && hasSelectedProduct) {
      const sufficient = stockByLocation
        .filter((s) => s.availableQty >= requiredBaseQty)
        .sort((a, b) => b.availableQty - a.availableQty);
      const anyStocked = stockByLocation
        .filter((s) => s.availableQty > 0)
        .sort((a, b) => b.availableQty - a.availableQty);
      const summary = anyStocked.map((s) => `${s.locationName}: ${s.availableQty}`).join(', ');

      if (sufficient.length > 0) {
        return sufficient[0].locationId;
      }
      if (anyStocked.length > 0) {
        warnings.push(
          `Partial stock (${summary}) for ${requiredBaseQty} base units — adjust qty or use + Split.`,
        );
        return anyStocked[0].locationId;
      }
      warnings.push('No available stock found in any of the selected warehouses.');
      return null;
    }

    if (targetLocations.length > 1 && direction !== 'STOCK_OUT' && hasSelectedProduct) {
      const stocked = stockByLocation
        .filter((s) => s.availableQty > 0)
        .sort((a, b) => b.availableQty - a.availableQty);
      if (stocked.length > 0) {
        return stocked[0].locationId;
      }
      const recorded = stockByLocation.find((s) => s.hasBalanceRecord);
      if (recorded) {
        return recorded.locationId;
      }
      return targetLocations[0]?.id ?? null;
    }

    return null;
  }

  async scanBill(dto: ScanBillRequestDto, user: AuthenticatedUser): Promise<ScanBillResponseDto> {
    const hasFiles = Array.isArray(dto.files) && dto.files.length > 0;
    const hasImages = Array.isArray(dto.images) && dto.images.length > 0;
    const hasText = typeof dto.extractedText === 'string' && dto.extractedText.trim().length > 0;
    const hasTokens = Array.isArray(dto.tokens) && dto.tokens.length > 0;
    const hasStructured = Array.isArray(dto.structuredItems) && dto.structuredItems.length > 0;

    if (!hasFiles && !hasImages && !hasText && !hasTokens && !hasStructured) {
      throw new BadRequestException(
        'Upload a bill image, PDF, CSV, or Excel file with extractable content',
      );
    }

    const [config, scopedContext] = await Promise.all([
      this.aiSettingsService.getRuntimeConfig(),
      this.catalogMatcher.getScopedCatalogContext({
        user,
        direction: dto.direction,
        locationId: dto.locationId,
        locationIds: dto.locationIds,
      }),
    ]);

    if (scopedContext.scopedProjectId) {
      const projectAiEnabled = await this.aiSettingsService.isProjectAiEnabled(
        scopedContext.scopedProjectId,
      );
      if (!projectAiEnabled) {
        throw new ForbiddenException(
          'AI scanning is disabled for this project by Super Admin',
        );
      }
    }

    const hasPdfFile =
      hasFiles && dto.files!.some((f) => f.mimeType === 'application/pdf');
    const canHandlePdfNatively = config.providerOrder.some(
      (p) => p === 'gemini' || p === 'openai',
    );

    const useTextOnlyOcr = Boolean(
      config.enabled && config.textOnlyOcrMode && !dto.allowVisionFallback,
    );
    const shouldCheckVisionRetry = Boolean(
      useTextOnlyOcr && !hasStructured && config.providerOrder.length > 0,
    );

    // Text-Only OCR Mode: extract text locally in browser first, never upload images/PDFs to AI
    if (useTextOnlyOcr && !hasStructured && !hasText && !hasTokens) {
      if (hasPdfFile && !hasImages) {
        return {
          provider: 'local-fallback',
          model: 'client-pdf-text-required',
          rerankApplied: false,
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: true,
          invoiceReference: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }
      if (hasImages || hasFiles) {
        return {
          provider: 'local-fallback',
          model: 'client-ocr-text-only-required',
          rerankApplied: false,
          directFullCatalog: false,
          needsClientOcr: true,
          needsRenderedPdfImages: false,
          invoiceReference: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }
    }

    // If only OpenRouter or local fallback is available and raw PDF bytes were sent
    // without rendered page images or text, ask client to render pages/extract text first.
    if (
      hasPdfFile &&
      !canHandlePdfNatively &&
      !hasImages &&
      !hasText &&
      !hasTokens &&
      !hasStructured
    ) {
      return {
        provider: 'local-fallback',
        model: 'client-pdf-render-required',
        rerankApplied: false,
        directFullCatalog: false,
        needsClientOcr: false,
        needsRenderedPdfImages: true,
        invoiceReference: null,
        totalLinesParsed: 0,
        lines: [],
      };
    }

    const effectiveText =
      hasText
        ? dto.extractedText
        : hasTokens
          ? dto.tokens!.map((t) => t.text).join(' ').trim()
          : undefined;

    const aiCatalog =
      scopedContext.aiEligibleProducts.length > 0
        ? scopedContext.aiEligibleProducts
        : scopedContext.allProducts;

    // 1-Shot Direct Extraction + Full-Catalog Selection (ideal for <= 450 authorized products)
    if (
      config.enabled &&
      config.providerOrder.length > 0 &&
      aiCatalog.length > 0 &&
      aiCatalog.length <= DIRECT_FULL_CATALOG_MAX_PRODUCTS
    ) {
      const directResult = await this.openRouterExtractor.extractAndMatchDirect({
        files: useTextOnlyOcr ? undefined : dto.files,
        images: useTextOnlyOcr ? undefined : dto.images,
        extractedText: effectiveText,
        structuredItems: dto.structuredItems,
        catalogProducts: aiCatalog,
        direction: dto.direction,
        config,
      });

      if (directResult && directResult.items.length > 0) {
        const itemsWithTop5 = await this.catalogMatcher.findTopCandidatesForItems({
          items: directResult.items,
          user,
          direction: dto.direction,
          locationId: dto.locationId,
          locationIds: dto.locationIds,
          topK: 5,
          preloadedContext: scopedContext,
        });

        const lines: ScannedBillLineDto[] = directResult.items.map((item, idx) => {
          const top5 = itemsWithTop5[idx]?.topCandidates ?? [];
          const warnings: string[] = [];

          const chosenScoped =
            item.selectedProductIndex !== null
              ? aiCatalog[item.selectedProductIndex]
              : undefined;

          let chosenUnit =
            chosenScoped && item.selectedUnitIndex !== null
              ? chosenScoped.units[item.selectedUnitIndex] ?? null
              : null;

          if (chosenScoped && !chosenUnit) {
            const unitMatch = this.catalogMatcher.matchUnitForProduct(
              item.unit,
              chosenScoped.units,
            );
            chosenUnit =
              chosenScoped.units.find((u) => u.unitId === unitMatch.unitId) ||
              chosenScoped.units[0] ||
              null;
          }

          let candidatesForUi = top5;
          if (
            chosenScoped &&
            !top5.some((c) => c.productId === chosenScoped.productId)
          ) {
            const aiCand: CatalogCandidate = {
              productId: chosenScoped.productId,
              productName: chosenScoped.productName,
              brand: chosenScoped.brand,
              categoryId: chosenScoped.categoryId,
              subcategoryId: chosenScoped.subcategoryId,
              categoryLabel: chosenScoped.categoryLabel,
              score: item.confidence,
              matchType: item.confidence >= 0.98 ? 'EXACT' : 'NEAREST',
              matchedUnitId: chosenUnit?.unitId ?? null,
              matchedUnitName: chosenUnit?.unitName ?? null,
              units: chosenScoped.units,
              ...(typeof chosenScoped.availableQty === 'number'
                ? { availableQty: chosenScoped.availableQty }
                : {}),
              ...(chosenScoped.stockByLocation
                ? { stockByLocation: chosenScoped.stockByLocation }
                : {}),
            };
            candidatesForUi = [aiCand, ...top5.slice(0, 4)];
          }

          const matchType: ScannedBillLineDto['matchType'] = chosenScoped
            ? item.confidence >= 0.98
              ? 'EXACT'
              : 'AI_SELECTED'
            : 'UNMATCHED';

          const stockByLocation = chosenScoped?.stockByLocation ?? [];
          const requiredBaseQty =
            item.quantity * (chosenUnit?.conversionToBase ?? 1);

          if (!chosenScoped) {
            warnings.push(
              'No confident catalog match found — please select a product manually.',
            );
          } else if (item.confidence < 0.75) {
            warnings.push(
              `Moderate match confidence (${Math.round(item.confidence * 100)}%) — please verify.`,
            );
          }

          const suggestedLocationId = this.resolveWarehouseSuggestion({
            direction: dto.direction,
            targetLocations: scopedContext.targetLocations,
            stockByLocation,
            requiredBaseQty,
            warnings,
            hasSelectedProduct: Boolean(chosenScoped),
          });

          return {
            lineIndex: item.lineIndex,
            rawName: item.rawName,
            categoryHint: item.categoryHint,
            extractedQuantity: item.quantity,
            extractedUnit: item.unit,
            selectedProductId: chosenScoped?.productId ?? null,
            selectedProductName: chosenScoped?.productName ?? null,
            selectedCategoryId: chosenScoped?.categoryId ?? null,
            selectedSubcategoryId: chosenScoped?.subcategoryId ?? null,
            selectedCategoryLabel: chosenScoped?.categoryLabel ?? null,
            selectedUnitId: chosenUnit?.unitId ?? null,
            selectedUnitName: chosenUnit?.unitName ?? null,
            suggestedLocationId,
            stockByLocation,
            confidence: chosenScoped ? item.confidence : 0,
            matchType,
            selectionReason: item.selectionReason,
            warnings,
            topCandidates: candidatesForUi,
          };
        });

        return this.formatResponseForEnv(
          {
            provider: directResult.provider,
            model: directResult.modelUsed,
            rerankApplied: true,
            directFullCatalog: true,
            needsClientOcr: false,
            needsRenderedPdfImages: false,
            invoiceReference: directResult.invoiceReference,
            totalLinesParsed: lines.length,
            ...(directResult.tokenUsage ? { tokenUsage: directResult.tokenUsage } : {}),
            lines,
          },
          { checkVisionRetry: shouldCheckVisionRetry },
        );
      }
    }

    // Fallback Path (for > 450 products, AI disabled, or AI failure)
    let provider: ActiveAiProvider | 'local-fallback' = 'local-fallback';
    let model = 'local-coordinate-parser';
    let parsed: ParsedBillResult | null = null;

    if (hasStructured) {
      model = 'csv-excel-parser';
      parsed = {
        invoiceReference: null,
        items: dto.structuredItems!
          .map((item, idx) => ({
            lineIndex: idx,
            rawText: item.rawName,
            rawName: String(item.rawName || '').trim(),
            categoryHint: item.categoryHint ? String(item.categoryHint).trim() : null,
            quantity: Number(item.quantity),
            unit: item.unit ? String(item.unit).trim() : null,
          }))
          .filter(
            (item) =>
              item.rawName.length > 0 &&
              Number.isFinite(item.quantity) &&
              item.quantity > 0,
          ),
      };
    }

    let tokenUsage: AiTokenUsage | undefined;
    if (!parsed && config.enabled && config.providerOrder.length > 0) {
      const aiResult = await this.openRouterExtractor.extractBillItems({
        files: useTextOnlyOcr ? undefined : dto.files,
        images: useTextOnlyOcr ? undefined : dto.images,
        extractedText: effectiveText,
        config,
      });
      if (aiResult && aiResult.items.length > 0) {
        provider = aiResult.provider || 'openrouter';
        model = aiResult.modelUsed;
        tokenUsage = aiResult.tokenUsage;
        parsed = {
          invoiceReference: aiResult.invoiceReference,
          items: aiResult.items,
        };
      }
    }

    if (!parsed) {
      const hasImageMedia =
        hasImages ||
        (hasFiles && dto.files!.some((f) => f.mimeType.startsWith('image/')));

      if (!hasText && !hasTokens && hasPdfFile) {
        return {
          provider: 'local-fallback',
          model: 'client-pdf-render-required',
          rerankApplied: false,
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: true,
          invoiceReference: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }

      if (!hasText && !hasTokens && hasImageMedia) {
        return {
          provider: 'local-fallback',
          model: 'client-ocr-required',
          rerankApplied: false,
          directFullCatalog: false,
          needsClientOcr: true,
          needsRenderedPdfImages: false,
          invoiceReference: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }

      parsed = this.tableParser.parseFromTokensOrText({
        tokens: dto.tokens,
        rawText: dto.extractedText,
      });
    }

    if (!parsed || parsed.items.length === 0) {
      return this.formatResponseForEnv(
        {
          provider,
          model,
          rerankApplied: false,
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: false,
          invoiceReference: parsed?.invoiceReference || null,
          totalLinesParsed: 0,
          lines: [],
        },
        { checkVisionRetry: shouldCheckVisionRetry },
      );
    }

    // Retrieve Top-15 fuzzy candidates (widen from 5 when AI reranks large catalogs)
    const candidateLimit =
      config.enabled && config.providerOrder.length > 0 ? 15 : 5;
    const itemsWithCandidates = await this.catalogMatcher.findTopCandidatesForItems({
      items: parsed.items,
      user,
      direction: dto.direction,
      locationId: dto.locationId,
      locationIds: dto.locationIds,
      topK: candidateLimit,
      preloadedContext: scopedContext,
    });

    let rerankApplied = false;
    const rerankMap = new Map<
      number,
      {
        selectedProductId: string | null;
        selectedUnitId: string | null;
        quantity: number;
        confidence: number;
        reason: string;
      }
    >();

    if (config.enabled && config.providerOrder.length > 0) {
      const ambiguousItems = itemsWithCandidates.filter((item) => {
        const top1 = item.topCandidates[0];
        const top2 = item.topCandidates[1];
        if (!top1) return false;
        if (top1.score >= 0.90 && (!top2 || top1.score - top2.score >= 0.06)) return false;
        return true;
      });

      const rerankResult =
        ambiguousItems.length > 0
          ? await this.openRouterExtractor.rerankWithTopCandidates({
              itemsWithTop5: ambiguousItems,
              config,
            })
          : null;
      if (rerankResult) {
        rerankApplied = true;
        if (provider === 'local-fallback') {
          provider = rerankResult.provider || 'openrouter';
          model = rerankResult.modelUsed;
        }
        for (const sel of rerankResult.selections) {
          rerankMap.set(sel.lineIndex, sel);
        }
      }
    }

    const lines: ScannedBillLineDto[] = itemsWithCandidates.map((item) => {
      const aiSel = rerankMap.get(item.lineIndex);
      const top1 = item.topCandidates[0];
      const warnings: string[] = [];

      let chosenCandidate: CatalogCandidate | undefined;
      let chosenUnitId: string | null = null;
      let chosenQuantity = item.quantity;
      let confidence = 0;
      let matchType: ScannedBillLineDto['matchType'] = 'UNMATCHED';
      let selectionReason: string | null = null;

      if (aiSel) {
        chosenQuantity = aiSel.quantity;
        confidence = aiSel.confidence;
        selectionReason = aiSel.reason || null;
        if (aiSel.selectedProductId) {
          chosenCandidate = item.topCandidates.find(
            (c) => c.productId === aiSel.selectedProductId,
          );
          if (chosenCandidate) {
            chosenUnitId =
              aiSel.selectedUnitId ||
              chosenCandidate.matchedUnitId ||
              chosenCandidate.units[0]?.unitId ||
              null;
            matchType = confidence >= 0.98 ? 'EXACT' : 'AI_SELECTED';
          }
        }
      } else if (top1 && top1.score >= 0.45) {
        chosenCandidate = top1;
        chosenUnitId = top1.matchedUnitId || top1.units[0]?.unitId || null;
        confidence = top1.score;
        matchType = top1.matchType;
      }

      const chosenUnit =
        chosenCandidate?.units.find((u) => u.unitId === chosenUnitId) || null;
      const stockByLocation = chosenCandidate?.stockByLocation ?? [];
      const requiredBaseQty =
        chosenQuantity * (chosenUnit?.conversionToBase ?? 1);

      if (!chosenCandidate) {
        warnings.push(
          'No confident catalog match found — please select a product manually.',
        );
      } else if (confidence < 0.75) {
        warnings.push(
          `Moderate match confidence (${Math.round(confidence * 100)}%) — please verify.`,
        );
      }

      const suggestedLocationId = this.resolveWarehouseSuggestion({
        direction: dto.direction,
        targetLocations: scopedContext.targetLocations,
        stockByLocation,
        requiredBaseQty,
        warnings,
        hasSelectedProduct: Boolean(chosenCandidate),
      });

      return {
        lineIndex: item.lineIndex,
        rawName: item.rawName,
        categoryHint: item.categoryHint,
        extractedQuantity: chosenQuantity,
        extractedUnit: item.unit,
        selectedProductId: chosenCandidate?.productId ?? null,
        selectedProductName: chosenCandidate?.productName ?? null,
        selectedCategoryId: chosenCandidate?.categoryId ?? null,
        selectedSubcategoryId: chosenCandidate?.subcategoryId ?? null,
        selectedCategoryLabel: chosenCandidate?.categoryLabel ?? null,
        selectedUnitId: chosenUnit?.unitId ?? null,
        selectedUnitName: chosenUnit?.unitName ?? null,
        suggestedLocationId,
        stockByLocation,
        confidence,
        matchType,
        selectionReason,
        warnings,
        topCandidates: item.topCandidates.slice(0, 5),
      };
    });

    return this.formatResponseForEnv(
      {
        provider,
        model,
        rerankApplied,
        directFullCatalog: false,
        needsClientOcr: false,
        needsRenderedPdfImages: false,
        invoiceReference: parsed.invoiceReference,
        totalLinesParsed: lines.length,
        ...(tokenUsage ? { tokenUsage } : {}),
        lines,
      },
      { checkVisionRetry: shouldCheckVisionRetry },
    );
  }
}
