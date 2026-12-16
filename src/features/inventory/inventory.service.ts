import { apiClient } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { StockBalance, StockTransaction, InventoryFilterParams } from './inventory.types';
import {
  StockLocationDto,
  DirectStockGridResponseDto,
  DirectStockSetPayload,
  DirectStockSetResponseDto,
  DirectStockAuditEventDto,
} from '../../types/api';

export const inventoryService = {
  getLocations: async (): Promise<StockLocationDto[]> => {
    return apiClient.get<StockLocationDto[]>(endpoints.inventory.locations());
  },

  getLowStockCount: async (): Promise<{ count: number }> => {
    return apiClient.get<{ count: number }>(endpoints.inventory.lowStockCount());
  },

  getBalances: async (params?: InventoryFilterParams): Promise<StockBalance[]> => {
    return apiClient.get<StockBalance[]>(endpoints.inventory.balances(params));
  },

  getTransactions: async (params?: { limit?: number; startDate?: string; endDate?: string }): Promise<StockTransaction[]> => {
    return apiClient.get<StockTransaction[]>(endpoints.inventory.transactions(params));
  },

  getDirectStockGrid: async (locationId?: string): Promise<DirectStockGridResponseDto> => {
    return apiClient.get<DirectStockGridResponseDto>(endpoints.inventory.directStock(locationId));
  },

  applyDirectStockSet: async (payload: DirectStockSetPayload): Promise<DirectStockSetResponseDto> => {
    return apiClient.post<DirectStockSetResponseDto>(endpoints.inventory.directStock(), payload);
  },

  getDirectStockAuditHistory: async (params?: { locationId?: string; limit?: number }): Promise<DirectStockAuditEventDto[]> => {
    return apiClient.get<DirectStockAuditEventDto[]>(endpoints.inventory.directStockAudit(params));
  },
};
