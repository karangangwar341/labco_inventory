'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query/query-keys';
import { invalidation } from '@/lib/query/invalidation';
import { useAuth } from '@/features/auth/auth.store';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { DataTable, ColumnDef } from '@/components/ui/DataTable';
import { ErrorState } from '@/components/feedback/ErrorState';
import { catalogService } from '../catalog.service';
import { CatalogProduct, CategoryDto } from '../catalog.types';
import { inventoryService } from '@/features/inventory/inventory.service';
import { UnitsDirectory } from './UnitsDirectory';
import { BulkCatalogModal } from './BulkCatalogModal';
import { CloneCatalogModal } from './CloneCatalogModal';

type CatalogTab = 'PRODUCTS' | 'TAXONOMY' | 'UNITS';

export function CatalogView() {
  const { user, role } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const productIdFromNotification = searchParams.get('productId');
  const queryClient = useQueryClient();
  const attemptedProductLookup = useRef<string | null>(null);
  const tabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<CatalogTab>(
    tabParam === 'UNITS' ? 'UNITS' : tabParam === 'TAXONOMY' ? 'TAXONOMY' : 'PRODUCTS'
  );
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [notificationLoadError, setNotificationLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (tabParam === 'UNITS' || tabParam === 'TAXONOMY' || tabParam === 'PRODUCTS') {
      setActiveTab(tabParam as CatalogTab);
    }
  }, [tabParam]);

  // Filters state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedBrand, setSelectedBrand] = useState<string>('ALL');
  const [selectedKind, setSelectedKind] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCategory !== 'ALL') count++;
    if (selectedBrand !== 'ALL') count++;
    if (selectedKind !== 'ALL') count++;
    if (selectedStatus !== 'ALL') count++;
    return count;
  }, [selectedCategory, selectedBrand, selectedKind, selectedStatus]);

  // Category creation modal/form state
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [categoryParentId, setCategoryParentId] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  // Category Edit and Delete state
  const [editingCategory, setEditingCategory] = useState<CategoryDto | null>(null);
  const [editCategoryName, setEditCategoryName] = useState('');
  const [editCategoryParentId, setEditCategoryParentId] = useState('');
  const [editCategoryError, setEditCategoryError] = useState<string | null>(null);

  const [deletingCategory, setDeletingCategory] = useState<CategoryDto | null>(null);
  const [deleteCategoryError, setDeleteCategoryError] = useState<string | null>(null);
  const [categorySuccessNotice, setCategorySuccessNotice] = useState<string | null>(null);

  // Product Delete state
  const [deletingProduct, setDeletingProduct] = useState<CatalogProduct | null>(null);
  const [deleteProductError, setDeleteProductError] = useState<string | null>(null);

  // Product Approve / Reject review modal state
  const [reviewingTarget, setReviewingTarget] = useState<{
    product: CatalogProduct;
    versionId?: string;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [reviewReason, setReviewReason] = useState('');
  const [reviewReasonError, setReviewReasonError] = useState<string | null>(null);

  // Taxonomy view filter and layout controls
  const [taxonomySearch, setTaxonomySearch] = useState('');
  const [taxonomyFilter, setTaxonomyFilter] = useState<'ALL' | 'WITH_PRODUCTS' | 'WITH_SUBS'>('ALL');
  const [taxonomyScopeFilter, setTaxonomyScopeFilter] = useState<'ALL' | 'COMPANY' | 'PROJECT'>('ALL');
  const [taxonomyViewMode, setTaxonomyViewMode] = useState<'GRID' | 'TREE'>('GRID');
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const toggleCategoryExpand = (id: string) => {
    setExpandedCategories((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Brand creation modal state
  const [showBrandModal, setShowBrandModal] = useState(false);
  const [brandName, setBrandName] = useState('');
  const [brandError, setBrandError] = useState<string | null>(null);
  const [customBrands, setCustomBrands] = useState<string[]>([]);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showCloneModal, setShowCloneModal] = useState(false);

  const canCreate = role === 'SUPER_ADMIN' || role === 'PROJECT_ADMIN';

  // Queries
  const {
    data: products = [],
    isLoading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: queryKeys.catalog.products(
      user?.projectId
        ? `project-${user.projectId}`
        : user?.warehouseId
          ? `warehouse-${user.warehouseId}`
          : 'company',
    ),
    queryFn: () => catalogService.getProducts(),
    staleTime: 10 * 60 * 1000,
  });

  const { data: categories = [] } = useQuery({
    queryKey: queryKeys.catalog.categories(user?.projectId ? `project-${user.projectId}` : 'company'),
    queryFn: () => catalogService.getCategories(),
    staleTime: 10 * 60 * 1000,
  });

  const { data: standardUnits = [] } = useQuery({
    queryKey: queryKeys.catalog.units(),
    queryFn: () => catalogService.getStandardUnits(),
    staleTime: 5 * 60 * 1000,
  });

  // Cached inventory balances to display real-time stock without redundant server requests
  const { data: rawBalances = [] } = useQuery({
    queryKey: queryKeys.inventory.balances(user?.id || user?.role),
    queryFn: () => inventoryService.getBalances(),
    staleTime: 30 * 1000,
  });

  const stockByProductId = useMemo(() => {
    const map = new Map<
      string,
      {
        availableQty: number;
        usableQty: number;
        reservedQty: number;
        physicalQty: number;
        unit?: string;
      }
    >();
    if (Array.isArray(rawBalances)) {
      for (const b of rawBalances) {
        // Warehouse stock isolation: Central product catalog only counts warehouse stock
        // Project stock is held strictly within project profiles/dashboards
        const isWarehouse = b.locationType === 'WAREHOUSE' || (Boolean(b.warehouseId) && !b.projectId);
        const isProjectAdmin = role === 'PROJECT_ADMIN';

        if (isProjectAdmin) {
          if (b.projectId !== user?.projectId) continue;
        } else {
          // Central company catalog only aggregates warehouse stock
          if (!isWarehouse) continue;
        }

        const existing = map.get(b.productId) || {
          availableQty: 0,
          usableQty: 0,
          reservedQty: 0,
          physicalQty: 0,
          unit: b.unit,
        };
        existing.availableQty += Number(b.availableQty || 0);
        existing.usableQty += Number(b.usableQty || 0);
        existing.reservedQty += Number(b.reservedQty || 0);
        existing.physicalQty += Number(b.physicalQty || 0);
        if (!existing.unit && b.unit) existing.unit = b.unit;
        map.set(b.productId, existing);
      }
    }
    return map;
  }, [rawBalances, role, user?.projectId]);

  useEffect(() => {
    if (!productIdFromNotification || isLoading) return;
    const cachedProduct = products.find((product) => product.id === productIdFromNotification);
    if (cachedProduct) {
      const requiresReview = role === 'SUPER_ADMIN' && cachedProduct.status === 'PENDING_APPROVAL';
      window.setTimeout(() => {
        if (requiresReview) setSelectedStatus('PENDING_APPROVAL');
        setSelectedProductId(cachedProduct.id);
      }, 0);
      router.replace(requiresReview ? '/catalog?status=PENDING_APPROVAL' : '/catalog', { scroll: false });
      return;
    }
    if (attemptedProductLookup.current === productIdFromNotification) return;
    attemptedProductLookup.current = productIdFromNotification;
    catalogService.getProductById(productIdFromNotification).then((product) => {
      const key = queryKeys.catalog.products(user?.projectId ? `project-${user.projectId}` : 'company');
      queryClient.setQueryData<CatalogProduct[]>(key, (current = []) =>
        current.some((item) => item.id === product.id) ? current : [...current, product],
      );
      const requiresReview = role === 'SUPER_ADMIN' && product.status === 'PENDING_APPROVAL';
      if (requiresReview) setSelectedStatus('PENDING_APPROVAL');
      setSelectedProductId(product.id);
      router.replace(requiresReview ? '/catalog?status=PENDING_APPROVAL' : '/catalog', { scroll: false });
    }).catch((error: unknown) => {
      setNotificationLoadError(error instanceof Error ? error.message : 'This product request could not be opened. Refresh the catalog and try again.');
    });
  }, [productIdFromNotification, role, isLoading, products, queryClient, router, user?.projectId]);

  // Fast Category lookup
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories],
  );

  // Extract all distinct brands (from products and custom registered brands)
  const brands = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.brand?.trim()) set.add(p.brand.trim());
    });
    customBrands.forEach((b) => {
      if (b?.trim()) set.add(b.trim());
    });
    return Array.from(set).sort();
  }, [products, customBrands]);

  // Root categories
  const roots = useMemo(
    () =>
      categories.filter(
        (category) =>
          !category.parentId &&
          (category.ownerScope === 'COMPANY' ||
            (category.ownerScope === 'PROJECT' && (role === 'SUPER_ADMIN' || category.projectId === user?.projectId))),
      ),
    [categories, role, user?.projectId],
  );

  const companyRootsCount = useMemo(() => roots.filter((r) => r.ownerScope === 'COMPANY').length, [roots]);
  const projectRootsCount = useMemo(() => roots.filter((r) => r.ownerScope === 'PROJECT').length, [roots]);

  const canEditCategory = (cat: CategoryDto) => {
    if (role === 'SUPER_ADMIN') return true;
    if (role === 'PROJECT_ADMIN' && cat.ownerScope === 'PROJECT' && cat.projectId === user?.projectId) return true;
    return false;
  };

  // Subcategories grouped by parent
  const subcategoriesByParent = useMemo(() => {
    const map = new Map<string, CategoryDto[]>();
    categories.forEach((cat) => {
      if (cat.parentId) {
        const list = map.get(cat.parentId) || [];
        list.push(cat);
        map.set(cat.parentId, list);
      }
    });
    return map;
  }, [categories]);

  // Products count per category
  const productCountByCat = useMemo(() => {
    const counts = new Map<string, number>();
    products.forEach((p) => {
      if (p.categoryId) {
        counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
        const parent = categoryById.get(p.categoryId)?.parentId;
        if (parent) {
          counts.set(parent, (counts.get(parent) || 0) + 1);
        }
      }
    });
    return counts;
  }, [products, categoryById]);

  // Counts for taxonomy filters
  const categoriesWithProductsCount = useMemo(() => {
    return roots.filter((r) => {
      const subs = subcategoriesByParent.get(r.id) || [];
      const rootCount = productCountByCat.get(r.id) || 0;
      const subTotal = subs.reduce((acc, s) => acc + (productCountByCat.get(s.id) || 0), 0);
      return rootCount + subTotal > 0;
    }).length;
  }, [roots, subcategoriesByParent, productCountByCat]);

  const categoriesWithSubsCount = useMemo(() => {
    return roots.filter((r) => (subcategoriesByParent.get(r.id) || []).length > 0).length;
  }, [roots, subcategoriesByParent]);

  // Filtered root categories for the taxonomy directory view
  const filteredRoots = useMemo(() => {
    return roots.filter((root) => {
      const subs = subcategoriesByParent.get(root.id) || [];
      const rootCount = productCountByCat.get(root.id) || 0;
      const totalCount = rootCount + subs.reduce((acc, s) => acc + (productCountByCat.get(s.id) || 0), 0);

      if (taxonomySearch.trim()) {
        const query = taxonomySearch.trim().toLowerCase();
        const rootMatches = root.name.toLowerCase().includes(query);
        const subMatches = subs.some((s) => s.name.toLowerCase().includes(query));
        if (!rootMatches && !subMatches) return false;
      }

      if (taxonomyScopeFilter !== 'ALL' && root.ownerScope !== taxonomyScopeFilter) return false;
      if (taxonomyFilter === 'WITH_PRODUCTS' && totalCount === 0) return false;
      if (taxonomyFilter === 'WITH_SUBS' && subs.length === 0) return false;

      return true;
    });
  }, [roots, subcategoriesByParent, productCountByCat, taxonomySearch, taxonomyFilter, taxonomyScopeFilter]);

  // Brands by category
  const brandsByCategory = useMemo(() => {
    const map = new Map<string, Set<string>>();
    products.forEach((p) => {
      if (p.categoryId && p.brand?.trim()) {
        const set = map.get(p.categoryId) || new Set<string>();
        set.add(p.brand.trim());
        map.set(p.categoryId, set);

        const parent = categoryById.get(p.categoryId)?.parentId;
        if (parent) {
          const parentSet = map.get(parent) || new Set<string>();
          parentSet.add(p.brand.trim());
          map.set(parent, parentSet);
        }
      }
    });
    return map;
  }, [products, categoryById]);

  // Filtered Products
  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      // 1. Text Search
      if (searchTerm.trim()) {
        const query = searchTerm.trim().toLowerCase();
        const category = categoryById.get(product.categoryId);
        const parent = category?.parentId ? categoryById.get(category.parentId) : undefined;
        const matchesText = [
          product.name,
          product.sku,
          product.brand,
          product.project?.name,
          category?.name,
          parent?.name,
        ].some((val) => val?.toLowerCase().includes(query));
        if (!matchesText) return false;
      }

      // 2. Category Filter
      if (selectedCategory !== 'ALL') {
        const isExact = product.categoryId === selectedCategory;
        const parentId = categoryById.get(product.categoryId)?.parentId;
        const isChild = parentId === selectedCategory;
        if (!isExact && !isChild) return false;
      }

      // 3. Brand Filter
      if (selectedBrand !== 'ALL') {
        if (product.brand !== selectedBrand) return false;
      }

      // 4. Kind Filter
      if (selectedKind !== 'ALL') {
        if (product.kind !== selectedKind) return false;
      }

      // 5. Status Filter
      if (selectedStatus !== 'ALL') {
        const hasPendingVersion = product.versions?.some((v) => v.status === 'PENDING_APPROVAL');
        if (selectedStatus === 'PENDING_APPROVAL') {
          if (product.status !== 'PENDING_APPROVAL' && !hasPendingVersion) return false;
        } else {
          if (product.status !== selectedStatus) return false;
        }
      }

      return true;
    });
  }, [products, searchTerm, selectedCategory, selectedBrand, selectedKind, selectedStatus, categoryById]);

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    selectedCategory !== 'ALL' ||
    selectedBrand !== 'ALL' ||
    selectedKind !== 'ALL' ||
    selectedStatus !== 'ALL';

  const resetFilters = () => {
    setSearchTerm('');
    setSelectedCategory('ALL');
    setSelectedBrand('ALL');
    setSelectedKind('ALL');
    setSelectedStatus('ALL');
  };

  const selectedProduct = products.find((product) => product.id === selectedProductId) || null;
  const errorMessage = queryError instanceof Error ? queryError.message : null;

  // Mutations
  const createCategory = useMutation({
    mutationFn: () =>
      catalogService.createCategory({
        name: categoryName.trim(),
        parentId: categoryParentId || undefined,
      }),
    onSuccess: async () => {
      await invalidation.afterCatalogMutation(queryClient);
      setCategoryName('');
      setCategoryParentId('');
      setCategoryError(null);
      setShowCategoryForm(false);
    },
    onError: (error) =>
      setCategoryError(error instanceof Error ? error.message : 'Category could not be saved.'),
  });

  const updateCategoryMutation = useMutation({
    mutationFn: () => {
      if (!editingCategory) throw new Error('No category selected');
      return catalogService.updateCategory(editingCategory.id, {
        name: editCategoryName.trim(),
        parentId: editCategoryParentId || null,
      });
    },
    onSuccess: async () => {
      await invalidation.afterCatalogMutation(queryClient);
      setEditingCategory(null);
      setEditCategoryName('');
      setEditCategoryParentId('');
      setEditCategoryError(null);
      setCategorySuccessNotice('Category updated successfully');
      setTimeout(() => setCategorySuccessNotice(null), 4000);
    },
    onError: (error) =>
      setEditCategoryError(error instanceof Error ? error.message : 'Category could not be updated.'),
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (id: string) => catalogService.deleteCategory(id),
    onSuccess: async () => {
      await invalidation.afterCatalogMutation(queryClient);
      setDeletingCategory(null);
      setDeleteCategoryError(null);
      setCategorySuccessNotice('Category deleted successfully');
      setTimeout(() => setCategorySuccessNotice(null), 4000);
    },
    onError: (error) =>
      setDeleteCategoryError(error instanceof Error ? error.message : 'Category could not be deleted.'),
  });

  const deleteProductMutation = useMutation({
    mutationFn: (id: string) => catalogService.deleteProduct(id),
    onSuccess: async () => {
      await invalidation.afterCatalogMutation(queryClient);
      setDeletingProduct(null);
      setDeleteProductError(null);
      setSelectedProductId(null);
      setCategorySuccessNotice('Product deleted successfully');
      setTimeout(() => setCategorySuccessNotice(null), 4000);
    },
    onError: (error) =>
      setDeleteProductError(error instanceof Error ? error.message : 'Product could not be deleted.'),
  });

  const handleSaveBrand = () => {
    const trimmed = brandName.trim();
    if (!trimmed) {
      setBrandError('Brand name is required.');
      return;
    }
    setCustomBrands((prev) => Array.from(new Set([...prev, trimmed])));
    setBrandName('');
    setBrandError(null);
    setShowBrandModal(false);
  };

  const review = useMutation({
    mutationFn: async ({
      product,
      versionId,
      decision,
      reason,
    }: {
      product: CatalogProduct;
      versionId?: string;
      decision: 'APPROVE' | 'REJECT';
      reason?: string;
    }) => {
      if (versionId) return catalogService.reviewProductVersion(product.id, versionId, { decision, reason });
      return catalogService.reviewProduct(product.id, { decision, reason });
    },
    onSuccess: async () => {
      await invalidation.afterCatalogMutation(queryClient);
      setSelectedProductId(null);
      setReviewingTarget(null);
      setReviewReason('');
      setReviewReasonError(null);
    },
  });

  const handleReview = (product: CatalogProduct, decision: 'APPROVE' | 'REJECT', versionId?: string) => {
    setReviewReason('');
    setReviewReasonError(null);
    setReviewingTarget({ product, versionId, decision });
  };

  const canEdit = (product: CatalogProduct) =>
    role === 'SUPER_ADMIN'
      ? true
      : role === 'PROJECT_ADMIN' && product.ownerScope === 'PROJECT' && product.projectId === user?.projectId;

  const categoryLabel = (product: CatalogProduct) => {
    const category = categoryById.get(product.categoryId);
    if (!category) return product.category?.name || 'Uncategorized';
    const parent = category.parentId ? categoryById.get(category.parentId) : undefined;
    return parent ? `${parent.name} / ${category.name}` : category.name;
  };

  // Switch to products tab filtered by a specific category
  const viewProductsInCategory = (catId: string) => {
    setSelectedCategory(catId);
    setActiveTab('PRODUCTS');
  };

  // Switch to products tab filtered by a specific brand
  const viewProductsInBrand = (brandName: string) => {
    setSelectedBrand(brandName);
    setActiveTab('PRODUCTS');
  };

  // Data Table Columns
  const columns: ColumnDef<CatalogProduct>[] = useMemo(() => {
    const cols: ColumnDef<CatalogProduct>[] = [
      {
        id: 'name',
        header: 'Product & SKU',
        width: role === 'PROJECT_ADMIN' ? '30%' : '23%',
        minWidth: '180px',
        valign: 'top',
        cell: (product) => (
          <div className="space-y-1">
            <span className="font-semibold text-slate-900 block leading-snug hover:text-blue-600 transition-colors">
              {product.name}
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {product.sku && (
                <span className="font-mono text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                  {product.sku}
                </span>
              )}
              {role === 'SUPER_ADMIN' && product.ownerScope === 'PROJECT' && (
                <span className="text-[10px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 font-medium">
                  {product.project?.name || 'Project Item'}
                </span>
              )}
            </div>
          </div>
        ),
      },
      {
        id: 'isManufactured',
        header: 'Manufactured',
        width: '10%',
        minWidth: '95px',
        valign: 'top',
        cell: (product) => {
          const isMfg = product.isManufactured ?? (product.kind === 'MANUFACTURED_PRODUCT');
          return (
            <Badge variant={isMfg ? 'purple' : 'neutral'} size="sm">
              {isMfg ? 'Yes' : 'No'}
            </Badge>
          );
        },
      },
      {
        id: 'category',
        header: 'Category / Hierarchy',
        width: role === 'PROJECT_ADMIN' ? '21%' : '15%',
        minWidth: '130px',
        valign: 'top',
        cell: (product) => {
          const category = categoryById.get(product.categoryId);
          const parent = category?.parentId ? categoryById.get(category.parentId) : undefined;
          return (
            <div className="text-xs leading-tight">
              {parent && <div className="text-[10px] text-slate-400 font-medium">{parent.name}</div>}
              <div className="font-medium text-slate-800">{category?.name || product.category?.name || 'Uncategorized'}</div>
            </div>
          );
        },
      },
    ];

    if (role !== 'PROJECT_ADMIN') {
      cols.push({
        id: 'brand',
        header: 'Brand / Maker',
        width: '12%',
        minWidth: '100px',
        valign: 'top',
        cell: (product) =>
          product.brand ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-slate-100/90 text-slate-700 font-medium border border-slate-200/80">
              {product.brand}
            </span>
          ) : (
            <span className="text-slate-400 text-xs italic">—</span>
          ),
      });
    }

    cols.push(
      {
        id: 'units',
        header: 'Active Units',
        width: '9%',
        minWidth: '85px',
        valign: 'top',
        cell: (product) => {
          const activeUnits = product.units?.filter((u) => u.status !== 'SUPERSEDED') || [];
          const baseUnit =
            product.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
            product.units?.find((u) => u.isBaseUnit)?.unitName ||
            product.baseUnit ||
            'Units';
          return (
            <div className="text-xs font-mono text-slate-700 leading-snug">
              <span className="font-semibold text-slate-900">{baseUnit}</span>
              {activeUnits.length > 1 && (
                <div className="text-[10px] text-slate-400">
                  +{activeUnits.length - 1} pack {activeUnits.length - 1 === 1 ? 'unit' : 'units'}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'availableStock',
        header: 'Available Stock',
        width: '11%',
        minWidth: '105px',
        valign: 'top',
        cell: (product) => {
          const stock = stockByProductId.get(product.id);
          const available = Number(stock?.availableQty ?? 0);
          const min = Number(product.minQuantity ?? product.minThreshold ?? 0);
          const isOut = available <= 0;
          const isLow = min > 0 && available <= min;
          const unit =
            product.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
            product.units?.find((u) => u.isBaseUnit)?.unitName ||
            product.baseUnit ||
            stock?.unit ||
            '';

          return (
            <div className="text-xs">
              <span className={`font-mono font-bold block ${
                isOut ? 'text-slate-400' : isLow ? 'text-amber-700' : 'text-slate-900'
              }`}>
                {available} {unit}
              </span>
              <span className={`text-[10px] font-semibold block ${
                isOut ? 'text-rose-600' : isLow ? 'text-amber-600' : 'text-emerald-700'
              }`}>
                {isOut ? 'Out of stock' : isLow ? 'Low stock' : 'In stock'}
              </span>
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: 'Actions',
        width: '20%',
        minWidth: '210px',
        align: 'right',
        valign: 'top',
        cell: (product) => {
          const pendingVersion = product.versions?.find((v) => v.status === 'PENDING_APPROVAL');
          return (
            <div className="flex items-center justify-end gap-1.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelectedProductId(product.id)}
              >
                Inspect
              </Button>
              {product.status === 'APPROVED' && (
                <Link href={`/requests/new?type=STOCK_IN&productId=${product.id}`}>
                  <Button variant="secondary" size="sm" className="text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border-emerald-300">
                    Stock
                  </Button>
                </Link>
              )}
              {canEdit(product) && product.status === 'APPROVED' && !pendingVersion && (
                <Link href={`/catalog/${product.id}/edit`}>
                  <Button variant="secondary" size="sm">
                    Edit
                  </Button>
                </Link>
              )}
              {canEdit(product) && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setDeleteProductError(null);
                    setDeletingProduct(product);
                  }}
                >
                  Delete
                </Button>
              )}
            </div>
          );
        },
      },
    );

    return cols;
  }, [categoryById, role, user?.projectId, stockByProductId]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <PageHeader
        title="Product Catalog"
        actions={
          canCreate ? (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <Button
                variant="secondary"
                size="sm"
                className="text-xs px-2.5 py-1.5"
                onClick={() => {
                  setCategoryParentId('');
                  setShowCategoryForm((open) => !open);
                }}
              >
                {showCategoryForm ? 'Close Form' : '+ Add Category'}
              </Button>
              {role !== 'PROJECT_ADMIN' && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="text-xs px-2.5 py-1.5"
                  onClick={() => {
                    setBrandName('');
                    setBrandError(null);
                    setShowBrandModal(true);
                  }}
                >
                  + Add Brand
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowBulkModal(true)}
                className="text-xs px-2.5 py-1.5 font-semibold text-emerald-700 border-emerald-300 hover:bg-emerald-50"
              >
                Bulk Import
              </Button>
              {role === 'PROJECT_ADMIN' && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="text-xs px-2.5 py-1.5 font-semibold text-blue-700 border-blue-300 hover:bg-blue-50"
                  onClick={() => setShowCloneModal(true)}
                >
                  Import from Company Catalog
                </Button>
              )}
              <Link href="/catalog/new" className="block">
                <Button variant="primary" size="sm" className="w-full text-xs px-2.5 py-1.5">+ Add Product</Button>
              </Link>
            </div>
          ) : (
            <Link href="/inventory">
              <Button variant="secondary">View stock levels</Button>
            </Link>
          )
        }
      />

      {notificationLoadError && (
        <ErrorState message={notificationLoadError} onRetry={() => {
          setNotificationLoadError(null);
          attemptedProductLookup.current = null;
          void refetch();
        }} />
      )}

      {/* View Mode Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 overflow-x-auto whitespace-nowrap scrollbar-none">
        <div className="flex gap-2 sm:gap-4 shrink-0">
          <button
            onClick={() => setActiveTab('PRODUCTS')}
            className={`pb-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
              activeTab === 'PRODUCTS'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <span>All Catalog Items</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'PRODUCTS' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {filteredProducts.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('TAXONOMY')}
            className={`pb-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
              activeTab === 'TAXONOMY'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <span>Categories &amp; Brands</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'TAXONOMY' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {`${categories.length} categories · ${brands.length} brands`}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('UNITS')}
            className={`pb-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
              activeTab === 'UNITS'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <span>Units of Measure</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'UNITS' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {standardUnits.length} units
            </span>
          </button>
        </div>
      </div>

      {categorySuccessNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span>✓</span>
            <span>{categorySuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setCategorySuccessNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 font-bold text-xs cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Category Creation Card */}
      {showCategoryForm && canCreate && (
        <Card className="max-w-2xl border-blue-200 shadow-sm animate-fade-in">
          <CardHeader>
            <CardTitle>{categoryParentId ? 'Add Subcategory' : role === 'PROJECT_ADMIN' ? 'Add Project Category' : 'Add Company Category'}</CardTitle>
            <CardDescription>
              {categoryParentId
                ? `Creating a nested subcategory under "${categoryById.get(categoryParentId)?.name}".`
                : role === 'PROJECT_ADMIN'
                ? 'Private category scoped to your project organization for manufactured goods.'
                : 'Global category available for company raw materials and inventory classification.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {categoryError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                {categoryError}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2 items-end">
              <Input
                label="Category Name"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                maxLength={100}
                required
                placeholder={role === 'PROJECT_ADMIN' ? 'e.g. Diagnostic Gauges' : 'e.g. Chemical Reagents'}
              />
              <Select
                label="Parent Category (Optional)"
                value={categoryParentId}
                onChange={(e) => setCategoryParentId(e.target.value)}
              >
                <option value="">Top-level category (No parent)</option>
                {roots.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowCategoryForm(false);
                  setCategoryParentId('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={createCategory.isPending}
                disabled={!categoryName.trim()}
                onClick={() => createCategory.mutate()}
              >
                Save Category
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMessage && (
        <ErrorState title="Products could not be loaded" message={errorMessage} onRetry={() => void refetch()} />
      )}

      {/* TAB 1: ALL PRODUCTS VIEW */}
      {activeTab === 'PRODUCTS' && (
        <div className="space-y-4">
          {/* Comprehensive Filter Controls */}
          <Card className="border-slate-200/90 shadow-2xs">
            <CardContent className="p-2.5 sm:p-4 space-y-2.5 sm:space-y-3">
              {/* Row 1: Search Input & Mobile Filters Toggle */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={role === 'PROJECT_ADMIN' ? 'Search name, SKU...' : 'Search name, brand, SKU...'}
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                  <svg
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>

                <button
                  type="button"
                  onClick={() => setShowMobileFilters(!showMobileFilters)}
                  className={`sm:hidden px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 shrink-0 transition-colors ${
                    activeFilterCount > 0 || showMobileFilters
                      ? 'bg-blue-50 border-blue-300 text-blue-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                  </svg>
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="w-4 h-4 rounded-full bg-blue-600 text-[10px] text-white flex items-center justify-center font-bold">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Collapsible Dropdown Filters on Mobile, grid on desktop */}
              <div className={`${showMobileFilters ? 'grid' : 'hidden'} sm:grid grid-cols-2 ${role === 'PROJECT_ADMIN' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-2 sm:gap-2.5`}>
                {/* Category Filter */}
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value="ALL">All Categories ({categories.length})</option>
                  {roots.map((root) => {
                    const subs = subcategoriesByParent.get(root.id) || [];
                    return (
                      <React.Fragment key={root.id}>
                        <option value={root.id} className="font-semibold text-slate-900">
                          📁 {root.name} ({productCountByCat.get(root.id) || 0})
                        </option>
                        {subs.map((sub) => (
                          <option key={sub.id} value={sub.id} className="text-slate-600">
                            &nbsp;&nbsp;&nbsp;&nbsp;↳ {sub.name} ({productCountByCat.get(sub.id) || 0})
                          </option>
                        ))}
                      </React.Fragment>
                    );
                  })}
                </select>

                {/* Brand Filter */}
                {role !== 'PROJECT_ADMIN' && (
                  <select
                    value={selectedBrand}
                    onChange={(e) => setSelectedBrand(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
                  >
                    <option value="ALL">All Brands ({brands.length})</option>
                    {brands.map((b) => (
                      <option key={b} value={b}>
                        🏢 {b}
                      </option>
                    ))}
                  </select>
                )}

                {/* Manufactured Filter */}
                <select
                  value={selectedKind}
                  onChange={(e) => setSelectedKind(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value="ALL">All Products</option>
                  <option value="MANUFACTURED_PRODUCT">Manufactured Only</option>
                  <option value="RAW_MATERIAL">Standard Only</option>
                </select>

                {/* Status Filter */}
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="APPROVED">Approved</option>
                  <option value="PENDING_APPROVAL">Pending Approval</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>

              {/* Active Filters Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-400 font-medium">Active Filters:</span>
                  {!hasActiveFilters && (
                    <span className="text-slate-400 italic">None (showing all items)</span>
                  )}

                  {searchTerm.trim() && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                      Search: &ldquo;{searchTerm}&rdquo;
                      <button onClick={() => setSearchTerm('')} className="hover:text-blue-900 cursor-pointer">✕</button>
                    </span>
                  )}

                  {selectedCategory !== 'ALL' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                      Category: {categoryById.get(selectedCategory)?.name || selectedCategory}
                      <button onClick={() => setSelectedCategory('ALL')} className="hover:text-blue-900 cursor-pointer">✕</button>
                    </span>
                  )}

                  {role !== 'PROJECT_ADMIN' && selectedBrand !== 'ALL' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                      Brand: {selectedBrand}
                      <button onClick={() => setSelectedBrand('ALL')} className="hover:text-blue-900 cursor-pointer">✕</button>
                    </span>
                  )}

                  {selectedKind !== 'ALL' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                      Kind: {selectedKind === 'MANUFACTURED_PRODUCT' ? 'Manufactured' : 'Raw Material'}
                      <button onClick={() => setSelectedKind('ALL')} className="hover:text-blue-900 cursor-pointer">✕</button>
                    </span>
                  )}

                  {selectedStatus !== 'ALL' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                      Status: {selectedStatus.replaceAll('_', ' ')}
                      <button onClick={() => setSelectedStatus('ALL')} className="hover:text-blue-900 cursor-pointer">✕</button>
                    </span>
                  )}

                  {hasActiveFilters && (
                    <button
                      onClick={resetFilters}
                      className="text-xs text-rose-600 hover:text-rose-800 font-medium underline ml-2 cursor-pointer"
                    >
                      Reset All
                    </button>
                  )}
                </div>

                <div className="text-slate-500 font-mono text-[11px]">
                  Showing <strong className="text-slate-900">{filteredProducts.length}</strong> of{' '}
                  <strong className="text-slate-900">{products.length}</strong> catalog items
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Full-Width Paginated Data Table */}
          <DataTable
            data={filteredProducts}
            columns={columns}
            keyExtractor={(product) => product.id}
            isLoading={isLoading}
            loadingMessage="Loading catalog inventory..."
            minWidth="min-w-[1020px]"
            emptyState={{
              title: products.length ? 'No matching products' : 'Catalog is empty',
              description: products.length
                ? 'Try adjusting your search query or clearing one of the filters.'
                : 'No items recorded in the product catalog yet.',
              action: hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Clear Filters
                </Button>
              ) : undefined,
            }}
            pagination={{
              pageSize: 15,
              pageSizeOptions: [10, 25, 50],
            }}
            onRowClick={(product) => setSelectedProductId(product.id)}
          />
        </div>
      )}

      {/* TAB 2: CATEGORIES & BRANDS DIRECTORY VIEW */}
      {activeTab === 'TAXONOMY' && (
        <div className="space-y-6">
          {/* Top Overview Cards */}
          <div className={`grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4`}>
            <Card className="bg-gradient-to-br from-blue-50/70 to-white border-blue-200/80 shadow-2xs">
              <CardContent className="p-3 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-blue-900">Total Categories</div>
                <div className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
                  {categories.length}{' '}
                  <span className="text-[10px] sm:text-xs font-normal text-slate-500">
                    ({roots.length} top, {categories.length - roots.length} sub)
                  </span>
                </div>
                <p className="mt-0.5 sm:mt-1 text-[10px] sm:text-[11px] text-slate-500 truncate">Taxonomy hierarchy</p>
              </CardContent>
            </Card>

            {role !== 'PROJECT_ADMIN' && (
              <Card className="bg-gradient-to-br from-indigo-50/70 to-white border-indigo-200/80 shadow-2xs">
                <CardContent className="p-3 sm:p-4">
                  <div className="text-[11px] sm:text-xs font-semibold text-indigo-900">Registered Brands</div>
                  <div className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
                    {brands.length} <span className="text-[10px] sm:text-xs font-normal text-slate-500">brands</span>
                  </div>
                  <p className="mt-0.5 sm:mt-1 text-[10px] sm:text-[11px] text-slate-500 truncate">Suppliers &amp; makers</p>
                </CardContent>
              </Card>
            )}

            <Card className={`bg-gradient-to-br from-emerald-50/70 to-white border-emerald-200/80 shadow-2xs ${role !== 'PROJECT_ADMIN' ? 'col-span-2 sm:col-span-1' : ''}`}>
              <CardContent className="p-3 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-emerald-900">Catalog Coverage</div>
                <div className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
                  {products.length} <span className="text-[10px] sm:text-xs font-normal text-slate-500">products</span>
                </div>
                <p className="mt-0.5 sm:mt-1 text-[10px] sm:text-[11px] text-slate-500 truncate">Active items cataloged</p>
              </CardContent>
            </Card>
          </div>

          {/* Categories Hierarchy Section */}
          <div className="space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Category Directory &amp; Classifications</h3>
                <p className="text-xs text-slate-500">Browse categories, drill down into subcategories, or view cataloged inventory.</p>
              </div>

              {canCreate && (
                <Button
                  variant="primary"
                  size="sm"
                  className="w-full sm:w-auto justify-center min-h-[36px] shrink-0"
                  onClick={() => {
                    setCategoryParentId('');
                    setShowCategoryForm(true);
                  }}
                >
                  + Add Top Category
                </Button>
              )}
            </div>

            {/* Filter and View Controls Toolbar */}
            <div className="p-2.5 sm:p-3 bg-white border border-slate-200/90 rounded-xl flex flex-wrap items-center justify-between gap-2.5">
              {/* Search Bar */}
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <input
                  type="text"
                  value={taxonomySearch}
                  onChange={(e) => setTaxonomySearch(e.target.value)}
                  placeholder="Search categories or subcategories..."
                  className="w-full pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-1 focus:ring-blue-600 transition-colors"
                />
                <svg
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                {taxonomySearch && (
                  <button
                    type="button"
                    onClick={() => setTaxonomySearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs cursor-pointer p-0.5"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Filter Pills */}
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setTaxonomyFilter('ALL')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      taxonomyFilter === 'ALL'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All ({roots.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxonomyFilter('WITH_PRODUCTS')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      taxonomyFilter === 'WITH_PRODUCTS'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    With Items ({categoriesWithProductsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxonomyFilter('WITH_SUBS')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      taxonomyFilter === 'WITH_SUBS'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    With Subcategories ({categoriesWithSubsCount})
                  </button>
                </div>

                {/* Scope Filter Pills */}
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setTaxonomyScopeFilter('ALL')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      taxonomyScopeFilter === 'ALL'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Scopes
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxonomyScopeFilter('COMPANY')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      taxonomyScopeFilter === 'COMPANY'
                        ? 'bg-white text-blue-700 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Company ({companyRootsCount})
                  </button>
                  {projectRootsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setTaxonomyScopeFilter('PROJECT')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                        taxonomyScopeFilter === 'PROJECT'
                          ? 'bg-white text-purple-700 shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Project ({projectRootsCount})
                    </button>
                  )}
                </div>

                {/* View Mode Toggle (Grid vs Tree) */}
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <button
                    type="button"
                    onClick={() => setTaxonomyViewMode('GRID')}
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                      taxonomyViewMode === 'GRID'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : 'text-slate-500 hover:bg-slate-100 border border-transparent'
                    }`}
                    title="Grid Card View"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxonomyViewMode('TREE')}
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                      taxonomyViewMode === 'TREE'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : 'text-slate-500 hover:bg-slate-100 border border-transparent'
                    }`}
                    title="Hierarchy Tree Table"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            {filteredRoots.length === 0 ? (
              <div className="p-8 text-center bg-white rounded-xl border border-slate-200 text-slate-500 text-xs">
                No categories match your search or filter.
              </div>
            ) : taxonomyViewMode === 'GRID' ? (
              /* GRID CARDS VIEW */
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {filteredRoots.map((root) => {
                  const subs = subcategoriesByParent.get(root.id) || [];
                  const rootProductCount = productCountByCat.get(root.id) || 0;
                  const totalProductCount = rootProductCount + subs.reduce((acc, s) => acc + (productCountByCat.get(s.id) || 0), 0);
                  const rootBrands = Array.from(brandsByCategory.get(root.id) || []);

                  return (
                    <div
                      key={root.id}
                      className="bg-white rounded-xl border border-slate-200 hover:border-slate-300 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between p-3.5"
                    >
                      <div>
                        {/* Top Row: Icon, Title, Scope, Browse */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 border border-amber-200/60 flex items-center justify-center text-sm font-semibold shrink-0 mt-0.5">
                              📁
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="text-xs font-bold text-slate-900 break-words" title={root.name}>
                                  {root.name}
                                </h4>
                                <Badge
                                  variant={root.ownerScope === 'COMPANY' ? 'primary' : 'purple'}
                                  size="sm"
                                  className="text-[9px] px-1.5 py-0"
                                >
                                  {root.ownerScope}
                                </Badge>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                <span className="font-semibold text-slate-700">{totalProductCount}</span> {totalProductCount === 1 ? 'item' : 'items'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-xs px-2.5 py-1 min-h-[30px] font-medium"
                              onClick={() => viewProductsInCategory(root.id)}
                            >
                              Browse →
                            </Button>
                            {canEditCategory(root) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCategory(root);
                                    setEditCategoryName(root.name);
                                    setEditCategoryParentId(root.parentId || '');
                                    setEditCategoryError(null);
                                  }}
                                  className="p-1.5 rounded hover:bg-slate-100 text-slate-400 hover:text-blue-600 transition-colors cursor-pointer text-xs"
                                  title={`Edit category "${root.name}"`}
                                >
                                  ✏️
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeletingCategory(root);
                                    setDeleteCategoryError(null);
                                  }}
                                  className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer text-xs"
                                  title={`Delete category "${root.name}"`}
                                >
                                  🗑️
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Subcategories (Only rendered if there ARE subcategories) */}
                        {subs.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-slate-100">
                            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold uppercase tracking-wider mb-1.5">
                              <span>Subcategories ({subs.length})</span>
                              {canCreate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCategoryParentId(root.id);
                                    setShowCategoryForm(true);
                                  }}
                                  className="text-blue-600 hover:text-blue-800 text-[11px] font-medium cursor-pointer"
                                >
                                  + Add
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {subs.map((sub) => {
                                const subCount = productCountByCat.get(sub.id) || 0;
                                return (
                                  <div
                                    key={sub.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 hover:bg-blue-50 text-slate-700 border border-slate-200/80 transition-all text-[11px]"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => viewProductsInCategory(sub.id)}
                                      className="hover:text-blue-700 cursor-pointer font-medium"
                                      title={`Filter by ${sub.name}`}
                                    >
                                      <span>↳ {sub.name}</span>
                                    </button>
                                    <span className="font-mono text-[9px] font-bold px-1 rounded bg-white text-slate-500 border border-slate-200">
                                      {subCount}
                                    </span>
                                    {canEditCategory(sub) && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingCategory(sub);
                                          setEditCategoryName(sub.name);
                                          setEditCategoryParentId(sub.parentId || '');
                                          setEditCategoryError(null);
                                        }}
                                        className="text-slate-400 hover:text-blue-600 text-[10px] ml-0.5 cursor-pointer"
                                        title={`Edit subcategory "${sub.name}"`}
                                      >
                                        ✏️
                                      </button>
                                    )}
                                    {canEditCategory(sub) && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setDeletingCategory(sub);
                                          setDeleteCategoryError(null);
                                        }}
                                        className="text-slate-400 hover:text-rose-600 text-[10px] cursor-pointer"
                                        title={`Delete subcategory "${sub.name}"`}
                                      >
                                        🗑️
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Card Footer: clean and subtle */}
                      <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                        {subs.length === 0 ? (
                          canCreate ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCategoryParentId(root.id);
                                setShowCategoryForm(true);
                              }}
                              className="text-slate-500 hover:text-blue-600 font-medium flex items-center gap-1 transition-colors cursor-pointer text-xs"
                            >
                              <span className="text-blue-500 font-bold">+</span> Add subcategory
                            </button>
                          ) : (
                            <span className="text-slate-400 text-xs">Direct category</span>
                          )
                        ) : (
                          <span className="text-slate-400 text-[10px]">
                            {subs.length} subcategories
                          </span>
                        )}

                        {rootBrands.length > 0 && role !== 'PROJECT_ADMIN' && (
                          <span className="text-slate-400 text-[10px] truncate max-w-[140px]" title={rootBrands.join(', ')}>
                            Brands: {rootBrands.slice(0, 2).join(', ')}{rootBrands.length > 2 ? ` +${rootBrands.length - 2}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* HIERARCHY TREE TABLE VIEW */
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold text-[11px] uppercase tracking-wider">
                        <th className="py-2.5 px-3">Category Name</th>
                        <th className="py-2.5 px-3">Scope</th>
                        <th className="py-2.5 px-3">Subcategories</th>
                        <th className="py-2.5 px-3">Cataloged Items</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRoots.map((root) => {
                        const subs = subcategoriesByParent.get(root.id) || [];
                        const rootProductCount = productCountByCat.get(root.id) || 0;
                        const totalProductCount = rootProductCount + subs.reduce((acc, s) => acc + (productCountByCat.get(s.id) || 0), 0);
                        const isExpanded = expandedCategories[root.id] ?? (subs.length > 0 && subs.length <= 5);

                        return (
                          <React.Fragment key={root.id}>
                            <tr className="hover:bg-slate-50/70 transition-colors">
                              <td className="py-2.5 px-3 font-medium text-slate-900">
                                <div className="flex items-center gap-2">
                                  {subs.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => toggleCategoryExpand(root.id)}
                                      className="w-5 h-5 rounded hover:bg-slate-200/80 flex items-center justify-center text-slate-500 font-mono text-[10px] cursor-pointer"
                                      title={isExpanded ? 'Collapse' : 'Expand'}
                                    >
                                      {isExpanded ? '▼' : '▶'}
                                    </button>
                                  ) : (
                                    <span className="w-5" />
                                  )}
                                  <span className="text-amber-500">📁</span>
                                  <span className="font-semibold text-slate-900">{root.name}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <Badge variant={root.ownerScope === 'COMPANY' ? 'primary' : 'purple'} size="sm" className="text-[10px]">
                                  {root.ownerScope}
                                </Badge>
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 font-mono">
                                {subs.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleCategoryExpand(root.id)}
                                    className="text-blue-600 hover:underline cursor-pointer"
                                  >
                                    {subs.length} {subs.length === 1 ? 'sub' : 'subs'}
                                  </button>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700">
                                <span className="font-semibold">{totalProductCount}</span>
                                <span className="text-slate-400 text-[10px] ml-1">items</span>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  {canCreate && (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      className="text-[11px] px-2 py-0.5 h-7"
                                      onClick={() => {
                                        setCategoryParentId(root.id);
                                        setShowCategoryForm(true);
                                      }}
                                    >
                                      + Subcategory
                                    </Button>
                                  )}
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    className="text-[11px] px-2.5 py-0.5 h-7"
                                    onClick={() => viewProductsInCategory(root.id)}
                                  >
                                    Browse
                                  </Button>
                                  {canEditCategory(root) && (
                                    <>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        className="text-[11px] px-2 py-0.5 h-7"
                                        onClick={() => {
                                          setEditingCategory(root);
                                          setEditCategoryName(root.name);
                                          setEditCategoryParentId(root.parentId || '');
                                          setEditCategoryError(null);
                                        }}
                                      >
                                        Edit
                                      </Button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDeletingCategory(root);
                                          setDeleteCategoryError(null);
                                        }}
                                        className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer text-xs"
                                        title="Delete category"
                                      >
                                        🗑️
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {/* Nested Subcategory Rows */}
                            {subs.length > 0 && isExpanded && subs.map((sub) => {
                              const subCount = productCountByCat.get(sub.id) || 0;
                              return (
                                <tr key={sub.id} className="bg-slate-50/50 hover:bg-blue-50/40 transition-colors">
                                  <td className="py-2 px-3 pl-10 text-slate-700">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-slate-400 font-mono text-xs">↳</span>
                                      <span className="font-medium">{sub.name}</span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-3">
                                    <Badge variant={sub.ownerScope === 'COMPANY' ? 'primary' : 'purple'} size="sm" className="text-[9px] px-1.5 py-0">
                                      {sub.ownerScope}
                                    </Badge>
                                  </td>
                                  <td className="py-2 px-3 text-slate-400 text-[11px]">
                                    nested
                                  </td>
                                  <td className="py-2 px-3 text-slate-600 font-mono text-[11px]">
                                    {subCount} {subCount === 1 ? 'item' : 'items'}
                                  </td>
                                  <td className="py-2 px-3 text-right">
                                    <div className="flex items-center justify-end gap-1">
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        className="text-[10px] px-2 py-0.5 h-6 text-slate-600"
                                        onClick={() => viewProductsInCategory(sub.id)}
                                      >
                                        Browse Subcategory →
                                      </Button>
                                      {canEditCategory(sub) && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingCategory(sub);
                                              setEditCategoryName(sub.name);
                                              setEditCategoryParentId(sub.parentId || '');
                                              setEditCategoryError(null);
                                            }}
                                            className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-blue-600 text-xs cursor-pointer"
                                            title="Edit subcategory"
                                          >
                                            ✏️
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setDeletingCategory(sub);
                                              setDeleteCategoryError(null);
                                            }}
                                            className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 text-xs cursor-pointer"
                                            title="Delete subcategory"
                                          >
                                            🗑️
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Brands Directory Section */}
          {role !== 'PROJECT_ADMIN' && (
            <div className="space-y-3 pt-4 border-t border-slate-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Brands &amp; Manufacturers Directory</h3>
                  <p className="text-xs text-slate-500">Every brand recognized in your warehouse inventory.</p>
                </div>
                {canCreate && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto justify-center min-h-[38px] shrink-0"
                    onClick={() => {
                      setBrandName('');
                      setBrandError(null);
                      setShowBrandModal(true);
                    }}
                  >
                    + Add Brand
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {brands.map((brandName) => {
                  const count = products.filter((p) => p.brand === brandName).length;
                  return (
                    <button
                      key={brandName}
                      onClick={() => viewProductsInBrand(brandName)}
                      className="p-3 bg-white hover:bg-slate-50/80 rounded-xl border border-slate-200/90 text-left transition-all group hover:border-blue-400 hover:shadow-xs cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 text-slate-400 group-hover:text-blue-600 text-xs font-semibold">
                        <span>🏢</span>
                        <span className="truncate text-slate-900 group-hover:text-blue-700 font-bold">
                          {brandName}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 font-mono">
                        {count} {count === 1 ? 'item' : 'items'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: UNITS OF MEASURE DIRECTORY */}
      {activeTab === 'UNITS' && <UnitsDirectory />}

      {/* Product Detail & Inspection Modal */}
      <Modal
        isOpen={!!selectedProduct}
        onClose={() => setSelectedProductId(null)}
        title={selectedProduct?.name || 'Product Specifications'}
        maxWidth="2xl"
      >
        {selectedProduct && (
          <div className="space-y-4 text-xs">
            {/* Top Product Tags & Category Breadcrumb */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200/80">
              <div className="space-y-0.5">
                <span className="text-[11px] text-slate-500 font-medium">Category Hierarchy:</span>
                <div className="font-semibold text-slate-900 text-xs">
                  {categoryLabel(selectedProduct)}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Badge variant={(selectedProduct.isManufactured ?? (selectedProduct.kind === 'MANUFACTURED_PRODUCT')) ? 'purple' : 'neutral'}>
                  {(selectedProduct.isManufactured ?? (selectedProduct.kind === 'MANUFACTURED_PRODUCT')) ? 'Manufactured Item' : 'Standard Product'}
                </Badge>
                {selectedProduct.brand && role !== 'PROJECT_ADMIN' && (
                  <span className="px-2 py-0.5 rounded bg-white text-slate-700 font-medium border border-slate-200 text-xs">
                    {selectedProduct.brand}
                  </span>
                )}
              </div>
            </div>

            {/* Description */}
            {selectedProduct.description && (
              <p className="text-slate-600 leading-relaxed bg-slate-50/60 p-3 rounded-lg border border-slate-100">
                {selectedProduct.description}
              </p>
            )}

            {/* Real-time Available Stock Card */}
            {(() => {
              const stock = stockByProductId.get(selectedProduct.id);
              const available = Number(stock?.availableQty ?? 0);
              const usable = Number(stock?.usableQty ?? 0);
              const reserved = Number(stock?.reservedQty ?? 0);
              const minThreshold = Number(selectedProduct.minQuantity ?? selectedProduct.minThreshold ?? 0);
              const isOut = available <= 0;
              const isLow = minThreshold > 0 && available <= minThreshold;
              const baseUnitName =
                selectedProduct.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
                selectedProduct.baseUnit ||
                'Units';

              return (
                <div
                  className={`p-3.5 rounded-xl border transition-all ${
                    isOut
                      ? 'bg-rose-50/70 border-rose-200'
                      : isLow
                        ? 'bg-amber-50/70 border-amber-200'
                        : 'bg-emerald-50/60 border-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
                        Warehouse Stock Availability
                      </span>
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <span className="text-2xl font-bold font-mono text-slate-900">
                          {available}
                        </span>
                        <span className="text-xs font-semibold text-slate-600">
                          {baseUnitName} available
                        </span>
                      </div>
                    </div>

                    <div className="text-right">
                      <Badge variant={isOut ? 'danger' : isLow ? 'warning' : 'success'}>
                        {isOut
                          ? 'Out of Stock (0 Available)'
                          : isLow
                            ? `Low Stock (${available} / min ${minThreshold})`
                            : `In Stock (${available} ${baseUnitName})`}
                      </Badge>
                      {minThreshold > 0 && (
                        <p className="text-[10px] text-slate-500 mt-1 font-mono">
                          Low stock threshold: {minThreshold} {baseUnitName}
                        </p>
                      )}
                    </div>
                  </div>

                  {(usable > 0 || reserved > 0) && (
                    <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex flex-wrap items-center gap-3 text-[11px] text-slate-600 font-mono">
                      <span>Usable: <strong className="text-slate-900">{usable}</strong></span>
                      {reserved > 0 && <span>Reserved: <strong className="text-amber-800">{reserved}</strong></span>}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Core Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-slate-50/70 rounded-xl border border-slate-100 text-center">
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Available Stock</div>
                <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                  {stockByProductId.get(selectedProduct.id)?.availableQty ?? 0}{' '}
                  <span className="text-[10px] font-normal text-slate-500">
                    {selectedProduct.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
                      selectedProduct.baseUnit}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Low Stock Threshold</div>
                <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                  {selectedProduct.minQuantity ?? selectedProduct.minThreshold ?? 0}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Base Unit</div>
                <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                  {selectedProduct.units?.find((u) => u.isBaseUnit && u.status !== 'SUPERSEDED')?.unitName ||
                    selectedProduct.baseUnit}
                </div>
              </div>
            </div>

            {/* Specifications Attributes */}
            {!!selectedProduct.attributes?.length && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Technical Specifications
                </h4>
                <div className="divide-y divide-slate-100 bg-white rounded-lg border border-slate-200/80 overflow-hidden">
                  {selectedProduct.attributes.map((attr, idx) => (
                    <div key={attr.id || idx} className="flex justify-between py-2 px-3 text-xs">
                      <span className="text-slate-600">{attr.attributeName}</span>
                      <span className="font-semibold text-slate-900 font-mono">
                        {attr.value}
                        {attr.unit ? ` ${attr.unit}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Configured Packaging Units & Conversions */}
            {!!selectedProduct.units?.filter((u) => u.status !== 'SUPERSEDED').length && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Configured Packaging Units &amp; Conversion Factors
                </h4>
                <ul className="divide-y divide-slate-100 bg-white rounded-lg border border-slate-200/80 overflow-hidden">
                  {selectedProduct.units
                    .filter((u) => u.status !== 'SUPERSEDED')
                    .map((unit, idx) => (
                      <li key={unit.id || idx} className="flex justify-between items-center py-2 px-3 font-mono">
                        <span className="font-semibold text-slate-800">{unit.unitName}</span>
                        <span className="text-slate-500 text-[11px]">
                          {unit.isBaseUnit ? '(Base Stock Unit)' : `= ${unit.conversionToBase} base units`}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {/* Super Admin Approval Controls */}
            {role === 'SUPER_ADMIN' && selectedProduct.status === 'PENDING_APPROVAL' && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
                <p className="text-xs font-semibold text-amber-900">
                  This project catalog product proposal is awaiting Super Admin approval.
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={review.isPending}
                    onClick={() => handleReview(selectedProduct, 'APPROVE')}
                  >
                    Approve Product
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={review.isPending}
                    onClick={() => handleReview(selectedProduct, 'REJECT')}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            )}

            {/* Product Version Approvals */}
            {role === 'SUPER_ADMIN' &&
              selectedProduct.versions
                ?.filter((v) => v.status === 'PENDING_APPROVAL')
                .map((version) => (
                  <div key={version.id} className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
                    <p className="text-xs font-semibold text-amber-900">
                      Product specification change proposal awaiting approval
                    </p>
                    {version.changeReason && (
                      <p className="text-xs text-slate-600 italic">&ldquo;{version.changeReason}&rdquo;</p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={review.isPending}
                        onClick={() => handleReview(selectedProduct, 'APPROVE', version.id)}
                      >
                        Approve Change
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={review.isPending}
                        onClick={() => handleReview(selectedProduct, 'REJECT', version.id)}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}

            {/* Footer with Edit and Close */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <Button variant="secondary" size="sm" onClick={() => setSelectedProductId(null)}>
                Close
              </Button>

              <div className="flex items-center gap-2">
                {selectedProduct.status === 'APPROVED' && (
                  <Link href={`/requests/new?type=STOCK_IN&productId=${selectedProduct.id}`}>
                    <Button variant="secondary" size="sm" className="text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border-emerald-300">
                      Stock in Facility
                    </Button>
                  </Link>
                )}
                {canEdit(selectedProduct) &&
                  selectedProduct.status === 'APPROVED' &&
                  !selectedProduct.versions?.some((v) => v.status === 'PENDING_APPROVAL') && (
                    <Link href={`/catalog/${selectedProduct.id}/edit`}>
                      <Button variant="primary" size="sm">
                        Edit Specifications
                      </Button>
                    </Link>
                  )}
                {canEdit(selectedProduct) && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setDeleteProductError(null);
                      setDeletingProduct(selectedProduct);
                    }}
                  >
                    Delete Product
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Register New Brand Modal */}
      <Modal
        isOpen={role !== 'PROJECT_ADMIN' && showBrandModal}
        onClose={() => setShowBrandModal(false)}
        title="Register New Brand / Manufacturer"
        description="Add a recognized laboratory manufacturer, supplier, or trade brand to your catalog."
      >
        <div className="space-y-4 pt-2">
          {brandError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
              {brandError}
            </div>
          )}

          <Input
            label="Brand / Manufacturer Name"
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            required
            maxLength={100}
            placeholder="e.g. Beckman Coulter, Bio-Rad, Roche, Labco, Merck"
            helperText="The trade brand or manufacturer name printed on product labels."
          />

          <p className="text-[11px] text-slate-500">
            Brands are recognized catalog-wide and become immediately selectable for products and directory browsing.
          </p>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowBrandModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!brandName.trim()}
              onClick={handleSaveBrand}
            >
              Save Brand
            </Button>
          </div>
        </div>
      </Modal>

      <BulkCatalogModal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
      />

      {user?.projectId && (
        <CloneCatalogModal
          isOpen={showCloneModal}
          onClose={() => setShowCloneModal(false)}
          projectId={user.projectId}
          onSuccess={() => void refetch()}
        />
      )}

      {/* Edit Category Modal */}
      {editingCategory && (
        <Modal
          isOpen={Boolean(editingCategory)}
          onClose={() => {
            setEditingCategory(null);
            setEditCategoryError(null);
          }}
          title={`Edit ${editingCategory.parentId ? 'Subcategory' : 'Category'}`}
          description={`Update details for "${editingCategory.name}" (${editingCategory.ownerScope} scope).`}
          maxWidth="md"
        >
          <div className="space-y-4 pt-2">
            {editCategoryError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                {editCategoryError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Category Name
              </label>
              <Input
                value={editCategoryName}
                onChange={(e) => setEditCategoryName(e.target.value)}
                maxLength={100}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Parent Category (Optional)
              </label>
              <Select
                value={editCategoryParentId}
                onChange={(e) => setEditCategoryParentId(e.target.value)}
              >
                <option value="">Top-level category (No parent)</option>
                {roots
                  .filter((r) => r.id !== editingCategory.id && r.ownerScope === editingCategory.ownerScope)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingCategory(null);
                  setEditCategoryError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                isLoading={updateCategoryMutation.isPending}
                disabled={!editCategoryName.trim()}
                onClick={() => updateCategoryMutation.mutate()}
              >
                Save Changes
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Category Modal */}
      {deletingCategory && (
        <Modal
          isOpen={Boolean(deletingCategory)}
          onClose={() => {
            setDeletingCategory(null);
            setDeleteCategoryError(null);
          }}
          title={`Delete Category "${deletingCategory.name}"`}
          maxWidth="md"
        >
          {(() => {
            const directCount = productCountByCat.get(deletingCategory.id) || 0;
            const subs = subcategoriesByParent.get(deletingCategory.id) || [];
            const subProductsCount = subs.reduce((acc, s) => acc + (productCountByCat.get(s.id) || 0), 0);
            const totalProducts = directCount + subProductsCount;
            const hasProducts = totalProducts > 0;

            return (
              <div className="space-y-4 pt-2">
                {deleteCategoryError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                    {deleteCategoryError}
                  </div>
                )}

                {hasProducts ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>⚠️</span> Category is in use
                    </div>
                    <p>
                      This category cannot be deleted because it is currently assigned to <strong>{totalProducts} product(s)</strong>
                      {subs.length > 0 ? ` (including products in its subcategories)` : ''}.
                    </p>
                    <p className="text-[11px] text-amber-700">
                      To delete this category, please reassign or remove the products first to maintain inventory and audit consistency.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 text-xs text-slate-600">
                    <p>
                      Are you sure you want to permanently delete <strong>{deletingCategory.name}</strong>?
                    </p>
                    {subs.length > 0 && (
                      <p className="text-amber-700 bg-amber-50 p-2 rounded border border-amber-200">
                        Notice: This category has <strong>{subs.length} subcategory(ies)</strong> with 0 products. They will also be deleted.
                      </p>
                    )}
                    <p className="text-slate-400 text-[11px]">
                      This action cannot be undone.
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDeletingCategory(null);
                      setDeleteCategoryError(null);
                    }}
                  >
                    {hasProducts ? 'Close' : 'Cancel'}
                  </Button>
                  {!hasProducts && (
                    <Button
                      variant="danger"
                      size="sm"
                      isLoading={deleteCategoryMutation.isPending}
                      onClick={() => deleteCategoryMutation.mutate(deletingCategory.id)}
                    >
                      Confirm Delete
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Delete Product Modal */}
      {deletingProduct && (
        <Modal
          isOpen={Boolean(deletingProduct)}
          onClose={() => {
            setDeletingProduct(null);
            setDeleteProductError(null);
          }}
          title={`Delete Product "${deletingProduct.name}"`}
          maxWidth="md"
        >
          {(() => {
            const stockInfo = stockByProductId.get(deletingProduct.id);
            const activeStockQty = (stockInfo?.usableQty || 0) + (stockInfo?.reservedQty || 0);
            const hasActiveStock = activeStockQty > 0;

            return (
              <div className="space-y-4 pt-2">
                {deleteProductError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                    {deleteProductError}
                  </div>
                )}

                {hasActiveStock ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>⚠️</span> Active stock present
                    </div>
                    <p>
                      This product cannot be deleted because active stock (<strong>{activeStockQty} {stockInfo?.unit || deletingProduct.baseUnit || 'Units'}</strong>) is currently present in warehouse/location inventory.
                    </p>
                    <p className="text-[11px] text-amber-700">
                      Please clear or transfer all active stock from every warehouse/location before deleting this product.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 text-xs text-slate-600">
                    <p>
                      Are you sure you want to permanently delete <strong>{deletingProduct.name}</strong>?
                    </p>
                    <p className="text-slate-400 text-[11px]">
                      Deletion is only permitted when no active stock is present in any warehouse and no historical ledger or transaction records reference this product. This action cannot be undone.
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDeletingProduct(null);
                      setDeleteProductError(null);
                    }}
                  >
                    {hasActiveStock ? 'Close' : 'Cancel'}
                  </Button>
                  {!hasActiveStock && (
                    <Button
                      variant="danger"
                      size="sm"
                      isLoading={deleteProductMutation.isPending}
                      onClick={() => deleteProductMutation.mutate(deletingProduct.id)}
                    >
                      Confirm Delete
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Product Approve / Reject Confirmation Modal */}
      {reviewingTarget && (
        <Modal
          isOpen={Boolean(reviewingTarget)}
          onClose={() => {
            setReviewingTarget(null);
            setReviewReason('');
            setReviewReasonError(null);
          }}
          title={
            reviewingTarget.decision === 'APPROVE'
              ? `Approve ${reviewingTarget.versionId ? 'Product Change' : 'New Product'}`
              : `Reject ${reviewingTarget.versionId ? 'Product Change' : 'New Product'}`
          }
          maxWidth="md"
        >
          <div className="space-y-4 pt-2">
            <p className="text-xs text-slate-600">
              {reviewingTarget.decision === 'APPROVE'
                ? `Confirm approval for "${reviewingTarget.product.name}"?`
                : `Provide a reason for rejecting "${reviewingTarget.product.name}".`}
            </p>
            {reviewingTarget.decision === 'REJECT' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Rejection Reason</label>
                <textarea
                  rows={3}
                  value={reviewReason}
                  onChange={(e) => {
                    setReviewReason(e.target.value);
                    setReviewReasonError(null);
                  }}
                  placeholder="Enter reason for rejection..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                />
                {reviewReasonError && <p className="text-xs text-rose-600">{reviewReasonError}</p>}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setReviewingTarget(null);
                  setReviewReason('');
                  setReviewReasonError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant={reviewingTarget.decision === 'APPROVE' ? 'primary' : 'danger'}
                size="sm"
                isLoading={review.isPending}
                onClick={() => {
                  if (reviewingTarget.decision === 'REJECT' && !reviewReason.trim()) {
                    setReviewReasonError('Rejection reason is required.');
                    return;
                  }
                  review.mutate({
                    product: reviewingTarget.product,
                    versionId: reviewingTarget.versionId,
                    decision: reviewingTarget.decision,
                    reason: reviewingTarget.decision === 'REJECT' ? reviewReason.trim() : undefined,
                  });
                }}
              >
                {reviewingTarget.decision === 'APPROVE' ? 'Confirm Approval' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default CatalogView;
