'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { queryKeys } from '@/lib/query/query-keys';
import { processesService } from '../processes.service';
import type {
  ProcessConsumableCalcMode,
  ProcessDefinition,
  ProcessFieldConfig,
  ProcessStarterTemplate,
} from '../processes.types';

interface ProductOption {
  id: string;
  name: string;
  brand?: string | null;
  units?: Array<{ id: string; unitName: string; status?: string }>;
}

interface RuleDraft {
  key: string;
  productId: string;
  unitId: string;
  calcMode: ProcessConsumableCalcMode;
  matchItemType: string;
  quantityPerUnit: string;
  label: string;
}

const FIELD_TOGGLES: Array<{ key: keyof Omit<ProcessFieldConfig, 'itemTypePresets'>; label: string }> = [
  { key: 'cycleNo', label: 'Cycle / Load / Serial No.' },
  { key: 'cartridgeNo', label: 'Cartridge No.' },
  { key: 'cartridgeExpiry', label: 'Cartridge Expiry Date' },
  { key: 'receiptTime', label: 'Instrument Receipt Time' },
  { key: 'startTime', label: 'Start Time' },
  { key: 'sterilizeTime', label: 'Sterilize Time' },
  { key: 'endTime', label: 'End / Cycle Time' },
  { key: 'outTime', label: 'Instrument Out Time & Date' },
  { key: 'temperature', label: 'Temperature (°C)' },
  { key: 'sterilizationDuration', label: 'Sterilization Duration' },
  { key: 'errorNote', label: 'Error Code / Note' },
  { key: 'validationCode', label: 'Validation Sticker Code & Pass/Fail' },
  { key: 'validationPhoto', label: 'Indicator Sticker Photo Upload' },
  { key: 'issuedQtyColumn', label: 'Issued Qty Column (Exchange Book)' },
  { key: 'signatures', label: 'Tech & Ward Staff Signatures' },
];

const CALC_MODE_OPTIONS = [
  { value: 'PER_CYCLE', label: 'Per Cycle / Load' },
  { value: 'PER_ITEM_TOTAL', label: 'Per Total Items in Load' },
  { value: 'PER_ITEM_MATCH', label: 'Per Matched Item Type' },
  { value: 'MANUAL', label: 'Manual Entry (e.g. Cartridge)' },
];

let ruleSeq = 1;
const rKey = () => `r-${ruleSeq++}`;

export function ProcessDefinitionsManager({
  projectId,
  definitions,
  products,
}: {
  projectId?: string;
  definitions: ProcessDefinition[];
  products: ProductOption[];
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>(definitions[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: queryKeys.processes.templates(),
    queryFn: () => processesService.getTemplates(),
    staleTime: 30 * 60 * 1000,
  });

  const selected = useMemo(
    () => definitions.find((d) => d.id === selectedId) ?? definitions[0] ?? null,
    [definitions, selectedId],
  );

  const [editName, setEditName] = useState('');
  const [editTracksInventory, setEditTracksInventory] = useState(true);
  const [editPresets, setEditPresets] = useState('');
  const [editFields, setEditFields] = useState<ProcessFieldConfig | null>(null);
  const [ruleDrafts, setRuleDrafts] = useState<RuleDraft[]>([]);

  React.useEffect(() => {
    if (!selected) return;
    setSelectedId(selected.id);
    setEditName(selected.name);
    setEditTracksInventory(selected.tracksInventory);
    setEditFields(selected.fieldConfigJson);
    setEditPresets((selected.fieldConfigJson.itemTypePresets || []).join(', '));
    setRuleDrafts(
      selected.rules.map((r) => ({
        key: rKey(),
        productId: r.productId,
        unitId: r.unitId,
        calcMode: r.calcMode,
        matchItemType: r.matchItemType ?? '',
        quantityPerUnit: String(r.quantityPerUnit),
        label: r.label ?? '',
      })),
    );
  }, [selected]);

  const productOptions = useMemo(
    () => products.map((p) => ({ value: p.id, label: p.brand ? `${p.name} (${p.brand})` : p.name })),
    [products],
  );

  const createFromTemplateMutation = useMutation({
    mutationFn: (tpl: ProcessStarterTemplate) =>
      processesService.createDefinition({ projectId, starterTemplate: tpl.key }),
    onSuccess: async (created) => {
      setErrorMsg(null);
      setFeedback(`Added "${created.name}" template. Map your consumable rules below.`);
      setSelectedId(created.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.processes.all });
    },
    onError: (err: unknown) => {
      setFeedback(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create process');
    },
  });

  const createCustomMutation = useMutation({
    mutationFn: () =>
      processesService.createDefinition({
        projectId,
        name: newName.trim(),
        code: newCode.trim() || undefined,
      }),
    onSuccess: async (created) => {
      setNewName('');
      setNewCode('');
      setErrorMsg(null);
      setFeedback(`Created custom process "${created.name}".`);
      setSelectedId(created.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.processes.all });
    },
    onError: (err: unknown) => {
      setFeedback(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create custom process');
    },
  });

  const saveConfigMutation = useMutation({
    mutationFn: async () => {
      if (!selected || !editFields) return;
      const presets = editPresets
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await processesService.updateDefinition(selected.id, {
        name: editName.trim(),
        tracksInventory: editTracksInventory,
        fieldConfig: {
          ...editFields,
          itemTypePresets: presets,
        },
      });

      const validRules = ruleDrafts.filter((r) => r.productId && r.unitId);
      await processesService.replaceRules(
        selected.id,
        validRules.map((r, idx) => ({
          productId: r.productId,
          unitId: r.unitId,
          calcMode: r.calcMode,
          matchItemType: r.calcMode === 'PER_ITEM_MATCH' ? r.matchItemType.trim() : null,
          quantityPerUnit: r.quantityPerUnit === '' ? '0' : r.quantityPerUnit,
          label: r.label.trim() || null,
          sortOrder: idx,
        })),
      );
    },
    onSuccess: async () => {
      setErrorMsg(null);
      setFeedback('Process settings and consumable rules saved.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.processes.all });
    },
    onError: (err: unknown) => {
      setFeedback(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save process configuration');
    },
  });

  const existingCodes = useMemo(() => new Set(definitions.map((d) => d.code.toUpperCase())), [definitions]);

  const addRuleRow = () => {
    const first = products[0];
    const firstUnit = first?.units?.find((u) => u.status !== 'SUPERSEDED');
    setRuleDrafts((prev) => [
      ...prev,
      {
        key: rKey(),
        productId: first?.id ?? '',
        unitId: firstUnit?.id ?? '',
        calcMode: 'PER_ITEM_MATCH',
        matchItemType: editPresets.split(',')[0]?.trim() || 'Drum',
        quantityPerUnit: '1',
        label: '',
      },
    ]);
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Starter Templates */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Quick-Start Register Templates</CardTitle>
          <CardDescription>Add pre-configured CSSD registers or create a custom daily process.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(templatesQuery.data ?? []).map((tpl) => {
              const exists = existingCodes.has(tpl.code.toUpperCase());
              return (
                <div
                  key={tpl.key}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{tpl.name}</span>
                      <Badge variant={tpl.tracksInventory ? 'primary' : 'neutral'} size="sm">
                        {tpl.tracksInventory ? 'Stock-Out' : 'Log Only'}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{tpl.description}</p>
                  </div>
                  <Button
                    variant={exists ? 'ghost' : 'secondary'}
                    size="sm"
                    disabled={exists || createFromTemplateMutation.isPending}
                    onClick={() => createFromTemplateMutation.mutate(tpl)}
                  >
                    {exists ? 'Already Added' : `+ Add ${tpl.name}`}
                  </Button>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-slate-100">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Custom process name (e.g. Washer Disinfector)"
              className="flex-1 h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            <input
              type="text"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="Code (optional)"
              className="w-full sm:w-40 h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!newName.trim() || createCustomMutation.isPending}
              onClick={() => createCustomMutation.mutate()}
            >
              + Create Custom
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Active Process Configuration */}
      {selected && editFields && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-sm">Configure Process &amp; Consumable Rules</CardTitle>
                <CardDescription>Select a process to adjust form fields and automatic stock-out formulas.</CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {definitions.map((def) => (
                  <button
                    key={def.id}
                    type="button"
                    onClick={() => setSelectedId(def.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selected.id === def.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {def.name}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Process Name</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Item Type Presets <span className="font-normal text-slate-400">(comma-separated)</span>
                </label>
                <input
                  type="text"
                  value={editPresets}
                  onChange={(e) => setEditPresets(e.target.value)}
                  placeholder="Drum, Tray, Instrument Set, BI Test, PCD Test"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={editTracksInventory}
                onChange={(e) => setEditTracksInventory(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Deduct configured consumables from project inventory when posted
            </label>

            <div>
              <h5 className="text-xs font-semibold text-slate-800 mb-2">Register Form Fields</h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {FIELD_TOGGLES.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/40 text-xs text-slate-700 cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(editFields[item.key])}
                      onChange={(e) =>
                        setEditFields((prev) => (prev ? { ...prev, [item.key]: e.target.checked } : prev))
                      }
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    {item.label}
                  </label>
                ))}
              </div>
            </div>

            {/* Consumable Formula Rules */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <div>
                  <h5 className="text-xs font-semibold text-slate-900">Consumable Auto-Deduction Rules</h5>
                  <p className="text-[11px] text-slate-500">
                    Define how many wrapping sheets, indicators, BI/PCD tests, or manual items are consumed per cycle or per item.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={addRuleRow}>
                  + Add Rule
                </Button>
              </div>

              {ruleDrafts.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-center text-xs text-slate-500">
                  No consumable rules yet. Leave empty for a log-only register (e.g. Exchange Book).
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200">
                        <th className="px-2.5 py-2 min-w-[200px]">Consumable Product</th>
                        <th className="px-2.5 py-2 w-[110px]">Unit</th>
                        <th className="px-2.5 py-2 w-[195px]">Rule Mode</th>
                        <th className="px-2.5 py-2 w-[150px]">Match Item Type</th>
                        <th className="px-2.5 py-2 w-[90px]">Qty / Mult</th>
                        <th className="px-2.5 py-2 w-[140px]">Label</th>
                        <th className="px-2 py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {ruleDrafts.map((rule) => {
                        const prod = products.find((p) => p.id === rule.productId);
                        const unitOptions = (prod?.units ?? [])
                          .filter((u) => u.status !== 'SUPERSEDED')
                          .map((u) => ({ value: u.id, label: u.unitName }));

                        return (
                          <tr key={rule.key}>
                            <td className="p-1.5">
                              <Select
                                value={rule.productId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const nextProd = products.find((p) => p.id === val);
                                  const nextUnit = nextProd?.units?.find((u) => u.status !== 'SUPERSEDED');
                                  setRuleDrafts((prev) =>
                                    prev.map((r) =>
                                      r.key === rule.key ? { ...r, productId: val, unitId: nextUnit?.id ?? '' } : r,
                                    ),
                                  );
                                }}
                                options={productOptions}
                                size="xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <Select
                                value={rule.unitId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setRuleDrafts((prev) =>
                                    prev.map((r) => (r.key === rule.key ? { ...r, unitId: val } : r)),
                                  );
                                }}
                                options={unitOptions}
                                size="xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <Select
                                value={rule.calcMode}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setRuleDrafts((prev) =>
                                    prev.map((r) =>
                                      r.key === rule.key ? { ...r, calcMode: val as ProcessConsumableCalcMode } : r,
                                    ),
                                  );
                                }}
                                options={CALC_MODE_OPTIONS}
                                size="xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                disabled={rule.calcMode !== 'PER_ITEM_MATCH'}
                                value={rule.matchItemType}
                                onChange={(e) =>
                                  setRuleDrafts((prev) =>
                                    prev.map((r) =>
                                      r.key === rule.key ? { ...r, matchItemType: e.target.value } : r,
                                    ),
                                  )
                                }
                                placeholder={rule.calcMode === 'PER_ITEM_MATCH' ? 'e.g. Drum' : '—'}
                                className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={rule.quantityPerUnit}
                                onChange={(e) =>
                                  setRuleDrafts((prev) =>
                                    prev.map((r) =>
                                      r.key === rule.key ? { ...r, quantityPerUnit: e.target.value } : r,
                                    ),
                                  )
                                }
                                className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs font-mono text-right text-slate-900"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={rule.label}
                                onChange={(e) =>
                                  setRuleDrafts((prev) =>
                                    prev.map((r) => (r.key === rule.key ? { ...r, label: e.target.value } : r)),
                                  )
                                }
                                placeholder="Display label"
                                className="w-full h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-900"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setRuleDrafts((prev) => prev.filter((r) => r.key !== rule.key))}
                                className="text-slate-400 hover:text-rose-600 p-1"
                                aria-label="Delete rule"
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100">
              <Button
                variant="primary"
                size="lg"
                disabled={saveConfigMutation.isPending}
                onClick={() => saveConfigMutation.mutate()}
              >
                {saveConfigMutation.isPending ? 'Saving…' : 'Save Process & Rules'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
