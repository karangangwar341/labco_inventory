"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useSearchParams, useRouter, usePathname, useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query/query-keys";
import { formatMovementTypeLabel } from "@/lib/format/labels";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/Card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { ErrorState } from "@/components/feedback/ErrorState";
import { LoadingState } from "@/components/feedback/LoadingState";
import { administrationService } from "../administration.service";
import { reportsService } from "@/features/reports/reports.service";
import { catalogService } from "@/features/catalog/catalog.service";
import { inventoryService } from "@/features/inventory/inventory.service";
import type { CatalogProduct } from "@/features/catalog/catalog.types";
import { BulkCatalogModal } from "@/features/catalog/components/BulkCatalogModal";
import { CloneCatalogModal } from "@/features/catalog/components/CloneCatalogModal";
import { ManufacturingView } from "@/features/manufacturing/components/ManufacturingView";
import { StaffManagementView } from "@/features/staff/components/StaffManagementView";
import { ProcessesView } from "@/features/processes/components/ProcessesView";
import {
  DateQuickFilterBar,
  DateQuickFilter,
  isDateInRange,
  getDateRangeFromFilter,
} from "@/components/data-display/DateQuickFilterBar";

type ReportRow = Record<string, unknown>;
type ReportResponse = { data: ReportRow[]; rowCount: number };

type IndentItem = {
  product: string;
  requestedQuantity: number;
  quantity: number;
  unit: string;
  notes?: string;
  status?: string;
};

type IndentGroupType = {
  indentKey: string;
  indentNumber: string;
  department: string;
  date: string;
  items: IndentItem[];
  totalRequested: number;
  totalProvided: number;
  fulfillmentRate: number;
  isFullyFulfilled: boolean;
};

type SubTab = "OVERVIEW" | "PROCESSES" | "MANUFACTURING" | "STAFF" | "DEPARTMENTS" | "LEDGER";

const getText = (row: ReportRow, key: string, fallback = "-") => {
  const value = row[key];
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
};
const getNumber = (row: ReportRow, key: string) => Number(row[key] ?? 0) || 0;

export function ProjectOperationsOverview({ projectId: propProjectId }: { projectId?: string }) {
  const routeParams = useParams<{ projectId?: string }>();
  const projectId = propProjectId || routeParams?.projectId || "";
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const tabParam = searchParams.get("tab")?.toUpperCase();
  const [activeTab, setActiveTab] = useState<SubTab>(
    tabParam === "PROCESSES" ||
      tabParam === "MANUFACTURING" ||
      tabParam === "STAFF" ||
      tabParam === "DEPARTMENTS" ||
      tabParam === "LEDGER"
      ? tabParam
      : "OVERVIEW",
  );

  useEffect(() => {
    if (
      tabParam &&
      ["OVERVIEW", "PROCESSES", "MANUFACTURING", "STAFF", "DEPARTMENTS", "LEDGER"].includes(
        tabParam,
      )
    ) {
      setActiveTab(tabParam as SubTab);
    }
  }, [tabParam]);

  const handleTabChange = (tab: SubTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", tab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  // Date Filters for DEPARTMENTS and LEDGER tabs (default to TODAY)
  const [deptDateFilter, setDeptDateFilter] = useState<DateQuickFilter>("TODAY");
  const [deptCustomStart, setDeptCustomStart] = useState("");
  const [deptCustomEnd, setDeptCustomEnd] = useState("");
  const [expandedIndents, setExpandedIndents] = useState<Record<string, boolean>>({});
  const [indentSearchTerm, setIndentSearchTerm] = useState("");
  const [stockSearchTerm, setStockSearchTerm] = useState("");
  const [stockStatusFilter, setStockStatusFilter] = useState<"ALL" | "HEALTHY" | "LOW" | "OUT" | "RESERVED">("ALL");
  const [showBulkCatalogModal, setShowBulkCatalogModal] = useState(false);
  const [showCloneCatalogModal, setShowCloneCatalogModal] = useState(false);

  const [ledgerDateFilter, setLedgerDateFilter] = useState<DateQuickFilter>("TODAY");
  const [ledgerCustomStart, setLedgerCustomStart] = useState("");
  const [ledgerCustomEnd, setLedgerCustomEnd] = useState("");

  const { startDate: ledgerStartDate, endDate: ledgerEndDate } = useMemo(
    () => getDateRangeFromFilter(ledgerDateFilter, ledgerCustomStart, ledgerCustomEnd),
    [ledgerDateFilter, ledgerCustomStart, ledgerCustomEnd],
  );
  const { startDate: deptStartDate, endDate: deptEndDate } = useMemo(
    () => getDateRangeFromFilter(deptDateFilter, deptCustomStart, deptCustomEnd),
    [deptDateFilter, deptCustomStart, deptCustomEnd],
  );

  const toArray = (res: any): ReportRow[] => {
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.data)) return res.data;
    return [];
  };

  const queryClient = useQueryClient();
  const [aiToggleFeedback, setAiToggleFeedback] = useState<string | null>(null);
  const [aiToggleError, setAiToggleError] = useState<string | null>(null);

  const toggleAiAccessMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      administrationService.updateProject(projectId, { aiFeatureEnabled: enabled }),
    onSuccess: async (updated) => {
      setAiToggleError(null);
      setAiToggleFeedback(
        updated.aiFeatureEnabled
          ? "AI bill & indent scanning enabled for this project."
          : "AI bill & indent scanning disabled for this project.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["administration", "project-overview", projectId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.administration.projects() }),
      ]);
      setTimeout(() => setAiToggleFeedback(null), 4000);
    },
    onError: (err: unknown) => {
      setAiToggleFeedback(null);
      setAiToggleError(err instanceof Error ? err.message : "Failed to update AI setting.");
    },
  });

  const overviewQuery = useQuery({
    queryKey: ["administration", "project-overview", projectId, { deptStartDate, deptEndDate, ledgerStartDate, ledgerEndDate }],
    enabled: Boolean(projectId),
    queryFn: async () => {
      const [projectRes, stockRes, departmentActivityRes, productionRes, ledgerRes, catalogRes, locationsRes] =
        await Promise.all([
          administrationService.getProject(projectId).catch(() => ({ id: projectId, name: "Project", status: "ACTIVE" as const, aiFeatureEnabled: true })),
          reportsService.generateReport<any>("STOCK_BALANCE", {
            projectId,
          }).catch(() => ({ data: [], rowCount: 0 })),
          reportsService.generateReport<any>("PROJECT_CONSUMPTION", {
            projectId,
            startDate: deptStartDate,
            endDate: deptEndDate,
          }).catch(() => ({ data: [], rowCount: 0 })),
          reportsService.generateReport<any>("PRODUCTION_RUNS", {
            projectId,
          }).catch(() => ({ data: [], rowCount: 0 })),
          reportsService.generateReport<any>("INVENTORY_LEDGER", {
            projectId,
            startDate: ledgerStartDate,
            endDate: ledgerEndDate,
          }).catch(() => ({ data: [], rowCount: 0 })),
          catalogService.getProducts().catch(() => []),
          inventoryService.getLocations().catch(() => []),
        ]);

      const stock = toArray(stockRes);
      const departmentActivity = toArray(departmentActivityRes);
      const production = toArray(productionRes);
      const ledger = toArray(ledgerRes);
      const catalog = Array.isArray(catalogRes)
        ? catalogRes
        : (catalogRes && Array.isArray((catalogRes as any).data) ? (catalogRes as any).data : []);
      const projectLocationId =
        (Array.isArray(locationsRes) ? locationsRes : []).find(
          (l: any) => l.projectId === projectId,
        )?.id || "";

      return {
        project: projectRes || { id: projectId, name: "Project", status: "ACTIVE" },
        projectLocationId,
        stock,
        departmentActivity,
        production,
        ledger,
        manufacturedProducts: catalog.filter(
          (product: any) =>
            Boolean(product.isManufactured ?? (product.kind === "MANUFACTURED_PRODUCT")) &&
            product.ownerScope === "PROJECT" &&
            product.projectId === projectId,
        ),
      };
    },
    staleTime: 2 * 60_000,
  });

  const project = overviewQuery.data?.project ?? { id: projectId, name: "Project", status: "ACTIVE" };
  const stock = overviewQuery.data?.stock ?? [];
  const departmentActivity = overviewQuery.data?.departmentActivity ?? [];
  const production = overviewQuery.data?.production ?? [];
  const ledger = overviewQuery.data?.ledger ?? [];
  const manufacturedProducts = overviewQuery.data?.manufacturedProducts ?? [];

  // Aggregate stock (including low-stock threshold & alert state)
  const stockByProduct = new Map<string, ReportRow>();
  for (const row of stock) {
    const name = getText(row, "productName", "Product");
    const productId = getText(row, "productId", name);
    const previous = stockByProduct.get(productId) ?? {
      productId,
      productName: name,
      baseUnit: getText(row, "baseUnit", ""),
      usableQuantity: 0,
      availableQuantity: 0,
      reservedQuantity: 0,
      minThreshold: 0,
      lowStockAlert: false,
    };
    for (const field of [
      "usableQuantity",
      "availableQuantity",
      "reservedQuantity",
    ]) {
      previous[field] = getNumber(previous, field) + getNumber(row, field);
    }
    previous.minThreshold = Math.max(getNumber(previous, "minThreshold"), getNumber(row, "minThreshold"));
    previous.lowStockAlert = Boolean(previous.lowStockAlert || row.lowStockAlert);
    stockByProduct.set(productId, previous);
  }

  const allStockRows = Array.from(stockByProduct.values()).map((row) => {
    const available = getNumber(row, "availableQuantity");
    const reserved = getNumber(row, "reservedQuantity");
    const minThreshold = getNumber(row, "minThreshold");
    const isOut = available <= 0;
    const isLow = !isOut && ((minThreshold > 0 && available < minThreshold) || Boolean(row.lowStockAlert));
    return {
      ...row,
      available,
      reserved,
      minThreshold,
      isOut,
      isLow,
      healthStatus: isOut ? ("OUT" as const) : isLow ? ("LOW" as const) : ("HEALTHY" as const),
    };
  });

  const totalAvailableUnits = allStockRows.reduce((sum, r) => sum + r.available, 0);
  const totalReservedUnits = allStockRows.reduce((sum, r) => sum + r.reserved, 0);
  const lowStockCount = allStockRows.filter((r) => r.isLow).length;
  const outOfStockCount = allStockRows.filter((r) => r.isOut).length;
  const reservedProductsCount = allStockRows.filter((r) => r.reserved > 0).length;
  const healthyStockCount = allStockRows.filter((r) => r.healthStatus === "HEALTHY").length;
  const stockAlertCount = lowStockCount + outOfStockCount;

  const filteredStockRows = allStockRows
    .filter((row) => {
      if (stockStatusFilter === "HEALTHY") return row.healthStatus === "HEALTHY";
      if (stockStatusFilter === "LOW") return row.isLow;
      if (stockStatusFilter === "OUT") return row.isOut;
      if (stockStatusFilter === "RESERVED") return row.reserved > 0;
      return true;
    })
    .filter((row) => {
      if (!stockSearchTerm.trim()) return true;
      const q = stockSearchTerm.trim().toLowerCase();
      return (
        getText(row, "productName", "").toLowerCase().includes(q) ||
        getText(row, "baseUnit", "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const rank = { OUT: 0, LOW: 1, HEALTHY: 2 };
      if (rank[a.healthStatus] !== rank[b.healthStatus]) {
        return rank[a.healthStatus] - rank[b.healthStatus];
      }
      return getText(a, "productName", "").localeCompare(getText(b, "productName", ""));
    });

  // Department counts
  const departments = new Map<
    string,
    { issues: number; issuedQty: number }
  >();
  for (const row of departmentActivity) {
    if (row.type === "DEPARTMENT_RETURN") continue;
    const name = getText(row, "department", "General");
    const counts = departments.get(name) ?? {
      issues: 0,
      issuedQty: 0,
    };
    counts.issues += 1;
    counts.issuedQty += getNumber(row, "baseQuantity");
    departments.set(name, counts);
  }
  const totalDeptIssuedQty = Array.from(departments.values()).reduce(
    (sum, c) => sum + c.issuedQty,
    0,
  );
  const maxActivity = Math.max(
    1,
    ...Array.from(departments.values()).map((counts) => counts.issuedQty),
  );
  const activeProducts = allStockRows.filter((row) => row.available > 0).length;
  const approvedRuns = production.filter(
    (row) => row.status === "APPROVED",
  ).length;
  const pendingRuns = production.filter(
    (row) => row.status === "PENDING_APPROVAL",
  ).length;
  const producedProductNames = new Set(
    production.flatMap((row) =>
      Array.isArray(row.outputs)
        ? row.outputs.map((output) =>
          String((output as ReportRow).product ?? ""),
        )
        : [],
    ),
  );
  const manufacturingMovements = ledger.filter((row) =>
    getText(row, "transactionType").startsWith("MANUFACTURING_"),
  );


  const olderDeptCount = departmentActivity.filter(
    (row) => !isDateInRange(getText(row, "date"), "TODAY"),
  ).length;

  const visibleDeptActivity = departmentActivity.filter((row) =>
    isDateInRange(
      getText(row, "date"),
      deptDateFilter,
      deptCustomStart,
      deptCustomEnd,
    ),
  );

  const indentRequisitionGroups = useMemo(() => {
    const groups = new Map<string, IndentGroupType>();

    for (const row of visibleDeptActivity) {
      if (row.type !== "DEPARTMENT_ISSUE") continue;
      const indentNumber = getText(row, "indentNumber", "N/A");
      const department = getText(row, "department", "General");
      const date = getText(row, "date", "");
      const key = `${indentNumber}__${department}__${date}`;

      let group = groups.get(key);
      if (!group) {
        group = {
          indentKey: key,
          indentNumber,
          department,
          date,
          items: [],
          totalRequested: 0,
          totalProvided: 0,
          fulfillmentRate: 100,
          isFullyFulfilled: true,
        };
        groups.set(key, group);
      }

      const rawItems = Array.isArray(row.items) && row.items.length > 0 ? row.items : [row];
      for (const it of rawItems) {
        const itemObj = it as ReportRow;
        const product = getText(itemObj, "productName", getText(itemObj, "product", "Product"));
        const requested = getNumber(itemObj, "requestedQuantity") || getNumber(itemObj, "quantity");
        const provided = getNumber(itemObj, "quantity");
        const unit = getText(itemObj, "unit", "");
        const notes = itemObj.notes ? String(itemObj.notes) : (row.notes ? String(row.notes) : undefined);
        const status = itemObj.status ? String(itemObj.status) : (row.status ? String(row.status) : undefined);

        group.items.push({
          product,
          requestedQuantity: requested,
          quantity: provided,
          unit,
          notes,
          status,
        });
        group.totalRequested += requested;
        group.totalProvided += provided;
      }
    }

    for (const group of groups.values()) {
      group.fulfillmentRate =
        group.totalRequested > 0
          ? Math.min(100, Math.round((group.totalProvided / group.totalRequested) * 100))
          : 100;
      group.isFullyFulfilled = group.totalProvided >= group.totalRequested;
    }

    return Array.from(groups.values());
  }, [visibleDeptActivity]);

  const displayedIndentGroups = useMemo(() => {
    if (!indentSearchTerm.trim()) return indentRequisitionGroups;
    const q = indentSearchTerm.trim().toLowerCase();
    return indentRequisitionGroups.filter(
      (g) =>
        g.indentNumber.toLowerCase().includes(q) ||
        g.department.toLowerCase().includes(q) ||
        g.items.some((i) => i.product.toLowerCase().includes(q)),
    );
  }, [indentRequisitionGroups, indentSearchTerm]);

  const totalIndentsCount = indentRequisitionGroups.length;
  const totalIndentItemsCount = indentRequisitionGroups.reduce((acc: number, g: IndentGroupType) => acc + g.items.length, 0);
  const totalUnitsRequested = indentRequisitionGroups.reduce((acc: number, g: IndentGroupType) => acc + g.totalRequested, 0);
  const totalUnitsProvided = indentRequisitionGroups.reduce((acc: number, g: IndentGroupType) => acc + g.totalProvided, 0);
  const overallIndentFulfillmentRate =
    totalUnitsRequested > 0
      ? Math.min(100, Math.round((totalUnitsProvided / totalUnitsRequested) * 100))
      : 100;


  const olderLedgerCount = manufacturingMovements.filter(
    (row) => !isDateInRange(getText(row, "timestamp"), "TODAY"),
  ).length;

  const visibleLedgerMovements = manufacturingMovements.filter((row) =>
    isDateInRange(
      getText(row, "timestamp"),
      ledgerDateFilter,
      ledgerCustomStart,
      ledgerCustomEnd,
    ),
  );

  if (overviewQuery.isLoading) {
    return <LoadingState message="Loading project operations overview..." />;
  }

  if (overviewQuery.error || !overviewQuery.data) {
    return (
      <ErrorState
        title="Project overview could not be loaded"
        message={
          overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : "Try again."
        }
        onRetry={() => overviewQuery.refetch()}
      />
    );
  }

  const editStockHref = overviewQuery.data?.projectLocationId
    ? `/inventory?mode=edit&locationId=${encodeURIComponent(overviewQuery.data.projectLocationId)}`
    : "/inventory?mode=edit";

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${project.name} Operations`}
        description="Stock balances, production runs, staff, and department usage."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href={editStockHref}>
              <Button variant="primary" size="sm">
                Edit Initial Stock
              </Button>
            </Link>
            <Link href="/admin/projects">
              <Button variant="secondary" size="sm">
                <span className="inline-flex items-center gap-1.5">
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
                  </svg>
                  <span>Back to Projects</span>
                </span>
              </Button>
            </Link>
          </div>
        }
      />

      {/* Compact Project Access & Status Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                project.status === "INACTIVE" ? "bg-slate-400" : "bg-emerald-500"
              }`}
            />
            <span className="text-xs font-semibold text-slate-800">
              {project.status === "INACTIVE" ? "Inactive" : "Active project"}
            </span>
          </div>
          <span className="hidden sm:inline-block h-4 w-px bg-slate-200" />
          <div className="min-w-0">
            <p className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Bill &amp; indent scanning:</span>{" "}
              Lets Project Admin auto-fill bills and indent slips.
            </p>
            {aiToggleFeedback && (
              <p className="text-[11px] font-medium text-emerald-700 mt-0.5">{aiToggleFeedback}</p>
            )}
            {aiToggleError && (
              <p className="text-[11px] font-medium text-red-600 mt-0.5">{aiToggleError}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-[11px] font-semibold text-slate-600">
            {toggleAiAccessMutation.isPending
              ? "Saving..."
              : project.aiFeatureEnabled === false
                ? "Off"
                : "On"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={project.aiFeatureEnabled !== false}
            aria-label="Enable bill and indent scanning for this project"
            disabled={toggleAiAccessMutation.isPending}
            onClick={() => toggleAiAccessMutation.mutate(project.aiFeatureEnabled === false)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60 ${
              project.aiFeatureEnabled === false ? "bg-slate-300" : "bg-blue-600"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform duration-150 ${
                project.aiFeatureEnabled === false ? "translate-x-[3px]" : "translate-x-[18px]"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Sub-Tabs Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => handleTabChange("OVERVIEW")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "OVERVIEW"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Overview</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("PROCESSES")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "PROCESSES"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Daily Processes</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("MANUFACTURING")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "MANUFACTURING"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Production Runs</span>
          {production.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === "MANUFACTURING"
                  ? "bg-blue-500 text-white"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              {production.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("STAFF")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "STAFF"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Staff</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("DEPARTMENTS")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "DEPARTMENTS"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Departments</span>
          {departments.size > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === "DEPARTMENTS"
                  ? "bg-blue-500 text-white"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              {departments.size}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("LEDGER")}
          className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === "LEDGER"
              ? "bg-blue-600 text-white shadow-2xs"
              : "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80"
          }`}
        >
          <span>Movements</span>
          {manufacturingMovements.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === "LEDGER"
                  ? "bg-blue-500 text-white"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              {manufacturingMovements.length}
            </span>
          )}
        </button>
      </div>

      {/* Sub-Tab: DAILY PROCESSES & MONTHLY CONSUMABLES */}
      {activeTab === "PROCESSES" && (
        <ProcessesView projectId={projectId} embedded />
      )}

      {/* Sub-Tab 1: OVERVIEW */}
      {activeTab === "OVERVIEW" && (
        <div className="space-y-5">
          {/* Actionable Insight Cards */}
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <button
              type="button"
              onClick={() => setStockStatusFilter("ALL")}
              className="group text-left rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs transition-all hover:border-blue-300 hover:shadow-sm cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Items in stock
                </span>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </span>
              </div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                {activeProducts}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {totalAvailableUnits.toLocaleString()} units available
                {totalReservedUnits > 0 ? ` · ${totalReservedUnits.toLocaleString()} reserved` : ""}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setStockStatusFilter(outOfStockCount > 0 ? "OUT" : lowStockCount > 0 ? "LOW" : "ALL")}
              className={`group text-left rounded-xl border p-4 shadow-2xs transition-all hover:shadow-sm cursor-pointer ${
                outOfStockCount > 0
                  ? "border-rose-200 bg-rose-50/40 hover:border-rose-300"
                  : lowStockCount > 0
                    ? "border-amber-200 bg-amber-50/40 hover:border-amber-300"
                    : "border-slate-200/90 bg-white hover:border-emerald-300"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Stock alerts
                </span>
                <span
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${
                    outOfStockCount > 0
                      ? "bg-rose-100 text-rose-600"
                      : lowStockCount > 0
                        ? "bg-amber-100 text-amber-600"
                        : "bg-emerald-50 text-emerald-600"
                  }`}
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                  </svg>
                </span>
              </div>
              <div className={`text-2xl font-bold font-mono mt-2 ${outOfStockCount > 0 ? "text-rose-700" : lowStockCount > 0 ? "text-amber-700" : "text-slate-900"}`}>
                {stockAlertCount}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {stockAlertCount === 0
                  ? allStockRows.length === 0
                    ? "No stock posted yet"
                    : "All items are healthy"
                  : `${lowStockCount} low · ${outOfStockCount} out of stock`}
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange("MANUFACTURING")}
              className={`group text-left rounded-xl border p-4 shadow-2xs transition-all hover:shadow-sm cursor-pointer ${
                pendingRuns > 0
                  ? "border-amber-200 bg-amber-50/30 hover:border-amber-300"
                  : "border-slate-200/90 bg-white hover:border-blue-300"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Production runs
                </span>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17L17.25 21A2.652 2.652 0 0021 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l6.837-5.63" />
                  </svg>
                </span>
              </div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                {approvedRuns}
              </div>
              <p className={`text-[11px] mt-1 ${pendingRuns > 0 ? "text-amber-700 font-medium" : "text-slate-500"}`}>
                {pendingRuns > 0
                  ? `${pendingRuns} awaiting approval →`
                  : `${manufacturedProducts.length} manufactured item${manufacturedProducts.length === 1 ? "" : "s"}`}
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange("DEPARTMENTS")}
              className="group text-left rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs transition-all hover:border-blue-300 hover:shadow-sm cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Department usage
                </span>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21" />
                  </svg>
                </span>
              </div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                {departments.size}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {departments.size > 0
                  ? `${totalDeptIssuedQty.toLocaleString()} units issued →`
                  : "No issues recorded yet →"}
              </p>
            </button>
          </div>

          {/* Project Inventory Balances (Searchable + Status Filters) */}
          <Card>
            <CardHeader
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                    {filteredStockRows.length} of {allStockRows.length} item{allStockRows.length === 1 ? "" : "s"}
                  </span>
                  <Link href={editStockHref}>
                    <Button variant="secondary" size="sm">
                      Adjust stock →
                    </Button>
                  </Link>
                </div>
              }
            >
              <CardTitle>Project inventory balances</CardTitle>
              <CardDescription>
                Current stock available at this project, with low-stock indicators.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-3 pt-0">
              {allStockRows.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: "ALL", label: "All", count: allStockRows.length },
                        { key: "HEALTHY", label: "In stock", count: healthyStockCount },
                        { key: "LOW", label: "Low stock", count: lowStockCount },
                        { key: "OUT", label: "Out of stock", count: outOfStockCount },
                        ...(reservedProductsCount > 0
                          ? [{ key: "RESERVED" as const, label: "Reserved", count: reservedProductsCount }]
                          : []),
                      ] as const
                    ).map((pill) => (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => setStockStatusFilter(pill.key)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                          stockStatusFilter === pill.key
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <span>{pill.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                            stockStatusFilter === pill.key
                              ? "bg-blue-500 text-white"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {pill.count}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-56 shrink-0">
                    <input
                      type="text"
                      value={stockSearchTerm}
                      onChange={(e) => setStockSearchTerm(e.target.value)}
                      placeholder="Search stock items..."
                      className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-7 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                    <svg className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                    {stockSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setStockSearchTerm("")}
                        className="absolute right-2 top-1.5 text-xs text-slate-400 hover:text-slate-600"
                        aria-label="Clear stock search"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              )}

              {allStockRows.length === 0 ? (
                <div className="px-6 py-10 text-center space-y-2.5">
                  <p className="text-sm font-semibold text-slate-800">No stock posted yet</p>
                  <p className="text-xs text-slate-500">
                    Add opening stock directly or dispatch items from a warehouse.
                  </p>
                  <div className="pt-1">
                    <Link href={editStockHref}>
                      <Button variant="primary" size="sm">
                        Add Initial Stock
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : filteredStockRows.length === 0 ? (
                <div className="px-6 py-8 text-center space-y-2">
                  <p className="text-xs text-slate-500">No items match this filter.</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStockStatusFilter("ALL");
                      setStockSearchTerm("");
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto border-t border-slate-100">
                  <Table className="border-0 rounded-none shadow-none">
                    <TableHeader sticky>
                      <tr>
                        <TableHead>Product</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead align="right">Min level</TableHead>
                        <TableHead align="right">Reserved</TableHead>
                        <TableHead align="right">Available</TableHead>
                      </tr>
                    </TableHeader>
                    <TableBody>
                      {filteredStockRows.map((row) => {
                        const unit = getText(row, "baseUnit", "");
                        return (
                          <TableRow key={getText(row, "productId")}>
                            <TableCell>
                              <span className="font-semibold text-slate-900">
                                {getText(row, "productName")}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  row.isOut
                                    ? "danger"
                                    : row.isLow
                                      ? "warning"
                                      : "success"
                                }
                                size="sm"
                              >
                                {row.isOut
                                  ? "Out of stock"
                                  : row.isLow
                                    ? "Low stock"
                                    : "In stock"}
                              </Badge>
                            </TableCell>
                            <TableCell align="right" numeric className="text-slate-500">
                              {row.minThreshold > 0
                                ? `${row.minThreshold.toLocaleString()} ${unit}`
                                : "—"}
                            </TableCell>
                            <TableCell
                              align="right"
                              numeric
                              className={row.reserved > 0 ? "font-semibold text-amber-700" : "text-slate-400"}
                            >
                              {row.reserved.toLocaleString()} {unit}
                            </TableCell>
                            <TableCell
                              align="right"
                              numeric
                              className={`font-bold ${
                                row.isOut
                                  ? "text-rose-700"
                                  : row.isLow
                                    ? "text-amber-700"
                                    : "text-emerald-700"
                              }`}
                            >
                              {row.available.toLocaleString()} {unit}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Manufactured Products Card */}
          <Card>
            <CardHeader
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowCloneCatalogModal(true)}
                  >
                    Transfer from Catalog
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setShowBulkCatalogModal(true)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    + Add Products
                  </Button>
                </div>
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Manufactured products</CardTitle>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {manufacturedProducts.length}
                </span>
              </div>
              <CardDescription>
                Finished items produced by this project and their current stock.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {manufacturedProducts.length === 0 ? (
                <div className="px-6 py-9 text-center space-y-2.5 border-t border-slate-100">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
                    </svg>
                  </div>
                  <p className="text-sm font-semibold text-slate-800">
                    No manufactured products yet
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Copy items from the company catalog or add project-specific products to start tracking production runs.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowCloneCatalogModal(true)}
                    >
                      Transfer from Catalog
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setShowBulkCatalogModal(true)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      + Add Products
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto border-t border-slate-100">
                  <Table className="border-0 rounded-none shadow-none">
                    <TableHeader>
                      <tr>
                        <TableHead>Product</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead align="right">Available</TableHead>
                        <TableHead align="right">Production</TableHead>
                      </tr>
                    </TableHeader>
                    <TableBody>
                      {manufacturedProducts.map((product: CatalogProduct) => {
                        const balance = stockByProduct.get(product.id) ?? stockByProduct.get(product.name);
                        const avail = getNumber(balance ?? {}, "availableQuantity");
                        return (
                          <TableRow key={product.id}>
                            <TableCell className="font-semibold text-slate-900">
                              {product.name}
                            </TableCell>
                            <TableCell className="text-slate-600">
                              {product.category?.name ??
                                product.categoryName ??
                                "—"}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  product.status === "APPROVED"
                                    ? "success"
                                    : "warning"
                                }
                                size="sm"
                              >
                                {(product.status ?? "DRAFT").replaceAll("_", " ")}
                              </Badge>
                            </TableCell>
                            <TableCell align="right" numeric className={avail > 0 ? "font-semibold text-emerald-700" : "text-slate-400"}>
                              {avail.toLocaleString()}{" "}
                              <span className="text-xs font-normal text-slate-500">
                                {product.baseUnit}
                              </span>
                            </TableCell>
                            <TableCell align="right">
                              <Badge
                                variant={producedProductNames.has(product.name) ? "primary" : "neutral"}
                                size="sm"
                              >
                                {producedProductNames.has(product.name)
                                  ? "Produced"
                                  : "No runs yet"}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sub-Tab 2: MANUFACTURING */}
      {activeTab === "MANUFACTURING" && (
        <div className="pt-2">
          <ManufacturingView projectId={projectId} hideHeader={true} />
        </div>
      )}

      {/* Sub-Tab 3: STAFF */}
      {activeTab === "STAFF" && (
        <div className="pt-2">
          <StaffManagementView projectId={projectId} hideHeader={true} />
        </div>
      )}

      {/* Sub-Tab 4: DEPARTMENTS */}
      {activeTab === "DEPARTMENTS" && (
        <div className="space-y-4">
          {/* Indent-Wise Requisitions & Fulfillment Card */}
          <Card>
            <CardHeader
              action={
                <div className="flex items-center gap-2">
                  <Badge
                    variant={overallIndentFulfillmentRate === 100 ? "success" : "warning"}
                    size="sm"
                  >
                    {overallIndentFulfillmentRate}% Requisition Fulfillment
                  </Badge>
                </div>
              }
            >
              <CardTitle>Department Indent Requisitions &amp; Stock-Out Fulfillment</CardTitle>
              <CardDescription>
                Track physical department requisition slips (indents), comparing what each department requested vs what was provided from inventory.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {/* Date Filter Bar & Search */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1">
                  <DateQuickFilterBar
                    activeFilter={deptDateFilter}
                    onFilterChange={setDeptDateFilter}
                    customStart={deptCustomStart}
                    customEnd={deptCustomEnd}
                    onCustomStartChange={setDeptCustomStart}
                    onCustomEndChange={setDeptCustomEnd}
                    totalOlderCount={olderDeptCount}
                    onViewAll={() => setDeptDateFilter("ALL")}
                  />
                </div>
                <div className="relative w-full sm:w-64 shrink-0">
                  <input
                    type="text"
                    value={indentSearchTerm}
                    onChange={(e) => setIndentSearchTerm(e.target.value)}
                    placeholder="Search indent #, dept, product..."
                    className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 shadow-2xs"
                  />
                  <svg className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  {indentSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setIndentSearchTerm("")}
                      className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 text-xs"
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Metrics Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3">
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                    Indent Forms
                  </span>
                  <p className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                    {totalIndentsCount}
                  </p>
                  <span className="text-[11px] text-slate-400">
                    {totalIndentItemsCount} line {totalIndentItemsCount === 1 ? "item" : "items"}
                  </span>
                </div>
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3">
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                    Total Requested
                  </span>
                  <p className="text-xl font-bold font-mono text-slate-800 mt-0.5">
                    {totalUnitsRequested.toLocaleString()}
                  </p>
                  <span className="text-[11px] text-slate-400">from indent slips</span>
                </div>
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3">
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                    Total Provided
                  </span>
                  <p className="text-xl font-bold font-mono text-emerald-700 mt-0.5">
                    {totalUnitsProvided.toLocaleString()}
                  </p>
                  <span className="text-[11px] text-slate-400">issued from stock</span>
                </div>
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3">
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                    Fulfillment Rate
                  </span>
                  <p
                    className={`text-xl font-bold font-mono mt-0.5 ${overallIndentFulfillmentRate === 100
                        ? "text-emerald-700"
                        : "text-amber-700"
                      }`}
                  >
                    {overallIndentFulfillmentRate}%
                  </p>
                  <span className="text-[11px] text-slate-400">
                    {totalUnitsProvided < totalUnitsRequested
                      ? `${(totalUnitsRequested - totalUnitsProvided).toLocaleString()} short`
                      : "100% satisfied"}
                  </span>
                </div>
              </div>

              {/* Indents List */}
              {displayedIndentGroups.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400 bg-slate-50/50 rounded-xl border border-slate-200/70">
                  {indentSearchTerm ? `No indents match "${indentSearchTerm}".` : "No department indents recorded for the selected date range."}
                </div>
              ) : (
                <div className="space-y-3">
                  {displayedIndentGroups.map((group: IndentGroupType) => {
                    const isExpanded = !!expandedIndents[group.indentKey];
                    return (
                      <div
                        key={group.indentKey}
                        className="border border-slate-200/90 rounded-xl overflow-hidden bg-white shadow-2xs"
                      >
                        {/* Indent Header Banner */}
                        <div className="p-3.5 bg-slate-50/90 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-xs font-bold px-2.5 py-1 rounded bg-blue-100 text-blue-800 border border-blue-200">
                              Indent {group.indentNumber}
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {group.department}
                                </span>
                                <Badge variant="neutral" size="sm">
                                  {group.items.length} {group.items.length === 1 ? "line" : "lines"}
                                </Badge>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400">
                                Issued: {group.date}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="text-right text-xs">
                              <span className="text-slate-500">Requested: </span>
                              <strong className="font-mono text-slate-800">
                                {group.totalRequested.toLocaleString()}
                              </strong>
                              <span className="text-slate-300 mx-1.5">|</span>
                              <span className="text-slate-500">Provided: </span>
                              <strong className="font-mono text-emerald-700">
                                {group.totalProvided.toLocaleString()}
                              </strong>
                            </div>

                            {group.isFullyFulfilled ? (
                              <Badge variant="success" size="sm">
                                Fully Fulfilled (100%)
                              </Badge>
                            ) : (
                              <Badge variant="warning" size="sm">
                                Partial ({group.totalProvided}/{group.totalRequested} / {group.fulfillmentRate}%)
                              </Badge>
                            )}

                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="text-xs px-2.5 py-1 h-auto"
                              onClick={() =>
                                setExpandedIndents((prev) => ({
                                  ...prev,
                                  [group.indentKey]: !prev[group.indentKey],
                                }))
                              }
                            >
                              {isExpanded ? "Hide items" : "View items"}
                            </Button>
                          </div>
                        </div>

                        {/* Collapsible Items Table */}
                        {isExpanded && (
                          <div className="overflow-x-auto p-3">
                            <Table className="min-w-[600px] border-0 shadow-none text-xs">
                              <TableHeader>
                                <tr>
                                  <TableHead>Product</TableHead>
                                  <TableHead align="right">Requested</TableHead>
                                  <TableHead align="right">Provided</TableHead>
                                  <TableHead>Unit</TableHead>
                                  <TableHead>Fulfillment</TableHead>
                                  <TableHead>Notes</TableHead>
                                </tr>
                              </TableHeader>
                              <TableBody>
                                {group.items.map((item: IndentItem, idx: number) => {
                                  const itemFull = item.quantity >= item.requestedQuantity;
                                  return (
                                    <TableRow key={`${item.product}-${idx}`}>
                                      <TableCell className="font-medium text-slate-900">
                                        {item.product}
                                      </TableCell>
                                      <TableCell align="right" mono className="text-slate-700">
                                        {item.requestedQuantity}
                                      </TableCell>
                                      <TableCell align="right" mono className="font-bold text-emerald-700">
                                        {item.quantity}
                                      </TableCell>
                                      <TableCell className="text-slate-500">
                                        {item.unit || "units"}
                                      </TableCell>
                                      <TableCell>
                                        {itemFull ? (
                                          <Badge variant="success" size="sm">
                                            100% Fulfilled
                                          </Badge>
                                        ) : (
                                          <Badge variant="warning" size="sm">
                                            Partial ({item.quantity}/{item.requestedQuantity})
                                          </Badge>
                                        )}
                                      </TableCell>
                                      <TableCell className="text-slate-400 text-[11px] truncate max-w-[160px]">
                                        {item.notes || "-"}
                                      </TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Department Usage Distribution & Raw Logs Card */}
          <Card>
            <CardHeader>
              <CardTitle>Department Stock-Out Distribution &amp; History</CardTitle>
              <CardDescription>
                Activity distribution of stock issued to clinical and hospital departments.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {departments.size === 0 ? (
                <p className="py-4 text-center text-xs text-slate-400">
                  No department stock-out issues have been recorded.
                </p>
              ) : (
                <div className="space-y-3.5 p-2 bg-slate-50/70 border border-slate-200/80 rounded-xl">
                  {Array.from(departments.entries()).map(([name, counts]) => (
                    <div
                      key={name}
                      className="grid gap-2 sm:grid-cols-[10rem_1fr] items-center"
                    >
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {name}
                      </p>
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-3">
                          <span className="w-28 text-[11px] text-slate-500">
                            Stock-Out: {counts.issuedQty.toLocaleString()} base units
                          </span>
                          <div className="h-2 flex-1 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-600 transition-all duration-300"
                              style={{
                                width: `${(counts.issuedQty / maxActivity) * 100}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {departmentActivity.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-3">
                  {visibleDeptActivity.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/50 rounded-lg border border-slate-200/60">
                      No department stock-out issues match the selected date filter.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table className="border-0 shadow-none">
                        <TableHeader>
                          <tr>
                            <TableHead>Activity</TableHead>
                            <TableHead>Indent Number</TableHead>
                            <TableHead>Department</TableHead>
                            <TableHead>Product</TableHead>
                            <TableHead align="right">Req. / Supplied</TableHead>
                            <TableHead align="right">Date</TableHead>
                          </tr>
                        </TableHeader>
                        <TableBody>
                          {visibleDeptActivity.filter((r) => r.type === "DEPARTMENT_ISSUE").map((row, index) => {
                            const reqQty = getNumber(row, "requestedQuantity") || getNumber(row, "quantity");
                            const supQty = getNumber(row, "quantity");
                            return (
                              <TableRow key={`${getText(row, "type")}-${index}`}>
                                <TableCell>
                                  <Badge
                                    variant={
                                      row.type === "DEPARTMENT_RETURN"
                                        ? "success"
                                        : "primary"
                                    }
                                    size="sm"
                                  >
                                    {getText(row, "type").replaceAll("_", " ")}
                                  </Badge>
                                </TableCell>
                                <TableCell className="font-mono text-xs font-semibold text-blue-700">
                                  {getText(row, "indentNumber", "N/A")}
                                </TableCell>
                                <TableCell className="text-slate-700 font-medium">
                                  {getText(row, "department")}
                                </TableCell>
                                <TableCell className="text-slate-900 font-semibold">
                                  {getText(row, "product")}
                                </TableCell>
                                <TableCell align="right" numeric>
                                  {row.type === "DEPARTMENT_ISSUE" ? (
                                    <span className="font-mono">
                                      <span className="text-slate-500 font-normal">{reqQty} / </span>
                                      <span className="font-bold text-emerald-700">{supQty}</span>
                                      {" "}
                                      <span className="text-[10px] text-slate-400 font-sans">
                                        {getText(row, "unit", "")}
                                      </span>
                                    </span>
                                  ) : (
                                    <span>
                                      {supQty}{" "}
                                      <span className="text-[10px] text-slate-400 font-sans">
                                        {getText(row, "unit", "")}
                                      </span>
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell
                                  align="right"
                                  mono
                                  className="text-slate-500 text-[11px]"
                                >
                                  {getText(row, "date")}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sub-Tab 5: LEDGER */}
      {activeTab === "LEDGER" && (
        <Card>
          <CardHeader>
            <CardTitle>Manufacturing Stock Movements</CardTitle>
            <CardDescription>
              Raw material consumption deductions and finished manufactured additions posted to inventory.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {manufacturingMovements.length > 0 && (
              <div className="p-3 border-b border-slate-100 bg-slate-50/50">
                <DateQuickFilterBar
                  activeFilter={ledgerDateFilter}
                  onFilterChange={setLedgerDateFilter}
                  customStart={ledgerCustomStart}
                  customEnd={ledgerCustomEnd}
                  onCustomStartChange={setLedgerCustomStart}
                  onCustomEndChange={setLedgerCustomEnd}
                  totalOlderCount={olderLedgerCount}
                  onViewAll={() => setLedgerDateFilter("ALL")}
                />
              </div>
            )}

            {visibleLedgerMovements.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                {manufacturingMovements.length === 0
                  ? "No manufacturing stock movements recorded for this project."
                  : "No movements match the selected date filter."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table className="border-0 rounded-none shadow-none">
                  <TableHeader sticky>
                    <tr>
                      <TableHead>Movement Type</TableHead>
                      <TableHead>Product</TableHead>
                      <TableHead align="right">Quantity</TableHead>
                      <TableHead align="right">Date</TableHead>
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {visibleLedgerMovements.map((row, index) => (
                      <TableRow key={`${getText(row, "timestamp")}-${index}`}>
                        <TableCell>
                          <Badge variant="purple" size="sm">
                            {formatMovementTypeLabel(getText(row, "transactionType"))}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-semibold text-slate-900">
                          {getText(row, "productName")}
                        </TableCell>
                        <TableCell align="right" numeric>
                          {getText(row, "originalQuantity")}{" "}
                          <span className="text-[10px] text-slate-400 font-sans">
                            {getText(row, "unitName", "")}
                          </span>
                        </TableCell>
                        <TableCell
                          align="right"
                          mono
                          className="text-slate-500 text-[11px]"
                        >
                          {getText(row, "timestamp").slice(0, 10)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <BulkCatalogModal
        isOpen={showBulkCatalogModal}
        onClose={() => setShowBulkCatalogModal(false)}
        initialProjectId={projectId}
      />
      <CloneCatalogModal
        isOpen={showCloneCatalogModal}
        onClose={() => setShowCloneCatalogModal(false)}
        projectId={projectId}
        projectName={project.name}
        onSuccess={() => {
          void overviewQuery.refetch();
        }}
      />
    </div>
  );
}

export default ProjectOperationsOverview;
