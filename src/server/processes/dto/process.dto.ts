import {
  ProcessConsumableCalcMode,
  ProcessLogStatus,
  ProcessValidationStatus,
} from '@prisma/client';
import type { ProcessFieldConfig } from '../process-templates';

export interface CreateProcessDefinitionDto {
  projectId?: string;
  starterTemplate?: 'STEAM' | 'PLASMA' | 'ETO' | 'EXCHANGE';
  name?: string;
  code?: string;
  description?: string | null;
  tracksInventory?: boolean;
  fieldConfig?: Partial<ProcessFieldConfig>;
}

export interface UpdateProcessDefinitionDto {
  name?: string;
  code?: string;
  description?: string | null;
  isActive?: boolean;
  tracksInventory?: boolean;
  fieldConfig?: Partial<ProcessFieldConfig>;
  lastCartridgeNo?: string | null;
  lastCartridgeExpiry?: string | null;
}

export interface ProcessConsumableRuleInputDto {
  id?: string;
  productId: string;
  unitId: string;
  calcMode: ProcessConsumableCalcMode;
  matchItemType?: string | null;
  quantityPerUnit: number | string;
  perQuantity?: number | string;
  label?: string | null;
  sortOrder?: number;
}

export interface ReplaceProcessRulesDto {
  rules: ProcessConsumableRuleInputDto[];
}

export interface ProcessLogItemInputDto {
  departmentId?: string | null;
  itemType: string;
  quantity: number | string;
  issuedQuantity?: number | string | null;
  notes?: string | null;
  sortOrder?: number;
}

export interface ProcessLogConsumableInputDto {
  ruleId?: string | null;
  productId: string;
  unitId: string;
  actualQty: number | string;
  source?: 'AUTO_FORMULA' | 'MANUAL';
  varianceReason?: string | null;
  sortOrder?: number;
}

export interface SaveProcessLogDto {
  projectId?: string;
  processDefinitionId: string;
  logDate: string;
  cycleOrLoadNo?: string | null;
  cartridgeNo?: string | null;
  cartridgeExpiry?: string | null;
  receiptTime?: string | null;
  startTime?: string | null;
  sterilizeTime?: string | null;
  endTime?: string | null;
  outTime?: string | null;
  outDate?: string | null;
  temperature?: string | null;
  sterilizationDuration?: string | null;
  errorNote?: string | null;
  validationCode?: string | null;
  validationStatus?: ProcessValidationStatus | null;
  technicianName?: string | null;
  staffMemberId?: string | null;
  deptStaffName?: string | null;
  remarks?: string | null;
  items: ProcessLogItemInputDto[];
  consumables?: ProcessLogConsumableInputDto[];
}

export interface QueryProcessLogsDto {
  projectId?: string;
  processDefinitionId?: string;
  status?: ProcessLogStatus;
  departmentId?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  limit?: number;
  page?: number;
}

export interface QueryMonthlyConsumablesDto {
  projectId?: string;
  month: string; // YYYY-MM
  processDefinitionId?: string;
  format?: 'json' | 'xlsx';
}

export interface ProcessLogDecisionDto {
  reason?: string;
}
