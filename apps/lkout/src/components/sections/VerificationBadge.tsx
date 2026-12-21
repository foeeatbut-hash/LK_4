import React from 'react';
import type { PositionVerificationRecord, VerificationStatus } from '../../types/hvac';
import { VERIFICATION_STATUS_META } from '../../utils/selectionValidation';

interface VerificationBadgeProps {
  status?: VerificationStatus;
  record?: PositionVerificationRecord;
  compact?: boolean;
  testId?: string;
}

export const VerificationBadge: React.FC<VerificationBadgeProps> = ({
  status,
  record,
  compact = false,
  testId,
}) => {
  const effective = record?.status ?? status;
  if (!effective) return null;
  const meta = VERIFICATION_STATUS_META[effective];

  const titleParts: string[] = [meta.label];
  if (record?.reviewedBy) {
    titleParts.push(`Проверил: ${record.reviewedBy}`);
  }
  if (record?.decisionNote) {
    titleParts.push(record.decisionNote);
  }
  if (record?.correctionDiff?.changes.length) {
    titleParts.push(`Правки: ${record.correctionDiff.changes.join('; ')}`);
  }

  return (
    <span
      data-testid={testId}
      title={titleParts.join(' · ')}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${meta.badgeClass}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`} aria-hidden="true" />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
};
