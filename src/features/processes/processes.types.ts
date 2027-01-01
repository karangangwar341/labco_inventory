export type ProcessLogStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'POSTED'
  | 'REJECTED'
  | 'CANCELLED';

export type ProcessConsumableCalcMode =
  | 'PER_CYCLE'
  | 'PER_ITEM_TOTAL'
  | 'PER_ITEM_MATCH'
  | 'MANUAL';

export type ProcessValidationStatus = 'PASS' | 'FAIL' | 'PENDING';

export interface ProcessFieldConfig {
  cycleNo: boolean;
  cartridgeNo: boolean;
  cartridgeExpiry: boolean;
  receiptTime: boolean;
  startTime: boolean;
  sterilizeTime: boolean;
  endTime: boolean;
  outTime: boolean;
  temperature: boolean;
  sterilizationDuration: boolean;
  errorNote: boolean;
  validationCode: boolean;
  validationPhoto: boolean;
  issuedQtyColumn: boolean;
  signatures: boolean;
  itemTypePresets: string[];
}

export interface ProcessStarterTemplate {
  key: 'STEAM' | 'PLASMA' | 'ETO' | 'EXCHANGE';
  name: string;
  code: string;
  description: string;
  tracksInventory: boolean;
  fieldConfig: ProcessFieldConfig;
}

export interface ProcessProductUnitSummary {
  id: string;
  unitName: string;
  isBaseUnit: boolean;
  conversionToBase: string | number;
  status?: string;
}

export interface ProcessConsumableRule {
  id: string;
  processDefinitionId: string;
  productId: string;
  unitId: string;
  calcMode: ProcessConsumableCalcMode;
  matchItemType: string | null;
  quantityPerUnit: string | number;
  perQuantity: string | number;
  label: string | null;
  sortOrder: number;
  isActive: boolean;
  product?: {
    id: string;
    name: string;
    brand?: string | null;
    quantityPrecision: number;
    allowFractional?: boolean;
    units?: ProcessProductUnitSummary[];
  };
  unit?: ProcessProductUnitSummary;
}

export interface ProcessDefinition {
  id: string;
  projectId: string;
  name: string;
  code: string;
  description: string | null;
  isActive: boolean;
  tracksInventory: boolean;
  fieldConfigJson: ProcessFieldConfig;
  lastCartridgeNo: string | null;
  lastCartridgeExpiry: string | null;
  rules: ProcessConsumableRule[];
  _count?: { logs: number };
}

export interface ProcessLogItem {
  id?: string;
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  itemType: string;
  quantity: string | number;
  issuedQuantity?: string | number | null;
  notes?: string | null;
  sortOrder?: number;
}

export interface ProcessLogConsumable {
  id?: string;
  ruleId?: string | null;
  productId: string;
  unitId: string;
  plannedQty: string | number;
  actualQty: string | number;
  baseQuantity?: string | number;
  unitNameSnapshot?: string;
  conversionToBaseSnapshot?: string | number;
  source?: 'AUTO_FORMULA' | 'MANUAL';
  varianceReason?: string | null;
  sortOrder?: number;
  product?: { id: string; name: string; brand?: string | null; quantityPrecision: number };
  unit?: { id: string; unitName: string; isBaseUnit: boolean; conversionToBase: string | number };
  rule?: { id: string; calcMode: ProcessConsumableCalcMode; matchItemType: string | null; label: string | null } | null;
}

export interface ProcessLog {
  id: string;
  projectId: string;
  project?: { id: string; name: string };
  processDefinitionId: string;
  processDefinition: {
    id: string;
    name: string;
    code: string;
    tracksInventory: boolean;
    fieldConfigJson: ProcessFieldConfig;
  };
  status: ProcessLogStatus;
  logDate: string;
  cycleOrLoadNo: string | null;
  cartridgeNo: string | null;
  cartridgeExpiry: string | null;
  receiptTime: string | null;
  startTime: string | null;
  sterilizeTime: string | null;
  endTime: string | null;
  outTime: string | null;
  outDate: string | null;
  temperature: string | null;
  sterilizationDuration: string | null;
  errorNote: string | null;
  validationCode: string | null;
  validationStatus: ProcessValidationStatus | null;
  validationAttachmentId: string | null;
  validationAttachment?: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
  } | null;
  technicianName: string | null;
  staffMemberId: string | null;
  staffMember?: { id: string; staffNumber: string; fullName: string; roleTitle: string | null } | null;
  deptStaffName: string | null;
  remarks: string | null;
  postedLedgerTxId: string | null;
  reversalLedgerTxId: string | null;
  rejectionReason: string | null;
  reversalReason: string | null;
  submittedBy?: { id: string; username: string; fullName?: string | null; role: string };
  approvedBy?: { id: string; username: string; fullName?: string | null; role: string } | null;
  submittedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: ProcessLogItem[];
  consumables: ProcessLogConsumable[];
}

export interface ProcessLogsResponse {
  data: ProcessLog[];
  total: number;
  page: number;
  limit: number;
}

export interface MonthlyConsumablesRollup {
  month: string;
  daysInMonth: number;
  totalCycles: number;
  totalItemsProcessed: string;
  totalVarianceLines: number;
  summaryByConsumable: Array<{
    processId: string;
    processName: string;
    processCode: string;
    productId: string;
    productName: string;
    unitName: string;
    plannedQty: string;
    actualQty: string;
    varianceQty: string;
    baseQuantity: string;
    cycleCount: number;
  }>;
  dailyMatrix: Array<{
    productId: string;
    productName: string;
    processName: string;
    unitName: string;
    days: Record<string, string>;
    total: string;
  }>;
  departmentTotals: Array<{
    processName: string;
    departmentName: string;
    cycleCount: number;
    totalItemsQty: string;
    totalIssuedQty: string;
    itemBreakdown: Record<string, string>;
  }>;
  rawEntries: Array<{
    logDate: string;
    processName: string;
    cycleOrLoadNo: string;
    cartridgeNo: string;
    departments: string;
    itemsSummary: string;
    consumableName: string;
    unitName: string;
    plannedQty: string;
    actualQty: string;
    varianceReason: string;
    technicianName: string;
    validationStatus: string;
  }>;
}

export interface SaveProcessLogPayload {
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
  items: Array<{
    departmentId?: string | null;
    itemType: string;
    quantity: string | number;
    issuedQuantity?: string | number | null;
    notes?: string | null;
  }>;
  consumables: Array<{
    ruleId?: string | null;
    productId: string;
    unitId: string;
    actualQty: string | number;
    source?: 'AUTO_FORMULA' | 'MANUAL';
    varianceReason?: string | null;
  }>;
}
