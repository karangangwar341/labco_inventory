import { apiClient } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { CatalogProduct, CategoryDto, StandardUnitDto, CreateStandardUnitPayload } from './catalog.types';
import { CreateProductDto, ProductVersionSummaryDto, ReviewProductDto } from '../../types/api/catalog';

function normalizeProduct(p: CatalogProduct): CatalogProduct {
  const baseUnit =
    p.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
    p.units?.find((u) => u.isBaseUnit)?.unitName ||
    p.baseUnit ||
    'Units';
  return {
    ...p,
    baseUnit,
    minThreshold: Number(p.minQuantity ?? p.minThreshold ?? 0),
  };
}

export const catalogService = {
  getProducts: async (params?: { search?: string; categoryId?: string }): Promise<CatalogProduct[]> => {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.categoryId) q.set('categoryId', params.categoryId);
    const qs = q.toString() ? `?${q.toString()}` : '';
    const raw = await apiClient.get<CatalogProduct[]>(`${endpoints.catalog.products()}${qs}`);
    return (raw || []).map(normalizeProduct);
  },

  getManufacturingOptions: async (projectId?: string): Promise<{ rawMaterials: CatalogProduct[]; manufacturedProducts: CatalogProduct[] }> => {
    const qs = projectId ? `?projectId=${projectId}` : '';
    const res = await apiClient.get<{ rawMaterials: CatalogProduct[]; manufacturedProducts: CatalogProduct[] }>(`${endpoints.catalog.products()}/manufacturing-options${qs}`);
    return {
      rawMaterials: (res?.rawMaterials || []).map(normalizeProduct),
      manufacturedProducts: (res?.manufacturedProducts || []).map(normalizeProduct),
    };
  },

  getProductById: async (id: string): Promise<CatalogProduct> => {
    const p = await apiClient.get<CatalogProduct>(endpoints.catalog.productById(id));
    return normalizeProduct(p);
  },

  createProduct: async (payload: CreateProductDto): Promise<CatalogProduct> => {
    return apiClient.post<CatalogProduct>(endpoints.catalog.products(), payload);
  },

  proposeProductVersion: async (id: string, payload: CreateProductDto): Promise<ProductVersionSummaryDto> => {
    return apiClient.patch<ProductVersionSummaryDto>(endpoints.catalog.productById(id), payload);
  },

  deleteProduct: async (id: string): Promise<{ success: boolean; message: string }> => {
    return apiClient.delete<{ success: boolean; message: string }>(endpoints.catalog.productById(id));
  },

  reviewProduct: async (id: string, payload: ReviewProductDto): Promise<CatalogProduct> => {
    return apiClient.post(endpoints.catalog.reviewProduct(id), payload);
  },

  reviewProductVersion: async (id: string, versionId: string, payload: ReviewProductDto) => {
    return apiClient.post(endpoints.catalog.reviewProductVersion(id, versionId), payload);
  },


  createBulkCategories: async (items: Array<{
    name: string;
    parentName?: string;
    parentId?: string;
    ownerScope?: 'COMPANY' | 'PROJECT';
    projectId?: string;
  }>): Promise<{ totalCreated: number; totalSkipped: number; created: CategoryDto[]; skipped: Array<{ name: string; reason: string }> }> => {
    return apiClient.post(endpoints.catalog.categoriesBulk(), { items });
  },

  createBulkProducts: async (payload: {
    items: Array<{
      name: string;
      categoryName?: string;
      subcategoryName?: string;
      categoryId?: string;
      brand?: string;
      description?: string;
      kind?: 'RAW_MATERIAL' | 'MANUFACTURED_PRODUCT' | 'CONSUMABLE';
      unitName?: string;
      minQuantity?: number;
      minOrderQuantity?: number;
      quantityPrecision?: number;
      allowFractional?: boolean;
      ownerScope?: 'COMPANY' | 'PROJECT';
      projectId?: string;
      initialStockQuantity?: number;
      facilityName?: string;
      locationId?: string;
      initialStocks?: Array<{ facilityName?: string; locationId?: string; quantity: number }>;
    }>;
    defaultLocationId?: string;
    defaultFacilityName?: string;
  } | Array<any>): Promise<{
    totalCreated: number;
    totalSkipped: number;
    totalStocked?: number;
    totalUnitsStocked?: number;
    created: CatalogProduct[];
    skipped: Array<{ name: string; reason: string }>;
  }> => {
    const requestBody = Array.isArray(payload) ? { items: payload } : payload;
    const res = await apiClient.post<{
      totalCreated: number;
      totalSkipped: number;
      totalStocked?: number;
      totalUnitsStocked?: number;
      created: CatalogProduct[];
      skipped: Array<{ name: string; reason: string }>;
    }>(
      endpoints.catalog.productsBulk(),
      requestBody
    );
    return {
      ...res,
      created: (res?.created || []).map(normalizeProduct),
    };
  },
  createCategory: async (payload: { name: string; parentId?: string }): Promise<CategoryDto> => {
    return apiClient.post<CategoryDto>(endpoints.catalog.categories(), payload);
  },

  updateCategory: async (id: string, payload: { name?: string; parentId?: string | null }): Promise<CategoryDto> => {
    return apiClient.patch<CategoryDto>(endpoints.catalog.category(id), payload);
  },

  deleteCategory: async (id: string): Promise<{ success: boolean; message: string }> => {
    return apiClient.delete<{ success: boolean; message: string }>(endpoints.catalog.category(id));
  },

  getCategories: async (): Promise<CategoryDto[]> => {
    return apiClient.get<CategoryDto[]>(endpoints.catalog.categories());
  },

  getStandardUnits: async (): Promise<StandardUnitDto[]> => {
    return apiClient.get<StandardUnitDto[]>(endpoints.catalog.units());
  },

  createStandardUnit: async (payload: CreateStandardUnitPayload): Promise<StandardUnitDto> => {
    return apiClient.post<StandardUnitDto>(endpoints.catalog.units(), payload);
  },

  deleteStandardUnit: async (name: string): Promise<{ success: boolean; message: string }> => {
    return apiClient.delete<{ success: boolean; message: string }>(endpoints.catalog.unitByName(name));
  },
};
