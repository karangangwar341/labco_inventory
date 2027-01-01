import { apiClient } from '@/lib/api/client';
import { endpoints } from '@/lib/api/endpoints';
import type {
  MonthlyConsumablesRollup,
  ProcessConsumableCalcMode,
  ProcessDefinition,
  ProcessFieldConfig,
  ProcessLog,
  ProcessLogsResponse,
  ProcessStarterTemplate,
  SaveProcessLogPayload,
} from './processes.types';

export const processesService = {
  getTemplates: () =>
    apiClient.get<ProcessStarterTemplate[]>(endpoints.processes.templates()),

  getDefinitions: (params?: { projectId?: string; includeInactive?: boolean }) =>
    apiClient.get<ProcessDefinition[]>(endpoints.processes.definitions(params)),

  createDefinition: (payload: {
    projectId?: string;
    starterTemplate?: 'STEAM' | 'PLASMA' | 'ETO' | 'EXCHANGE';
    name?: string;
    code?: string;
    description?: string | null;
    tracksInventory?: boolean;
    fieldConfig?: Partial<ProcessFieldConfig>;
  }) => apiClient.post<ProcessDefinition>(endpoints.processes.definitions(), payload),

  updateDefinition: (
    id: string,
    payload: {
      name?: string;
      code?: string;
      description?: string | null;
      isActive?: boolean;
      tracksInventory?: boolean;
      fieldConfig?: Partial<ProcessFieldConfig>;
    },
  ) => apiClient.patch<ProcessDefinition>(endpoints.processes.definitionById(id), payload),

  replaceRules: (
    id: string,
    rules: Array<{
      productId: string;
      unitId: string;
      calcMode: ProcessConsumableCalcMode;
      matchItemType?: string | null;
      quantityPerUnit: string | number;
      perQuantity?: string | number;
      label?: string | null;
      sortOrder?: number;
    }>,
  ) => apiClient.put<ProcessDefinition>(endpoints.processes.replaceRules(id), { rules }),

  getLogs: (params?: {
    projectId?: string;
    processDefinitionId?: string;
    status?: string;
    departmentId?: string;
    startDate?: string;
    endDate?: string;
    search?: string;
    limit?: number;
    page?: number;
  }) => apiClient.get<ProcessLogsResponse>(endpoints.processes.logs(params)),

  getLog: (id: string) =>
    apiClient.get<ProcessLog>(endpoints.processes.logById(id)),

  createDraft: (payload: SaveProcessLogPayload) =>
    apiClient.post<ProcessLog>(endpoints.processes.logs(), payload),

  updateDraft: (id: string, payload: SaveProcessLogPayload) =>
    apiClient.patch<ProcessLog>(endpoints.processes.logById(id), payload),

  deleteDraft: (id: string) =>
    apiClient.delete<{ success: boolean }>(endpoints.processes.logById(id)),

  submitLog: (id: string) =>
    apiClient.post<ProcessLog>(endpoints.processes.submitLog(id), {}),

  approveLog: (id: string) =>
    apiClient.post<ProcessLog>(endpoints.processes.approveLog(id), {}),

  rejectLog: (id: string, reason: string) =>
    apiClient.post<ProcessLog>(endpoints.processes.rejectLog(id), { reason }),

  reverseLog: (id: string, reason: string) =>
    apiClient.post<ProcessLog>(endpoints.processes.reverseLog(id), { reason }),

  uploadValidationPhoto: async (id: string, file: File): Promise<ProcessLog> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`/api/v1${endpoints.processes.logAttachment(id)}`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Upload failed' }));
      throw new Error(err?.message || 'Failed to upload indicator photo');
    }
    return res.json();
  },

  getMonthlyConsumables: (params: {
    projectId?: string;
    processDefinitionId?: string;
    month: string;
  }) =>
    apiClient.get<MonthlyConsumablesRollup>(
      endpoints.processes.monthlyConsumables({ ...params, format: 'json' }),
    ),

  downloadMonthlyExcel: async (params: {
    projectId?: string;
    processDefinitionId?: string;
    month: string;
  }): Promise<void> => {
    const url = `/api/v1${endpoints.processes.monthlyConsumables({ ...params, format: 'xlsx' })}`;
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Export failed' }));
      throw new Error(err?.message || 'Failed to export monthly consumables Excel');
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `monthly_consumables_${params.month}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  },
};
