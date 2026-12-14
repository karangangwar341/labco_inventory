'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../../components/layout/PageHeader';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/feedback/ErrorState';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { notificationsService } from '../../notifications/notifications.service';
import { NotificationSettings } from '../../notifications/notifications.types';
import { queryKeys } from '../../../lib/query/query-keys';
import { apiClient } from '../../../lib/api/client';
import { endpoints } from '../../../lib/api/endpoints';

interface AiSettingsResponse {
  enabled: boolean;
  model: string;
  rerankModel: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasEnvFallback: boolean;
}

const OPENROUTER_VISION_PRESETS = [
  { value: 'openrouter/free', label: 'OpenRouter Free Auto-Router (Fastest)' },
  { value: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL (Free Vision)' },
  { value: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', label: 'Nemotron 3 Nano Omni 30B (Free Vision)' },
];

const DEFAULT_SETTINGS: NotificationSettings = {
  receiptConfirmationEnabled: true,
  soundEnabled: false,
  approvalRequirements: {
    stockRequests: { STOCK_IN: true, STOCK_OUT: true, DISPATCH: true, TRANSFER: true, ADJUSTMENT: true },
    shipmentReceipt: true,
    manufacturing: false,
    departmentIssue: true,
    departmentReturn: true,
    imports: { stockIn: true, stockOut: true },
  },
};

const APPROVAL_LABELS = [
  ['stockRequests.STOCK_IN', 'Stock-in requests'],
  ['stockRequests.STOCK_OUT', 'Stock-out requests'],
  ['stockRequests.DISPATCH', 'Dispatches to projects'],
  ['stockRequests.TRANSFER', 'Warehouse transfers'],
  ['stockRequests.ADJUSTMENT', 'Physical count adjustments'],
  ['shipmentReceipt', 'Shipment receipt confirmation'],
  ['manufacturing', 'Manufacturing runs'],
  ['departmentIssue', 'Department issue batches'],
  ['imports.stockIn', 'Stock-in imports'],
  ['imports.stockOut', 'Stock-out imports'],
] as const;

function setApprovalRequirement(settings: NotificationSettings, key: string, value: boolean): NotificationSettings {
  const [group, field] = key.split('.');
  if (group === 'stockRequests' && field) {
    return { ...settings, approvalRequirements: { ...settings.approvalRequirements, stockRequests: { ...settings.approvalRequirements.stockRequests, [field]: value } } };
  }
  if (group === 'imports' && field) {
    return { ...settings, approvalRequirements: { ...settings.approvalRequirements, imports: { ...settings.approvalRequirements.imports, [field]: value } } };
  }
  if (group === 'shipmentReceipt' || group === 'manufacturing' || group === 'departmentIssue' || group === 'departmentReturn') {
    return { ...settings, approvalRequirements: { ...settings.approvalRequirements, [group]: value } };
  }
  return settings;
}

export function SystemSettingsForm() {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: queryKeys.notifications.settings(), queryFn: notificationsService.getSettings });
  const [draft, setDraft] = useState(DEFAULT_SETTINGS);
  const [notice, setNotice] = useState<string | null>(null);

  // OpenRouter AI Bill Scanning settings state
  const aiSettingsQuery = useQuery({
    queryKey: ['admin', 'ai-settings'],
    queryFn: () => apiClient.get<AiSettingsResponse>(endpoints.admin.aiSettings()),
  });
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiModel, setAiModel] = useState('openrouter/free');
  const [aiRerankModel, setAiRerankModel] = useState('openrouter/free');
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (aiSettingsQuery.data) {
      setAiEnabled(aiSettingsQuery.data.enabled);
      setAiModel(aiSettingsQuery.data.model);
      setAiRerankModel(aiSettingsQuery.data.rerankModel);
    }
  }, [aiSettingsQuery.data]);

  const saveAiMutation = useMutation({
    mutationFn: (payload: {
      enabled?: boolean;
      model?: string;
      rerankModel?: string;
      apiKey?: string;
      clearApiKey?: boolean;
    }) => apiClient.patch<AiSettingsResponse>(endpoints.admin.aiSettings(), payload),
    onSuccess: async (updated) => {
      setAiApiKeyInput('');
      setAiError(null);
      setAiNotice('OpenRouter AI settings saved.');
      setAiTestResult(null);
      queryClient.setQueryData(['admin', 'ai-settings'], updated);
    },
    onError: (err) => {
      setAiNotice(null);
      setAiError(err instanceof Error ? err.message : 'Could not save AI settings.');
    },
  });

  const testAiMutation = useMutation({
    mutationFn: () =>
      apiClient.post<{ ok: boolean; message: string; label?: string }>(
        endpoints.admin.testAiSettings(),
        aiApiKeyInput.trim() ? { apiKey: aiApiKeyInput.trim() } : {},
      ),
    onSuccess: (res) => {
      setAiTestResult({
        ok: res.ok,
        message: res.label ? `${res.message} (Key: ${res.label})` : res.message,
      });
    },
    onError: (err) => {
      setAiTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Key test failed.',
      });
    },
  });

  useEffect(() => {
    if (settingsQuery.data) setDraft(settingsQuery.data);
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: notificationsService.updateSettings,
    onSuccess: async (settings) => {
      setDraft(settings);
      setNotice('Settings saved.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.settings() });
    },
  });

  const save = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    saveMutation.mutate(draft);
  };

  if (settingsQuery.isLoading) return <LoadingState message="Loading system settings..." />;
  if (settingsQuery.error) return <ErrorState message={settingsQuery.error instanceof Error ? settingsQuery.error.message : 'Could not load system settings.'} onRetry={() => settingsQuery.refetch()} />;

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="System Settings" />
      {notice && <div role="status" className="rounded-lg border border-[#bbf7d0] bg-[#ecfdf3] p-3 text-sm text-[#18794e]">{notice}</div>}
      {saveMutation.error && <div role="alert" className="rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-sm text-[#b42318]">{saveMutation.error instanceof Error ? saveMutation.error.message : 'Could not save settings.'}</div>}

      <form onSubmit={save} className="space-y-4">
        <section className="space-y-3 rounded-xl border border-[#dbe3ee] bg-white p-4">
          <div>
            <h2 className="text-base font-semibold text-[#172033]">Approval Requirements</h2>
            <p className="mt-1 text-sm text-[#5b6678]">Select which workflows require Super Admin review before updating stock balances.</p>
          </div>
          <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 pt-1">
            {APPROVAL_LABELS.map(([key, label]) => {
              const [group, field] = key.split('.');
              const enabled = field
                ? Boolean((draft.approvalRequirements[group as 'stockRequests' | 'imports'] as Record<string, boolean>)[field])
                : Boolean(draft.approvalRequirements[group as 'shipmentReceipt' | 'manufacturing' | 'departmentIssue' | 'departmentReturn']);
              return (
                <div key={key} className="p-2.5 rounded-lg border border-slate-100 bg-slate-50/50 hover:bg-slate-50 transition-colors">
                  <label className="flex items-start gap-2.5 text-sm font-medium text-[#172033] cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
                      checked={enabled}
                      onChange={(event) => setDraft((current) => setApprovalRequirement(current, key, event.target.checked))}
                    />
                    <div>
                      <span>{label}</span>
                      <p className="text-[11px] font-normal text-slate-500 mt-0.5">
                        {enabled ? 'Requires Super Admin review' : 'Automatic approval & posting'}
                      </p>
                    </div>
                  </label>
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-[#dbe3ee] bg-white p-4">
          <div>
            <h2 className="text-base font-semibold text-[#172033]">Shipment receipt confirmation</h2>
            <p className="mt-1 text-sm text-[#5b6678]">When enabled, an approved dispatch waits for the project to confirm the received quantities. When disabled, stock transfers to the project atomically when the dispatch is approved.</p>
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm text-[#172033]">
            <input type="checkbox" checked={draft.receiptConfirmationEnabled} onChange={(event) => setDraft({ ...draft, receiptConfirmationEnabled: event.target.checked })} />
            Require receipt confirmation
          </label>
        </section>

        <section className="space-y-3 rounded-xl border border-[#dbe3ee] bg-white p-4">
          <div><h2 className="text-base font-semibold text-[#172033]">Notification sound</h2><p className="mt-1 text-sm text-[#5b6678]">Sound is off by default.</p></div>
          <label className="flex min-h-11 items-center gap-3 text-sm text-[#172033]"><input type="checkbox" checked={draft.soundEnabled} onChange={(event) => setDraft({ ...draft, soundEnabled: event.target.checked })} />Play sound for in-app notifications</label>
        </section>

        <section className="space-y-3 rounded-xl border border-[#dbe3ee] bg-white p-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#172033]">Measurement Units &amp; Packaging Formats</h2>
              <p className="mt-1 text-sm text-[#5b6678]">
                Manage global standard units (vials, boxes, packs, volumes, weights) available across catalog items and requests.
              </p>
            </div>
            <Link
              href="/catalog?tab=UNITS"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors border border-blue-200 shrink-0"
            >
              <span>📏 Open Units Directory →</span>
            </Link>
          </div>
        </section>

        <div className="flex justify-end"><Button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Saving...' : 'Save settings'}</Button></div>
      </form>

      {/* OpenRouter Free AI Bill Scanning Configuration */}
      <section className="space-y-4 rounded-xl border border-[#dbe3ee] bg-white p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#172033]">AI Bill &amp; Invoice Scanning (OpenRouter)</h2>
            <p className="mt-1 text-sm text-[#5b6678]">
              Configure an OpenRouter API key (free-tier models supported) to scan PDF/image bills and select exact catalog products from Top-5 fuzzy matches. Falls back to local browser OCR if unconfigured.
            </p>
          </div>
          {aiSettingsQuery.data && (
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ${
                aiSettingsQuery.data.hasApiKey || aiSettingsQuery.data.hasEnvFallback
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {aiSettingsQuery.data.hasApiKey
                ? `Key Saved (${aiSettingsQuery.data.apiKeyMasked})`
                : aiSettingsQuery.data.hasEnvFallback
                  ? 'Using Env Key'
                  : 'No Key (Local OCR Fallback)'}
            </span>
          )}
        </div>

        {aiNotice && <div role="status" className="rounded-lg border border-[#bbf7d0] bg-[#ecfdf3] p-3 text-xs text-[#18794e]">{aiNotice}</div>}
        {aiError && <div role="alert" className="rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-xs text-[#b42318]">{aiError}</div>}
        {aiTestResult && (
          <div
            role="status"
            className={`rounded-lg border p-3 text-xs ${
              aiTestResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {aiTestResult.message}
          </div>
        )}

        <label className="flex items-center gap-2.5 text-sm font-medium text-[#172033] cursor-pointer">
          <input
            type="checkbox"
            checked={aiEnabled}
            onChange={(e) => setAiEnabled(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 h-4 w-4"
          />
          Enable OpenRouter AI for bill/invoice scanning &amp; Top-5 product selection
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              OpenRouter API Key {aiSettingsQuery.data?.hasApiKey ? '(leave blank to keep existing key)' : ''}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                autoComplete="off"
                value={aiApiKeyInput}
                onChange={(e) => setAiApiKeyInput(e.target.value)}
                placeholder={aiSettingsQuery.data?.hasApiKey ? `Saved: ${aiSettingsQuery.data.apiKeyMasked}` : 'sk-or-v1-...'}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={testAiMutation.isPending}
                onClick={() => {
                  setAiTestResult(null);
                  testAiMutation.mutate();
                }}
              >
                {testAiMutation.isPending ? 'Testing...' : 'Test Key'}
              </Button>
              {aiSettingsQuery.data?.hasApiKey && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={saveAiMutation.isPending}
                  onClick={() => saveAiMutation.mutate({ clearApiKey: true })}
                >
                  Clear Key
                </Button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Primary Vision / Extraction Model
            </label>
            <select
              value={OPENROUTER_VISION_PRESETS.some((p) => p.value === aiModel) ? aiModel : '__custom__'}
              onChange={(e) => {
                if (e.target.value !== '__custom__') setAiModel(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-500 focus:outline-none mb-1.5"
            >
              {OPENROUTER_VISION_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
              <option value="__custom__">Custom OpenRouter Model ID</option>
            </select>
            <input
              type="text"
              value={aiModel}
              onChange={(e) => setAiModel(e.target.value)}
              placeholder="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Top-5 Selection / Rerank Model
            </label>
            <input
              type="text"
              value={aiRerankModel}
              onChange={(e) => setAiRerankModel(e.target.value)}
              placeholder="nvidia/nemotron-3-ultra-550b-a55b:free"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Text model used in Pass 2 to choose the exact product &amp; unit from the Top-5 fuzzy shortlist.
            </p>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Button
            type="button"
            disabled={saveAiMutation.isPending}
            onClick={() =>
              saveAiMutation.mutate({
                enabled: aiEnabled,
                model: aiModel,
                rerankModel: aiRerankModel,
                ...(aiApiKeyInput.trim() ? { apiKey: aiApiKeyInput.trim() } : {}),
              })
            }
          >
            {saveAiMutation.isPending ? 'Saving AI Settings...' : 'Save AI Settings'}
          </Button>
        </div>
      </section>
    </div>
  );
}

export default SystemSettingsForm;
