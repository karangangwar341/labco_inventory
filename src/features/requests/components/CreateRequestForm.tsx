'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { PageHeader } from '@/components/layout/PageHeader';
import { LoadingState } from '@/components/feedback/LoadingState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { requestsService } from '../requests.service';
import type { CreateStockRequestPayload } from '../requests.types';
import { catalogService } from '@/features/catalog/catalog.service';
import { CatalogProduct } from '@/features/catalog/catalog.types';
import { inventoryService } from '@/features/inventory/inventory.service';
import { StockLocationDto } from '@/types/api';
import { useAuth } from '@/features/auth/auth.store';
import { invalidation } from '@/lib/query/invalidation';
import { queryKeys } from '@/lib/query/query-keys';
import { authService } from '@/features/auth/auth.service';
import type { CategoryDto } from '@/types/api';
import { FilterableProductSelect } from '@/components/ui/FilterableProductSelect';
import { BillScannerModal, type ScannedAutoFillLine } from './BillScannerModal';
import { focusGridCell, handleGridKeyDown } from '@/lib/utils/grid-keyboard';
import { enqueueOfflineAction, isNavigatorOnline, isOfflineNetworkError } from '@/lib/offline/sync-engine';

type Direction = 'STOCK_IN' | 'STOCK_OUT';
type RequestLineDraft = {
  // These two fields only drive the cascading form selectors and are excluded from the API payload.
  categoryId: string;
  subcategoryId: string;
  locationId: string;
  productId: string;
  unitId: string;
  quantity: string;
  condition: 'USABLE' | 'DAMAGED';
};

const blankLine = (defaultLocationId = ''): RequestLineDraft => ({
  categoryId: '',
  subcategoryId: '',
  locationId: defaultLocationId,
  productId: '',
  unitId: '',
  quantity: '',
  condition: 'USABLE',
});

function isStockInType(value: string | null): value is Direction {
  return value === 'STOCK_IN' || value === 'STOCK_OUT';
}

export function CreateRequestForm() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const fastGridBodyRef = useRef<HTMLTableSectionElement>(null);
  const userId = user?.id;
  const projectId = user?.projectId;
  const [direction, setDirection] = useState<Direction>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('type');
      if (isStockInType(param)) return param;
    }
    return 'STOCK_IN';
  });
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [stockedProductIds, setStockedProductIds] = useState<Set<string>>(new Set());
  const [availableByProduct, setAvailableByProduct] = useState<Record<string, number>>({});
  const [balancesByProduct, setBalancesByProduct] = useState<Record<string, Awaited<ReturnType<typeof inventoryService.getBalances>>>>({});
  const [stockLoadedForLocation, setStockLoadedForLocation] = useState('');
  const [availableByLocationProduct, setAvailableByLocationProduct] = useState<
    Record<string, Record<string, number>>
  >({});
  const [isLoadingStock, setIsLoadingStock] = useState(false);
  const [locations, setLocations] = useState<StockLocationDto[]>([]);
  const [lines, setLines] = useState<RequestLineDraft[]>([blankLine()]);
  const [locationId, setLocationId] = useState('');
  const [multiWarehouseMode, setMultiWarehouseMode] = useState(false);
  const [selectedWarehouseIds, setSelectedWarehouseIds] = useState<string[]>([]);
  const [createdRequestsSummary, setCreatedRequestsSummary] = useState<Array<{
    id: string;
    locationName: string;
    lineCount: number;
    status: string;
    isStockOut: boolean;
    error?: string;
  }> | null>(null);
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [sourceType, setSourceType] = useState('DIRECT_PURCHASE');
  const [reason, setReason] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'GRID' | 'CARDS'>('GRID');
  const [gridDefaultCategory, setGridDefaultCategory] = useState<string>('');
  const [showBillScanner, setShowBillScanner] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('scan') === '1';
    }
    return false;
  });

  const handleApplyScannedBill = useCallback(
    (payload: {
      lines: ScannedAutoFillLine[];
      invoiceReference: string | null;
      replaceExisting: boolean;
      usedLocationIds: string[];
    }) => {
      const mapped: RequestLineDraft[] = payload.lines.map((l) => ({
        locationId: l.locationId || '',
        categoryId: l.categoryId,
        subcategoryId: l.subcategoryId,
        productId: l.productId,
        unitId: l.unitId,
        quantity: l.quantity,
        condition: 'USABLE',
      }));
      if (mapped.length === 0) return;

      if (payload.usedLocationIds.length > 1) {
        setMultiWarehouseMode(true);
        setSelectedWarehouseIds((prev) =>
          Array.from(new Set([...prev, ...payload.usedLocationIds])),
        );
      } else if (payload.usedLocationIds.length === 1) {
        setLocationId(payload.usedLocationIds[0]);
      }

      setLines((prev) => {
        if (payload.replaceExisting) return mapped;
        const nonEmpty = prev.filter((p) => p.productId || p.quantity);
        return [...nonEmpty, ...mapped];
      });
      if (payload.invoiceReference) {
        setReason((prev) => (prev.trim() ? prev : payload.invoiceReference!));
      }
      setFormError(null);
      setCreatedRequestsSummary(null);
    },
    [],
  );

  const createRowWithDefaultCategory = useCallback(() => {
    const cat = categories.find((c) => c.id === gridDefaultCategory);
    return {
      ...blankLine(multiWarehouseMode ? (selectedWarehouseIds[0] || locationId) : locationId),
      categoryId: cat?.parentId ? cat.parentId : (gridDefaultCategory || ''),
      subcategoryId: cat?.parentId ? cat.id : '',
    };
  }, [categories, gridDefaultCategory, multiWarehouseMode, selectedWarehouseIds, locationId]);

  // On small mobile screens, default to Cards for a clean, touch-friendly vertical experience
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setViewMode('CARDS');
    }
  }, []);

  const totalRequestedUnits = useMemo(() => {
    return lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  }, [lines]);

  const distinctProductsCount = useMemo(() => {
    return new Set(lines.map((l) => l.productId).filter(Boolean)).size;
  }, [lines]);

  const isWarehouseUser = user?.role === 'STORE_ADMIN' || user?.role === 'SUPER_ADMIN';

  const selectedSourceLocation = useMemo(
    () => locations.find((location) => location.id === locationId),
    [locations, locationId],
  );

  const isSourceWarehouse = selectedSourceLocation?.locationType === 'WAREHOUSE';
  const isSourceProject = selectedSourceLocation?.locationType === 'PROJECT';

  const isDispatch = direction === 'STOCK_OUT' && isWarehouseUser && isSourceWarehouse;

  const targetLocations = useMemo(() => {
    if (user?.role === 'PROJECT_ADMIN') return locations.filter((location) => location.locationType === 'PROJECT');
    if (user?.role === 'STORE_ADMIN') return locations.filter((location) => location.locationType === 'WAREHOUSE');
    return locations;
  }, [locations, user?.role]);

  const sourceLocations = useMemo(() => {
    if (user?.role === 'PROJECT_ADMIN') return locations.filter((location) => location.locationType === 'PROJECT');
    if (user?.role === 'STORE_ADMIN') return locations.filter((location) => location.locationType === 'WAREHOUSE');
    return locations;
  }, [locations, user?.role]);

  const dispatchTargets = useMemo(
    () => locations.filter((location) => location.locationType === 'PROJECT'),
    [locations],
  );

  const availableLocations = direction === 'STOCK_IN' ? targetLocations : sourceLocations;
  const warehouseLocations = useMemo(
    () => availableLocations.filter((location) => location.locationType === 'WAREHOUSE'),
    [availableLocations],
  );
  const canUseMultiWarehouse =
    !editingDraftId && user?.role !== 'PROJECT_ADMIN' && warehouseLocations.length > 1;
  const activeMultiWarehouses = useMemo(
    () =>
      warehouseLocations.filter((w) =>
        selectedWarehouseIds.length > 0 ? selectedWarehouseIds.includes(w.id) : true,
      ),
    [warehouseLocations, selectedWarehouseIds],
  );
  const effectiveIsDispatch =
    direction === 'STOCK_OUT' &&
    isWarehouseUser &&
    (multiWarehouseMode ? activeMultiWarehouses.length > 0 : isSourceWarehouse);
  const selectableProducts = useMemo(
    () => direction === 'STOCK_OUT'
      ? products.filter((product) => stockedProductIds.has(product.id))
      : products,
    [direction, products, stockedProductIds],
  );
  const topLevelCategories = useMemo(
    () => categories.filter((category) => !category.parentId),
    [categories],
  );
  const categoriesForLine = (categoryId: string) => categories.filter((category) => category.parentId === categoryId);
  const productsForLine = (line: RequestLineDraft) =>
    selectableProducts.filter((product) => {
      if (line.productId && product.id === line.productId) return true;
      const productCategory = categories.find((category) => category.id === product.categoryId) ?? product.category;
      if (line.subcategoryId) return product.categoryId === line.subcategoryId;
      if (!line.categoryId) return true;
      return product.categoryId === line.categoryId || productCategory?.parentId === line.categoryId;
    });
  const selectedProductForLine = (line: RequestLineDraft) => products.find((product) => product.id === line.productId);

  const loadFormOptions = useCallback(async () => {
    setIsLoading(true);
    setFormError(null);
    try {
      let productData: CatalogProduct[] = [];
      let categoryData: CategoryDto[] = [];
      let locationData: StockLocationDto[] = [];

      const [prods, cats, locs] = await Promise.all([
        catalogService.getProducts().catch(() => []),
        catalogService.getCategories().catch(() => []),
        inventoryService.getLocations().catch(() => []),
      ]);

      productData = prods;
      categoryData = cats as CategoryDto[];
      locationData = locs;

      const approvedProducts = productData.filter(
        (product) => product.status === 'APPROVED' || !product.status || (product as any).isActive !== false,
      );
      setProducts(approvedProducts);
      setCategories(categoryData as CategoryDto[]);
      setLocations(locationData);

      const searchParamsObj = new URLSearchParams(window.location.search);
      const preselectedProductId = searchParamsObj.get('productId');
      if (preselectedProductId) {
        const prod = approvedProducts.find((p) => p.id === preselectedProductId) || productData.find((p) => p.id === preselectedProductId);
        if (prod) {
          const category = (categoryData as CategoryDto[]).find((c) => c.id === prod.categoryId);
          const baseUnit = prod.units?.find((u) => u.isBaseUnit)?.id || prod.units?.[0]?.id || '';
          setLines([{
            locationId: '',
            categoryId: category?.parentId || category?.id || '',
            subcategoryId: category?.parentId ? category.id : '',
            productId: prod.id,
            unitId: baseUnit,
            quantity: '',
            condition: 'USABLE',
          }]);
        }
      }

      const editId = searchParamsObj.get('edit');
      if (editId) {
        const draft = await requestsService.getRequestById(editId);
        if (draft.status !== 'DRAFT') {
          throw new Error('Only an unsent draft can be edited.');
        }
        const requestType = draft.requestType || draft.type || '';
        const draftLocId = draft.sourceLocationId || draft.locationId || draft.destinationLocationId || '';
        setEditingDraftId(draft.id);
        setDirection(requestType === 'STOCK_IN' ? 'STOCK_IN' : 'STOCK_OUT');
        setLocationId(draftLocId);
        setDestinationLocationId(draft.destinationLocationId || '');
        setSourceType(draft.sourceType || '');
        setReason(draft.reason || draft.notes || '');
        setLines(draft.lines.map((line) => {
          const product = productData.find((option) => option.id === line.productId);
          const category = categoryData.find((option) => option.id === product?.categoryId);
          return {
            locationId: draftLocId,
            categoryId: category?.parentId || category?.id || '',
            subcategoryId: category?.parentId ? category.id : '',
            productId: line.productId,
            unitId: line.unitId || '',
            quantity: String(line.quantity),
            condition: line.condition === 'DAMAGED' ? 'DAMAGED' : 'USABLE',
          };
        }));
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not load products and locations.');
    } finally {
      setIsLoading(false);
    }
  }, [projectId, queryClient, userId]);

  useEffect(() => {
    const requestedDirection = searchParams.get('type');
    if (user?.role === 'PROJECT_ADMIN') {
      setDirection('STOCK_IN');
      void loadFormOptions();
      return;
    }
    if (isStockInType(requestedDirection)) setDirection(requestedDirection);
    void loadFormOptions();
  }, [loadFormOptions, router, searchParams, user?.role]);

  useEffect(() => {
    if (!availableLocations.some((location) => location.id === locationId)) {
      setLocationId(availableLocations[0]?.id || '');
    }
  }, [availableLocations, locationId]);

  useEffect(() => {
    if (warehouseLocations.length > 0 && selectedWarehouseIds.length === 0) {
      setSelectedWarehouseIds(warehouseLocations.map((w) => w.id));
    }
  }, [warehouseLocations, selectedWarehouseIds.length]);

  useEffect(() => {
    const targetIds = multiWarehouseMode
      ? activeMultiWarehouses.map((w) => w.id)
      : (locationId ? [locationId] : []);

    if (targetIds.length === 0) {
      setStockedProductIds(new Set());
      setAvailableByProduct({});
      setAvailableByLocationProduct({});
      setBalancesByProduct({});
      setIsLoadingStock(false);
      return;
    }

    const scopeKey = targetIds.slice().sort().join(',');
    let isCurrent = true;
    setIsLoadingStock(true);
    setStockLoadedForLocation('');

    void Promise.all(
      targetIds.map(async (locId) => {
        const balanceFilters = { locationId: locId, limit: 500 };
        const balances = await queryClient.fetchQuery({
          queryKey: queryKeys.inventory.balances(userId, balanceFilters),
          queryFn: () => inventoryService.getBalances(balanceFilters),
          staleTime: 2 * 60 * 1000,
        });
        return { locId, balances };
      }),
    )
      .then((results) => {
        if (!isCurrent) return;
        const totalAvailability: Record<string, number> = {};
        const byLocProd: Record<string, Record<string, number>> = {};
        const balancesByProductId: typeof balancesByProduct = {};

        for (const { locId, balances } of results) {
          const locMap: Record<string, number> = {};
          for (const b of balances) {
            const avail = Number(b.availableQty ?? 0);
            locMap[b.productId] = (locMap[b.productId] || 0) + avail;
            totalAvailability[b.productId] = (totalAvailability[b.productId] || 0) + avail;
            (balancesByProductId[b.productId] ||= []).push(b);
          }
          byLocProd[locId] = locMap;
        }

        setAvailableByProduct(totalAvailability);
        setAvailableByLocationProduct(byLocProd);
        setBalancesByProduct(balancesByProductId);
        setStockedProductIds(
          new Set(
            Object.entries(totalAvailability)
              .filter(([, quantity]) => quantity > 0)
              .map(([id]) => id),
          ),
        );
        setStockLoadedForLocation(scopeKey);
      })
      .catch((error) => {
        if (!isCurrent) return;
        setStockedProductIds(new Set());
        setAvailableByProduct({});
        setAvailableByLocationProduct({});
        setBalancesByProduct({});
        setStockLoadedForLocation(scopeKey);
        setFormError(error instanceof Error ? error.message : 'Could not load available stock.');
      })
      .finally(() => {
        if (isCurrent) setIsLoadingStock(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [activeMultiWarehouses, locationId, multiWarehouseMode, queryClient, userId]);

  const activeScopeKey = useMemo(() => {
    const ids = multiWarehouseMode
      ? activeMultiWarehouses.map((w) => w.id)
      : (locationId ? [locationId] : []);
    return ids.slice().sort().join(',');
  }, [activeMultiWarehouses, locationId, multiWarehouseMode]);

  useEffect(() => {
    if (direction !== 'STOCK_OUT' || isLoadingStock || !activeScopeKey || stockLoadedForLocation !== activeScopeKey) return;
    setLines((current) => current.map((line) =>
      line.productId && !stockedProductIds.has(line.productId)
        ? { ...line, productId: '', unitId: '', quantity: '' }
        : line,
    ));
  }, [activeScopeKey, balancesByProduct, direction, isLoadingStock, products, stockLoadedForLocation, stockedProductIds]);

  useEffect(() => {
    if (!effectiveIsDispatch) {
      setDestinationLocationId('');
    } else if (!dispatchTargets.some((location) => location.id === destinationLocationId)) {
      setDestinationLocationId(dispatchTargets[0]?.id || '');
    }
  }, [effectiveIsDispatch, dispatchTargets, destinationLocationId]);

  const updateLine = (index: number, changes: Partial<RequestLineDraft>) => {
    setLines((current) => current.map((line, lineIndex) =>
      lineIndex === index ? { ...line, ...changes } : line,
    ));
  };

  const handleProductChange = (index: number, productId: string) => {
    const product = products.find((option) => option.id === productId);
    const category = categories.find((option) => option.id === product?.categoryId) ?? product?.category;
    const baseUnit = product?.units?.find((unit) => unit.isBaseUnit && unit.status !== 'SUPERSEDED');
    let nextLocId = lines[index]?.locationId || locationId;
    if (multiWarehouseMode && productId && activeMultiWarehouses.length > 0) {
      const requestedQty = Number(lines[index]?.quantity || 0);
      const rankedByAvail = [...activeMultiWarehouses]
        .map((w) => ({
          id: w.id,
          avail: availableByLocationProduct[w.id]?.[productId] ?? 0,
        }))
        .sort((a, b) => b.avail - a.avail);
      const sufficient =
        direction === 'STOCK_OUT' && requestedQty > 0
          ? rankedByAvail.filter((w) => w.avail >= requestedQty)
          : [];
      if (sufficient.length > 0) {
        nextLocId = sufficient[0].id;
      } else if (rankedByAvail[0] && rankedByAvail[0].avail > 0) {
        nextLocId = rankedByAvail[0].id;
      } else if (!nextLocId) {
        nextLocId = activeMultiWarehouses[0]?.id || '';
      }
    }
    updateLine(index, {
      locationId: nextLocId,
      categoryId: category?.parentId || category?.id || '',
      subcategoryId: category?.parentId ? category.id : '',
      productId,
      unitId: baseUnit?.id || '',
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSavedDraftId(null);
    setCreatedRequestsSummary(null);

    if (!user) {
      setFormError('Your session has ended. Sign in again to continue.');
      return;
    }
    if (!multiWarehouseMode && !locationId) {
      setFormError('No stock location is available for your account. Ask your administrator to check your assignment.');
      return;
    }
    if (multiWarehouseMode && activeMultiWarehouses.length === 0) {
      setFormError('Select at least one warehouse for multi-warehouse submission.');
      return;
    }
    if (effectiveIsDispatch && !destinationLocationId) {
      setFormError('Choose the project receiving this stock.');
      return;
    }
    if (!multiWarehouseMode && direction === 'STOCK_OUT' && isSourceProject && destinationLocationId) {
      setFormError('Project-to-project transfer is strictly prohibited. Project inventory can only be consumed locally or dispatched from a warehouse.');
      return;
    }
    if (direction === 'STOCK_IN' && !sourceType) {
      setFormError('Choose where the stock came from.');
      return;
    }
    if (direction === 'STOCK_OUT' && lines.some((line) => line.condition === 'DAMAGED') && !reason.trim()) {
      setFormError('Add a reason when reporting damaged stock.');
      return;
    }

    for (const [index, line] of lines.entries()) {
      const effectiveLineLocId = multiWarehouseMode ? (line.locationId || '') : locationId;
      if (multiWarehouseMode && !effectiveLineLocId) {
        setFormError(`Choose a warehouse for item ${index + 1}.`);
        return;
      }
      const product = selectedProductForLine(line);
      if (!product) {
        setFormError(`Choose a product for item ${index + 1}.`);
        return;
      }
      if (!line.unitId) {
        setFormError(`${product.name} has no active unit configured. Ask your administrator for help.`);
        return;
      }
      if (!Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0) {
        setFormError(`Enter a quantity greater than zero for ${product.name}.`);
        return;
      }

      const selectedUnit = product.units?.find((u) => u.id === line.unitId);
      const conversion = Number(selectedUnit?.conversionToBase || 1);
      const requestedBase = Number(line.quantity) * conversion;
      const moq = Number(product.minOrderQuantity || 1);
      if ((direction === 'STOCK_OUT' || effectiveIsDispatch) && moq > 1 && requestedBase < moq) {
        setFormError(
          `Order quantity for "${product.name}" (${requestedBase} ${product.baseUnit}) is below the Minimum Order Quantity (MOQ) of ${moq} ${product.baseUnit}. Please increase the requested quantity.`,
        );
        return;
      }

      if (multiWarehouseMode && direction === 'STOCK_OUT') {
        const availAtLoc = availableByLocationProduct[effectiveLineLocId]?.[product.id] ?? 0;
        const locName = locations.find((l) => l.id === effectiveLineLocId)?.name || 'selected warehouse';
        if (requestedBase > availAtLoc) {
          setFormError(
            `Insufficient stock for "${product.name}" at "${locName}" (${availAtLoc} ${product.baseUnit} available, ${requestedBase} requested). Choose another warehouse or split the quantity.`,
          );
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      const selectedDestination = dispatchTargets.find((location) => location.id === destinationLocationId);

      if (!multiWarehouseMode || editingDraftId) {
        const selectedLocation = locations.find((location) => location.id === locationId);
        const payload: CreateStockRequestPayload = {
          requestType: effectiveIsDispatch ? 'DISPATCH' : direction,
          sourceType: direction === 'STOCK_IN' ? sourceType : undefined,
          sourceLocationId: direction === 'STOCK_OUT' ? locationId : undefined,
          destinationLocationId: direction === 'STOCK_IN' ? locationId : effectiveIsDispatch ? destinationLocationId : undefined,
          projectId: user.role === 'PROJECT_ADMIN'
            ? (user.projectId || undefined)
            : (selectedDestination?.projectId || selectedLocation?.projectId || undefined),
          priority: 'NORMAL',
          reason: reason.trim() || undefined,
          lines: lines.map((line) => ({
            productId: line.productId,
            unitId: line.unitId,
            quantity: Number(line.quantity),
            condition: line.condition,
          })),
        };
        if (!isNavigatorOnline() && !editingDraftId && user?.id) {
          await enqueueOfflineAction({
            userId: user.id,
            projectId: payload.projectId ?? null,
            kind: 'STOCK_REQUEST',
            title: `${payload.requestType} (${payload.lines.length} lines)`,
            submitImmediately: true,
            payload: payload as unknown as Record<string, unknown>,
          });
          setFormError(null);
          setSavedDraftId('offline-queued');
          return;
        }
        let request;
        try {
          request = editingDraftId
            ? await requestsService.updateRequest(editingDraftId, {
              reason: payload.reason,
              lines: payload.lines,
            })
            : await requestsService.createRequest(payload);
        } catch (err) {
          if (isOfflineNetworkError(err) && !editingDraftId && user?.id) {
            await enqueueOfflineAction({
              userId: user.id,
              projectId: payload.projectId ?? null,
              kind: 'STOCK_REQUEST',
              title: `${payload.requestType} (${payload.lines.length} lines)`,
              submitImmediately: true,
              payload: payload as unknown as Record<string, unknown>,
            });
            setFormError(null);
            setSavedDraftId('offline-queued');
            return;
          }
          throw err;
        }

        try {
          const submitted = await requestsService.submitRequest(request.id);
          const isStockOut = direction === 'STOCK_OUT' || effectiveIsDispatch;
          router.push(`/requests/${submitted.id}${isStockOut ? '?challan=true' : ''}`);
        } catch (error) {
          setSavedDraftId(request.id);
          const detail = error instanceof Error ? error.message : 'The request could not be submitted.';
          setFormError(`Your draft was saved, but it was not sent for approval. ${detail}`);
        }
        return;
      }

      // Multi-warehouse mode: group lines by warehouse and create/submit one request per warehouse
      const groups = new Map<string, RequestLineDraft[]>();
      for (const line of lines) {
        const locId = line.locationId;
        const arr = groups.get(locId) || [];
        arr.push(line);
        groups.set(locId, arr);
      }

      if (groups.size === 1) {
        const [[onlyLocId, onlyLines]] = Array.from(groups.entries());
        const onlyLoc = locations.find((l) => l.id === onlyLocId);
        const singleDispatch = direction === 'STOCK_OUT' && isWarehouseUser && onlyLoc?.locationType === 'WAREHOUSE';
        const payload: CreateStockRequestPayload = {
          requestType: singleDispatch ? 'DISPATCH' : direction,
          sourceType: direction === 'STOCK_IN' ? sourceType : undefined,
          sourceLocationId: direction === 'STOCK_OUT' ? onlyLocId : undefined,
          destinationLocationId: direction === 'STOCK_IN' ? onlyLocId : singleDispatch ? destinationLocationId : undefined,
          projectId: selectedDestination?.projectId || onlyLoc?.projectId || undefined,
          priority: 'NORMAL',
          reason: reason.trim() || undefined,
          lines: onlyLines.map((line) => ({
            productId: line.productId,
            unitId: line.unitId,
            quantity: Number(line.quantity),
            condition: line.condition,
          })),
        };
        const req = await requestsService.createRequest(payload);
        try {
          const submitted = await requestsService.submitRequest(req.id);
          router.push(`/requests/${submitted.id}${(direction === 'STOCK_OUT' || singleDispatch) ? '?challan=true' : ''}`);
        } catch (error) {
          setSavedDraftId(req.id);
          const detail = error instanceof Error ? error.message : 'The request could not be submitted.';
          setFormError(`Your draft was saved, but it was not sent for approval. ${detail}`);
        }
        return;
      }

      const summaryList: Array<{
        id: string;
        locationName: string;
        lineCount: number;
        status: string;
        isStockOut: boolean;
        error?: string;
      }> = [];

      for (const [locId, groupLines] of groups.entries()) {
        const loc = locations.find((l) => l.id === locId);
        const locationName = loc?.name || 'Warehouse';
        const groupDispatch = direction === 'STOCK_OUT' && isWarehouseUser && loc?.locationType === 'WAREHOUSE';
        const payload: CreateStockRequestPayload = {
          requestType: groupDispatch ? 'DISPATCH' : direction,
          sourceType: direction === 'STOCK_IN' ? sourceType : undefined,
          sourceLocationId: direction === 'STOCK_OUT' ? locId : undefined,
          destinationLocationId: direction === 'STOCK_IN' ? locId : groupDispatch ? destinationLocationId : undefined,
          projectId: selectedDestination?.projectId || loc?.projectId || undefined,
          priority: 'NORMAL',
          reason: reason.trim() || undefined,
          lines: groupLines.map((line) => ({
            productId: line.productId,
            unitId: line.unitId,
            quantity: Number(line.quantity),
            condition: line.condition,
          })),
        };

        const created = await requestsService.createRequest(payload);
        try {
          const submitted = await requestsService.submitRequest(created.id);
          summaryList.push({
            id: submitted.id,
            locationName,
            lineCount: groupLines.length,
            status: submitted.status,
            isStockOut: direction === 'STOCK_OUT' || groupDispatch,
          });
        } catch (err) {
          summaryList.push({
            id: created.id,
            locationName,
            lineCount: groupLines.length,
            status: 'DRAFT',
            isStockOut: direction === 'STOCK_OUT' || groupDispatch,
            error: err instanceof Error ? err.message : 'Submission failed',
          });
        }
      }

      await invalidation.afterRequestMutation(queryClient);
      setCreatedRequestsSummary(summaryList);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Your request could not be saved. Check the details and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) return <LoadingState message="Loading products and location assignments…" />;
  if (formError && products.length === 0 && locations.length === 0) {
    return <ErrorState title="Stock request could not be started" message={formError} onRetry={loadFormOptions} />;
  }

  const locationLabel = direction === 'STOCK_IN'
    ? 'Destination Stock Location'
    : effectiveIsDispatch
      ? 'Source Warehouse'
      : isSourceProject
        ? 'Project Facility (Internal Stock-Out)'
        : 'Source Warehouse / Origin';

  const canUseAiScanner = user?.role !== 'PROJECT_ADMIN' || user?.aiFeatureEnabled !== false;

  return (
    <div className={`mx-auto space-y-6 transition-all duration-150 ${viewMode === 'GRID' ? 'max-w-[1360px]' : 'max-w-3xl'}`}>
      <PageHeader
        title={editingDraftId
          ? 'Edit Stock Movement'
          : user?.role === 'PROJECT_ADMIN'
            ? 'New Restock Request'
            : direction === 'STOCK_IN'
              ? 'Receive New Stock (Stock In)'
              : effectiveIsDispatch
                ? 'Send / Dispatch Stock (Stock Out)'
                : 'Internal Stock Deduction (Stock Out)'}
        description={
          user?.role === 'PROJECT_ADMIN'
            ? 'Request diagnostic reagents and supplies to restock project inventory.'
            : effectiveIsDispatch
              ? 'Dispatch stock to a project facility.'
              : direction === 'STOCK_IN'
                ? 'Receive incoming goods into stock.'
                : 'Record outgoing stock or internal consumption.'
        }
        actions={
          <div className="flex items-center gap-3">
            {canUseAiScanner && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setShowBillScanner(true)}
              >
                Upload Bill (Auto-Fill)
              </Button>
            )}
            <Link href="/requests">
              <Button type="button" variant="ghost" size="md">
                ← Back to Requests
              </Button>
            </Link>
          </div>
        }
      />

      {/* Direction Switcher Segmented Control - Only shown for Warehouse / Store Admins */}
      {user?.role !== 'PROJECT_ADMIN' && (
        <div className="p-1 bg-slate-100 rounded-xl border border-slate-200/80 flex flex-col sm:flex-row gap-1.5" aria-label="Stock direction">
          {(['STOCK_OUT', 'STOCK_IN'] as const).map((value) => {
            const isSelected = direction === value;
            const isStockIn = value === 'STOCK_IN';
            return (
              <button
                key={value}
                type="button"
                aria-pressed={isSelected}
                disabled={Boolean(editingDraftId)}
                onClick={() => setDirection(value)}
                className={`flex-1 py-2.5 px-3 sm:py-3 sm:px-4 text-xs font-bold rounded-lg transition-all duration-150 flex items-center justify-center gap-2 ${isSelected
                    ? isStockIn
                      ? 'bg-white text-emerald-800 shadow-sm border border-emerald-300'
                      : 'bg-white text-blue-800 shadow-sm border border-blue-300'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                  }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSelected ? (isStockIn ? 'bg-emerald-500' : 'bg-blue-600') : 'bg-slate-300'}`} />
                <span className="truncate">{isStockIn ? 'Stock In (Receive Goods)' : 'Stock Out (Dispatch / Issue)'}</span>
              </button>
            );
          })}
        </div>
      )}

      {formError && (
        <div role="alert" className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 space-y-1">
          <div className="flex items-center gap-2 font-semibold">
            <svg className="w-4 h-4 text-rose-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Submission Notice</span>
          </div>
          <p className="pl-6 text-rose-600 leading-relaxed">{formError}</p>
          {savedDraftId && (
            <div className="pl-6 pt-1">
              <Link href={`/requests/${savedDraftId}`} className="font-semibold underline text-rose-700">
                Open Saved Draft →
              </Link>
            </div>
          )}
        </div>
      )}

      {direction === 'STOCK_OUT' && selectableProducts.length === 0 && products.length > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2.5">

            <div>
              <span className="font-semibold block text-amber-950">No items are currently stocked at this facility</span>
              <span className="text-amber-800">You must receive new items into the warehouse before dispatching or stocking out.</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDirection('STOCK_IN')}
            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs self-start sm:self-auto shrink-0 shadow-2xs transition-colors"
          >
            Switch to Stock In
          </button>
        </div>
      )}

      {products.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto font-bold text-sm">!</div>
            <h4 className="text-sm font-semibold text-slate-800">No catalog products available</h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              No products are currently available in the catalog. Add or import products first.
            </p>
            {user?.role === 'SUPER_ADMIN' && (
              <div>
                <Link href="/catalog">
                  <Button variant="primary" size="sm">Go to Catalog</Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      ) : availableLocations.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto font-bold text-sm">!</div>
            <h4 className="text-sm font-semibold text-slate-800">
              {user?.role === 'SUPER_ADMIN' ? 'No facilities available' : 'No stock location assigned'}
            </h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {user?.role === 'SUPER_ADMIN'
                ? 'No warehouses or project facilities exist in the system yet. Please create a warehouse in Warehouses management first.'
                : 'Your account has no active warehouse or project facility assignment. Contact Super Admin to configure your location permissions.'}
            </p>
            {user?.role === 'SUPER_ADMIN' && (
              <div>
                <Link href="/admin/warehouses">
                  <Button variant="primary" size="sm">Create Warehouse</Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Step 1: Choose Location & Source */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center">1</span>
                <CardTitle>Step 1: Choose Location &amp; Source</CardTitle>
              </div>
              <CardDescription>
                Where are these items currently located, and where are they going?
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {canUseMultiWarehouse && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">How many stores?</div>
                    <div className="text-[11px] text-slate-500">
                      Choose &ldquo;Multiple Stores&rdquo; if items come from or go to more than one warehouse. Each store gets its own approval request.
                    </div>
                  </div>
                  <div className="inline-flex rounded-xl bg-slate-200/70 p-1 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => setMultiWarehouseMode(false)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        !multiWarehouseMode
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      One Store
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMultiWarehouseMode(true);
                        if (selectedWarehouseIds.length === 0) {
                          setSelectedWarehouseIds(warehouseLocations.map((w) => w.id));
                        }
                        setLines((prev) =>
                          prev.map((l) => ({
                            ...l,
                            locationId: l.locationId || locationId || warehouseLocations[0]?.id || '',
                          })),
                        );
                      }}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        multiWarehouseMode
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Multiple Stores ({warehouseLocations.length})
                    </button>
                  </div>
                </div>
              )}

              {!multiWarehouseMode ? (
                <Select
                  label={locationLabel}
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  required
                  disabled={Boolean(editingDraftId)}
                  helperText={
                    direction === 'STOCK_IN'
                      ? 'Destination facility where new stock will be received.'
                      : isSourceProject
                        ? 'Project facility where stock is being consumed or written off.'
                        : 'Operating warehouse originating this stock dispatch.'
                  }
                >
                  {availableLocations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name} ({location.locationType === 'WAREHOUSE' ? 'Warehouse' : 'Project Store'})
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Pick Stores for This {direction === 'STOCK_IN' ? 'Stock-In' : 'Stock-Out'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {warehouseLocations.map((wh) => {
                      const checked = selectedWarehouseIds.includes(wh.id);
                      return (
                        <label
                          key={wh.id}
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? selectedWarehouseIds.filter((id) => id !== wh.id)
                                : [...selectedWarehouseIds, wh.id];
                              if (next.length === 0) return;
                              setSelectedWarehouseIds(next);
                            }}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>{wh.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {effectiveIsDispatch && (
                <Select
                  label="Which Project or Clinic is receiving this?"
                  value={destinationLocationId}
                  onChange={(e) => setDestinationLocationId(e.target.value)}
                  required
                  disabled={Boolean(editingDraftId)}
                  helperText="Choose the project hospital or facility receiving these items from the warehouse."
                >
                  {dispatchTargets.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </Select>
              )}

              {direction === 'STOCK_OUT' && isSourceProject && (
                <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
                  <svg className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                  </svg>
                  <div className="space-y-0.5">
                    <span className="font-semibold block text-amber-950">Internal Project Facility Stock-Out</span>
                    <span className="text-amber-800 leading-relaxed block">
                      Stock will be deducted directly from this project facility for local consumption, department issue, or damaged stock-out. Direct project-to-project transfer is strictly prohibited.
                    </span>
                  </div>
                </div>
              )}

              {direction === 'STOCK_IN' && (
                <Select
                  label="Where did you receive this stock from?"
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value)}
                  required
                  disabled={Boolean(editingDraftId)}
                  helperText="Select how these items arrived at your store."
                >
                  <option value="">Select origin...</option>
                  <option value="DIRECT_PURCHASE">Supplier Delivery (Purchase Bill / Order)</option>
                  <option value="OPENING_STOCK">Opening Initial Stock</option>
                  <option value="DONATION">Manufacturer Sample or Donation</option>
                  <option value="OTHER">Other Delivery</option>
                </Select>
              )}
            </CardContent>
          </Card>

          {/* Card 2: Requested Items */}
          <Card>
            <CardHeader
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-xl bg-slate-200/70 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setViewMode('GRID')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${viewMode === 'GRID'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <span>Fast Grid</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('CARDS')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${viewMode === 'CARDS'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <span>Cards</span>
                    </button>
                  </div>
                  <span className="text-xs font-mono text-slate-600 font-semibold bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200/80">
                    {lines.length} Line{lines.length !== 1 ? 's' : ''}
                  </span>
                </div>
              }
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center shrink-0">2</span>
                <CardTitle>Step 2: Requested Products &amp; Quantities</CardTitle>
              </div>
              <CardDescription>
                {viewMode === 'GRID'
                  ? 'High-speed spreadsheet grid with live stock availability and instant keyboard navigation.'
                  : 'Select products, units, and quantities. Flag damaged items when reporting them as stock-out.'}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {viewMode === 'GRID' ? (
                <div className="space-y-3">
                  {/* Grid Quick Action Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200/90 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        onClick={() => setLines((curr) => [...curr, createRowWithDefaultCategory()])}
                      >
                        + Add Row
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        onClick={() => setLines((curr) => [
                          ...curr,
                          createRowWithDefaultCategory(),
                          createRowWithDefaultCategory(),
                          createRowWithDefaultCategory(),
                          createRowWithDefaultCategory(),
                          createRowWithDefaultCategory(),
                        ])}
                      >
                        + Add 5 Rows
                      </Button>
                      {lines.some((l) => !l.productId && !l.quantity) && lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((curr) => {
                            const kept = curr.filter((l) => l.productId || l.quantity);
                            return kept.length ? kept : [createRowWithDefaultCategory()];
                          })}
                          className="text-[11px] text-slate-500 hover:text-slate-800 font-medium px-2 py-1"
                        >
                          Clear Empty Rows
                        </button>
                      )}

                      {/* Optional Grid-wide Default Category */}
                      <div className="flex items-center gap-1.5 pl-1 sm:border-l sm:border-slate-200 sm:pl-2">
                        <span className="text-[11px] text-slate-500 font-medium hidden md:inline">Default Category:</span>
                        <Select
                          size="xs"
                          wrapperClassName="w-44"
                          value={gridDefaultCategory}
                          onChange={(e) => setGridDefaultCategory(e.target.value)}
                        >
                          <option value="">All Categories</option>
                          {topLevelCategories.map((root) => {
                            const subs = categories.filter((c) => c.parentId === root.id);
                            if (subs.length === 0) return <option key={root.id} value={root.id}>{root.name}</option>;
                            return (
                              <optgroup key={root.id} label={root.name}>
                                <option value={root.id}>{root.name} (All)</option>
                                {subs.map((sub) => (
                                  <option key={sub.id} value={sub.id}>↳ {sub.name}</option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </Select>
                        {gridDefaultCategory && (
                          <button
                            type="button"
                            onClick={() => {
                              const cat = categories.find((c) => c.id === gridDefaultCategory);
                              const targetCatId = cat?.parentId ? cat.parentId : gridDefaultCategory;
                              const targetSubCatId = cat?.parentId ? cat.id : '';
                              setLines((curr) => curr.map((l) => ({
                                ...l,
                                categoryId: targetCatId,
                                subcategoryId: targetSubCatId,
                                productId: '',
                                unitId: '',
                                quantity: '',
                              })));
                            }}
                            className="px-2 py-0.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded text-[10px] font-semibold transition-colors"
                            title="Set this category for all rows"
                          >
                            Set All Rows
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 text-[11px] text-slate-600 font-medium pt-1.5 sm:pt-0 border-t sm:border-t-0 border-slate-200/70">
                      <span className="hidden lg:inline text-[10px] text-slate-400">
                        Arrow keys move · Enter adds row
                      </span>
                      <span className="hidden lg:inline text-slate-300">|</span>
                      <span>Products: <strong className="text-slate-900 font-mono">{distinctProductsCount}</strong></span>
                      <span className="text-slate-300">|</span>
                      <span>Total Units: <strong className="text-slate-900 font-mono">{totalRequestedUnits.toLocaleString()}</strong></span>
                    </div>
                  </div>

                  {/* Mobile Horizontal Swipe Notice */}
                  <div className="flex sm:hidden items-center justify-between px-3 py-1.5 bg-blue-50/90 rounded-lg border border-blue-200/80 text-[11px] text-blue-800">
                    <span className="font-medium">Swipe table sideways to see all columns</span>
                    <span className="font-mono text-[10px] text-blue-600 font-semibold bg-white px-1.5 py-0.5 rounded border border-blue-200">Scrollable</span>
                  </div>

                  {/* Fast Spreadsheet Table */}
                  <div className="overflow-x-auto lg:overflow-x-hidden border border-slate-200/90 rounded-xl bg-white shadow-2xs">
                    <table className="w-full lg:table-fixed text-left text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="py-2.5 px-2 w-10 text-center whitespace-nowrap">S.No</th>
                          {multiWarehouseMode && (
                            <th className="py-2.5 px-2 w-40 whitespace-nowrap">Warehouse</th>
                          )}
                          <th className="py-2.5 px-2 w-36 whitespace-nowrap">Category</th>
                          <th className="py-2.5 px-2 whitespace-nowrap">Product &amp; Brand</th>
                          <th className="py-2.5 px-2 w-36 text-center whitespace-nowrap">Stock Available</th>
                          <th className="py-2.5 px-2 w-24 whitespace-nowrap">Condition</th>
                          <th className="py-2.5 px-2 w-24 whitespace-nowrap">Quantity</th>
                          <th className="py-2.5 px-2 w-28 whitespace-nowrap">Unit</th>
                          <th className="py-2.5 px-1.5 w-9 text-center whitespace-nowrap"></th>
                        </tr>
                      </thead>
                      <tbody
                        ref={fastGridBodyRef}
                        className="divide-y divide-slate-100"
                        onKeyDownCapture={(e) => {
                          const cell = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-grid-row][data-grid-col]');
                          if (!cell) return;
                          const row = Number(cell.dataset.gridRow);
                          const col = Number(cell.dataset.gridCol);
                          const totalCols = (multiWarehouseMode ? 1 : 0) + (direction === 'STOCK_OUT' ? 5 : 4);
                          handleGridKeyDown(e, {
                            container: fastGridBodyRef.current,
                            row,
                            col,
                            rowCount: lines.length,
                            colCount: totalCols,
                            onEnter: (currentRow, currentCol) => {
                              if (currentRow === lines.length - 1) {
                                setLines((curr) => [...curr, createRowWithDefaultCategory()]);
                                const nextRow = currentRow + 1;
                                const targetCol = multiWarehouseMode ? 1 : 0;
                                requestAnimationFrame(() => {
                                  requestAnimationFrame(() => {
                                    focusGridCell(fastGridBodyRef.current, nextRow, targetCol);
                                  });
                                });
                              } else {
                                focusGridCell(fastGridBodyRef.current, currentRow + 1, currentCol);
                              }
                            },
                          });
                        }}
                      >
                        {lines.map((line, index) => {
                          const product = selectedProductForLine(line);
                          const activeUnits = product?.units?.filter((unit) => unit.status !== 'SUPERSEDED') || [];
                          const precision = product?.quantityPrecision ?? 0;
                          const selectedUnit = activeUnits.find((unit) => unit.id === line.unitId);
                          const rowLocId = multiWarehouseMode ? (line.locationId || '') : locationId;
                          const hasCurrentAvailability = !isLoadingStock && Boolean(activeScopeKey) && stockLoadedForLocation === activeScopeKey;
                          const availableBase = product && hasCurrentAvailability
                            ? (multiWarehouseMode
                                ? (rowLocId ? availableByLocationProduct[rowLocId]?.[product.id] ?? 0 : undefined)
                                : availableByProduct[product.id])
                            : undefined;
                          const availableInSelectedUnit = availableBase === undefined
                            ? undefined
                            : availableBase / Number(selectedUnit?.conversionToBase || 1);
                          const otherStockedWarehouses =
                            multiWarehouseMode && product && hasCurrentAvailability
                              ? activeMultiWarehouses.filter(
                                  (w) =>
                                    w.id !== rowLocId &&
                                    (availableByLocationProduct[w.id]?.[product.id] ?? 0) > 0,
                                )
                              : [];

                          return (
                            <tr key={index} className="hover:bg-blue-50/20 transition-colors">
                              <td className="py-2 px-3 text-center font-mono text-[11px] text-slate-400 whitespace-nowrap">
                                {index + 1}
                              </td>
                              {multiWarehouseMode && (
                                <td className="py-2 px-2 w-40" data-grid-row={index} data-grid-col={0}>
                                  <Select
                                    size="sm"
                                    value={rowLocId}
                                    onChange={(e) => updateLine(index, { locationId: e.target.value })}
                                    required
                                    className="font-medium"
                                  >
                                    <option value="">Choose warehouse…</option>
                                    {activeMultiWarehouses.map((wh) => {
                                      const avail = product && hasCurrentAvailability
                                        ? availableByLocationProduct[wh.id]?.[product.id] ?? 0
                                        : undefined;
                                      return (
                                        <option key={wh.id} value={wh.id}>
                                          {avail !== undefined
                                            ? `${wh.name} (${avail})`
                                            : wh.name}
                                        </option>
                                      );
                                    })}
                                  </Select>
                                </td>
                              )}
                              <td className="py-2 px-2 w-36" data-grid-row={index} data-grid-col={multiWarehouseMode ? 1 : 0}>
                                <Select
                                  size="sm"
                                  value={line.subcategoryId || line.categoryId || ''}
                                  onChange={(e) => {
                                    const catId = e.target.value;
                                    const cat = categories.find((c) => c.id === catId);
                                    if (cat?.parentId) {
                                      updateLine(index, {
                                        categoryId: cat.parentId,
                                        subcategoryId: cat.id,
                                        productId: '',
                                        unitId: '',
                                        quantity: '',
                                      });
                                    } else {
                                      updateLine(index, {
                                        categoryId: catId,
                                        subcategoryId: '',
                                        productId: '',
                                        unitId: '',
                                        quantity: '',
                                      });
                                    }
                                  }}
                                  className="font-medium"
                                >
                                  <option value="">All Categories</option>
                                  {topLevelCategories.map((root) => {
                                    const subs = categories.filter((c) => c.parentId === root.id);
                                    if (subs.length === 0) {
                                      return (
                                        <option key={root.id} value={root.id}>
                                          {root.name}
                                        </option>
                                      );
                                    }
                                    return (
                                      <optgroup key={root.id} label={root.name}>
                                        <option value={root.id}>{root.name} (All)</option>
                                        {subs.map((sub) => (
                                          <option key={sub.id} value={sub.id}>
                                            ↳ {sub.name}
                                          </option>
                                        ))}
                                      </optgroup>
                                    );
                                  })}
                                </Select>
                              </td>
                              <td className="py-2 px-2 min-w-0" data-grid-row={index} data-grid-col={multiWarehouseMode ? 2 : 1}>
                                <FilterableProductSelect
                                  value={line.productId}
                                  onChange={(nextProductId) => handleProductChange(index, nextProductId)}
                                  options={productsForLine(line).map((p) => ({
                                    value: p.id,
                                    label: p.brand ? `${p.name} | ${p.brand}` : p.name,
                                  }))}
                                  placeholder={productsForLine(line).length === 0 ? 'No products in this category' : 'Select a product...'}
                                  emptyText="No matching products"
                                  required
                                />
                              </td>
                              <td className="py-2 px-3 text-center">
                                {product ? (
                                  availableBase !== undefined ? (
                                    <div className="space-y-1 flex flex-col items-center">
                                      {availableBase > 0 ? (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono whitespace-nowrap">
                                          {availableInSelectedUnit?.toLocaleString(undefined, { maximumFractionDigits: precision }) ?? availableBase} {selectedUnit?.unitName || product.baseUnit}
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
                                          0 avail
                                        </span>
                                      )}
                                      {otherStockedWarehouses.length > 0 && (
                                        <div className="flex flex-wrap justify-center gap-1">
                                          {otherStockedWarehouses.map((ow) => (
                                            <button
                                              key={ow.id}
                                              type="button"
                                              onClick={() => updateLine(index, { locationId: ow.id })}
                                              className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                                              title={`Switch line to ${ow.name}`}
                                            >
                                              {ow.name}: {availableByLocationProduct[ow.id]?.[product.id] ?? 0}
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400 font-mono text-[11px]">-</span>
                                  )
                                ) : (
                                  <span className="text-slate-300 font-mono text-[11px]">-</span>
                                )}
                              </td>
                              <td className="py-2 px-3 w-32 whitespace-nowrap" data-grid-row={index} data-grid-col={multiWarehouseMode ? 3 : 2}>
                                {direction === 'STOCK_OUT' ? (
                                  <Select size="sm" searchable={false} menuMinWidth={110} value={line.condition} onChange={(e) => updateLine(index, { condition: e.target.value as RequestLineDraft['condition'] })}>
                                    <option value="USABLE">Usable</option>
                                    <option value="DAMAGED">Damaged</option>
                                  </Select>
                                ) : <span className="text-xs text-slate-400">Usable</span>}
                              </td>
                              <td className="py-2 px-2 w-24 whitespace-nowrap" data-grid-row={index} data-grid-col={(multiWarehouseMode ? 3 : 2) + (direction === 'STOCK_OUT' ? 1 : 0)}>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  step={precision ? 1 / 10 ** precision : 1}
                                  value={line.quantity}
                                  onChange={(e) => updateLine(index, { quantity: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      if (index === lines.length - 1) {
                                        setLines((curr) => [...curr, createRowWithDefaultCategory()]);
                                      }
                                    }
                                  }}
                                  required
                                  placeholder="0"
                                  className="w-full min-w-0 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 shadow-2xs text-right"
                                />
                              </td>
                              <td className="py-2 px-2 w-28 whitespace-nowrap" data-grid-row={index} data-grid-col={(multiWarehouseMode ? 4 : 3) + (direction === 'STOCK_OUT' ? 1 : 0)}>
                                <Select
                                  size="sm"
                                  value={line.unitId}
                                  onChange={(e) => updateLine(index, { unitId: e.target.value })}
                                  disabled={!activeUnits.length}
                                  required
                                  className="font-medium"
                                >
                                  <option value="">Unit...</option>
                                  {activeUnits.map((u) => (
                                    <option key={u.id} value={u.id}>
                                      {u.unitName} {u.isBaseUnit ? '(Base)' : ''}
                                    </option>
                                  ))}
                                </Select>
                              </td>
                              <td className="py-2 px-2 text-center whitespace-nowrap">
                                {lines.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setLines((curr) => curr.filter((_, i) => i !== index))}
                                    className="w-6 h-6 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors text-xs font-bold"
                                    title="Remove row"
                                  >
                                    ✕
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <button
                    type="button"
                    onClick={() => setLines((curr) => [...curr, createRowWithDefaultCategory()])}
                    className="w-full py-3 border border-dashed border-slate-300 rounded-xl text-[13px] text-blue-600 hover:bg-blue-50/60 hover:border-blue-400 font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    <span>Add Another Product Line</span>
                    <span className="hidden sm:inline text-xs font-normal text-slate-400">(or press Enter in Quantity)</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {lines.map((line, index) => {
                    const product = selectedProductForLine(line);
                    const activeUnits = product?.units?.filter((unit) => unit.status !== 'SUPERSEDED') || [];
                    const precision = product?.quantityPrecision ?? 0;
                    const selectedUnit = activeUnits.find((unit) => unit.id === line.unitId);
                    const rowLocId = multiWarehouseMode ? (line.locationId || '') : locationId;
                    const hasCurrentAvailability = !isLoadingStock && Boolean(activeScopeKey) && stockLoadedForLocation === activeScopeKey;
                    const availableBase = product && hasCurrentAvailability
                      ? (multiWarehouseMode
                          ? (rowLocId ? availableByLocationProduct[rowLocId]?.[product.id] ?? 0 : undefined)
                          : availableByProduct[product.id])
                      : undefined;
                    const availableInSelectedUnit = availableBase === undefined
                      ? undefined
                      : availableBase / Number(selectedUnit?.conversionToBase || 1);
                    const quantityHelper = [
                      precision > 0 ? `Up to ${precision} decimal places` : '',
                      availableInSelectedUnit !== undefined
                        ? `Current stock: ${availableInSelectedUnit.toLocaleString(undefined, { maximumFractionDigits: precision })} ${selectedUnit?.unitName || product?.baseUnit || 'units'}`
                        : '',
                    ].filter(Boolean).join(' | ') || undefined;

                    return (
                      <div
                        key={index}
                        className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-xl space-y-3.5 relative transition-all duration-150 hover:border-slate-300"
                      >
                        <div className="flex items-center justify-between pb-2 border-b border-slate-200/60">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-[10px] font-bold font-mono">
                              {index + 1}
                            </span>
                            <span className="text-xs font-semibold text-slate-800">
                              {product ? product.name : `Line Item #${index + 1}`}
                            </span>
                            {product?.minOrderQuantity && Number(product.minOrderQuantity) > 1 && (
                              <Badge variant="purple" size="sm">
                                MOQ: {product.minOrderQuantity} {product.baseUnit}
                              </Badge>
                            )}
                          </div>

                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                              className="text-[11px] font-medium text-rose-600 hover:text-rose-800 flex items-center gap-1 transition-colors"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                              Remove
                            </button>
                          )}
                        </div>

                        {/* Catalog filters narrow the product list while retaining stock-out availability rules. */}
                        {multiWarehouseMode && (
                          <Select
                            label="Warehouse"
                            value={rowLocId}
                            onChange={(e) => updateLine(index, { locationId: e.target.value })}
                            required
                          >
                            <option value="">Choose warehouse…</option>
                            {activeMultiWarehouses.map((wh) => {
                              const avail = product && hasCurrentAvailability
                                ? availableByLocationProduct[wh.id]?.[product.id] ?? 0
                                : undefined;
                              return (
                                <option key={wh.id} value={wh.id}>
                                  {direction === 'STOCK_OUT' && avail !== undefined
                                    ? `${wh.name} (${avail} avail)`
                                    : wh.name}
                                </option>
                              );
                            })}
                          </Select>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <Select
                            label="Category"
                            value={line.categoryId}
                            onChange={(e) => updateLine(index, { categoryId: e.target.value, subcategoryId: '', productId: '', unitId: '', quantity: '' })}
                          >
                            <option value="">All categories</option>
                            {topLevelCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                          </Select>
                          <Select
                            label="Subcategory"
                            value={line.subcategoryId}
                            onChange={(e) => updateLine(index, { subcategoryId: e.target.value, productId: '', unitId: '', quantity: '' })}
                            disabled={!line.categoryId || categoriesForLine(line.categoryId).length === 0}
                          >
                            <option value="">All subcategories</option>
                            {categoriesForLine(line.categoryId).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                          </Select>
                        </div>

                        {/* Product Selector */}
                        <div className="space-y-1">
                          <label className="block text-xs font-semibold text-slate-700">Product</label>
                          <FilterableProductSelect
                            value={line.productId}
                            onChange={(nextProductId) => handleProductChange(index, nextProductId)}
                            options={productsForLine(line).map((option) => ({
                              value: option.id,
                              label: option.brand ? `${option.name} | ${option.brand}` : option.name,
                            }))}
                            placeholder={line.categoryId ? 'Select a product...' : 'Select a category or product...'}
                            emptyText="No matching products"
                            required
                          />
                        </div>
                        {line.categoryId && productsForLine(line).length === 0 && (
                          <p className="text-[11px] text-slate-500">No approved products match this category{direction === 'STOCK_OUT' ? ' with available stock at this location' : ''}.</p>
                        )}

                        {direction === 'STOCK_OUT' && !isLoadingStock && selectableProducts.length === 0 && (
                          <p className="text-[11px] text-amber-600 font-medium">
                            No available stocked products at this location to dispatch.
                          </p>
                        )}
                        {direction === 'STOCK_OUT' && isLoadingStock && (
                          <p className="text-[11px] text-blue-600">Loading available stock balances…</p>
                        )}

                        {/* Quantity & Unit Row */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                          <Input
                            label="Quantity"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step={precision ? 1 / 10 ** precision : 1}
                            value={line.quantity}
                            onChange={(e) => updateLine(index, { quantity: e.target.value })}
                            required
                            placeholder="e.g. 100"
                            helperText={quantityHelper}
                          />

                          <Select
                            label="Packaging Unit"
                            value={line.unitId}
                            onChange={(e) => updateLine(index, { unitId: e.target.value })}
                            required
                            disabled={!activeUnits.length}
                          >
                            <option value="">Select unit...</option>
                            {activeUnits.map((unit) => (
                              <option key={unit.id} value={unit.id}>
                                {unit.unitName} {unit.isBaseUnit ? '(Base)' : ''}
                              </option>
                            ))}
                          </Select>
                        </div>
                        {direction === 'STOCK_OUT' && (
                          <Select label="Condition" value={line.condition} onChange={(e) => updateLine(index, { condition: e.target.value as RequestLineDraft['condition'] })}>
                            <option value="USABLE">Usable</option>
                            <option value="DAMAGED">Damaged - remove from usable stock</option>
                          </Select>
                        )}

                      </div>
                    );
                  })}

                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => setLines((current) => [...current, createRowWithDefaultCategory()])}
                    className="w-full py-3 border-dashed text-blue-600 hover:bg-blue-50/60 hover:border-blue-400"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    <span>Add Another Product Line</span>
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Step 3: Note / Reason */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center">3</span>
                <CardTitle>Step 3: Add a Note {direction === 'STOCK_OUT' && lines.some((line) => line.condition === 'DAMAGED') ? '(Required for damaged stock)' : '(Optional)'}</CardTitle>
              </div>
              <CardDescription>
                {direction === 'STOCK_OUT' && lines.some((line) => line.condition === 'DAMAGED')
                  ? 'Explain why the selected items are damaged. Approval deducts them from usable stock and records the reason.'
                  : 'Add any helpful note, invoice number, or order details for your administrator.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="e.g. Regular weekly replenishment, hospital emergency ward order, or invoice #104..."
                helperText={`${reason.length}/500 characters`}
              />
            </CardContent>
          </Card>

          {/* Friendly Guidance Banner */}


          {/* Bottom Actions */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/90 rounded-xl shadow-xs">
            <Link href="/requests" className="w-full sm:w-auto">
              <Button type="button" variant="ghost" size="lg" className="w-full sm:w-auto">
                ← Cancel
              </Button>
            </Link>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSubmitting}
              disabled={isSubmitting || products.length === 0 || availableLocations.length === 0}
              className="w-full sm:w-auto min-h-[48px] px-7 text-sm font-semibold shadow-sm shadow-blue-600/20"
            >
              {editingDraftId
                ? 'Save Changes & Send for Approval'
                : multiWarehouseMode
                  ? 'Send Requests to Stores →'
                  : direction === 'STOCK_IN' && user?.role === 'PROJECT_ADMIN'
                    ? 'Submit Received Stock for Approval →'
                    : 'Send for Approval →'}
            </Button>
          </div>
        </form>
      )}

      {createdRequestsSummary && (
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardHeader>
            <CardTitle className="text-emerald-950">
              Multi-Warehouse Requests Created ({createdRequestsSummary.length})
            </CardTitle>
            <CardDescription className="text-emerald-800">
              Each warehouse received its own separate request for independent review, approval, and inventory reservation.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="divide-y divide-emerald-100 rounded-xl border border-emerald-200 bg-white">
              {createdRequestsSummary.map((item) => (
                <div key={item.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {item.locationName} · {item.lineCount} item{item.lineCount === 1 ? '' : 's'}
                    </div>
                    <div className="text-slate-500">
                      Status: <span className="font-semibold text-slate-700">{item.status.replaceAll('_', ' ')}</span>
                      {item.error && <span className="text-rose-600 ml-2">({item.error})</span>}
                    </div>
                  </div>
                  <Link
                    href={`/requests/${item.id}${item.isStockOut ? '?challan=true' : ''}`}
                    className="font-semibold text-blue-600 hover:text-blue-800 underline shrink-0"
                  >
                    Open Request →
                  </Link>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCreatedRequestsSummary(null);
                  setLines([createRowWithDefaultCategory()]);
                }}
              >
                Create Another Batch
              </Button>
              <Link href="/requests">
                <Button type="button" variant="primary" size="sm">
                  View All Requests →
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {canUseAiScanner && (
        <BillScannerModal
          isOpen={showBillScanner}
          onClose={() => setShowBillScanner(false)}
          direction={direction}
          locationId={locationId}
          locations={availableLocations}
          onLocationChange={(nextId) => setLocationId(nextId)}
          multiWarehouseMode={multiWarehouseMode}
          selectedLocationIds={selectedWarehouseIds}
          availableByLocationProduct={availableByLocationProduct}
          onMultiWarehouseChange={(enabled, ids) => {
            setMultiWarehouseMode(enabled);
            setSelectedWarehouseIds(ids);
          }}
          products={products}
          onApply={handleApplyScannedBill}
        />
      )}
    </div>
  );
}

export default CreateRequestForm;
