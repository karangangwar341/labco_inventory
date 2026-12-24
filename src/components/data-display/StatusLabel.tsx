import React from 'react';
import { Badge } from '../ui/Badge';
import { formatRoleLabel, formatStatusLabel } from '../../lib/format/labels';

interface StatusLabelProps {
  status: string;
}

export function StatusLabel({ status }: StatusLabelProps) {
  const norm = (status || '').trim().toUpperCase();

  switch (norm) {
    case 'APPROVED':
    case 'COMPLETED':
    case 'POSTED':
    case 'ACTIVE':
    case 'SUCCESS':
    case 'PASS':
    case 'DELIVERED':
    case 'VERIFIED_IN_FULL':
    case 'OPERATIONAL':
    case 'HEALTHY':
      return (
        <Badge variant="success" size="sm" withDot>
          {formatStatusLabel(norm)}
        </Badge>
      );
    case 'PENDING':
    case 'PENDING_APPROVAL':
    case 'WAITING_APPROVAL':
    case 'IN_TRANSIT':
    case 'PROCESSING':
    case 'IN_PROGRESS':
    case 'UNDER_REVIEW':
    case 'AWAITING_RECEIPT_APPROVAL':
    case 'PARTIAL':
      return (
        <Badge variant="warning" size="sm" withDot>
          {formatStatusLabel(norm)}
        </Badge>
      );
    case 'DRAFT':
    case 'INACTIVE':
    case 'DISABLED':
    case 'REVERSED':
    case 'CLOSED':
      return (
        <Badge variant="neutral" size="sm" withDot>
          {formatStatusLabel(norm)}
        </Badge>
      );
    case 'REJECTED':
    case 'CANCELLED':
    case 'DISCREPANCY_HOLD':
    case 'FAILED':
    case 'FAIL':
    case 'MARKED_MISSING':
      return (
        <Badge variant="danger" size="sm" withDot>
          {formatStatusLabel(norm)}
        </Badge>
      );
    case 'SUPER_ADMIN':
    case 'STORE_ADMIN':
    case 'PROJECT_ADMIN':
      return <Badge variant="primary" size="sm">{formatRoleLabel(norm)}</Badge>;
    case 'PROD':
      return <Badge variant="purple" size="sm">Production</Badge>;
    default:
      return <Badge variant="neutral" size="sm">{formatStatusLabel(status)}</Badge>;
  }
}

export default StatusLabel;
