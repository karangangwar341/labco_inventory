import { StockCondition } from './common';

export interface StockBalanceDto {
  id: string;
  locationId: string;
  locationName?: string;
  locationType?: 'WAREHOUSE' | 'PROJECT';
  warehouseId?: string | null;
  projectId?: string | null;
  productId: string;
  productName?: string;
  productKind?: 'RAW_MATERIAL' | 'MANUFACTURED_PRODUCT';
  brand?: string | null;
  categoryName?: string | null;
  categoryId?: string | null;
  subCategoryName?: string | null;
  subCategoryId?: string | null;
  usableQty: number;
  reservedQty: number;
  availableQty: number;
  physicalQty: number;
  unit?: string;
  version: number;
  minThreshold?: number;
  updatedAt?: string;
}

export interface StockLocationDto {
  id: string;
  locationType: 'WAREHOUSE' | 'PROJECT';
  warehouseId?: string | null;
  projectId?: string | null;
  name: string;
}

export interface StockTransactionDto {
  id: string;
  locationId: string;
  productId: string;
  productName?: string;
  transactionType: string;
  quantity: number;
  condition: StockCondition;
  referenceType?: string;
  referenceId?: string;
  createdAt: string;
  createdBy: string;
  isReversal: boolean;
  reversalOfTxId?: string;
}

export interface CorrectTransactionDto {
  reason: string;
  replacementLines?: Array<{
    productId: string;
    quantity: number;
    condition: StockCondition;
    locationId: string;
  }>;
}

export interface DirectStockUnitOptionDto {
  id: string;
  unitName: string;
  isBaseUnit: boolean;
  conversionToBase: number;
}

export interface DirectStockGridRowDto {
  locationId: string;
  locationName: string;
  locationType: 'WAREHOUSE' | 'PROJECT';
  productId: string;
  productName: string;
  productKind: 'RAW_MATERIAL' | 'MANUFACTURED_PRODUCT';
  ownerScope: 'COMPANY' | 'PROJECT';
  brand?: string | null;
  categoryName?: string | null;
  categoryId?: string | null;
  subCategoryName?: string | null;
  subCategoryId?: string | null;
  quantityPrecision: number;
  allowFractional: boolean;
  minThreshold: number;
  baseUnit: string;
  units: DirectStockUnitOptionDto[];
  usableQty: number;
  reservedQty: number;
  availableQty: number;
  hasBalanceRow: boolean;
  updatedAt?: string | null;
}

export interface DirectStockGridResponseDto {
  locations: StockLocationDto[];
  selectedLocation: StockLocationDto | null;
  rows: DirectStockGridRowDto[];
}

export interface DirectStockSetLinePayload {
  locationId: string;
  productId: string;
  targetUsableQty: number;
  unitName?: string;
  reason?: string;
}

export interface DirectStockSetPayload {
  mode?: 'INITIAL_SETUP' | 'DIRECT_EDIT';
  defaultReason?: string;
  idempotencyKey: string;
  lines: DirectStockSetLinePayload[];
}

export interface DirectStockSetResponseDto {
  idempotentReplay: boolean;
  updatedCount: number;
  skippedCount: number;
  results: Array<Record<string, unknown>>;
}

export interface DirectStockAuditEventDto {
  id: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeJson?: Record<string, unknown> | null;
  afterJson?: Record<string, unknown> | null;
  reason?: string | null;
  occurredAt: string;
  correlationId?: string | null;
  actorUser?: {
    id: string;
    username: string;
    role: string;
  } | null;
}
