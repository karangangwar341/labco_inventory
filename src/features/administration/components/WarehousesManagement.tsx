'use client';

import { FormEvent, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../../components/layout/PageHeader';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardHeader, CardTitle, CardContent } from '../../../components/ui/Card';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Modal } from '../../../components/ui/Modal';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { ErrorState } from '../../../components/feedback/ErrorState';
import { administrationService, ManagedWarehouse } from '../administration.service';
import { queryKeys } from '../../../lib/query/query-keys';

type WarehouseEdit = {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  locationDescription?: string;
  storeAdminId?: string | null;
};

export function WarehousesManagement() {
  const queryClient = useQueryClient();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [warehouseName, setWarehouseName] = useState('');
  const [warehouseLocation, setWarehouseLocation] = useState('');
  const [createStoreAdminId, setCreateStoreAdminId] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [editing, setEditing] = useState<WarehouseEdit | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const warehousesQuery = useQuery({
    queryKey: queryKeys.administration.warehouses(),
    queryFn: administrationService.getWarehouses,
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.administration.users(),
    queryFn: administrationService.getUsers,
  });

  const storeAdmins = useMemo(() => {
    return (usersQuery.data ?? []).filter(
      (u) => u.role === 'STORE_ADMIN' && u.status === 'ACTIVE',
    );
  }, [usersQuery.data]);

  const refresh = async () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.administration.warehouses() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.administration.users() }),
      queryClient.invalidateQueries({ queryKey: ['inventory', 'locations'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
      queryClient.invalidateQueries({ queryKey: ['session', 'bootstrap'] }),
    ]);

  const showNotice = (message: string) => {
    setNotice(message);
    setActionError(null);
    setTimeout(() => setNotice(null), 4000);
  };

  const createWarehouse = useMutation({
    mutationFn: administrationService.createWarehouse,
    onSuccess: async (_data, variables) => {
      await refresh();
      setIsAddOpen(false);
      setWarehouseName('');
      setWarehouseLocation('');
      setCreateStoreAdminId('');
      showNotice(`"${variables.name}" has been added.`);
    },
    onError: (error: unknown) => {
      setActionError(error instanceof Error ? error.message : 'Could not add warehouse.');
    },
  });

  const updateWarehouse = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: {
        name: string;
        status: 'ACTIVE' | 'INACTIVE';
        locationDescription?: string;
        storeAdminId?: string | null;
      };
    }) => administrationService.updateWarehouse(id, payload),
    onSuccess: async () => {
      await refresh();
      setEditing(null);
      showNotice('Warehouse details saved.');
    },
    onError: (error: unknown) => {
      setActionError(error instanceof Error ? error.message : 'Could not save warehouse changes.');
    },
  });

  const warehouses = useMemo(() => warehousesQuery.data ?? [], [warehousesQuery.data]);
  const activeCount = useMemo(
    () => warehouses.filter((w) => w.status !== 'INACTIVE').length,
    [warehouses],
  );
  const busy = createWarehouse.isPending || updateWarehouse.isPending;

  const filteredWarehouses = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = q
      ? warehouses.filter(
          (w) =>
            w.name.toLowerCase().includes(q) ||
            (w.locationDescription || '').toLowerCase().includes(q) ||
            (w.storeAdmin?.username || '').toLowerCase().includes(q),
        )
      : warehouses;

    return [...list].sort((a, b) => {
      const aInactive = a.status === 'INACTIVE' ? 1 : 0;
      const bInactive = b.status === 'INACTIVE' ? 1 : 0;
      return aInactive - bInactive;
    });
  }, [warehouses, searchTerm]);

  const openAddModal = () => {
    setActionError(null);
    setIsAddOpen(true);
  };

  const closeAddModal = () => {
    setIsAddOpen(false);
    setActionError(null);
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!warehouseName.trim()) return;
    setActionError(null);
    createWarehouse.mutate({
      name: warehouseName.trim(),
      locationDescription: warehouseLocation.trim() || undefined,
      storeAdminId: createStoreAdminId || null,
    });
  };

  const handleSaveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    setActionError(null);
    updateWarehouse.mutate({
      id: editing.id,
      payload: {
        name: editing.name.trim(),
        status: editing.status,
        locationDescription: editing.locationDescription?.trim(),
        storeAdminId: editing.storeAdminId ?? null,
      },
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Warehouses"
        actions={
          <Button variant="primary" onClick={openAddModal}>
            + Add Warehouse
          </Button>
        }
      />

      {notice && (
        <div
          role="status"
          className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2"
        >
          <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
          </svg>
          <span className="font-medium">{notice}</span>
        </div>
      )}

      {warehousesQuery.error && (
        <ErrorState
          message="Could not load warehouses."
          onRetry={() => void warehousesQuery.refetch()}
        />
      )}

      <Card>
        <CardHeader
          action={
            warehouses.length > 0 ? (
              <div className="w-full sm:w-64 relative">
                <input
                  type="text"
                  placeholder="Search warehouses or admins..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder-slate-400 shadow-2xs focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                />
                <svg
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          <div className="flex items-center gap-2.5">
            <CardTitle>All Warehouses</CardTitle>
            {!warehousesQuery.isLoading && warehouses.length > 0 && (
              <span className="text-xs text-slate-500 font-normal">
                {activeCount} active of {warehouses.length}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {warehousesQuery.isLoading ? (
            <div className="p-8">
              <LoadingState message="Loading warehouses..." />
            </div>
          ) : filteredWarehouses.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-500">
                {warehouses.length === 0
                  ? 'No warehouses have been added yet.'
                  : 'No warehouses match your search.'}
              </p>
              {warehouses.length === 0 && (
                <Button variant="primary" size="sm" onClick={openAddModal}>
                  + Add First Warehouse
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredWarehouses.map((warehouse: ManagedWarehouse) => {
                const isInactive = warehouse.status === 'INACTIVE';
                const assignedAdmin = warehouse.storeAdmin;

                return (
                  <div
                    key={warehouse.id}
                    className={`p-4 sm:p-5 hover:bg-slate-50/60 transition-colors ${
                      isInactive ? 'opacity-75' : ''
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-semibold text-slate-900 truncate">
                            {warehouse.name}
                          </h4>
                          <Badge
                            variant={isInactive ? 'neutral' : 'success'}
                            size="sm"
                            withDot
                            className="whitespace-nowrap shrink-0"
                          >
                            {isInactive ? 'Inactive' : 'Active'}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <svg
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2"
                                d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                              />
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2"
                                d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                              />
                            </svg>
                            <span className="truncate">
                              {warehouse.locationDescription || 'No address added'}
                            </span>
                          </div>

                          <span className="hidden sm:inline text-slate-300">·</span>

                          {assignedAdmin ? (
                            <span className="inline-flex items-center gap-1 font-medium text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-md text-xs">
                              <svg
                                className="w-3 h-3 text-blue-600 shrink-0"
                                fill="none"
                                stroke="currentColor"
                                viewBox="0 0 24 24"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth="2"
                                  d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                                />
                              </svg>
                              Admin: {assignedAdmin.username}
                            </span>
                          ) : (
                            <span className="inline-flex items-center text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-md text-xs">
                              No Store Admin
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-1 sm:pt-0 shrink-0">
                        <Link
                          href={`/inventory?locationId=${warehouse.id}&view=WAREHOUSE`}
                          className="w-full sm:w-auto"
                        >
                          <Button
                            variant="primary"
                            size="sm"
                            className="w-full sm:w-auto justify-center text-xs"
                          >
                            <svg
                              className="w-3.5 h-3.5 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2"
                                d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                              />
                            </svg>
                            View Stock
                          </Button>
                        </Link>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full sm:w-auto justify-center text-xs"
                          onClick={() => {
                            setActionError(null);
                            setEditing({
                              id: warehouse.id,
                              name: warehouse.name,
                              status: warehouse.status ?? 'ACTIVE',
                              locationDescription: warehouse.locationDescription ?? '',
                              storeAdminId: warehouse.storeAdminId ?? warehouse.storeAdmin?.id ?? null,
                            });
                          }}
                        >
                          Edit
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Warehouse Modal */}
      {isAddOpen && (
        <Modal
          isOpen={isAddOpen}
          onClose={closeAddModal}
          title="Add Warehouse"
          description="Create a warehouse and optionally assign a Store Admin."
        >
          <form onSubmit={handleCreate} className="space-y-4">
            {actionError && (
              <div
                role="alert"
                className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium"
              >
                {actionError}
              </div>
            )}

            <Input
              label="Warehouse Name"
              autoFocus
              value={warehouseName}
              onChange={(e) => setWarehouseName(e.target.value)}
              maxLength={120}
              required
              placeholder="e.g. Kursi Road Factory"
            />

            <Input
              label="Address (Optional)"
              value={warehouseLocation}
              onChange={(e) => setWarehouseLocation(e.target.value)}
              maxLength={240}
              placeholder="e.g. Plot 12, Industrial Area"
            />

            <Select
              label="Store Admin (Optional)"
              value={createStoreAdminId}
              onChange={(e) => setCreateStoreAdminId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {storeAdmins.map((admin) => (
                <option key={admin.id} value={admin.id}>
                  {admin.username}
                </option>
              ))}
            </Select>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
              <Button type="button" variant="secondary" onClick={closeAddModal}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={createWarehouse.isPending}
                disabled={busy || !warehouseName.trim()}
              >
                Add Warehouse
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit Warehouse Modal */}
      {editing && (
        <Modal
          isOpen={Boolean(editing)}
          onClose={() => {
            setEditing(null);
            setActionError(null);
          }}
          title="Edit Warehouse"
          description="Update warehouse details or change its Store Admin."
        >
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {actionError && (
              <div
                role="alert"
                className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium"
              >
                {actionError}
              </div>
            )}

            <Input
              label="Warehouse Name"
              autoFocus
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              required
              maxLength={120}
            />

            <Input
              label="Address (Optional)"
              value={editing.locationDescription ?? ''}
              onChange={(e) => setEditing({ ...editing, locationDescription: e.target.value })}
              maxLength={240}
              placeholder="e.g. Plot 12, Industrial Area"
            />

            <Select
              label="Store Admin"
              value={editing.storeAdminId ?? ''}
              onChange={(e) =>
                setEditing({ ...editing, storeAdminId: e.target.value || null })
              }
            >
              <option value="">Unassigned</option>
              {storeAdmins.map((admin) => (
                <option key={admin.id} value={admin.id}>
                  {admin.username}
                </option>
              ))}
            </Select>

            <Select
              label="Status"
              value={editing.status}
              onChange={(e) =>
                setEditing({ ...editing, status: e.target.value as 'ACTIVE' | 'INACTIVE' })
              }
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </Select>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(null);
                  setActionError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={updateWarehouse.isPending}
                disabled={busy || !editing.name.trim()}
              >
                Save Changes
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export default WarehousesManagement;
