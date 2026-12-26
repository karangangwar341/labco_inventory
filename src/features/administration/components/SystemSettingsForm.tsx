'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../../components/layout/PageHeader';
import { Button } from '../../../components/ui/Button';
import { Select } from '../../../components/ui/Select';
import { ErrorState } from '../../../components/feedback/ErrorState';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { notificationsService } from '../../notifications/notifications.service';
import { NotificationSettings } from '../../notifications/notifications.types';
import { queryKeys } from '../../../lib/query/query-keys';
import { apiClient } from '../../../lib/api/client';
import { endpoints } from '../../../lib/api/endpoints';
import { backupsService } from '../../backups/backups.service';
import type { DatabaseRestoreResult } from '../../backups/backups.types';

type AiProviderPreference = 'AUTO' | 'GEMINI' | 'OPENAI' | 'OPENROUTER' | 'LOCAL';

interface AiSettingsResponse {
  enabled: boolean;
  providerPreference: AiProviderPreference;
  textOnlyOcrMode: boolean;
  model: string;
  rerankModel: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasEnvFallback: boolean;
  geminiModel: string;
  hasGeminiKey: boolean;
  geminiKeyMasked: string | null;
  hasGeminiEnvFallback: boolean;
  openaiModel: string;
  hasOpenaiKey: boolean;
  openaiKeyMasked: string | null;
  hasOpenaiEnvFallback: boolean;
}

const GEMINI_PRESETS = [
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast & Direct PDF/Image)' },
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Complex Invoices)' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
];

const OPENAI_PRESETS = [
  { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini (Recommended · Lowest Tokens)' },
  { value: 'gpt-4o-mini', label: 'GPT-4o Mini (Low Cost, High Displayed Image Token Counter)' },
  { value: 'gpt-4o', label: 'GPT-4o (High Accuracy)' },
];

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
    manufacturing: true,
    departmentIssue: true,
    departmentReturn: true,
    processLog: true,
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
  ['departmentReturn', 'Department returns'],
  ['processLog', 'Daily process logs'],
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
  if (group === 'shipmentReceipt' || group === 'manufacturing' || group === 'departmentIssue' || group === 'departmentReturn' || group === 'processLog') {
    return { ...settings, approvalRequirements: { ...settings.approvalRequirements, [group]: value } };
  }
  return settings;
}

export function SystemSettingsForm() {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: queryKeys.notifications.settings(), queryFn: notificationsService.getSettings });
  const [draft, setDraft] = useState(DEFAULT_SETTINGS);
  const [notice, setNotice] = useState<string | null>(null);

  // AI Bill Scanning settings state (Gemini / ChatGPT / OpenRouter)
  const aiSettingsQuery = useQuery({
    queryKey: ['admin', 'ai-settings'],
    queryFn: () => apiClient.get<AiSettingsResponse>(endpoints.admin.aiSettings()),
  });
  const [aiEnabled, setAiEnabled] = useState(true);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [providerPreference, setProviderPreference] = useState<AiProviderPreference>('AUTO');
  const [textOnlyOcrMode, setTextOnlyOcrMode] = useState(false);
  const [geminiModel, setGeminiModel] = useState('gemini-2.5-flash');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [openaiModel, setOpenaiModel] = useState('gpt-4.1-mini');
  const [openaiKeyInput, setOpenaiKeyInput] = useState('');
  const [aiModel, setAiModel] = useState('openrouter/free');
  const [aiRerankModel, setAiRerankModel] = useState('openrouter/free');
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Database backup & restore state
  const [showRestorePanel, setShowRestorePanel] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restoreTempPassword, setRestoreTempPassword] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<DatabaseRestoreResult | null>(null);

  const restoreMutation = useMutation({
    mutationFn: () => {
      if (!restoreFile) throw new Error('Please choose a .json or .zip backup file first.');
      return backupsService.restoreBackup({
        file: restoreFile,
        confirmPhrase: restoreConfirm.trim(),
        temporaryPasswordForNewUsers: restoreTempPassword.trim() || undefined,
      });
    },
    onSuccess: async (res) => {
      setRestoreError(null);
      setRestoreResult(res);
      setRestoreFile(null);
      setRestoreConfirm('');
      setRestoreTempPassword('');
      await queryClient.invalidateQueries();
    },
    onError: (err) => {
      setRestoreResult(null);
      setRestoreError(err instanceof Error ? err.message : 'Database restore failed.');
    },
  });

  useEffect(() => {
    if (aiSettingsQuery.data) {
      setAiEnabled(aiSettingsQuery.data.enabled);
      setProviderPreference(aiSettingsQuery.data.providerPreference || 'AUTO');
      setTextOnlyOcrMode(Boolean(aiSettingsQuery.data.textOnlyOcrMode));
      setGeminiModel(aiSettingsQuery.data.geminiModel || 'gemini-2.5-flash');
      setOpenaiModel(aiSettingsQuery.data.openaiModel || 'gpt-4.1-mini');
      setAiModel(aiSettingsQuery.data.model);
      setAiRerankModel(aiSettingsQuery.data.rerankModel);
    }
  }, [aiSettingsQuery.data]);

  const saveAiMutation = useMutation({
    mutationFn: (payload: {
      enabled?: boolean;
      providerPreference?: AiProviderPreference;
      textOnlyOcrMode?: boolean;
      model?: string;
      rerankModel?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      geminiModel?: string;
      geminiApiKey?: string;
      clearGeminiApiKey?: boolean;
      openaiModel?: string;
      openaiApiKey?: string;
      clearOpenaiApiKey?: boolean;
    }) => apiClient.patch<AiSettingsResponse>(endpoints.admin.aiSettings(), payload),
    onSuccess: async (updated) => {
      setAiApiKeyInput('');
      setGeminiKeyInput('');
      setOpenaiKeyInput('');
      setAiError(null);
      setAiNotice('AI bill scanning settings saved.');
      setAiTestResult(null);
      queryClient.setQueryData(['admin', 'ai-settings'], updated);
    },
    onError: (err) => {
      setAiNotice(null);
      setAiError(err instanceof Error ? err.message : 'Could not save AI settings.');
    },
  });

  const testAiMutation = useMutation({
    mutationFn: (params: {
      provider: 'gemini' | 'openai' | 'openrouter';
      apiKey?: string;
      model?: string;
    }) =>
      apiClient.post<{ ok: boolean; message: string; label?: string }>(
        endpoints.admin.testAiSettings(),
        params,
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
                : Boolean(draft.approvalRequirements[group as 'shipmentReceipt' | 'manufacturing' | 'departmentIssue' | 'departmentReturn' | 'processLog']);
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
                        {enabled ? 'Requires Super Admin review' : 'Updates stock immediately'}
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
            <p className="mt-1 text-sm text-[#5b6678]">When enabled, a sent dispatch waits for the project to confirm what arrived. When disabled, stock moves to the project right away when approved.</p>
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm text-[#172033]">
            <input type="checkbox" checked={draft.receiptConfirmationEnabled} onChange={(event) => setDraft({ ...draft, receiptConfirmationEnabled: event.target.checked })} />
            Require receipt confirmation
          </label>
        </section>

        <section className="space-y-3 rounded-xl border border-[#dbe3ee] bg-white p-4">
          <div><h2 className="text-base font-semibold text-[#172033]">Notification sound</h2></div>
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
              <span>Open Units →</span>
            </Link>
          </div>
        </section>

        <div className="flex justify-end"><Button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Saving...' : 'Save settings'}</Button></div>
      </form>

      {/* AI Bill & Invoice Scanning Configuration (Collapsed by default) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAiSettings((prev) => !prev)}
          aria-expanded={showAiSettings}
          className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <svg
                className={`w-4 h-4 text-slate-400 transition-transform duration-150 shrink-0 ${
                  showAiSettings ? 'rotate-90 text-blue-600' : ''
                }`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
              <h2 className="text-sm font-semibold text-slate-900">
                Bill &amp; Invoice Scanning
              </h2>
            </div>
            <p className="mt-0.5 pl-6 text-xs text-slate-500">
              {showAiSettings
                ? 'Choose a scanning service and manage saved keys.'
                : 'Click to configure automatic bill scanning.'}
            </p>
          </div>
          {aiSettingsQuery.data && (
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ${
                aiSettingsQuery.data.hasGeminiKey ||
                aiSettingsQuery.data.hasGeminiEnvFallback ||
                aiSettingsQuery.data.hasOpenaiKey ||
                aiSettingsQuery.data.hasOpenaiEnvFallback ||
                aiSettingsQuery.data.hasApiKey ||
                aiSettingsQuery.data.hasEnvFallback
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {aiSettingsQuery.data.hasGeminiKey || aiSettingsQuery.data.hasGeminiEnvFallback
                ? 'Gemini Ready'
                : aiSettingsQuery.data.hasOpenaiKey || aiSettingsQuery.data.hasOpenaiEnvFallback
                  ? 'ChatGPT Ready'
                  : aiSettingsQuery.data.hasApiKey || aiSettingsQuery.data.hasEnvFallback
                    ? 'OpenRouter Ready'
                    : 'Local OCR Fallback'}
            </span>
          )}
        </button>

        {showAiSettings && (
          <div className="p-4 pt-3 border-t border-slate-100 space-y-4 animate-fade-in">

        {aiNotice && <div role="status" className="rounded-lg border border-[#bbf7d0] bg-[#ecfdf3] p-3 text-xs text-[#18794e]">{aiNotice}</div>}
        {aiError && <div role="alert" className="rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-xs text-[#b42318]">{aiError}</div>}
        <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
          Saved keys are hidden after saving and are never included in backups.
        </div>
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

        <div className="grid gap-4 sm:grid-cols-2 items-start rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 text-sm font-medium text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 h-4 w-4"
              />
              Enable AI bill &amp; invoice scanning
            </label>

            <label className="flex items-start gap-2.5 text-xs font-medium text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={textOnlyOcrMode}
                onChange={(e) => setTextOnlyOcrMode(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 h-4 w-4 shrink-0"
              />
              <div>
                <span>Send text only (lower cost)</span>
                <p className="text-[11px] font-normal text-slate-500 mt-0.5">
                  Reads text on your device before scanning instead of sending the full image.
                </p>
              </div>
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Scanning service
            </label>
            <Select
              value={providerPreference}
              onChange={(e) => setProviderPreference(e.target.value as AiProviderPreference)}
              className="font-medium"
            >
              <option value="AUTO">Automatic (recommended)</option>
              <option value="GEMINI">Google Gemini</option>
              <option value="OPENAI">ChatGPT (OpenAI)</option>
              <option value="OPENROUTER">OpenRouter</option>
              <option value="LOCAL">Basic offline scan only</option>
            </Select>
          </div>
        </div>

        {/* Option 1: Google Gemini & ChatGPT Direct Native PDF/Image Providers */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Google Gemini */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-3 bg-white">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Google Gemini (Native PDF &amp; Image)</h3>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                {aiSettingsQuery.data?.hasGeminiKey
                  ? `Saved (${aiSettingsQuery.data.geminiKeyMasked})`
                  : aiSettingsQuery.data?.hasGeminiEnvFallback
                    ? 'Using Env Key'
                    : 'Not Configured'}
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Gemini API Key {aiSettingsQuery.data?.hasGeminiKey ? '(leave blank to keep existing)' : ''}
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  name="gemini_api_key_writeonly"
                  autoComplete="new-password"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  placeholder={aiSettingsQuery.data?.hasGeminiKey ? `Saved: ${aiSettingsQuery.data.geminiKeyMasked}` : 'AIza...'}
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testAiMutation.isPending}
                  onClick={() => {
                    setAiTestResult(null);
                    testAiMutation.mutate({
                      provider: 'gemini',
                      ...(geminiKeyInput.trim() ? { apiKey: geminiKeyInput.trim() } : {}),
                      model: geminiModel,
                    });
                  }}
                >
                  Test
                </Button>
                {aiSettingsQuery.data?.hasGeminiKey && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={saveAiMutation.isPending}
                    onClick={() => saveAiMutation.mutate({ clearGeminiApiKey: true })}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Gemini Model</label>
              <Select
                size="sm"
                wrapperClassName="mb-1.5"
                value={GEMINI_PRESETS.some((p) => p.value === geminiModel) ? geminiModel : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setGeminiModel(e.target.value);
                }}
              >
                {GEMINI_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
                <option value="__custom__">Custom Gemini Model</option>
              </Select>
              <input
                type="text"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* OpenAI / ChatGPT */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-3 bg-white">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">OpenAI / ChatGPT (Native PDF &amp; Image)</h3>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                {aiSettingsQuery.data?.hasOpenaiKey
                  ? `Saved (${aiSettingsQuery.data.openaiKeyMasked})`
                  : aiSettingsQuery.data?.hasOpenaiEnvFallback
                    ? 'Using Env Key'
                    : 'Not Configured'}
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                OpenAI API Key {aiSettingsQuery.data?.hasOpenaiKey ? '(leave blank to keep existing)' : ''}
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  name="openai_api_key_writeonly"
                  autoComplete="new-password"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  value={openaiKeyInput}
                  onChange={(e) => setOpenaiKeyInput(e.target.value)}
                  placeholder={aiSettingsQuery.data?.hasOpenaiKey ? `Saved: ${aiSettingsQuery.data.openaiKeyMasked}` : 'sk-...'}
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testAiMutation.isPending}
                  onClick={() => {
                    setAiTestResult(null);
                    testAiMutation.mutate({
                      provider: 'openai',
                      ...(openaiKeyInput.trim() ? { apiKey: openaiKeyInput.trim() } : {}),
                      model: openaiModel,
                    });
                  }}
                >
                  Test
                </Button>
                {aiSettingsQuery.data?.hasOpenaiKey && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={saveAiMutation.isPending}
                    onClick={() => saveAiMutation.mutate({ clearOpenaiApiKey: true })}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ChatGPT Model</label>
              <Select
                size="sm"
                wrapperClassName="mb-1.5"
                value={OPENAI_PRESETS.some((p) => p.value === openaiModel) ? openaiModel : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setOpenaiModel(e.target.value);
                }}
              >
                {OPENAI_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
                <option value="__custom__">Custom OpenAI Model</option>
              </Select>
              <input
                type="text"
                value={openaiModel}
                onChange={(e) => setOpenaiModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-blue-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Tip: OpenAI applies a 33× token multiplier on <span className="font-mono">gpt-4o-mini</span> images (~14k–25k tokens/bill); choose <span className="font-mono">gpt-4.1-mini</span> or Gemini 2.5 Flash (~3k–5k tokens/bill).
              </p>
              {openaiModel === 'gpt-4o-mini' && (
                <p className="text-[11px] text-amber-700 font-medium mt-1">
                  Currently set to gpt-4o-mini (high image token multiplier). Switch to gpt-4.1-mini above and click Save AI Settings to cut token count by ~4–5×.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Option 2: OpenRouter */}
        <div className="rounded-xl border border-slate-200 p-3.5 space-y-3 bg-white">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">OpenRouter (Fallback / Free-Tier Router)</h3>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              {aiSettingsQuery.data?.hasApiKey
                ? `Saved (${aiSettingsQuery.data.apiKeyMasked})`
                : aiSettingsQuery.data?.hasEnvFallback
                  ? 'Using Env Key'
                  : 'Not Configured'}
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                OpenRouter API Key {aiSettingsQuery.data?.hasApiKey ? '(leave blank to keep existing key)' : ''}
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  name="openrouter_api_key_writeonly"
                  autoComplete="new-password"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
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
                    testAiMutation.mutate({
                      provider: 'openrouter',
                      ...(aiApiKeyInput.trim() ? { apiKey: aiApiKeyInput.trim() } : {}),
                    });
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
              <Select
                wrapperClassName="mb-1.5"
                value={OPENROUTER_VISION_PRESETS.some((p) => p.value === aiModel) ? aiModel : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setAiModel(e.target.value);
                }}
              >
                {OPENROUTER_VISION_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
                <option value="__custom__">Custom OpenRouter Model ID</option>
              </Select>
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
                Fallback Rerank Model (for &gt;450 products)
              </label>
              <input
                type="text"
                value={aiRerankModel}
                onChange={(e) => setAiRerankModel(e.target.value)}
                placeholder="nvidia/nemotron-3-ultra-550b-a55b:free"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Used only when the catalog exceeds 450 products and falls back to fuzzy shortlist reranking.
              </p>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Button
            type="button"
            disabled={saveAiMutation.isPending}
            onClick={() =>
              saveAiMutation.mutate({
                enabled: aiEnabled,
                providerPreference,
                textOnlyOcrMode,
                geminiModel,
                openaiModel,
                model: aiModel,
                rerankModel: aiRerankModel,
                ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
                ...(openaiKeyInput.trim() ? { openaiApiKey: openaiKeyInput.trim() } : {}),
                ...(aiApiKeyInput.trim() ? { apiKey: aiApiKeyInput.trim() } : {}),
              })
            }
          >
            {saveAiMutation.isPending ? 'Saving AI Settings...' : 'Save AI Settings'}
          </Button>
        </div>
          </div>
        )}
      </section>

      {/* Database Backup & Restore (Collapsed by default) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowRestorePanel((prev) => !prev)}
          aria-expanded={showRestorePanel}
          className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <svg
                className={`w-4 h-4 text-slate-400 transition-transform duration-150 shrink-0 ${
                  showRestorePanel ? 'rotate-90 text-blue-600' : ''
                }`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
              <h2 className="text-sm font-semibold text-slate-900">
                Database Backup &amp; Restore
              </h2>
            </div>
            <p className="mt-0.5 pl-6 text-xs text-slate-500">
              {showRestorePanel
                ? 'Upload a Labco backup (.json or .zip) to restore all projects, catalog, stock, and history.'
                : 'Restore all data into a new or existing database from a downloaded backup.'}
            </p>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
            Super Admin Only
          </span>
        </button>

        {showRestorePanel && (
          <div className="p-4 pt-3 border-t border-slate-100 space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 space-y-1">
              <p className="font-semibold">This replaces current operational data with the uploaded backup.</p>
              <p>
                Restores projects, warehouses, catalog, stock balances, transaction ledger, requests,
                shipments, production runs, departments, staff logs, process logs, and settings.
                Existing logins, password hashes, and saved AI keys are kept safe.
              </p>
            </div>

            {restoreError && (
              <div role="alert" className="rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-xs text-[#b42318]">
                {restoreError}
              </div>
            )}

            {restoreResult && (
              <div role="status" className="rounded-lg border border-[#bbf7d0] bg-[#ecfdf3] p-3 text-xs text-[#18794e] space-y-2">
                <p className="font-semibold">
                  Database restored successfully from backup exported{' '}
                  {restoreResult.backupExportedAt
                    ? new Date(restoreResult.backupExportedAt).toLocaleString()
                    : 'previously'}{' '}
                  (v{restoreResult.formatVersion}).
                </p>
                <p>
                  Restored {restoreResult.restoredCounts.projects ?? 0} projects,{' '}
                  {restoreResult.restoredCounts.warehouses ?? 0} warehouses,{' '}
                  {restoreResult.restoredCounts.products ?? 0} products,{' '}
                  {restoreResult.restoredCounts.inventoryBalances ?? 0} stock balances, and{' '}
                  {restoreResult.restoredCounts.ledgerTransactions ?? 0} transactions.
                </p>
                {restoreResult.warnings.length > 0 && (
                  <ul className="list-disc pl-4 space-y-0.5 text-amber-800">
                    {restoreResult.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Backup File (.json or .zip)
                </label>
                <input
                  type="file"
                  accept=".json,.zip,application/json,application/zip"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setRestoreFile(f);
                    setRestoreError(null);
                  }}
                  className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                />
                {restoreFile && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Selected: <span className="font-medium text-slate-800">{restoreFile.name}</span> (
                    {(restoreFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Temporary password for new accounts (optional)
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={restoreTempPassword}
                  onChange={(e) => setRestoreTempPassword(e.target.value)}
                  placeholder="Min 8 characters (only used if account missing)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Leave blank to assign a random password to newly restored users.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Type <span className="font-mono text-rose-700">RESTORE DATABASE</span> to confirm
                </label>
                <input
                  type="text"
                  value={restoreConfirm}
                  onChange={(e) => setRestoreConfirm(e.target.value)}
                  placeholder="RESTORE DATABASE"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-rose-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Link
                href="/backups"
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                Download a fresh backup first →
              </Link>
              <Button
                type="button"
                variant="danger"
                isLoading={restoreMutation.isPending}
                loadingText="Restoring database..."
                disabled={!restoreFile || restoreConfirm.trim() !== 'RESTORE DATABASE' || restoreMutation.isPending}
                onClick={() => {
                  setRestoreError(null);
                  setRestoreResult(null);
                  restoreMutation.mutate();
                }}
              >
                Restore Database
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default SystemSettingsForm;
