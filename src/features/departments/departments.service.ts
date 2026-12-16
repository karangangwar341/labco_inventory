import { apiClient } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { actionIdempotency } from '../../lib/api/idempotency';
import {
  Department,
  DepartmentIssue,
  DepartmentIssueBatch,
  CreateDepartmentPayload,
  CreateDepartmentIssuePayload,
  DepartmentIssueStatus,
  DepartmentReturn,
  CreateDepartmentReturnPayload,
} from './departments.types';

export const departmentsService = {
  getOpenIssueBatch: async (): Promise<DepartmentIssueBatch> =>
    apiClient.post<DepartmentIssueBatch>(endpoints.departments.issueDraft()),

  getIssueBatches: async (status?: string): Promise<DepartmentIssueBatch[]> =>
    apiClient.get<DepartmentIssueBatch[]>(endpoints.departments.issueBatches({ status })),

  saveIssueBatchLines: async (id: string, issues: CreateDepartmentIssuePayload[]): Promise<DepartmentIssueBatch> =>
    apiClient.patch<DepartmentIssueBatch>(endpoints.departments.issueBatchLines(id), { issues }),

  submitIssueBatch: async (id: string): Promise<DepartmentIssueBatch> =>
    apiClient.post<DepartmentIssueBatch>(endpoints.departments.submitIssueBatch(id)),

  scanIndent: async (payload: {
    projectId?: string;
    files?: Array<{ mimeType: string; dataUrl: string; filename?: string }>;
    images?: string[];
    extractedText?: string;
    tokens?: Array<{ text: string; x: number; y: number; width?: number; height?: number; page?: number }>;
    structuredItems?: Array<{
      rawName: string;
      categoryHint?: string | null;
      quantity: number;
      requestedQuantity?: number;
      suppliedQuantity?: number;
      unit?: string | null;
      department?: string | null;
      indentNumber?: string | null;
      notes?: string | null;
    }>;
    allowVisionFallback?: boolean;
  }) => {
    return apiClient.post<{
      provider: 'gemini' | 'openai' | 'openrouter' | 'local-fallback';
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
      tokenUsage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      };
      lines: Array<{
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
    }>(endpoints.departments.scanIndent(), payload);
  },

  getDepartments: async (projectId?: string): Promise<Department[]> => {
    return apiClient.get<Department[]>(endpoints.departments.list({ projectId }));
  },

  getDepartmentById: async (id: string): Promise<Department> => {
    return apiClient.get<Department>(endpoints.departments.byId(id));
  },

  createDepartment: async (
    payload: CreateDepartmentPayload,
  ): Promise<Department> => {
    return apiClient.post<Department>(endpoints.departments.create(), payload);
  },

  approveDepartment: async (id: string): Promise<Department> => {
    const actionKey = `approve-department-${id}`;
    const idempotencyKey = actionIdempotency.getKey(actionKey);
    try {
      const result = await apiClient.post<Department>(
        endpoints.departments.approve(id),
        {},
        { idempotencyKey },
      );
      actionIdempotency.clearKey(actionKey);
      return result;
    } catch (err) {
      throw err;
    }
  },

  rejectDepartment: async (id: string, reason: string): Promise<Department> =>
    apiClient.post<Department>(endpoints.departments.reject(id), { reason }),

  getIssues: async (params?: {
    projectId?: string;
    departmentId?: string;
    status?: DepartmentIssueStatus;
    startDate?: string;
    endDate?: string;
  }): Promise<DepartmentIssue[]> => {
    return apiClient.get<DepartmentIssue[]>(
      endpoints.departments.issues(params),
    );
  },

  createIssue: async (
    payload: CreateDepartmentIssuePayload,
  ): Promise<DepartmentIssue> => {
    return apiClient.post<DepartmentIssue>(
      endpoints.departments.createIssue(),
      payload,
    );
  },

  approveIssue: async (id: string): Promise<void> => {
    const actionKey = `approve-issue-${id}`;
    const idempotencyKey = actionIdempotency.getKey(actionKey);

    try {
      await apiClient.post(
        endpoints.departments.approveIssue(id),
        {},
        { idempotencyKey },
      );
      actionIdempotency.clearKey(actionKey);
    } catch (err) {
      throw err;
    }
  },

  rejectIssue: async (id: string, reason: string): Promise<void> => {
    return apiClient.post(endpoints.departments.rejectIssue(id), { reason });
  },

  getReturns: async (params?: { projectId?: string; departmentId?: string; condition?: string; status?: string; startDate?: string; endDate?: string }): Promise<DepartmentReturn[]> =>
    apiClient.get<DepartmentReturn[]>(endpoints.departments.returns(params)),

  createReturn: async (payload: CreateDepartmentReturnPayload): Promise<DepartmentReturn> =>
    apiClient.post<DepartmentReturn>(endpoints.departments.createReturn(), payload),

  approveReturn: async (id: string): Promise<DepartmentReturn> => {
    const actionKey = `approve-department-return-${id}`;
    const idempotencyKey = actionIdempotency.getKey(actionKey);
    try {
      const result = await apiClient.post<DepartmentReturn>(
        endpoints.departments.approveReturn(id),
        {},
        { idempotencyKey },
      );
      actionIdempotency.clearKey(actionKey);
      return result;
    } catch (err) {
      throw err;
    }
  },

  rejectReturn: async (id: string, reason: string): Promise<DepartmentReturn> =>
    apiClient.post<DepartmentReturn>(endpoints.departments.rejectReturn(id), { reason }),

};
