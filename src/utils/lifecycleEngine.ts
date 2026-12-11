import { normalizeIndianMobile, type FeeAccountRecord, type LeadRecord, type TimelineInteraction } from './revenueLogic.ts';

export type LifecycleStageSummary =
  | 'Enquiry Received'
  | 'Counselling / Demo'
  | 'Enrolled & Fee Assigned'
  | 'Settled / Completed'
  | 'Hold / Dispute Review'
  | 'Lost / Closed';

export interface UnifiedStudentLifecycleProfile {
  phoneKey: string;
  linkedLeads: LeadRecord[];
  linkedFeeAccounts: FeeAccountRecord[];
  combinedTimeline: TimelineInteraction[];
  currentLifecycleStage: LifecycleStageSummary;
  duplicateLeadCount: number;
}

export function normalizeIndianPhoneKey(phone: string): string {
  const canonical = normalizeIndianMobile(phone);
  if (canonical) return canonical;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Unifies Admissions lead records, Fee ledger accounts, and chronological timeline events
 * sharing the same normalized guardian phone number without duplicating records.
 */
export function resolveUnifiedLifecycle(params: {
  phone: string;
  instituteId: string;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  interactions: TimelineInteraction[];
}): UnifiedStudentLifecycleProfile {
  const phoneKey = normalizeIndianPhoneKey(params.phone);
  const linkedLeads = params.leads.filter(
    (l) => l.instituteId === params.instituteId && normalizeIndianPhoneKey(l.phone) === phoneKey,
  );
  const linkedFeeAccounts = params.feeAccounts.filter(
    (f) => f.instituteId === params.instituteId && normalizeIndianPhoneKey(f.phone) === phoneKey,
  );

  const entityIds = new Set<string>([
    ...linkedLeads.map((l) => l.id),
    ...linkedFeeAccounts.map((f) => f.id),
  ]);
  const combinedTimeline = params.interactions
    .filter((ev) => ev.instituteId === params.instituteId && entityIds.has(ev.entityId))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  let currentLifecycleStage: LifecycleStageSummary = 'Enquiry Received';
  if (linkedFeeAccounts.some((f) => f.holdSensitive)) {
    currentLifecycleStage = 'Hold / Dispute Review';
  } else if (linkedFeeAccounts.length > 0) {
    const allSettled = linkedFeeAccounts.every((f) => f.paidAmount + f.concessionAmount >= f.totalFee);
    currentLifecycleStage = allSettled ? 'Settled / Completed' : 'Enrolled & Fee Assigned';
  } else if (linkedLeads.some((l) => l.stage === 'Admitted')) {
    currentLifecycleStage = 'Enrolled & Fee Assigned';
  } else if (linkedLeads.some((l) => ['Contacted', 'Demo Booked', 'Demo Attended', 'Fee Discussion'].includes(l.stage))) {
    currentLifecycleStage = 'Counselling / Demo';
  } else if (linkedLeads.length > 0 && linkedLeads.every((l) => l.stage === 'Lost')) {
    currentLifecycleStage = 'Lost / Closed';
  }

  return {
    phoneKey,
    linkedLeads,
    linkedFeeAccounts,
    combinedTimeline,
    currentLifecycleStage,
    duplicateLeadCount: Math.max(0, linkedLeads.length - 1),
  };
}
