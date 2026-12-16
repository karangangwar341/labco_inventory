import {
  Injectable,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import {
  DepartmentStatus,
  LocationType,
  OrganizationStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import {
  AiSettingsService,
  type ActiveAiProvider,
} from '../requests/ai-settings.service';
import {
  BillTableParserService,
  type CoordinateToken,
  type ParsedBillResult,
} from '../requests/bill-table-parser.service';
import {
  CatalogMatcherService,
  type CatalogCandidate,
} from '../requests/catalog-matcher.service';
import {
  OpenRouterBillExtractorService,
  type AiTokenUsage,
  type DirectBillFileInput,
} from '../requests/openrouter-bill-extractor.service';

export interface ScanIndentStructuredItem {
  rawName: string;
  categoryHint?: string | null;
  quantity: number;
  requestedQuantity?: number;
  suppliedQuantity?: number;
  unit?: string | null;
  department?: string | null;
  indentNumber?: string | null;
  notes?: string | null;
}

export interface ScanIndentRequestDto {
  projectId?: string;
  files?: DirectBillFileInput[];
  images?: string[];
  extractedText?: string;
  tokens?: CoordinateToken[];
  structuredItems?: ScanIndentStructuredItem[];
  allowVisionFallback?: boolean;
}

export interface ScannedIndentLineDto {
  lineIndex: number;
  rawName: string;
  extractedUnit: string | null;
  requestedQuantity: number;
  suppliedQuantity: number;
  selectedDepartmentId: string | null;
  selectedDepartmentName: string | null;
  departmentNameRaw: string | null;
  selectedProductId: string | null;
  selectedProductName: string | null;
  selectedUnitId: string | null;
  selectedUnitName: string | null;
  availableBaseQty: number;
  availableInSelectedUnit: number;
  confidence: number;
  matchType: 'AI_SELECTED' | 'EXACT' | 'NEAREST' | 'UNMATCHED';
  notes: string | null;
  warnings: string[];
  topCandidates: CatalogCandidate[];
}

export interface ScanIndentResponseDto {
  provider: ActiveAiProvider | 'local-fallback';
  model: string;
  directFullCatalog: boolean;
  needsClientOcr: boolean;
  needsRenderedPdfImages: boolean;
  needsVisionRetry?: boolean;
  indentNumber: string | null;
  suggestedDepartmentId: string | null;
  suggestedDepartmentName: string | null;
  departmentNameRaw: string | null;
  totalLinesParsed: number;
  tokenUsage?: AiTokenUsage;
  lines: ScannedIndentLineDto[];
}

const DIRECT_FULL_CATALOG_MAX_PRODUCTS = 450;

@Injectable()
export class IndentScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiSettingsService: AiSettingsService,
    private readonly openRouterExtractor: OpenRouterBillExtractorService,
    private readonly tableParser: BillTableParserService,
    private readonly catalogMatcher: CatalogMatcherService,
  ) {}

  private formatResponseForEnv(
    res: ScanIndentResponseDto,
    options?: { checkVisionRetry?: boolean },
  ): ScanIndentResponseDto {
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

  private async resolveTargetProjectId(
    user: AuthenticatedUser,
    requestedProjectId?: string,
  ): Promise<string> {
    if (user.role === UserRole.STORE_ADMIN) {
      throw new ForbiddenException(
        'Store Admin is not authorized to scan department indent forms',
      );
    }
    if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (!dbUser?.projectId) {
        throw new ForbiddenException('Project Admin must belong to a project');
      }
      if (requestedProjectId && requestedProjectId !== dbUser.projectId) {
        throw new ForbiddenException(
          'Access denied to scan indent forms for another project',
        );
      }
      return dbUser.projectId;
    }

    if (requestedProjectId) {
      const proj = await this.prisma.project.findUnique({
        where: { id: requestedProjectId },
        select: { id: true },
      });
      if (!proj) {
        throw new BadRequestException('Selected project was not found');
      }
      return proj.id;
    }

    const firstActive = await this.prisma.project.findFirst({
      where: { status: OrganizationStatus.ACTIVE },
      select: { id: true },
      orderBy: { name: 'asc' },
    });
    if (!firstActive) {
      throw new BadRequestException('No active project found');
    }
    return firstActive.id;
  }

  private matchDepartmentByName(
    rawDept: string | null | undefined,
    departments: Array<{ id: string; name: string }>,
  ): { id: string; name: string } | null {
    if (!rawDept?.trim() || departments.length === 0) return null;
    const norm = rawDept.trim().toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) return null;

    const exact = departments.find(
      (d) =>
        d.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim() ===
        norm,
    );
    if (exact) return exact;

    const partial = departments.find((d) => {
      const dNorm = d.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      return dNorm.includes(norm) || (norm.includes(dNorm) && dNorm.length >= 3);
    });
    if (partial) return partial;

    let best: { id: string; name: string; score: number } | null = null;
    for (const d of departments) {
      const score = this.catalogMatcher.computeSimilarity(rawDept, null, d.name);
      if (score >= 0.55 && (!best || score > best.score)) {
        best = { ...d, score };
      }
    }
    return best ? { id: best.id, name: best.name } : null;
  }

  private extractIndentNumberFromText(text?: string): string | null {
    if (!text) return null;
    const match = text.match(
      /(?:indent|ind|requisition|req\.?|slip)\s*(?:form)?\s*(?:no\.?|number|num|#|:)?\s*[:#-]?\s*([A-Za-z0-9][A-Za-z0-9/_-]{1,28})/i,
    );
    if (match?.[1] && !/^(?:date|name|dept|department|item|qty|quantity)$/i.test(match[1])) {
      return match[1].trim();
    }
    return null;
  }

  private extractDepartmentFromText(
    text: string | undefined,
    departments: Array<{ id: string; name: string }>,
  ): { id: string; name: string } | null {
    if (!text || departments.length === 0) return null;
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 25);

    const deptLabelLine = lines.find((l) => /(?:department|dept|ward|section|to)\b/i.test(l));
    if (deptLabelLine) {
      const cleaned = deptLabelLine
        .replace(/^.*?(?:department|dept|ward|section|to)\s*[:\-]?\s*/i, '')
        .trim();
      const matched = this.matchDepartmentByName(cleaned, departments);
      if (matched) return matched;
    }

    for (const d of departments) {
      const escaped = d.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
        return d;
      }
    }
    return null;
  }

  async scanIndent(
    dto: ScanIndentRequestDto,
    user: AuthenticatedUser,
  ): Promise<ScanIndentResponseDto> {
    if (user.role !== UserRole.PROJECT_ADMIN && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only Project Admin or Super Admin can scan department indent forms',
      );
    }

    const hasFiles = Array.isArray(dto.files) && dto.files.length > 0;
    const hasImages = Array.isArray(dto.images) && dto.images.length > 0;
    const hasText = typeof dto.extractedText === 'string' && dto.extractedText.trim().length > 0;
    const hasTokens = Array.isArray(dto.tokens) && dto.tokens.length > 0;
    const hasStructured = Array.isArray(dto.structuredItems) && dto.structuredItems.length > 0;

    if (!hasFiles && !hasImages && !hasText && !hasTokens && !hasStructured) {
      throw new BadRequestException(
        'Upload a physical indent image, PDF, CSV, or Excel file',
      );
    }

    const projectId = await this.resolveTargetProjectId(user, dto.projectId);

    const projectAiEnabled = await this.aiSettingsService.isProjectAiEnabled(projectId);
    if (!projectAiEnabled) {
      throw new ForbiddenException(
        'AI scanning is disabled for this project by Super Admin',
      );
    }

    const [config, activeDepts, projectLocation] = await Promise.all([
      this.aiSettingsService.getRuntimeConfig(),
      this.prisma.department.findMany({
        where: { projectId, status: DepartmentStatus.ACTIVE },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.stockLocation?.findFirst
        ? this.prisma.stockLocation.findFirst({
            where: { projectId, locationType: LocationType.PROJECT },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    const scopedContext = await this.catalogMatcher.getScopedCatalogContext({
      user,
      direction: 'STOCK_OUT',
      locationId: projectLocation?.id,
    });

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

    if (useTextOnlyOcr && !hasStructured && !hasText && !hasTokens) {
      if (hasPdfFile && !hasImages) {
        return {
          provider: 'local-fallback',
          model: 'client-pdf-text-required',
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: true,
          indentNumber: null,
          suggestedDepartmentId: null,
          suggestedDepartmentName: null,
          departmentNameRaw: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }
      if (hasImages || hasFiles) {
        return {
          provider: 'local-fallback',
          model: 'client-ocr-text-only-required',
          directFullCatalog: false,
          needsClientOcr: true,
          needsRenderedPdfImages: false,
          indentNumber: null,
          suggestedDepartmentId: null,
          suggestedDepartmentName: null,
          departmentNameRaw: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }
    }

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
        directFullCatalog: false,
        needsClientOcr: false,
        needsRenderedPdfImages: true,
        indentNumber: null,
        suggestedDepartmentId: null,
        suggestedDepartmentName: null,
        departmentNameRaw: null,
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

    // Pass authorized project catalog (preferring allProducts <= 450 so unstocked requested items still match and warn cleanly)
    const aiCatalog =
      scopedContext.allProducts.length <= DIRECT_FULL_CATALOG_MAX_PRODUCTS
        ? scopedContext.allProducts
        : scopedContext.aiEligibleProducts;

    // 1-Shot Direct Indent Extraction & Matching
    if (
      config.enabled &&
      config.providerOrder.length > 0 &&
      aiCatalog.length > 0 &&
      aiCatalog.length <= DIRECT_FULL_CATALOG_MAX_PRODUCTS
    ) {
      const directResult = await this.openRouterExtractor.extractAndMatchDepartmentIndent({
        files: useTextOnlyOcr ? undefined : dto.files,
        images: useTextOnlyOcr ? undefined : dto.images,
        extractedText: effectiveText,
        structuredItems: dto.structuredItems,
        departments: activeDepts,
        catalogProducts: aiCatalog,
        config,
      });

      if (directResult && directResult.items.length > 0) {
        const itemsWithTop5 = await this.catalogMatcher.findTopCandidatesForItems({
          items: directResult.items.map((i) => ({
            lineIndex: i.lineIndex,
            rawText: i.rawText,
            rawName: i.rawName,
            categoryHint: null,
            quantity: i.suppliedQuantity || i.requestedQuantity,
            unit: i.unit,
          })),
          user,
          direction: 'STOCK_OUT',
          locationId: projectLocation?.id,
          topK: 5,
          preloadedContext: scopedContext,
        });

        const headerDept =
          (directResult.departmentIndex !== null
            ? activeDepts[directResult.departmentIndex]
            : null) ||
          this.matchDepartmentByName(directResult.departmentNameRaw, activeDepts);

        const lines: ScannedIndentLineDto[] = directResult.items.map((item, idx) => {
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
            };
            candidatesForUi = [aiCand, ...top5.slice(0, 4)];
          }

          const rowDept =
            (item.departmentIndex !== null ? activeDepts[item.departmentIndex] : null) ||
            this.matchDepartmentByName(item.departmentNameRaw, activeDepts) ||
            headerDept;

          const availableBaseQty = chosenScoped?.availableQty ?? 0;
          const conv = chosenUnit?.conversionToBase ?? 1;
          const availableInSelectedUnit = conv > 0 ? availableBaseQty / conv : availableBaseQty;

          if (!chosenScoped) {
            warnings.push('Item not matched in store — choose manually below.');
          } else if (availableBaseQty <= 0) {
            warnings.push('No stock currently available in this store.');
          } else if (item.suppliedQuantity > availableInSelectedUnit) {
            warnings.push(
              `Supplied qty (${item.suppliedQuantity}) exceeds available stock (${availableInSelectedUnit}).`,
            );
          }

          if (!rowDept && item.departmentNameRaw) {
            warnings.push(
              `Department "${item.departmentNameRaw}" not found — pick an active department.`,
            );
          }

          const matchType: ScannedIndentLineDto['matchType'] = chosenScoped
            ? item.confidence >= 0.98
              ? 'EXACT'
              : 'AI_SELECTED'
            : 'UNMATCHED';

          return {
            lineIndex: item.lineIndex,
            rawName: item.rawName,
            extractedUnit: item.unit,
            requestedQuantity: item.requestedQuantity,
            suppliedQuantity: item.suppliedQuantity,
            selectedDepartmentId: rowDept?.id ?? null,
            selectedDepartmentName: rowDept?.name ?? null,
            departmentNameRaw: item.departmentNameRaw,
            selectedProductId: chosenScoped?.productId ?? null,
            selectedProductName: chosenScoped?.productName ?? null,
            selectedUnitId: chosenUnit?.unitId ?? null,
            selectedUnitName: chosenUnit?.unitName ?? null,
            availableBaseQty,
            availableInSelectedUnit,
            confidence: chosenScoped ? item.confidence : 0,
            matchType,
            notes: item.notes,
            warnings,
            topCandidates: candidatesForUi,
          };
        });

        return this.formatResponseForEnv(
          {
            provider: directResult.provider,
            model: directResult.modelUsed,
            directFullCatalog: true,
            needsClientOcr: false,
            needsRenderedPdfImages: false,
            indentNumber: directResult.indentNumber,
            suggestedDepartmentId: headerDept?.id ?? lines.find((l) => l.selectedDepartmentId)?.selectedDepartmentId ?? null,
            suggestedDepartmentName: headerDept?.name ?? lines.find((l) => l.selectedDepartmentName)?.selectedDepartmentName ?? null,
            departmentNameRaw: directResult.departmentNameRaw,
            totalLinesParsed: lines.length,
            ...(directResult.tokenUsage ? { tokenUsage: directResult.tokenUsage } : {}),
            lines,
          },
          { checkVisionRetry: shouldCheckVisionRetry },
        );
      }
    }

    // Fallback Path (CSV/Excel structured, >450 catalog products, AI disabled, or AI failure)
    let provider: ActiveAiProvider | 'local-fallback' = 'local-fallback';
    let model = 'local-coordinate-parser';
    let parsed: ParsedBillResult | null = null;

    if (hasStructured) {
      model = 'csv-excel-parser';
      parsed = {
        invoiceReference:
          dto.structuredItems!.find((s) => s.indentNumber)?.indentNumber || null,
        items: dto.structuredItems!
          .map((item, idx) => ({
            lineIndex: idx,
            rawText: item.rawName,
            rawName: String(item.rawName || '').trim(),
            categoryHint: item.categoryHint ? String(item.categoryHint).trim() : null,
            quantity: Number(item.suppliedQuantity ?? item.quantity ?? item.requestedQuantity),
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
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: true,
          indentNumber: null,
          suggestedDepartmentId: null,
          suggestedDepartmentName: null,
          departmentNameRaw: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }

      if (!hasText && !hasTokens && hasImageMedia) {
        return {
          provider: 'local-fallback',
          model: 'client-ocr-required',
          directFullCatalog: false,
          needsClientOcr: true,
          needsRenderedPdfImages: false,
          indentNumber: null,
          suggestedDepartmentId: null,
          suggestedDepartmentName: null,
          departmentNameRaw: null,
          totalLinesParsed: 0,
          lines: [],
        };
      }

      parsed = this.tableParser.parseFromTokensOrText({
        tokens: dto.tokens,
        rawText: dto.extractedText,
      });
    }

    const fallbackIndentNumber =
      parsed?.invoiceReference || this.extractIndentNumberFromText(effectiveText);
    const headerDept = this.extractDepartmentFromText(effectiveText, activeDepts);

    if (!parsed || parsed.items.length === 0) {
      return this.formatResponseForEnv(
        {
          provider,
          model,
          directFullCatalog: false,
          needsClientOcr: false,
          needsRenderedPdfImages: false,
          indentNumber: fallbackIndentNumber,
          suggestedDepartmentId: headerDept?.id ?? null,
          suggestedDepartmentName: headerDept?.name ?? null,
          departmentNameRaw: null,
          totalLinesParsed: 0,
          lines: [],
        },
        { checkVisionRetry: shouldCheckVisionRetry },
      );
    }

    const itemsWithCandidates = await this.catalogMatcher.findTopCandidatesForItems({
      items: parsed.items,
      user,
      direction: 'STOCK_OUT',
      locationId: projectLocation?.id,
      topK: 5,
      preloadedContext: scopedContext,
    });

    const lines: ScannedIndentLineDto[] = itemsWithCandidates.map((item, idx) => {
      const top1 = item.topCandidates[0];
      const struct = hasStructured ? dto.structuredItems![idx] : undefined;
      const warnings: string[] = [];

      const chosenCandidate = top1 && top1.score >= 0.45 ? top1 : undefined;
      const chosenUnitId =
        chosenCandidate?.matchedUnitId || chosenCandidate?.units[0]?.unitId || null;
      const chosenUnit =
        chosenCandidate?.units.find((u) => u.unitId === chosenUnitId) || null;

      const reqQty = Number(struct?.requestedQuantity ?? item.quantity);
      const supQty = Number(struct?.suppliedQuantity ?? item.quantity);
      const rowDept =
        this.matchDepartmentByName(struct?.department, activeDepts) || headerDept;

      const availableBaseQty = chosenCandidate?.availableQty ?? 0;
      const conv = chosenUnit?.conversionToBase ?? 1;
      const availableInSelectedUnit = conv > 0 ? availableBaseQty / conv : availableBaseQty;

      if (!chosenCandidate) {
        warnings.push('Item not matched in store — choose manually below.');
      } else if (availableBaseQty <= 0) {
        warnings.push('No stock currently available in this store.');
      } else if (supQty > availableInSelectedUnit) {
        warnings.push(
          `Supplied qty (${supQty}) exceeds available stock (${availableInSelectedUnit}).`,
        );
      }

      return {
        lineIndex: item.lineIndex,
        rawName: item.rawName,
        extractedUnit: item.unit,
        requestedQuantity: Number.isFinite(reqQty) && reqQty > 0 ? reqQty : supQty,
        suppliedQuantity: Number.isFinite(supQty) && supQty >= 0 ? supQty : item.quantity,
        selectedDepartmentId: rowDept?.id ?? null,
        selectedDepartmentName: rowDept?.name ?? null,
        departmentNameRaw: struct?.department || null,
        selectedProductId: chosenCandidate?.productId ?? null,
        selectedProductName: chosenCandidate?.productName ?? null,
        selectedUnitId: chosenUnit?.unitId ?? null,
        selectedUnitName: chosenUnit?.unitName ?? null,
        availableBaseQty,
        availableInSelectedUnit,
        confidence: chosenCandidate ? chosenCandidate.score : 0,
        matchType: chosenCandidate ? chosenCandidate.matchType : 'UNMATCHED',
        notes: struct?.notes || null,
        warnings,
        topCandidates: item.topCandidates.slice(0, 5),
      };
    });

    return this.formatResponseForEnv(
      {
        provider,
        model,
        directFullCatalog: false,
        needsClientOcr: false,
        needsRenderedPdfImages: false,
        indentNumber: fallbackIndentNumber,
        suggestedDepartmentId:
          headerDept?.id ?? lines.find((l) => l.selectedDepartmentId)?.selectedDepartmentId ?? null,
        suggestedDepartmentName:
          headerDept?.name ?? lines.find((l) => l.selectedDepartmentName)?.selectedDepartmentName ?? null,
        departmentNameRaw: null,
        totalLinesParsed: lines.length,
        lines,
      },
      { checkVisionRetry: shouldCheckVisionRetry },
    );
  }
}
