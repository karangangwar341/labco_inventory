import { Injectable, BadRequestException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { AiSettingsService } from './ai-settings.service';
import { BillTableParserService, type CoordinateToken, type ParsedBillResult } from './bill-table-parser.service';
import { CatalogMatcherService, type CatalogCandidate } from './catalog-matcher.service';
import { OpenRouterBillExtractorService } from './openrouter-bill-extractor.service';

export interface ScanBillRequestDto {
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
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  selectionReason: string | null;
  warnings: string[];
  topCandidates: CatalogCandidate[];
}

export interface ScanBillResponseDto {
  provider: 'openrouter' | 'local-fallback';
  model: string;
  rerankApplied: boolean;
  needsClientOcr: boolean;
  invoiceReference: string | null;
  totalLinesParsed: number;
  lines: ScannedBillLineDto[];
}

@Injectable()
export class BillScanService {
  constructor(
    private readonly aiSettingsService: AiSettingsService,
    private readonly openRouterExtractor: OpenRouterBillExtractorService,
    private readonly tableParser: BillTableParserService,
    private readonly catalogMatcher: CatalogMatcherService,
  ) {}

  async scanBill(dto: ScanBillRequestDto, user: AuthenticatedUser): Promise<ScanBillResponseDto> {
    const hasImages = Array.isArray(dto.images) && dto.images.length > 0;
    const hasText = typeof dto.extractedText === 'string' && dto.extractedText.trim().length > 0;
    const hasTokens = Array.isArray(dto.tokens) && dto.tokens.length > 0;
    const hasStructured = Array.isArray(dto.structuredItems) && dto.structuredItems.length > 0;

    if (!hasImages && !hasText && !hasTokens && !hasStructured) {
      throw new BadRequestException('Upload a bill image, PDF, CSV, or Excel file with extractable content');
    }

    const config = await this.aiSettingsService.getRuntimeConfig();
    let provider: 'openrouter' | 'local-fallback' = 'local-fallback';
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
          .filter((item) => item.rawName.length > 0 && Number.isFinite(item.quantity) && item.quantity > 0),
      };
    }

    // Pass 1: Try OpenRouter Vision / Text extraction if enabled and configured
    if (!parsed && config.enabled && config.apiKey) {
      const aiResult = await this.openRouterExtractor.extractBillItems({
        images: dto.images,
        extractedText: dto.extractedText,
        config,
      });
      if (aiResult && aiResult.items.length > 0) {
        provider = 'openrouter';
        model = aiResult.modelUsed;
        parsed = {
          invoiceReference: aiResult.invoiceReference,
          items: aiResult.items,
        };
      }
    }

    // Fallback Pass 1: Local coordinate table parser / text parser
    if (!parsed) {
      if (!hasText && !hasTokens && hasImages) {
        // Tell client to run browser Tesseract.js OCR and re-submit tokens/text
        return {
          provider: 'local-fallback',
          model: 'client-ocr-required',
          rerankApplied: false,
          needsClientOcr: true,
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
      return {
        provider,
        model,
        rerankApplied: false,
        needsClientOcr: false,
        invoiceReference: parsed?.invoiceReference || null,
        totalLinesParsed: 0,
        lines: [],
      };
    }

    // Stage 2: Retrieve Top-5 fuzzy catalog candidates for every extracted item
    const itemsWithTop5 = await this.catalogMatcher.findTopCandidatesForItems({
      items: parsed.items,
      user,
      direction: dto.direction,
      locationId: dto.locationId,
      topK: 5,
    });

    // Stage 3: OpenRouter Pass 2 selection / reranking among the Top-5 candidates
    let rerankApplied = false;
    const rerankMap = new Map<
      number,
      { selectedProductId: string | null; selectedUnitId: string | null; quantity: number; confidence: number; reason: string }
    >();

    if (config.enabled && config.apiKey) {
      // Only send items to Pass 2 AI reranking if they aren't already a >=0.90 match with a clear margin
      const ambiguousItems = itemsWithTop5.filter((item) => {
        const top1 = item.topCandidates[0];
        const top2 = item.topCandidates[1];
        if (!top1) return false;
        if (top1.score >= 0.90 && (!top2 || top1.score - top2.score >= 0.06)) return false;
        return true;
      });

      const rerankResult = ambiguousItems.length > 0
        ? await this.openRouterExtractor.rerankWithTopCandidates({
            itemsWithTop5: ambiguousItems,
            config,
          })
        : null;
      if (rerankResult) {
        rerankApplied = true;
        if (provider === 'local-fallback') {
          provider = 'openrouter';
          model = rerankResult.modelUsed;
        }
        for (const sel of rerankResult.selections) {
          rerankMap.set(sel.lineIndex, sel);
        }
      }
    }

    const lines: ScannedBillLineDto[] = itemsWithTop5.map((item) => {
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
          chosenCandidate = item.topCandidates.find((c) => c.productId === aiSel.selectedProductId);
          if (chosenCandidate) {
            chosenUnitId = aiSel.selectedUnitId || chosenCandidate.matchedUnitId || chosenCandidate.units[0]?.unitId || null;
            matchType = confidence >= 0.98 ? 'EXACT' : 'AI_SELECTED';
          }
        }
      } else if (top1 && top1.score >= 0.45) {
        chosenCandidate = top1;
        chosenUnitId = top1.matchedUnitId || top1.units[0]?.unitId || null;
        confidence = top1.score;
        matchType = top1.matchType;
      }

      if (!chosenCandidate) {
        warnings.push('No confident catalog match found — please select a product manually.');
      } else {
        if (confidence < 0.75) {
          warnings.push(`Moderate match confidence (${Math.round(confidence * 100)}%) — please verify.`);
        }
        if (
          dto.direction === 'STOCK_OUT' &&
          dto.locationId &&
          typeof chosenCandidate.availableQty === 'number' &&
          chosenCandidate.availableQty < chosenQuantity
        ) {
          warnings.push(
            `Available stock at selected location is ${chosenCandidate.availableQty} (requested ${chosenQuantity}).`,
          );
        }
      }

      const chosenUnit = chosenCandidate?.units.find((u) => u.unitId === chosenUnitId) || null;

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
        confidence,
        matchType,
        selectionReason,
        warnings,
        topCandidates: item.topCandidates,
      };
    });

    return {
      provider,
      model,
      rerankApplied,
      needsClientOcr: false,
      invoiceReference: parsed.invoiceReference,
      totalLinesParsed: lines.length,
      lines,
    };
  }
}
