import { Injectable, ForbiddenException } from '@nestjs/common';
import { CatalogScope, ProductStatus, UserRole, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import type { ParsedBillItem } from './bill-table-parser.service';

export interface CatalogCandidateUnit {
  unitId: string;
  unitName: string;
  isBaseUnit: boolean;
  conversionToBase: number;
}

export interface CatalogCandidate {
  productId: string;
  productName: string;
  brand: string | null;
  categoryId: string;
  subcategoryId: string | null;
  categoryLabel: string;
  score: number; // 0.0 to 1.0
  matchType: 'EXACT' | 'NEAREST';
  matchedUnitId: string | null;
  matchedUnitName: string | null;
  units: CatalogCandidateUnit[];
  availableQty?: number;
}

export interface ItemWithTopCandidates {
  lineIndex: number;
  rawText: string;
  rawName: string;
  categoryHint: string | null;
  quantity: number;
  unit: string | null;
  topCandidates: CatalogCandidate[];
}

const UNIT_ALIASES: Record<string, string[]> = {
  pcs: ['pc', 'pcs', 'piece', 'pieces', 'nos', 'no', 'ea', 'each', 'unit', 'units'],
  kg: ['kg', 'kgs', 'kilo', 'kilogram', 'kilograms'],
  g: ['g', 'gm', 'gms', 'gram', 'grams'],
  l: ['l', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  box: ['box', 'boxes', 'bx'],
  pack: ['pack', 'packs', 'pkt', 'pkts', 'packet', 'packets'],
  bottle: ['bottle', 'bottles', 'btl', 'btls'],
  vial: ['vial', 'vials'],
  bag: ['bag', 'bags'],
  roll: ['roll', 'rolls'],
  set: ['set', 'sets'],
  kit: ['kit', 'kits'],
  tube: ['tube', 'tubes'],
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/(\d+)\s*[x×*]\s*(\d+)/g, '$1x$2')
    .replace(/\bguaze\b/g, 'gauze')
    .replace(/\bx[\s-]*ray\b/g, 'xray')
    .replace(/\bt[\s-]*(\d+)\b/g, 't$1')
    .replace(/(\d+)\s*(?:p|ply)\b/g, '$1 ply')
    .replace(/(\d+)\s*(?:gms?|grams?|g)\b/g, '$1 gm')
    .replace(/(\d+)\s*(cm|mm|ml|ltrs?|kg)\b/g, '$1 $2')
    .replace(/\(\s*(\d+)\s*s\s*\)/g, 'pouch of $1')
    .replace(/\b(?:pkt|pack)\s+(?:of\s+)?(\d+)\b/g, 'pouch of $1')
    .replace(/\bpouch\s+(\d+)\b/g, 'pouch of $1')
    .replace(/\babd\b/g, 'abdominal')
    .replace(/\bspng\b/g, 'sponge')
    .replace(/\bdoc\b/g, 'documentation')
    .replace(/[^a-z0-9\s%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(' ')
    .filter((t) => t.length > 0);
}

function bigrams(value: string): Set<string> {
  const s = normalizeText(value).replace(/\s+/g, '');
  const set = new Set<string>();
  if (s.length < 2) {
    if (s.length === 1) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2));
  }
  return set;
}

function diceSimilarity(a: string, b: string): number {
  const bgA = bigrams(a);
  const bgB = bigrams(b);
  if (bgA.size === 0 && bgB.size === 0) return 1;
  if (bgA.size === 0 || bgB.size === 0) return 0;
  let intersection = 0;
  for (const g of bgA) {
    if (bgB.has(g)) intersection++;
  }
  return (2 * intersection) / (bgA.size + bgB.size);
}

function jaccardTokenSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

function levenshteinSimilarity(a: string, b: string): number {
  const s1 = normalizeText(a);
  const s2 = normalizeText(b);
  if (s1 === s2) return 1;
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) return 0;

  const dp: number[] = Array.from({ length: len2 + 1 }, (_, i) => i);
  for (let i = 1; i <= len1; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= len2; j++) {
      const temp = dp[j];
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  const dist = dp[len2];
  return 1 - dist / Math.max(len1, len2);
}

@Injectable()
export class CatalogMatcherService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeUnitAlias(unitName: string | null | undefined): string {
    const norm = (unitName || '').trim().toLowerCase();
    if (!norm) return '';
    for (const [canonical, aliases] of Object.entries(UNIT_ALIASES)) {
      if (aliases.includes(norm)) return canonical;
    }
    return norm;
  }

  matchUnitForProduct(
    extractedUnit: string | null | undefined,
    units: CatalogCandidateUnit[],
  ): { unitId: string | null; unitName: string | null } {
    if (!units.length) return { unitId: null, unitName: null };
    const baseUnit = units.find((u) => u.isBaseUnit) || units[0];
    if (!extractedUnit?.trim()) {
      return { unitId: baseUnit.unitId, unitName: baseUnit.unitName };
    }

    const targetNorm = extractedUnit.trim().toLowerCase();
    const exact = units.find((u) => u.unitName.trim().toLowerCase() === targetNorm);
    if (exact) return { unitId: exact.unitId, unitName: exact.unitName };

    const targetAlias = this.normalizeUnitAlias(extractedUnit);
    const aliasMatch = units.find(
      (u) => this.normalizeUnitAlias(u.unitName) === targetAlias,
    );
    if (aliasMatch) return { unitId: aliasMatch.unitId, unitName: aliasMatch.unitName };

    return { unitId: baseUnit.unitId, unitName: baseUnit.unitName };
  }

  async findTopCandidatesForItems(params: {
    items: ParsedBillItem[];
    user: AuthenticatedUser;
    direction?: 'STOCK_IN' | 'STOCK_OUT';
    locationId?: string;
    topK?: number;
  }): Promise<ItemWithTopCandidates[]> {
    const topK = params.topK ?? 5;
    const { user, items, direction, locationId } = params;

    let whereClause: Prisma.ProductWhereInput = { status: ProductStatus.APPROVED };

    if (user.role === UserRole.STORE_ADMIN) {
      whereClause = {
        status: ProductStatus.APPROVED,
        ownerScope: CatalogScope.COMPANY,
      };
    } else if (user.role === UserRole.PROJECT_ADMIN) {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { projectId: true },
      });
      if (!dbUser?.projectId) {
        throw new ForbiddenException('Project Admin must belong to a project');
      }
      whereClause = {
        status: ProductStatus.APPROVED,
        OR: [
          { ownerScope: CatalogScope.COMPANY },
          { ownerScope: CatalogScope.PROJECT, projectId: dbUser.projectId },
        ],
      };
    }

    const products = await this.prisma.product.findMany({
      where: whereClause,
      include: {
        category: { include: { parent: true } },
        units: { where: { status: 'ACTIVE' } },
      },
    });

    // Load available stock at locationId if STOCK_OUT
    const availableByProductId = new Map<string, number>();
    if (direction === 'STOCK_OUT' && locationId && this.prisma.inventoryBalance) {
      const balances = await this.prisma.inventoryBalance.findMany({
        where: { locationId },
        select: { productId: true, usableQty: true, reservedQty: true },
      });
      for (const b of balances) {
        const available = Math.max(0, Number(b.usableQty) - Number(b.reservedQty));
        availableByProductId.set(b.productId, available);
      }
    }

    return items.map((item) => {
      const scored = products
        .map((product) => {
          const score = this.computeSimilarity(
            item.rawName,
            item.categoryHint,
            product.name,
            product.brand,
            product.category?.name,
            product.category?.parent?.name,
          );
          const units: CatalogCandidateUnit[] = product.units.map((u) => ({
            unitId: u.id,
            unitName: u.unitName,
            isBaseUnit: u.isBaseUnit,
            conversionToBase: Number(u.conversionToBase),
          }));
          const unitMatch = this.matchUnitForProduct(item.unit, units);
          const parentCat = product.category?.parent;
          const categoryId = parentCat ? parentCat.id : product.categoryId;
          const subcategoryId = parentCat ? product.categoryId : null;
          const categoryLabel = parentCat
            ? `${parentCat.name} / ${product.category.name}`
            : product.category?.name || 'Uncategorized';

          const candidate: CatalogCandidate = {
            productId: product.id,
            productName: product.name,
            brand: product.brand || null,
            categoryId,
            subcategoryId,
            categoryLabel,
            score: Number(score.toFixed(4)),
            matchType: score >= 0.98 ? 'EXACT' : 'NEAREST',
            matchedUnitId: unitMatch.unitId,
            matchedUnitName: unitMatch.unitName,
            units,
            ...(direction === 'STOCK_OUT' && locationId
              ? { availableQty: availableByProductId.get(product.id) ?? 0 }
              : {}),
          };
          return candidate;
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

      return {
        ...item,
        topCandidates: scored,
      };
    });
  }

  computeSimilarity(
    queryName: string,
    queryCategoryHint: string | null | undefined,
    productName: string,
    productBrand?: string | null,
    categoryName?: string | null,
    parentCategoryName?: string | null,
  ): number {
    const normQuery = normalizeText(queryName);
    const normProd = normalizeText(productName);
    if (!normQuery || !normProd) return 0;

    if (normQuery === normProd) return 1.0;

    const queryTokens = tokenize(queryName);
    const prodTokens = tokenize(productName);

    // Token containment & recall (e.g. "HCL 37%" vs "Hydrochloric Acid 37% LR" or abbreviated bill names)
    const querySet = new Set(queryTokens);
    const prodSet = new Set(prodTokens);
    const allQueryInProd = queryTokens.length > 0 && queryTokens.every((t) => prodSet.has(t));
    const allProdInQuery = prodTokens.length > 0 && prodTokens.every((t) => querySet.has(t));

    let sharedTokens = 0;
    for (const t of querySet) {
      if (prodSet.has(t)) sharedTokens++;
    }
    const tokenRecall = querySet.size > 0 ? sharedTokens / querySet.size : 0;

    const jaccard = jaccardTokenSimilarity(queryTokens, prodTokens);
    const dice = diceSimilarity(normQuery, normProd);
    const lev = levenshteinSimilarity(normQuery, normProd);

    let baseScore = jaccard * 0.30 + tokenRecall * 0.30 + dice * 0.22 + lev * 0.18;
    if (allQueryInProd || allProdInQuery) {
      baseScore = Math.max(baseScore, 0.85);
    }

    // Spec/variant conflict penalty (e.g. T-13 vs T-17, 25x25 vs 30x30, 8 Ply vs 12 Ply)
    let specPenalty = 0;
    const extractSpecs = (text: string): { tCodes: string[]; dims: string[]; plies: string[] } => ({
      tCodes: text.match(/\bt\d+\b/g) ?? [],
      dims: text.match(/\b\d+x\d+\b/g) ?? [],
      plies: text.match(/\b\d+\s+ply\b/g) ?? [],
    });
    const qSpecs = extractSpecs(normQuery);
    const pSpecs = extractSpecs(normProd);
    if (qSpecs.tCodes.length > 0 && pSpecs.tCodes.length > 0 && !qSpecs.tCodes.some((c) => pSpecs.tCodes.includes(c))) {
      specPenalty += 0.12;
    }
    if (qSpecs.dims.length > 0 && pSpecs.dims.length > 0 && !qSpecs.dims.some((d) => pSpecs.dims.includes(d))) {
      specPenalty += 0.12;
    }
    if (qSpecs.plies.length > 0 && pSpecs.plies.length > 0 && !qSpecs.plies.some((p) => pSpecs.plies.includes(p))) {
      specPenalty += 0.10;
    }

    // Category / brand context boost
    let contextBoost = 0;
    const catStrings = [categoryName, parentCategoryName, productBrand]
      .filter(Boolean)
      .map((s) => normalizeText(s!));
    const hintNorm = normalizeText(queryCategoryHint || '');
    for (const c of catStrings) {
      if (c && (normQuery.includes(c) || (hintNorm && (c.includes(hintNorm) || hintNorm.includes(c))))) {
        contextBoost = 0.08;
        break;
      }
    }

    return Math.max(0, Math.min(0.99, baseScore + contextBoost - specPenalty));
  }
}
