const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  DISABLED: 'Disabled',
  ENABLED: 'Enabled',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  DRAFT: 'Draft',
  PENDING: 'Pending',
  PENDING_APPROVAL: 'Pending Approval',
  WAITING_APPROVAL: 'Waiting Approval',
  UNDER_REVIEW: 'Under Review',
  PROCESSING: 'Processing',
  IN_PROGRESS: 'In Progress',
  IN_TRANSIT: 'In Transit',
  DELIVERED: 'Delivered',
  COMPLETED: 'Completed',
  POSTED: 'Completed',
  REVERSED: 'Reversed',
  FAILED: 'Failed',
  SUCCESS: 'Completed',
  PASS: 'Pass',
  FAIL: 'Fail',
  PARTIAL: 'Partial',
  DISCREPANCY_HOLD: 'Needs Review',
  AWAITING_RECEIPT_APPROVAL: 'Awaiting Receipt Approval',
  MARKED_MISSING: 'Marked Missing',
  RETURNED_TO_WAREHOUSE: 'Returned to Warehouse',
  VERIFIED_IN_FULL: 'Received in Full',
  OPEN: 'Open',
  CLOSED: 'Closed',
  STANDBY: 'Standby',
  OPERATIONAL: 'Working',
  HEALTHY: 'Working',
  ALERT: 'Needs Attention',
};

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  STORE_ADMIN: 'Store Admin',
  PROJECT_ADMIN: 'Project Admin',
  STAFF: 'Staff',
};

const REQUEST_TYPE_LABELS: Record<string, string> = {
  STOCK_IN: 'Stock In',
  STOCK_OUT: 'Stock Out',
  DISPATCH: 'Dispatch',
  WAREHOUSE_TRANSFER: 'Transfer',
  TRANSFER: 'Transfer',
  STOCK_REQUEST: 'Stock Request',
  ADJUSTMENT: 'Stock Adjustment',
  DEPARTMENT_ISSUE: 'Department Issue',
  DEPARTMENT_ISSUE_BATCH: 'Department Issue',
  DEPARTMENT_RETURN: 'Department Return',
  LEDGER_CORRECTION: 'Stock Correction',
  SHIPMENT_RECEIPT: 'Delivery Receipt',
  SHIPMENT_DISCREPANCY: 'Delivery Discrepancy',
  MANUFACTURING_RUN: 'Production Run',
  PRODUCTION_RUN: 'Production Run',
  PROCESS_LOG: 'Daily Process Log',
  PRODUCT_VERSION: 'Product Update',
  PRODUCT: 'Product Update',
  DEPARTMENT: 'Department Request',
};

const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  STOCK_IN: 'Stock In',
  STOCK_OUT: 'Stock Out',
  TRANSFER_IN: 'Transfer In',
  TRANSFER_OUT: 'Transfer Out',
  MANUFACTURING_CONSUME: 'Used in Production',
  MANUFACTURING_OUTPUT: 'Produced',
  MANUFACTURING_WASTE: 'Production Waste',
  DEPARTMENT_ISSUE: 'Issued to Department',
  DEPARTMENT_RETURN: 'Returned from Department',
  PROCESS_CONSUME: 'Used in Process',
  ADJUSTMENT: 'Stock Adjustment',
  OPENING_BALANCE: 'Opening Stock',
  REVERSAL: 'Reversal',
  DAMAGED: 'Damaged',
  MISSING: 'Missing',
  IN: 'In',
  OUT: 'Out',
};

const CONDITION_LABELS: Record<string, string> = {
  USABLE: 'Usable',
  DAMAGED: 'Damaged',
  MISSING: 'Missing',
  EXPIRED: 'Expired',
};

const SHIFT_LABELS: Record<string, string> = {
  MORNING: 'Morning',
  AFTERNOON: 'Afternoon',
  EVENING: 'Evening',
  NIGHT: 'Night',
  GENERAL: 'General',
};

const OWNER_SCOPE_LABELS: Record<string, string> = {
  COMPANY: 'Company',
  PROJECT: 'Project',
  GLOBAL: 'Company',
};

export function toTitleCase(value: string): string {
  return value
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function formatStatusLabel(status?: string | null): string {
  if (!status) return 'Unknown';
  const norm = status.trim().toUpperCase();
  return STATUS_LABELS[norm] ?? toTitleCase(norm);
}

export function formatRoleLabel(role?: string | null): string {
  if (!role) return 'User';
  const norm = role.trim().toUpperCase();
  return ROLE_LABELS[norm] ?? toTitleCase(norm);
}

export function formatWorkflowTypeLabel(type?: string | null): string {
  if (!type) return 'Request';
  const norm = type.trim().toUpperCase();
  return REQUEST_TYPE_LABELS[norm] ?? toTitleCase(norm);
}

export function formatRequestTypeLabel(type?: string | null): string {
  return formatWorkflowTypeLabel(type);
}

export function formatMovementTypeLabel(type?: string | null): string {
  if (!type) return 'Update';
  const norm = type.trim().toUpperCase();
  return MOVEMENT_TYPE_LABELS[norm] ?? REQUEST_TYPE_LABELS[norm] ?? toTitleCase(norm);
}

export function formatConditionLabel(condition?: string | null): string {
  if (!condition) return 'Usable';
  const norm = condition.trim().toUpperCase();
  return CONDITION_LABELS[norm] ?? toTitleCase(norm);
}

export function formatShiftLabel(shift?: string | null): string {
  if (!shift) return 'General';
  const norm = shift.trim().toUpperCase();
  return SHIFT_LABELS[norm] ?? toTitleCase(norm);
}

export function formatOwnerScopeLabel(scope?: string | null): string {
  if (!scope) return 'Company';
  const norm = scope.trim().toUpperCase();
  return OWNER_SCOPE_LABELS[norm] ?? toTitleCase(norm);
}

export function formatPriorityLabel(priority?: string | null): string {
  if (!priority) return 'Standard';
  const norm = priority.trim().toUpperCase();
  if (norm === 'URGENT') return 'Urgent';
  if (norm === 'HIGH') return 'High';
  if (norm === 'NORMAL' || norm === 'STANDARD') return 'Standard';
  if (norm === 'LOW') return 'Low';
  return toTitleCase(norm);
}
