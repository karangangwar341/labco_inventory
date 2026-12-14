import { apiClient } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { actionIdempotency } from '../../lib/api/idempotency';
import {
  StockRequest,
  CreateStockRequestPayload,
  UpdateStockRequestPayload,
  RequestStatus,
} from './requests.types';

export const requestsService = {
  getRequests: async (params?: {
    status?: RequestStatus;
    requestType?: string;
    projectId?: string;
    warehouseId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
    page?: number;
  }): Promise<StockRequest[]> => {
    return apiClient.get<StockRequest[]>(endpoints.stockRequests.list(params));
  },

  getRequestById: async (id: string): Promise<StockRequest> => {
    return apiClient.get<StockRequest>(endpoints.stockRequests.byId(id));
  },

  createRequest: async (
    payload: CreateStockRequestPayload,
  ): Promise<StockRequest> => {
    return apiClient.post<StockRequest>(endpoints.stockRequests.create(), payload);
  },

  updateRequest: async (
    id: string,
    payload: UpdateStockRequestPayload,
  ): Promise<StockRequest> => {
    return apiClient.patch<StockRequest>(endpoints.stockRequests.update(id), payload);
  },

  submitRequest: async (id: string): Promise<StockRequest> => {
    const actionKey = `submit-request-${id}`;
    const idempotencyKey = actionIdempotency.getKey(actionKey);

    try {
      const res = await apiClient.post<StockRequest>(
        endpoints.stockRequests.submit(id),
        {},
        { idempotencyKey },
      );
      actionIdempotency.clearKey(actionKey);
      return res;
    } catch (err) {
      // Keep key in actionIdempotency on failure to enable safe retry
      throw err;
    }
  },

  cancelRequest: async (id: string): Promise<void> => {
    return apiClient.post(endpoints.stockRequests.cancel(id));
  },

  approveRequest: async (id: string, notes?: string): Promise<StockRequest> => {
    const actionKey = `approve-request-${id}`;
    const idempotencyKey = actionIdempotency.getKey(actionKey);

    try {
      const res = await apiClient.post<StockRequest>(
        endpoints.stockRequests.approve(id),
        { notes, idempotencyKey },
        { idempotencyKey },
      );
      actionIdempotency.clearKey(actionKey);
      return res;
    } catch (err) {
      throw err;
    }
  },

  rejectRequest: async (id: string, reason: string): Promise<void> => {
    return apiClient.post(endpoints.stockRequests.reject(id), { reason });
  },

  scanBill: async (payload: {
    images?: string[];
    extractedText?: string;
    tokens?: Array<{ text: string; x: number; y: number; width?: number; height?: number; page?: number }>;
    structuredItems?: Array<{
      rawName: string;
      categoryHint?: string | null;
      quantity: number;
      unit?: string | null;
    }>;
    direction?: 'STOCK_IN' | 'STOCK_OUT';
    locationId?: string;
  }) => {
    return apiClient.post<{
      provider: 'openrouter' | 'local-fallback';
      model: string;
      rerankApplied: boolean;
      needsClientOcr: boolean;
      invoiceReference: string | null;
      totalLinesParsed: number;
      lines: Array<{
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
        topCandidates: Array<{
          productId: string;
          productName: string;
          brand: string | null;
          categoryId: string;
          subcategoryId: string | null;
          categoryLabel: string;
          score: number;
          matchType: 'EXACT' | 'NEAREST';
          matchedUnitId: string | null;
          matchedUnitName: string | null;
          units: Array<{
            unitId: string;
            unitName: string;
            isBaseUnit: boolean;
            conversionToBase: number;
          }>;
          availableQty?: number;
        }>;
      }>;
    }>(endpoints.stockRequests.scanBill(), payload);
  },
};
