import { createHash, randomUUID } from 'node:crypto';
import type {
  FeeAccountRecord,
  Institute,
  LeadRecord,
  LeadStage,
  OperatorTask,
  PaymentMode,
  ReconciliationStatus,
  TaskStatus,
  TimelineInteraction,
} from './revenueLogic.ts';
import {
  canContactParent,
  computeFeeDue,
  feeImportKey,
  findDuplicateLeadGroups,
  normalizeIndianMobile,
  parseAndDedupeCsv,
} from './revenueLogic.ts';
import {
  asPaise,
  computeConcessionPatch,
  computePaymentPatch,
  feeReviewTask,
  firstCallTask,
  indiaDate,
  indiaHour,
  overdueDays,
  validateFee,
} from './pilotSafety.ts';
import type { PlatformOrTenantRole, TenantMembership } from './rbac.ts';
import type { NormalizedPaymentWebhookEvent } from './serverSecurity.ts';
import type { TenantPersistenceAdapter, TenantStoreSnapshot } from './tenantPersistence.ts';
import type { MessageTemplate } from './revenueLogic.ts';
import {
  defaultWorkflowRulesForInstitute,
  evaluateWorkflowRules,
  type WorkflowExecutionRecord,
  type WorkflowRuleDefinition,
} from './workflowEngine.ts';
import type { ConsentSnapshot } from './commsEngine.ts';
import {
  allocatePaidToInstallments,
  buildInstallmentSchedule,
  type FeeInstallmentPlanItem,
} from './installmentEngine.ts';
import {
  isSupportImpersonationGrantActive,
  requiresManagerStageApproval,
  type SupportImpersonationGrant,
} from '../integrations/contracts.ts';
import {
  computeIndianGrade,
  defaultModuleEntitlements,
  detectTimetableConflict,
  filterPublishedReportCardsForStudent,
  normalizeAdmissionNo,
  summarizeAttendanceForStudent,
  validateExamMarkInput,
  type AttendanceStatus,
  type DayOfWeek,
  type ErpAttendanceEntry,
  type ErpAttendanceSessionRecord,
  type ErpClassBatchRecord,
  type ErpClassMode,
  type ErpExamMarkRecord,
  type ErpExamTermRecord,
  type ErpHomeworkRecord,
  type ErpLibraryBookRecord,
  type ErpLibraryLoanRecord,
  type ErpStaffLeaveRecord,
  type ErpStudentRecord,
  type ErpStudentStatus,
  type ErpSubstitutionRecord,
  type ErpTimetableSlotRecord,
  type ErpTransportAllocationRecord,
  type ErpTransportRouteRecord,
  type InstituteModuleEntitlements,
} from './erpEngine.ts';
import {
  buildDoubleEntryTrialBalance,
  computePayrollItemAmounts,
  extractPeriodKey,
  inrToPaise,
  type AcademicEventType,
  type ErpAcademicEventRecord,
  type ErpAccountingPeriodLockRecord,
  type ErpExpenseRecord,
  type ErpPayrollItemRecord,
  type ErpPayrollProfileRecord,
  type ErpPayrollRunRecord,
  type ExpenseCategory,
  type ExpensePaymentMode,
  type TrialBalanceReport,
} from './accountingPayrollEngine.ts';

export interface BranchRecord {
  id: string;
  instituteId: string;
  name: string;
  city: string;
  workingHoursStartIst: number; // e.g. 8
  workingHoursEndIst: number; // e.g. 21
  createdAt: string;
}

export interface AcademicSessionRecord {
  id: string;
  instituteId: string;
  label: string; // e.g. "2026-27"
  startDate: string;
  endDate: string;
  active: boolean;
}

export interface ConsentRecord {
  id: string;
  instituteId: string;
  guardianPhone: string;
  guardianName: string;
  whatsappOptIn: boolean;
  smsOptIn: boolean;
  voiceOptIn: boolean;
  guardianVerifiedForMinor: boolean;
  optOutChannels: Array<'WhatsApp' | 'SMS' | 'Call'>;
  updatedAt: string;
  updatedBy: string;
}

export interface StaffInvitation {
  tokenHash: string;
  id: string;
  instituteId: string;
  email: string;
  role: PlatformOrTenantRole;
  branchIds: string[];
  linkedStudentIds?: string[];
  invitedBy: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt: string;
  expiresAt: string;
}

export interface ServerPaymentReceipt {
  id: string;
  instituteId: string;
  accountId: string;
  amount: number;
  mode: PaymentMode;
  reference: string;
  source: 'manual' | 'gateway_webhook';
  verified: boolean;
  createdAt: string;
  createdBy: string;
}

export interface AuditLogEntry {
  id: string;
  instituteId: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface WorkflowEvaluationItem {
  entityId: string;
  entityType: 'lead' | 'fee';
  studentName: string;
  action: string;
  channel: 'WhatsApp' | 'SMS' | 'Call';
  blocked: boolean;
  reasons: string[];
}

export interface ImpactSummary {
  instituteId: string;
  totalCollections: number;
  verifiedGatewayCollections: number;
  manualPendingCollections: number;
  admissionsInView: number;
  admittedCount: number;
  recoveredSlaBreachLeads: number;
  admittedRevenueEstimate: number;
  note: string;
}

export interface ImportJobRecord {
  id: string;
  instituteId: string;
  mode: 'leads' | 'fees';
  importedIds: string[];
  importedCount: number;
  duplicateCount: number;
  status: 'committed' | 'rolled_back';
  createdAt: string;
  createdBy: string;
  rolledBackAt?: string;
}

export interface ParentSupportRequest {
  id: string;
  instituteId: string;
  studentAccountId: string;
  type: 'callback' | 'payment_plan' | 'dispute' | 'assistance';
  message: string;
  status: 'open' | 'resolved';
  resolutionNote?: string;
  createdAt: string;
  createdBy: string;
}

export type RefundStatus = 'requested' | 'processed' | 'failed';

export interface RefundRecord {
  id: string;
  instituteId: string;
  accountId: string;
  amount: number;
  reason: string;
  reference: string;
  approvedBy: string;
  status?: RefundStatus;
  statusUpdatedAt?: string;
  statusUpdatedBy?: string;
  createdAt: string;
  createdBy: string;
}

export type TenantDataClassification = 'synthetic' | 'live_customer';

export interface MerchantPaymentConfig {
  instituteId: string;
  provider: 'razorpay' | 'cashfree';
  merchantId: string;
  settlementAccountLast4: string;
  accountHolderName: string;
  sandboxMode: boolean;
  directSettlementVerified: boolean;
  updatedAtIso: string;
  updatedBy: string;
}

export interface CommsChannelConfig {
  instituteId: string;
  whatsappWabaId: string;
  whatsappBspProvider: string;
  metaBusinessVerified: boolean;
  traiDltPrincipalEntityId: string;
  smsHeader: string;
  verifiedEmailDomain: string;
  emailFromAddress: string;
  updatedAtIso: string;
  updatedBy: string;
}

export type B2bInvoiceDraftRecord = import('./b2bBillingEngine.ts').B2bInvoiceDraft;
export type B2bCreditNoteRecord = import('./b2bBillingEngine.ts').B2bCreditNote;

export interface SupportTicketRecord {
  id: string;
  instituteId: string;
  category: 'onboarding' | 'billing' | 'reconciliation' | 'technical' | 'compliance';
  priority: 'Urgent' | 'High' | 'Normal';
  status: 'open' | 'in_review' | 'resolved';
  subject: string;
  description: string;
  resolutionNote?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantSubscriptionRecord {
  instituteId: string;
  planCode: 'PILOT_STARTER' | 'GROWTH_DESK' | 'ENTERPRISE_MULTI';
  billingCycle: 'monthly' | 'quarterly' | 'annual';
  retainerInr: number;
  status: 'pilot' | 'active' | 'cancelled';
  note: string;
  updatedAt: string;
}

export interface PublicDemoRequest {
  id: string;
  contactName: string;
  roleTitle: string;
  institutionName: string;
  city: string;
  segment: Institute['segment'];
  contactChannel: string;
  monthlyEnquiries: string;
  preferredDesk: Institute['deskMode'];
  notes: string;
  createdAt: string;
}

export type InstituteLifecycleStatus = 'active' | 'suspended' | 'offboarding';

export interface PlatformAdminSummary {
  totalInstitutes: number;
  activeMemberships: number;
  totalLeads: number;
  totalFeeAccounts: number;
  totalReceipts: number;
  openSupportTickets: number;
  demoRequestsCount: number;
  institutes: Array<{
    id: string;
    name: string;
    city: string;
    segment: Institute['segment'];
    accountStatus: InstituteLifecycleStatus;
    openTickets: number;
    subscriptionStatus: TenantSubscriptionRecord['status'];
  }>;
}

export interface PersistedInstallmentPlan {
  accountId: string;
  instituteId: string;
  count: number;
  startDate: string;
  intervalDays: number;
  updatedAt: string;
  updatedBy: string;
}

export interface PaymentIntentRecord {
  id: string;
  instituteId: string;
  accountId: string;
  amountPaise: number;
  currency: 'INR';
  status: 'initiated' | 'pending' | 'verified' | 'failed' | 'refunded' | 'reconciled';
  provider: 'razorpay' | 'unconfigured';
  receiptId?: string;
  providerPaymentId?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface CourseCatalogEntry {
  id: string;
  instituteId: string;
  name: string;
  batchCode: string;
  annualFeeInr: number;
  active: boolean;
  createdAt: string;
}

export interface TenantOnboardingChecklist {
  instituteId: string;
  version: number;
  items: Record<string, boolean>;
  updatedAt: string;
  updatedBy: string;
}

export interface PersistedStageApprovalRequest {
  id: string;
  instituteId: string;
  leadId: string;
  studentName: string;
  fromStage: LeadStage;
  toStage: LeadStage;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedByUserId: string;
  requestedAt: string;
  decidedByUserId?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface PersistedSupportImpersonationGrant extends SupportImpersonationGrant {
  createdAt: string;
  revokedByUserId?: string;
}

export interface SettlementReconciliationRecord {
  id: string;
  instituteId: string;
  utrNumber: string;
  settlementAmountPaise: number;
  matchedReceiptsPaise: number;
  paymentIds: string[];
  status: 'matched' | 'exception';
  exceptionReason?: string;
  reconciledAt: string;
  reconciledBy: string;
}

export class StageApprovalRequiredError extends Error {
  readonly statusCode = 409;
  readonly code = 'STAGE_APPROVAL_REQUIRED' as const;
  readonly fromStage: LeadStage;
  readonly toStage: LeadStage;

  constructor(fromStage: LeadStage, toStage: LeadStage) {
    super(`Moving lead stage from "${fromStage}" to "${toStage}" requires manager approval.`);
    this.name = 'StageApprovalRequiredError';
    this.fromStage = fromStage;
    this.toStage = toStage;
  }
}

/**
 * Thrown when adding a lead whose normalized guardian mobile already exists in the institute.
 * Mapped to HTTP 409 Conflict unless allowDuplicate + audited reason are provided.
 */
export class DuplicateLeadError extends Error {
  readonly statusCode = 409;
  readonly code = 'DUPLICATE_LEAD' as const;
  readonly existingLeadId: string;
  readonly existingLeadName: string;

  constructor(canonicalPhone: string, existingLeadId: string, existingLeadName: string) {
    super(`Lead with mobile +91 ${canonicalPhone} already exists in this institute (${existingLeadName}).`);
    this.name = 'DuplicateLeadError';
    this.existingLeadId = existingLeadId;
    this.existingLeadName = existingLeadName;
  }
}

export class DuplicateFeeAccountError extends Error {
  readonly statusCode = 409;
  readonly code = 'DUPLICATE_FEE_ACCOUNT' as const;
  readonly existingAccountId: string;
  readonly existingStudentName: string;

  constructor(canonicalPhone: string, existingAccountId: string, existingStudentName: string) {
    super(`Fee account for "${existingStudentName}" (+91 ${canonicalPhone}) already exists in this batch.`);
    this.name = 'DuplicateFeeAccountError';
    this.existingAccountId = existingAccountId;
    this.existingStudentName = existingStudentName;
  }
}

export class TenantDataStore {
  private institutes = new Map<string, Institute>();
  private memberships = new Map<string, TenantMembership>(); // key: `${instituteId}:${userId}`
  private invitations = new Map<string, StaffInvitation>(); // key: tokenHash
  private branches = new Map<string, BranchRecord>();
  private sessions = new Map<string, AcademicSessionRecord>();
  private leads = new Map<string, LeadRecord>();
  private feeAccounts = new Map<string, FeeAccountRecord>();
  private payments = new Map<string, ServerPaymentReceipt>();
  private webhookIdempotency = new Set<string>();
  private tasks = new Map<string, OperatorTask>();
  private interactions = new Map<string, TimelineInteraction>();
  private consents = new Map<string, ConsentRecord>(); // key: `${instituteId}:${normalizedPhone}`
  private outboundDailyCounts = new Map<string, number>(); // key: `${instituteId}:${phone}:${channel}:${indiaDate}`
  private auditLogs: AuditLogEntry[] = [];
  private importJobs = new Map<string, ImportJobRecord>();
  private parentRequests = new Map<string, ParentSupportRequest>();
  private refunds = new Map<string, RefundRecord>();
  private workflowRules = new Map<string, WorkflowRuleDefinition>();
  private workflowExecutions = new Map<string, WorkflowExecutionRecord>();
  private supportTickets = new Map<string, SupportTicketRecord>();
  private subscriptions = new Map<string, TenantSubscriptionRecord>();
  private publicDemoRequests: PublicDemoRequest[] = [];
  private installmentPlans = new Map<string, PersistedInstallmentPlan>();
  private paymentIntents = new Map<string, PaymentIntentRecord>();
  private courses = new Map<string, CourseCatalogEntry>();
  private instituteStatuses = new Map<string, InstituteLifecycleStatus>();
  private onboardingChecklists = new Map<string, TenantOnboardingChecklist>();
  private stageApprovalRequests = new Map<string, PersistedStageApprovalRequest>();
  private supportGrants = new Map<string, PersistedSupportImpersonationGrant>();
  private settlementReconciliations = new Map<string, SettlementReconciliationRecord>();
  private launchGates = new Map<string, import('./launchGateRegistry.ts').LaunchBlockerRecord>();
  private launchGateAuditTrail: Array<import('./launchGateRegistry.ts').LaunchGateAuditEntry> = [];
  private dataClassifications = new Map<string, TenantDataClassification>();
  private merchantPaymentConfigs = new Map<string, MerchantPaymentConfig>();
  private commsChannelConfigs = new Map<string, CommsChannelConfig>();
  private b2bInvoiceDrafts = new Map<string, B2bInvoiceDraftRecord>();
  private b2bCreditNotes = new Map<string, B2bCreditNoteRecord>();
  private moduleEntitlements = new Map<string, InstituteModuleEntitlements>();
  private classesBatches = new Map<string, ErpClassBatchRecord>();
  private erpStudents = new Map<string, ErpStudentRecord>();
  private attendanceSessions = new Map<string, ErpAttendanceSessionRecord>();
  private timetableSlots = new Map<string, ErpTimetableSlotRecord>();
  private substitutions = new Map<string, ErpSubstitutionRecord>();
  private homeworkAssignments = new Map<string, ErpHomeworkRecord>();
  private examTerms = new Map<string, ErpExamTermRecord>();
  private examMarks = new Map<string, ErpExamMarkRecord>();
  private staffLeaves = new Map<string, ErpStaffLeaveRecord>();
  private libraryBooks = new Map<string, ErpLibraryBookRecord>();
  private libraryLoans = new Map<string, ErpLibraryLoanRecord>();
  private transportRoutes = new Map<string, ErpTransportRouteRecord>();
  private transportAllocations = new Map<string, ErpTransportAllocationRecord>();
  private academicEvents = new Map<string, ErpAcademicEventRecord>();
  private expenses = new Map<string, ErpExpenseRecord>();
  private accountingPeriodLocks = new Map<string, ErpAccountingPeriodLockRecord>();
  private payrollProfiles = new Map<string, ErpPayrollProfileRecord>();
  private payrollRuns = new Map<string, ErpPayrollRunRecord>();
  private readonly persistence?: TenantPersistenceAdapter;

  constructor(persistence?: TenantPersistenceAdapter) {
    this.persistence = persistence;
    const loaded = persistence?.load();
    if (loaded) {
      for (const inst of loaded.institutes) this.institutes.set(inst.id, inst);
      for (const [k, v] of loaded.memberships) this.memberships.set(k, v);
      for (const [k, v] of loaded.invitations) this.invitations.set(k, v);
      for (const b of loaded.branches) this.branches.set(b.id, b);
      for (const s of loaded.sessions) this.sessions.set(s.id, s);
      for (const l of loaded.leads) this.leads.set(l.id, l);
      for (const f of loaded.feeAccounts) this.feeAccounts.set(f.id, f);
      for (const p of loaded.payments) this.payments.set(p.id, p);
      for (const w of loaded.webhookIdempotency) this.webhookIdempotency.add(w);
      for (const t of loaded.tasks) this.tasks.set(t.id, t);
      for (const i of loaded.interactions) this.interactions.set(i.id, i);
      for (const [k, c] of loaded.consents) this.consents.set(k, c);
      for (const [k, n] of loaded.outboundDailyCounts) this.outboundDailyCounts.set(k, n);
      this.auditLogs = [...loaded.auditLogs];
      for (const j of loaded.importJobs ?? []) this.importJobs.set(j.id, j);
      for (const r of loaded.parentRequests ?? []) this.parentRequests.set(r.id, r);
      for (const rf of loaded.refunds ?? []) this.refunds.set(rf.id, rf);
      for (const wf of loaded.workflowRules ?? []) this.workflowRules.set(wf.id, wf);
      for (const we of loaded.workflowExecutions ?? []) this.workflowExecutions.set(we.idempotencyKey, we);
      for (const st of loaded.supportTickets ?? []) this.supportTickets.set(st.id, st);
      for (const [k, sub] of loaded.subscriptions ?? []) this.subscriptions.set(k, sub);
      this.publicDemoRequests = [...(loaded.publicDemoRequests ?? [])];
      for (const [k, plan] of loaded.installmentPlans ?? []) this.installmentPlans.set(k, plan);
      for (const pi of loaded.paymentIntents ?? []) this.paymentIntents.set(pi.id, pi);
      for (const c of loaded.courses ?? []) this.courses.set(c.id, c);
      for (const [k, st] of loaded.instituteStatuses ?? []) this.instituteStatuses.set(k, st);
      for (const [k, ob] of loaded.onboardingChecklists ?? []) this.onboardingChecklists.set(k, ob);
      for (const req of loaded.stageApprovalRequests ?? []) this.stageApprovalRequests.set(req.id, req);
      for (const grant of loaded.supportGrants ?? []) this.supportGrants.set(grant.grantId, grant);
      for (const settle of loaded.settlementReconciliations ?? []) this.settlementReconciliations.set(settle.id, settle);
      for (const lg of loaded.launchGates ?? []) this.launchGates.set(lg.blockerId, lg);
      this.launchGateAuditTrail = [...(loaded.launchGateAuditTrail ?? [])];
      for (const [k, dc] of loaded.dataClassifications ?? []) this.dataClassifications.set(k, dc);
      for (const [k, mpc] of loaded.merchantPaymentConfigs ?? []) this.merchantPaymentConfigs.set(k, mpc);
      for (const [k, ccc] of loaded.commsChannelConfigs ?? []) this.commsChannelConfigs.set(k, ccc);
      for (const inv of loaded.b2bInvoiceDrafts ?? []) this.b2bInvoiceDrafts.set(inv.id, inv);
      for (const cn of loaded.b2bCreditNotes ?? []) this.b2bCreditNotes.set(cn.id, cn);
      for (const [k, me] of loaded.moduleEntitlements ?? []) this.moduleEntitlements.set(k, me);
      for (const cb of loaded.classesBatches ?? []) this.classesBatches.set(cb.id, cb);
      for (const stu of loaded.erpStudents ?? []) this.erpStudents.set(stu.id, stu);
      for (const att of loaded.attendanceSessions ?? []) this.attendanceSessions.set(att.id, att);
      for (const tt of loaded.timetableSlots ?? []) this.timetableSlots.set(tt.id, tt);
      for (const sub of loaded.substitutions ?? []) this.substitutions.set(sub.id, sub);
      for (const hw of loaded.homeworkAssignments ?? []) this.homeworkAssignments.set(hw.id, hw);
      for (const et of loaded.examTerms ?? []) this.examTerms.set(et.id, et);
      for (const em of loaded.examMarks ?? []) this.examMarks.set(em.id, em);
      for (const sl of loaded.staffLeaves ?? []) this.staffLeaves.set(sl.id, sl);
      for (const lb of loaded.libraryBooks ?? []) this.libraryBooks.set(lb.id, lb);
      for (const ll of loaded.libraryLoans ?? []) this.libraryLoans.set(ll.id, ll);
      for (const tr of loaded.transportRoutes ?? []) this.transportRoutes.set(tr.id, tr);
      for (const ta of loaded.transportAllocations ?? []) this.transportAllocations.set(ta.id, ta);
      for (const ev of loaded.academicEvents ?? []) this.academicEvents.set(ev.id, ev);
      for (const exp of loaded.expenses ?? []) this.expenses.set(exp.id, exp);
      for (const lk of loaded.accountingPeriodLocks ?? []) this.accountingPeriodLocks.set(lk.id, lk);
      for (const pp of loaded.payrollProfiles ?? []) this.payrollProfiles.set(pp.id, pp);
      for (const pr of loaded.payrollRuns ?? []) this.payrollRuns.set(pr.id, pr);
    }
  }

  exportSnapshot(): TenantStoreSnapshot {
    return {
      launchGates: Array.from(this.launchGates.values()),
      launchGateAuditTrail: [...this.launchGateAuditTrail],
      dataClassifications: Array.from(this.dataClassifications.entries()),
      merchantPaymentConfigs: Array.from(this.merchantPaymentConfigs.entries()),
      commsChannelConfigs: Array.from(this.commsChannelConfigs.entries()),
      b2bInvoiceDrafts: Array.from(this.b2bInvoiceDrafts.values()),
      b2bCreditNotes: Array.from(this.b2bCreditNotes.values()),
      moduleEntitlements: Array.from(this.moduleEntitlements.entries()),
      classesBatches: Array.from(this.classesBatches.values()),
      erpStudents: Array.from(this.erpStudents.values()),
      attendanceSessions: Array.from(this.attendanceSessions.values()),
      timetableSlots: Array.from(this.timetableSlots.values()),
      substitutions: Array.from(this.substitutions.values()),
      homeworkAssignments: Array.from(this.homeworkAssignments.values()),
      examTerms: Array.from(this.examTerms.values()),
      examMarks: Array.from(this.examMarks.values()),
      staffLeaves: Array.from(this.staffLeaves.values()),
      libraryBooks: Array.from(this.libraryBooks.values()),
      libraryLoans: Array.from(this.libraryLoans.values()),
      transportRoutes: Array.from(this.transportRoutes.values()),
      transportAllocations: Array.from(this.transportAllocations.values()),
      academicEvents: Array.from(this.academicEvents.values()),
      expenses: Array.from(this.expenses.values()),
      accountingPeriodLocks: Array.from(this.accountingPeriodLocks.values()),
      payrollProfiles: Array.from(this.payrollProfiles.values()),
      payrollRuns: Array.from(this.payrollRuns.values()),
      version: 1,
      savedAt: new Date().toISOString(),
      institutes: Array.from(this.institutes.values()),
      memberships: Array.from(this.memberships.entries()),
      invitations: Array.from(this.invitations.entries()),
      branches: Array.from(this.branches.values()),
      sessions: Array.from(this.sessions.values()),
      leads: Array.from(this.leads.values()),
      feeAccounts: Array.from(this.feeAccounts.values()),
      payments: Array.from(this.payments.values()),
      webhookIdempotency: Array.from(this.webhookIdempotency.values()),
      tasks: Array.from(this.tasks.values()),
      interactions: Array.from(this.interactions.values()),
      consents: Array.from(this.consents.entries()),
      outboundDailyCounts: Array.from(this.outboundDailyCounts.entries()),
      auditLogs: this.auditLogs,
      importJobs: Array.from(this.importJobs.values()),
      parentRequests: Array.from(this.parentRequests.values()),
      refunds: Array.from(this.refunds.values()),
      workflowRules: Array.from(this.workflowRules.values()),
      workflowExecutions: Array.from(this.workflowExecutions.values()),
      supportTickets: Array.from(this.supportTickets.values()),
      subscriptions: Array.from(this.subscriptions.entries()),
      publicDemoRequests: this.publicDemoRequests,
      installmentPlans: Array.from(this.installmentPlans.entries()),
      paymentIntents: Array.from(this.paymentIntents.values()),
      courses: Array.from(this.courses.values()),
      instituteStatuses: Array.from(this.instituteStatuses.entries()),
      onboardingChecklists: Array.from(this.onboardingChecklists.entries()),
      stageApprovalRequests: Array.from(this.stageApprovalRequests.values()),
      supportGrants: Array.from(this.supportGrants.values()),
      settlementReconciliations: Array.from(this.settlementReconciliations.values()),
    };
  }

  private flush() {
    if (!this.persistence) return;
    this.persistence.save(this.exportSnapshot());
  }

  createVerifiedBackup(actorUserId: string, label = 'admin') {
    if (!this.persistence?.createBackupSnapshot) {
      throw new Error('Configured storage adapter does not support file-based backup snapshots.');
    }
    const meta = this.persistence.createBackupSnapshot(label, this.exportSnapshot());
    this.logAudit({
      instituteId: 'PLATFORM',
      actorUserId,
      actorRole: 'EduYield Super Administrator',
      action: 'platform.backup_created',
      targetType: 'snapshot',
      targetId: meta.name,
      summary: `Created verified SHA-256 snapshot backup (${meta.sizeBytes} bytes).`,
    });
    this.flush();
    return {
      name: meta.name,
      sizeBytes: meta.sizeBytes,
      sha256: meta.sha256,
      savedAt: meta.savedAt,
      encrypted: Boolean(process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY?.trim()),
    };
  }

  listVerifiedBackups() {
    if (!this.persistence?.listBackupSnapshots) return [];
    return this.persistence.listBackupSnapshots().map((b) => ({
      name: b.name,
      sizeBytes: b.sizeBytes,
      savedAt: b.savedAt,
    }));
  }

  createInstitute(params: {
    ownerUserId: string;
    ownerEmail: string;
    ownerName: string;
    name: string;
    city: string;
    segment: Institute['segment'];
    deskMode?: Institute['deskMode'];
  }): { institute: Institute; membership: TenantMembership; branch: BranchRecord; session: AcademicSessionRecord } {
    const cleanName = params.name.trim().slice(0, 140);
    const cleanCity = params.city.trim().slice(0, 80);
    if (cleanName.length < 2 || cleanCity.length < 2) {
      throw new Error('Institute name and city must be at least 2 characters.');
    }

    const now = new Date().toISOString();
    const id = `inst-${randomUUID()}`;
    const institute: Institute = {
      id,
      name: cleanName,
      city: cleanCity,
      segment: params.segment,
      deskMode: params.deskMode ?? 'both',
      monthlyAdSpend: 0,
      avgAdmissionValue: 0,
      activeStudents: 0,
      retainerFee: 0,
      performanceRate: 0,
    };
    this.institutes.set(id, institute);

    const membership: TenantMembership = {
      id: `mem-${randomUUID()}`,
      instituteId: id,
      userId: params.ownerUserId,
      email: params.ownerEmail.toLowerCase(),
      displayName: params.ownerName.slice(0, 120) || 'Owner',
      role: 'Institution Owner',
      branchIds: [],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.memberships.set(`${id}:${params.ownerUserId}`, membership);

    const branch: BranchRecord = {
      id: `br-${randomUUID()}`,
      instituteId: id,
      name: `${cleanCity} Main Campus`,
      city: cleanCity,
      workingHoursStartIst: 8,
      workingHoursEndIst: 21,
      createdAt: now,
    };
    this.branches.set(branch.id, branch);

    const session: AcademicSessionRecord = {
      id: `sess-${randomUUID()}`,
      instituteId: id,
      label: '2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      active: true,
    };
    this.sessions.set(session.id, session);

    this.logAudit({
      instituteId: id,
      actorUserId: params.ownerUserId,
      actorRole: 'Institution Owner',
      action: 'institute.created',
      targetType: 'institute',
      targetId: id,
      summary: `Created institute ${cleanName} (${cleanCity}).`,
    });
    this.flush();

    return { institute, membership, branch, session };
  }

  getInstitute(instituteId: string): Institute | undefined {
    return this.institutes.get(instituteId);
  }

  listInstitutesForUser(userId: string): Array<{ institute: Institute; membership: TenantMembership }> {
    const out: Array<{ institute: Institute; membership: TenantMembership }> = [];
    for (const mem of this.memberships.values()) {
      if (mem.userId === userId && mem.status === 'active') {
        const inst = this.institutes.get(mem.instituteId);
        if (inst) out.push({ institute: inst, membership: mem });
      }
    }
    return out;
  }

  getMembership(instituteId: string, userId: string): TenantMembership | undefined {
    return this.memberships.get(`${instituteId}:${userId}`);
  }

  listMemberships(instituteId: string): TenantMembership[] {
    return Array.from(this.memberships.values()).filter((m) => m.instituteId === instituteId);
  }

  createInvitation(params: {
    instituteId: string;
    email: string;
    role: PlatformOrTenantRole;
    branchIds?: string[];
    linkedStudentIds?: string[];
    invitedBy: string;
    actorRole: string;
  }): { invitation: StaffInvitation; rawToken: string } {
    const cleanEmail = params.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Valid staff email is required.');
    }
    if (params.role === 'EduYield Super Administrator') {
      throw new Error('Super Administrator cannot be invited through tenant endpoints.');
    }

    const rawToken = randomUUID();
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const now = Date.now();
    const invitation: StaffInvitation = {
      id: `inv-${randomUUID()}`,
      tokenHash,
      instituteId: params.instituteId,
      email: cleanEmail,
      role: params.role,
      branchIds: params.branchIds ?? [],
      linkedStudentIds: params.linkedStudentIds,
      invitedBy: params.invitedBy,
      status: 'pending',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 7 * 86400_000).toISOString(),
    };
    this.invitations.set(tokenHash, invitation);

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.invitedBy,
      actorRole: params.actorRole,
      action: 'staff.invited',
      targetType: 'invitation',
      targetId: invitation.id,
      summary: `Invited ${cleanEmail} as ${params.role}.`,
    });
    this.flush();

    return { invitation, rawToken };
  }

  acceptInvitation(params: {
    rawToken: string;
    userId: string;
    userEmail: string;
    displayName: string;
  }): TenantMembership {
    const tokenHash = createHash('sha256').update(params.rawToken.trim()).digest('hex');
    const inv = this.invitations.get(tokenHash);
    if (!inv || inv.status !== 'pending') {
      throw new Error('Invitation is invalid or no longer active.');
    }
    if (Date.parse(inv.expiresAt) <= Date.now()) {
      throw new Error('Invitation has expired.');
    }
    if (inv.email !== params.userEmail.trim().toLowerCase()) {
      throw new Error('Signed-in email does not match the invited email.');
    }

    const now = new Date().toISOString();
    const membership: TenantMembership = {
      id: `mem-${randomUUID()}`,
      instituteId: inv.instituteId,
      userId: params.userId,
      email: inv.email,
      displayName: params.displayName.slice(0, 120) || inv.email,
      role: inv.role,
      branchIds: inv.branchIds,
      linkedStudentIds: inv.linkedStudentIds,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    inv.status = 'accepted';
    this.memberships.set(`${inv.instituteId}:${params.userId}`, membership);

    this.logAudit({
      instituteId: inv.instituteId,
      actorUserId: params.userId,
      actorRole: inv.role,
      action: 'staff.accepted_invite',
      targetType: 'membership',
      targetId: membership.id,
      summary: `Accepted role ${inv.role}.`,
    });
    this.flush();
    return membership;
  }

  revokeMembership(params: {
    instituteId: string;
    targetUserId: string;
    actorUserId: string;
    actorRole: string;
  }): TenantMembership {
    const key = `${params.instituteId}:${params.targetUserId}`;
    const existing = this.memberships.get(key);
    if (!existing) throw new Error('Membership not found.');
    if (existing.role === 'Institution Owner' && existing.userId === params.actorUserId) {
      throw new Error('Owner cannot self-revoke own ownership.');
    }
    existing.status = 'revoked';
    existing.updatedAt = new Date().toISOString();
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'staff.revoked',
      targetType: 'membership',
      targetId: existing.id,
      summary: `Revoked access for ${existing.email} (${existing.role}).`,
    });
    this.flush();
    return existing;
  }

  updateMembership(params: {
    instituteId: string;
    targetUserId: string;
    role: PlatformOrTenantRole;
    branchIds?: string[];
    actorUserId: string;
    actorRole: string;
  }): TenantMembership {
    const key = `${params.instituteId}:${params.targetUserId}`;
    const existing = this.memberships.get(key);
    if (!existing) throw new Error('Membership not found.');
    if (existing.status === 'revoked') {
      throw new Error('Revoked membership cannot be updated; issue a fresh invite instead.');
    }
    if (params.role === 'EduYield Super Administrator') {
      throw new Error('Cannot assign Super Administrator role at tenant level.');
    }
    if (
      (existing.role === 'Institution Owner' || params.role === 'Institution Owner') &&
      params.actorRole !== 'Institution Owner'
    ) {
      throw new Error('Only an Institution Owner can modify ownership roles.');
    }
    if (existing.userId === params.actorUserId && existing.role === 'Institution Owner' && params.role !== 'Institution Owner') {
      throw new Error('Owner cannot demote self.');
    }
    const updated: TenantMembership = {
      ...existing,
      role: params.role,
      branchIds: Array.isArray(params.branchIds) ? params.branchIds.slice(0, 50) : existing.branchIds,
      updatedAt: new Date().toISOString(),
    };
    this.memberships.set(key, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'staff.membership_updated',
      targetType: 'membership',
      targetId: updated.id,
      summary: `Updated ${updated.email} role -> ${updated.role} (${updated.branchIds.length} branch scope(s)).`,
    });
    this.flush();
    return updated;
  }

  addBranch(params: {
    instituteId: string;
    name: string;
    city: string;
    actorUserId: string;
    actorRole: string;
  }): BranchRecord {
    const name = params.name.trim().slice(0, 100);
    const city = params.city.trim().slice(0, 80);
    if (name.length < 2 || city.length < 2) throw new Error('Valid branch name and city required.');
    const branch: BranchRecord = {
      id: `br-${randomUUID()}`,
      instituteId: params.instituteId,
      name,
      city,
      workingHoursStartIst: 8,
      workingHoursEndIst: 21,
      createdAt: new Date().toISOString(),
    };
    this.branches.set(branch.id, branch);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'branch.created',
      targetType: 'branch',
      targetId: branch.id,
      summary: `Added branch ${name} (${city}).`,
    });
    this.flush();
    return branch;
  }

  listBranches(instituteId: string): BranchRecord[] {
    return Array.from(this.branches.values()).filter((b) => b.instituteId === instituteId);
  }

  listSessions(instituteId: string): AcademicSessionRecord[] {
    return Array.from(this.sessions.values()).filter((s) => s.instituteId === instituteId);
  }

  addAcademicSession(params: {
    instituteId: string;
    label: string;
    startDate: string;
    endDate: string;
    setActive?: boolean;
    actorUserId: string;
    actorRole: string;
  }): AcademicSessionRecord {
    const cleanLabel = params.label.trim().slice(0, 40);
    if (cleanLabel.length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(params.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(params.endDate)) {
      throw new Error('Academic session requires label and YYYY-MM-DD start/end dates.');
    }
    if (params.startDate >= params.endDate) {
      throw new Error('Session end date must be after start date.');
    }
    const existing = this.listSessions(params.instituteId);
    if (existing.some((s) => s.label.toLowerCase() === cleanLabel.toLowerCase())) {
      throw new Error(`Academic session "${cleanLabel}" already exists.`);
    }
    const makeActive = params.setActive !== false;
    if (makeActive) {
      for (const s of existing) {
        if (s.active) this.sessions.set(s.id, { ...s, active: false });
      }
    }
    const session: AcademicSessionRecord = {
      id: `sess-${randomUUID()}`,
      instituteId: params.instituteId,
      label: cleanLabel,
      startDate: params.startDate,
      endDate: params.endDate,
      active: makeActive,
    };
    this.sessions.set(session.id, session);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'session.created',
      targetType: 'session',
      targetId: session.id,
      summary: `Created academic session ${session.label} (${session.startDate} to ${session.endDate}, active=${session.active}).`,
    });
    this.flush();
    return session;
  }

  activateAcademicSession(params: {
    instituteId: string;
    sessionId: string;
    actorUserId: string;
    actorRole: string;
  }): AcademicSessionRecord {
    const target = this.sessions.get(params.sessionId);
    if (!target || target.instituteId !== params.instituteId) {
      throw new Error('Academic session not found in tenant.');
    }
    for (const s of this.listSessions(params.instituteId)) {
      this.sessions.set(s.id, { ...s, active: s.id === target.id });
    }
    const updated = this.sessions.get(target.id)!;
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'session.activated',
      targetType: 'session',
      targetId: updated.id,
      summary: `Switched active academic session to ${updated.label}.`,
    });
    this.flush();
    return updated;
  }

  getInstituteStatus(instituteId: string): InstituteLifecycleStatus {
    return this.instituteStatuses.get(instituteId) ?? 'active';
  }

  setInstituteStatus(params: {
    instituteId: string;
    status: InstituteLifecycleStatus;
    reason: string;
    actorUserId: string;
  }): { instituteId: string; status: InstituteLifecycleStatus } {
    if (!this.institutes.has(params.instituteId)) {
      throw new Error('Institute not found.');
    }
    const cleanReason = params.reason.trim().slice(0, 240);
    if (!cleanReason) throw new Error('Reason is required when changing institute lifecycle status.');
    this.instituteStatuses.set(params.instituteId, params.status);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: 'EduYield Super Administrator',
      action: 'platform.institute_status_updated',
      targetType: 'institute',
      targetId: params.instituteId,
      summary: `Set institute lifecycle status -> ${params.status} (${cleanReason}).`,
    });
    this.flush();
    return { instituteId: params.instituteId, status: params.status };
  }

  /**
   * Creates a lead after validating and canonicalizing the guardian mobile phone.
   * Duplicate checks are intentionally scoped to the entire institute (not a single
   * branch) so cross-branch duplicates still require an explicit audited override,
   * while duplicates in separate institutions never block lead creation.
   */
  addLead(
    lead: Omit<LeadRecord, 'id' | 'createdAt'>,
    actorUserId: string,
    actorRole: string,
    options?: { allowDuplicate?: boolean; duplicateReason?: string },
  ): LeadRecord {
    if (!lead.studentName.trim() || !lead.guardianName.trim()) {
      throw new Error('Student and guardian names required.');
    }
    const canonicalPhone = normalizeIndianMobile(lead.phone);
    if (!canonicalPhone) {
      throw new Error('Valid 10-digit Indian mobile number (starting with 6-9) is required.');
    }

    const instituteLeads = this.listLeads(lead.instituteId);
    const existing = instituteLeads.find((l) => normalizeIndianMobile(l.phone) === canonicalPhone);
    if (existing) {
      if (!options?.allowDuplicate) {
        throw new DuplicateLeadError(canonicalPhone, existing.id, existing.studentName);
      }
      const overrideReason = (options.duplicateReason || '').trim().slice(0, 240);
      if (overrideReason.length < 3) {
        throw new Error('Override reason (at least 3 characters) is required to create a duplicate lead.');
      }
    }

    const nowIso = new Date().toISOString();
    const record: LeadRecord = {
      ...lead,
      phone: `+91 ${canonicalPhone}`,
      id: `lead-${randomUUID()}`,
      createdAt: nowIso,
    };
    this.leads.set(record.id, record);
    const task = firstCallTask(record);
    this.tasks.set(task.id, task);
    const intId = `int-${randomUUID()}`;
    this.interactions.set(intId, {
      id: intId,
      instituteId: record.instituteId,
      entityId: record.id,
      entityType: 'lead',
      channel: 'Audit',
      actor: actorRole,
      outcome: existing ? 'Duplicate override approved' : 'Lead created',
      summary: existing
        ? `Manual duplicate override (existing lead: ${existing.id}) — ${(options?.duplicateReason || '').trim().slice(0, 200)}`
        : 'Manual 5-minute follow-up task created. No automated message sent.',
      timestamp: nowIso,
    });
    this.logAudit({
      instituteId: record.instituteId,
      actorUserId,
      actorRole,
      action: existing ? 'lead.duplicate_override' : 'lead.created',
      targetType: 'lead',
      targetId: record.id,
      summary: existing
        ? `Created lead with duplicate override for ${canonicalPhone} (existing: ${existing.id}; reason: ${(options?.duplicateReason || '').trim().slice(0, 120)}).`
        : `Lead created for ${record.courseInterest}.`,
    });
    this.flush();
    return record;
  }

  /**
   * Read-only report of leads sharing the same canonical Indian mobile number within an institute.
   * Never merges or deletes records automatically.
   */
  listDuplicateLeadsReport(
    instituteId: string,
    branchIds?: string[],
  ): Array<{ phoneKey: string; count: number; leads: LeadRecord[] }> {
    const groups = findDuplicateLeadGroups(this.listLeads(instituteId));
    if (!branchIds || branchIds.length === 0) return groups;
    return groups.filter((group) =>
      group.leads.some((lead) => Boolean(lead.branchId && branchIds.includes(lead.branchId))),
    );
  }

  listLeads(instituteId: string, branchIds?: string[]): LeadRecord[] {
    return Array.from(this.leads.values()).filter((l) => {
      if (l.instituteId !== instituteId) return false;
      if (branchIds && branchIds.length > 0 && (!l.branchId || !branchIds.includes(l.branchId))) {
        return false;
      }
      return true;
    });
  }

  addFeeAccount(
    acc: Omit<FeeAccountRecord, 'id'>,
    actorUserId: string,
    actorRole: string,
    options?: { allowDuplicate?: boolean; duplicateReason?: string },
  ): FeeAccountRecord {
    const canonicalPhone = normalizeIndianMobile(acc.phone);
    if (!canonicalPhone) {
      throw new Error('Valid 10-digit Indian guardian mobile required for fee account.');
    }
    if (asPaise(acc.paidAmount) + asPaise(acc.concessionAmount) > asPaise(acc.totalFee)) {
      throw new Error('Paid plus concession cannot exceed total fee.');
    }
    const cleanStudent = acc.studentName.trim().toLowerCase();
    const cleanBatch = acc.classBatch.trim().toLowerCase();
    const existing = this.listFeeAccounts(acc.instituteId).find(
      (f) =>
        normalizeIndianMobile(f.phone) === canonicalPhone &&
        f.studentName.trim().toLowerCase() === cleanStudent &&
        f.classBatch.trim().toLowerCase() === cleanBatch,
    );
    if (existing) {
      if (!options?.allowDuplicate) {
        throw new DuplicateFeeAccountError(canonicalPhone, existing.id, existing.studentName);
      }
      if (!options.duplicateReason || options.duplicateReason.trim().length < 3) {
        throw new Error('Override reason (at least 3 characters) required for duplicate fee account.');
      }
    }
    const record: FeeAccountRecord = {
      ...acc,
      phone: `+91 ${canonicalPhone}`,
      id: `fee-${randomUUID()}`,
    };
    this.feeAccounts.set(record.id, record);
    this.logAudit({
      instituteId: record.instituteId,
      actorUserId,
      actorRole,
      action: existing ? 'fee_account.duplicate_override' : 'fee_account.created',
      targetType: 'feeAccount',
      targetId: record.id,
      summary: existing
        ? `Fee account opened with duplicate override (${existing.id}; reason: ${(options?.duplicateReason || '').trim().slice(0, 120)}).`
        : `Fee account opened for ${record.classBatch}.`,
    });
    this.flush();
    return record;
  }

  listFeeAccounts(instituteId: string, studentIds?: string[], branchIds?: string[]): FeeAccountRecord[] {
    return Array.from(this.feeAccounts.values()).filter((f) => {
      if (f.instituteId !== instituteId) return false;
      if (studentIds && !studentIds.includes(f.id)) return false;
      if (branchIds && branchIds.length > 0 && (!f.branchId || !branchIds.includes(f.branchId))) {
        return false;
      }
      return true;
    });
  }

  recordPayment(params: {
    instituteId: string;
    accountId: string;
    amount: number;
    mode: PaymentMode;
    reference: string;
    source: 'manual' | 'gateway_webhook';
    actorUserId: string;
    actorRole: string;
  }): { account: FeeAccountRecord; receipt: ServerPaymentReceipt } {
    const account = this.feeAccounts.get(params.accountId);
    if (!account || account.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const normalizedRef = params.reference.trim().toUpperCase();
    if (!normalizedRef || normalizedRef.length > 100) {
      throw new Error('Valid payment reference is required.');
    }
    const receiptId = createHash('sha256')
      .update(`${params.instituteId}|${normalizedRef}`)
      .digest('hex');

    if (this.payments.has(receiptId)) {
      throw new Error('Duplicate payment reference.');
    }

    const patch = computePaymentPatch(account, params.amount, params.mode);
    const updated: FeeAccountRecord = {
      ...account,
      ...patch,
      reconciliationStatus: params.source === 'gateway_webhook' ? 'Matched' : 'Pending',
    };
    this.feeAccounts.set(account.id, updated);

    const receipt: ServerPaymentReceipt = {
      id: receiptId,
      instituteId: params.instituteId,
      accountId: account.id,
      amount: params.amount,
      mode: params.mode,
      reference: normalizedRef,
      source: params.source,
      verified: params.source === 'gateway_webhook',
      createdAt: new Date().toISOString(),
      createdBy: params.actorUserId,
    };
    this.payments.set(receiptId, receipt);

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.source === 'gateway_webhook' ? 'payment.webhook_reconciled' : 'payment.manual_recorded',
      targetType: 'feeAccount',
      targetId: account.id,
      summary: `Payment ${params.amount} INR (${params.mode}) ref ${normalizedRef}.`,
    });
    this.flush();

    return { account: updated, receipt };
  }

  applyWebhookPayment(params: {
    event: NormalizedPaymentWebhookEvent;
    instituteId: string;
    accountId: string;
    intentId?: string;
  }): { duplicate: boolean; receipt?: ServerPaymentReceipt; account?: FeeAccountRecord; intent?: PaymentIntentRecord } {
    if (this.webhookIdempotency.has(params.event.idempotencyKey)) {
      return { duplicate: true };
    }
    const existingIntent = params.intentId ? this.paymentIntents.get(params.intentId) : undefined;
    const nowIso = new Date().toISOString();

    if (params.event.status !== 'captured') {
      let updatedIntent: PaymentIntentRecord | undefined;
      if (existingIntent && existingIntent.instituteId === params.instituteId) {
        updatedIntent = {
          ...existingIntent,
          status:
            params.event.status === 'failed'
              ? 'failed'
              : params.event.status === 'refunded'
                ? 'refunded'
                : 'pending',
          providerPaymentId: params.event.paymentId,
          failureReason: params.event.status === 'failed' ? 'Gateway reported payment failure.' : undefined,
          updatedAt: nowIso,
        };
        this.paymentIntents.set(existingIntent.id, updatedIntent);
      }
      this.webhookIdempotency.add(params.event.idempotencyKey);
      this.flush();
      return { duplicate: false, intent: updatedIntent };
    }

    const ledgerKey = createHash('sha256')
      .update(`${params.instituteId}|${params.event.paymentId.trim().toUpperCase()}`)
      .digest('hex');
    if (this.payments.has(ledgerKey)) {
      this.webhookIdempotency.add(params.event.idempotencyKey);
      this.flush();
      return { duplicate: true, receipt: this.payments.get(ledgerKey) };
    }

    const result = this.recordPayment({
      instituteId: params.instituteId,
      accountId: params.accountId,
      amount: params.event.amountPaise / 100,
      mode: 'Razorpay Link',
      reference: params.event.paymentId,
      source: 'gateway_webhook',
      actorUserId: 'system:razorpay_webhook',
      actorRole: 'System',
    });

    let updatedIntent: PaymentIntentRecord | undefined;
    if (existingIntent && existingIntent.instituteId === params.instituteId) {
      updatedIntent = {
        ...existingIntent,
        status: 'reconciled',
        receiptId: result.receipt.id,
        providerPaymentId: params.event.paymentId,
        updatedAt: nowIso,
      };
      this.paymentIntents.set(existingIntent.id, updatedIntent);
    }

    this.webhookIdempotency.add(params.event.idempotencyKey);
    this.flush();
    return { duplicate: false, ...result, intent: updatedIntent };
  }

  approveConcession(params: {
    instituteId: string;
    accountId: string;
    concessionAmount: number;
    reason: string;
    approver: string;
    actorUserId: string;
    actorRole: string;
  }): FeeAccountRecord {
    const account = this.feeAccounts.get(params.accountId);
    if (!account || account.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const patch = computeConcessionPatch(account, params.concessionAmount, params.reason, params.approver);
    const updated: FeeAccountRecord = { ...account, ...patch };
    this.feeAccounts.set(account.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.concession_updated',
      targetType: 'feeAccount',
      targetId: account.id,
      summary: `Concession ₹${patch.concessionAmount} approved by ${params.approver}.`,
    });
    this.flush();
    return updated;
  }

  upsertConsent(params: {
    instituteId: string;
    guardianPhone: string;
    guardianName: string;
    whatsappOptIn: boolean;
    smsOptIn: boolean;
    voiceOptIn: boolean;
    guardianVerifiedForMinor: boolean;
    optOutChannels?: Array<'WhatsApp' | 'SMS' | 'Call'>;
    actorUserId: string;
    actorRole: string;
  }): ConsentRecord {
    const digits = params.guardianPhone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) throw new Error('Valid 10-digit guardian phone required.');
    const key = `${params.instituteId}:${digits}`;
    const record: ConsentRecord = {
      id: `cons-${digits}`,
      instituteId: params.instituteId,
      guardianPhone: digits,
      guardianName: params.guardianName.trim().slice(0, 120),
      whatsappOptIn: params.whatsappOptIn,
      smsOptIn: params.smsOptIn,
      voiceOptIn: params.voiceOptIn,
      guardianVerifiedForMinor: params.guardianVerifiedForMinor,
      optOutChannels: params.optOutChannels ?? [],
      updatedAt: new Date().toISOString(),
      updatedBy: params.actorUserId,
    };
    this.consents.set(key, record);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'privacy.consent_updated',
      targetType: 'consent',
      targetId: record.id,
      summary: `Updated consent & opt-out preferences (minor consent verified: ${record.guardianVerifiedForMinor}).`,
    });
    this.flush();
    return record;
  }

  listConsents(instituteId: string): ConsentRecord[] {
    return Array.from(this.consents.values()).filter((c) => c.instituteId === instituteId);
  }

  evaluateOutboundWorkflowDryRun(
    instituteId: string,
    channel: 'WhatsApp' | 'SMS' | 'Call',
    now = new Date(),
  ): WorkflowEvaluationItem[] {
    const localHour = indiaHour(now);
    const dateKey = indiaDate(now);
    const items: WorkflowEvaluationItem[] = [];

    for (const acc of this.listFeeAccounts(instituteId)) {
      const duePaise = asPaise(acc.totalFee) - asPaise(acc.concessionAmount) - asPaise(acc.paidAmount);
      if (duePaise <= 0) continue;
      const digits = acc.phone.replace(/\D/g, '').slice(-10);
      const consent = this.consents.get(`${instituteId}:${digits}`);
      const countToday = this.outboundDailyCounts.get(`${instituteId}:${digits}:${channel}:${dateKey}`) ?? 0;

      const baseCheck = canContactParent({
        holdSensitive: acc.holdSensitive,
        localHour,
        outboundCountTodayOnChannel: countToday,
      });
      const reasons = [...baseCheck.reasons];

      if (consent?.optOutChannels.includes(channel)) {
        reasons.push(`Guardian opted out of ${channel}.`);
      }
      if (!consent || (channel === 'WhatsApp' && !consent.whatsappOptIn) || (channel === 'SMS' && !consent.smsOptIn) || (channel === 'Call' && !consent.voiceOptIn)) {
        reasons.push(`Missing recorded ${channel} opt-in consent.`);
      }

      items.push({
        entityId: acc.id,
        entityType: 'fee',
        studentName: acc.studentName,
        action: `Fee cadence (${acc.cadenceStage})`,
        channel,
        blocked: reasons.length > 0,
        reasons,
      });
    }
    return items;
  }

  buildImpactSummary(instituteId: string): ImpactSummary {
    const fees = this.listFeeAccounts(instituteId);
    const leads = this.listLeads(instituteId);
    const receipts = Array.from(this.payments.values()).filter((p) => p.instituteId === instituteId);

    const verifiedGatewayCollections = receipts
      .filter((r) => r.verified)
      .reduce((sum, r) => sum + r.amount, 0);
    const manualPendingCollections = receipts
      .filter((r) => !r.verified)
      .reduce((sum, r) => sum + r.amount, 0);
    const totalCollections = fees.reduce((sum, f) => sum + f.paidAmount, 0);

    const admitted = leads.filter((l) => l.stage === 'Admitted');
    const recoveredSlaBreachLeads = admitted.filter(
      (l) => l.responseMinutes !== null && l.responseMinutes > 5,
    ).length;

    return {
      instituteId,
      totalCollections,
      verifiedGatewayCollections,
      manualPendingCollections,
      admissionsInView: leads.length,
      admittedCount: admitted.length,
      recoveredSlaBreachLeads,
      admittedRevenueEstimate: admitted.reduce((sum, l) => sum + l.feeValue, 0),
      note: 'Associated ledger outcomes only; baseline comparison period and signed attribution rules required before claiming verified incremental revenue.',
    };
  }

  exportDsarPackage(params: {
    instituteId: string;
    phone: string;
    actorUserId: string;
    actorRole: string;
  }) {
    const digits = params.phone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) throw new Error('Valid 10-digit phone required for DSAR lookup.');
    const leads = this.listLeads(params.instituteId).filter(
      (l) => l.phone.replace(/\D/g, '').slice(-10) === digits,
    );
    const feeAccounts = this.listFeeAccounts(params.instituteId).filter(
      (f) => f.phone.replace(/\D/g, '').slice(-10) === digits,
    );
    const consent = this.consents.get(`${params.instituteId}:${digits}`) ?? null;

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'privacy.dsar_exported',
      targetType: 'guardian_phone',
      targetId: `***${digits.slice(-4)}`,
      summary: `Exported DSAR record bundle (${leads.length} leads, ${feeAccounts.length} fee accounts).`,
    });
    this.flush();

    return {
      exportedAt: new Date().toISOString(),
      instituteId: params.instituteId,
      leads,
      feeAccounts,
      consent,
    };
  }

  listReceipts(instituteId: string): ServerPaymentReceipt[] {
    return Array.from(this.payments.values()).filter((p) => p.instituteId === instituteId);
  }

  listAuditLogs(instituteId: string): AuditLogEntry[] {
    return this.auditLogs.filter((l) => l.instituteId === instituteId).slice().reverse();
  }

  advanceLeadStage(params: {
    instituteId: string;
    leadId: string;
    nextStage: LeadStage;
    note: string;
    demoSlot?: string;
    lostReason?: string;
    managerApproved?: boolean;
    actorUserId: string;
    actorRole: string;
  }): LeadRecord {
    const lead = this.leads.get(params.leadId);
    if (!lead || lead.instituteId !== params.instituteId) {
      throw new Error('Lead not found in tenant.');
    }
    if (!params.managerApproved && requiresManagerStageApproval(lead.stage, params.nextStage)) {
      if (process.env.ENABLE_EXTENDED_STAGES === 'true') {
        throw new StageApprovalRequiredError(lead.stage, params.nextStage);
      }
      if (lead.stage === 'Admitted' || lead.stage === 'Lost') {
        throw new Error('Closed lead cannot be modified.');
      }
    }
    if (params.nextStage === 'Lost' && !params.lostReason?.trim()) {
      throw new Error('Lost-lead reason is required when marking a lead Lost.');
    }

    const nowIso = new Date().toISOString();
    const firstContact = params.nextStage === 'Contacted' && lead.firstContactedAt === null;
    const updated: LeadRecord = {
      ...lead,
      stage: params.nextStage,
      firstContactedAt: firstContact ? nowIso : lead.firstContactedAt,
      responseMinutes: firstContact
        ? Math.max(0, Math.ceil((Date.now() - Date.parse(lead.createdAt)) / 60000))
        : lead.responseMinutes,
      demoSlot: params.demoSlot?.trim().slice(0, 80) || lead.demoSlot,
      lostReason:
        params.nextStage === 'Lost' ? params.lostReason!.trim().slice(0, 120) : lead.lostReason,
      lastNote: params.note.trim().slice(0, 600) || lead.lastNote,
    };
    this.leads.set(lead.id, updated);

    const firstTask = firstContact ? this.tasks.get(`task-${lead.id}`) : undefined;
    if (firstTask && firstTask.status === 'Pending') {
      this.tasks.set(firstTask.id, {
        ...firstTask,
        status: 'Completed',
        outcome: 'First contact logged',
        notes: 'Contact logged via Admissions API.',
      });
    }

    this.interactions.set(`int-${randomUUID()}`, {
      id: `int-${randomUUID()}`,
      instituteId: params.instituteId,
      entityId: lead.id,
      entityType: 'lead',
      channel: 'Audit',
      actor: params.actorUserId,
      outcome: `Stage -> ${params.nextStage}`,
      summary: updated.lastNote,
      timestamp: nowIso,
    });
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'lead.stage_updated',
      targetType: 'lead',
      targetId: lead.id,
      summary: `Lead stage moved to ${params.nextStage}.`,
    });
    this.flush();
    return updated;
  }

  toggleFeeHold(params: {
    instituteId: string;
    accountId: string;
    holdSensitive: boolean;
    reason: string;
    actorUserId: string;
    actorRole: string;
  }): FeeAccountRecord {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    if (params.holdSensitive && !params.reason.trim()) {
      throw new Error('Hold reason is required.');
    }
    const updated: FeeAccountRecord = {
      ...acc,
      holdSensitive: params.holdSensitive,
      holdReason: params.holdSensitive ? params.reason.trim().slice(0, 240) : null,
      cadenceStage: params.holdSensitive
        ? 'Hold'
        : computeFeeDue(acc) === 0
          ? 'Settled'
          : 'Manual review',
    };
    this.feeAccounts.set(acc.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.holdSensitive ? 'fee.hold_enabled' : 'fee.hold_released',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: params.holdSensitive
        ? `Hold enabled: ${updated.holdReason}`
        : 'Principal Hold released.',
    });
    this.flush();
    return updated;
  }

  logFeePromise(params: {
    instituteId: string;
    accountId: string;
    amount: number;
    promiseDate: string;
    actorUserId: string;
    actorRole: string;
  }): FeeAccountRecord {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    if (acc.holdSensitive) {
      throw new Error('Account is on Principal Hold.');
    }
    const due = computeFeeDue(acc);
    if (!Number.isFinite(params.amount) || params.amount <= 0 || params.amount > due) {
      throw new Error('Promise amount must be positive and not exceed net due.');
    }
    if (params.promiseDate < indiaDate()) {
      throw new Error('Promise date cannot be in the past.');
    }
    overdueDays(params.promiseDate);
    const updated: FeeAccountRecord = {
      ...acc,
      promiseStatus: 'Active',
      promiseAmount: params.amount,
      promiseDate: params.promiseDate,
    };
    this.feeAccounts.set(acc.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.promise_logged',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Logged Promise-to-Pay ₹${params.amount} by ${params.promiseDate}.`,
    });
    this.flush();
    return updated;
  }

  updateReconciliationStatus(params: {
    instituteId: string;
    accountId: string;
    status: ReconciliationStatus;
    note: string;
    actorUserId: string;
    actorRole: string;
  }): FeeAccountRecord {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const note = params.note.trim().slice(0, 240);
    if (!note) throw new Error('Verification note is required.');
    const updated: FeeAccountRecord = { ...acc, reconciliationStatus: params.status };
    this.feeAccounts.set(acc.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.reconciliation_updated',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Reconciliation set to ${params.status}: ${note}`,
    });
    this.flush();
    return updated;
  }

  importCsvBatch(params: {
    instituteId: string;
    mode: 'leads' | 'fees';
    csvText: string;
    avgAdmissionValue?: number;
    actorUserId: string;
    actorRole: string;
  }): ImportJobRecord {
    const existingKeys =
      params.mode === 'leads'
        ? this.listLeads(params.instituteId).map((l) => l.phone)
        : this.listFeeAccounts(params.instituteId).map((f) =>
            feeImportKey(f.phone, f.studentName, f.classBatch, f.dueDate),
          );
    const parsed = parseAndDedupeCsv(
      params.csvText,
      existingKeys,
      params.avgAdmissionValue ?? 0,
      params.mode,
    );
    if (parsed.rows.length > 100) {
      throw new Error('Import at most 100 rows per job.');
    }

    const importedIds: string[] = [];
    const nowIso = new Date().toISOString();
    if (params.mode === 'leads') {
      for (const r of parsed.rows) {
        if (!r.student || !r.guardian || !r.phone) {
          throw new Error('Lead CSV rows require student, guardian, and phone.');
        }
        const lead: LeadRecord = {
          id: `lead-${randomUUID()}`,
          instituteId: params.instituteId,
          studentName: r.student.slice(0, 120),
          guardianName: r.guardian.slice(0, 120),
          phone: r.phone.slice(0, 24),
          courseInterest: (r.course || 'General Batch').slice(0, 100),
          source: (['Meta Ads', 'Google Ads', 'Walk-in QR', 'Missed Call', 'Referral', 'Scholarship Test'].includes(
            r.source,
          )
            ? r.source
            : 'Meta Ads') as LeadRecord['source'],
          campaign: 'CSV Batch Import',
          stage: 'New',
          temperature: 'Warm',
          decisionMaker: 'Parent',
          assignedTo: 'Owner',
          createdAt: nowIso,
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: Number(r.value) || params.avgAdmissionValue || 0,
          lostReason: null,
          preferredLanguage: 'Hindi',
          lastNote: 'Imported via server CSV batch.',
        };
        this.leads.set(lead.id, lead);
        const task = firstCallTask(lead);
        this.tasks.set(task.id, task);
        importedIds.push(lead.id);
      }
    } else {
      for (const r of parsed.rows) {
        const total = Number(r.total);
        const paid = Number(r.paid ?? 0);
        if (!r.student || !r.guardian || !r.phone || !r.class || !r.due_date || !Number.isFinite(total) || total <= 0) {
          throw new Error('Fee CSV rows require student, guardian, phone, class, total, paid, and due_date.');
        }
        const acc: FeeAccountRecord = {
          id: `fee-${randomUUID()}`,
          instituteId: params.instituteId,
          studentName: r.student.slice(0, 120),
          guardianName: r.guardian.slice(0, 120),
          phone: r.phone.slice(0, 24),
          classBatch: r.class.slice(0, 80),
          termLabel: 'Imported Ledger',
          totalFee: total,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: Math.min(total, Math.max(0, paid)),
          dueDate: r.due_date,
          daysOverdue: 0,
          paymentMode: 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: 'Hindi',
          cadenceStage: paid >= total ? 'Settled' : 'Manual review',
          lastOutboundAt: null,
        };
        acc.daysOverdue = computeFeeDue(acc) > 0 ? overdueDays(acc.dueDate) : 0;
        validateFee(acc);
        this.feeAccounts.set(acc.id, acc);
        importedIds.push(acc.id);
      }
    }

    const job: ImportJobRecord = {
      id: `imp-${randomUUID()}`,
      instituteId: params.instituteId,
      mode: params.mode,
      importedIds,
      importedCount: importedIds.length,
      duplicateCount: parsed.duplicateCount,
      status: 'committed',
      createdAt: nowIso,
      createdBy: params.actorUserId,
    };
    this.importJobs.set(job.id, job);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'import.committed',
      targetType: 'importJob',
      targetId: job.id,
      summary: `Imported ${job.importedCount} ${params.mode} (${job.duplicateCount} duplicates skipped).`,
    });
    this.flush();
    return job;
  }

  rollbackImportJob(params: {
    instituteId: string;
    jobId: string;
    actorUserId: string;
    actorRole: string;
  }): ImportJobRecord {
    const job = this.importJobs.get(params.jobId);
    if (!job || job.instituteId !== params.instituteId) {
      throw new Error('Import job not found.');
    }
    if (job.status === 'rolled_back') {
      throw new Error('Import job already rolled back.');
    }
    if (job.mode === 'fees') {
      for (const feeId of job.importedIds) {
        const hasReceipt = Array.from(this.payments.values()).some((p) => p.accountId === feeId);
        if (hasReceipt) {
          throw new Error('Cannot roll back import job containing accounts with recorded payment receipts.');
        }
      }
      for (const feeId of job.importedIds) {
        this.feeAccounts.delete(feeId);
      }
    } else {
      for (const leadId of job.importedIds) {
        this.leads.delete(leadId);
        this.tasks.delete(`task-${leadId}`);
      }
    }

    job.status = 'rolled_back';
    job.rolledBackAt = new Date().toISOString();
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'import.rolled_back',
      targetType: 'importJob',
      targetId: job.id,
      summary: `Rolled back ${job.importedCount} ${job.mode} records.`,
    });
    this.flush();
    return job;
  }

  listImportJobs(instituteId: string): ImportJobRecord[] {
    return Array.from(this.importJobs.values()).filter((j) => j.instituteId === instituteId);
  }

  listTasks(instituteId: string): OperatorTask[] {
    return Array.from(this.tasks.values()).filter((t) => t.instituteId === instituteId);
  }

  listInteractions(instituteId: string): TimelineInteraction[] {
    return Array.from(this.interactions.values())
      .filter((i) => i.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }

  generateFeeReviewTasks(params: {
    instituteId: string;
    actorUserId: string;
    actorRole: string;
  }): OperatorTask[] {
    const created: OperatorTask[] = [];
    for (const acc of this.listFeeAccounts(params.instituteId)) {
      const task = feeReviewTask(acc);
      if (task && !this.tasks.has(task.id)) {
        this.tasks.set(task.id, task);
        created.push(task);
      }
    }
    if (created.length > 0) {
      this.logAudit({
        instituteId: params.instituteId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'tasks.generated_fee_reviews',
        targetType: 'institute',
        targetId: params.instituteId,
        summary: `Generated ${created.length} fee review tasks.`,
      });
      this.flush();
    }
    return created;
  }

  createManualTask(params: {
    instituteId: string;
    desk: 'admissions' | 'fees';
    entityId?: string;
    studentName: string;
    contactName: string;
    phone: string;
    title: string;
    channel: OperatorTask['channel'];
    priority: OperatorTask['priority'];
    assignee?: string;
    dueAt?: string;
    slaMinutes?: number;
    preferredLanguage?: OperatorTask['preferredLanguage'];
    notes?: string;
    actorUserId: string;
    actorRole: string;
  }): OperatorTask {
    const title = params.title.trim().slice(0, 140);
    const studentName = params.studentName.trim().slice(0, 120);
    const contactName = params.contactName.trim().slice(0, 120) || 'Parent / Guardian';
    const phone = params.phone.trim().slice(0, 24);
    if (title.length < 3 || studentName.length < 2 || phone.replace(/\D/g, '').length < 10) {
      throw new Error('Callback task requires a title, student name, and valid 10-digit phone.');
    }
    const entityId = params.entityId?.trim().slice(0, 128) || `manual-${randomUUID()}`;
    const feeAcc = params.desk === 'fees' ? this.feeAccounts.get(entityId) : undefined;
    const effectiveChannel = feeAcc?.holdSensitive ? 'Principal Review' : params.channel;

    const dueAtIso =
      params.dueAt && Number.isFinite(Date.parse(params.dueAt))
        ? new Date(params.dueAt).toISOString()
        : new Date(Date.now() + 60 * 60000).toISOString();
    const slaMinutes = Math.max(5, Math.min(10080, Math.round(Number(params.slaMinutes ?? 60))));

    const task: OperatorTask = {
      id: `task-${randomUUID()}`,
      instituteId: params.instituteId,
      desk: params.desk,
      entityId,
      contactName,
      studentName,
      phone,
      channel: effectiveChannel,
      title,
      assignee: (params.assignee || params.actorRole || 'Owner').trim().slice(0, 80),
      dueAt: dueAtIso,
      slaMinutes,
      elapsedMinutes: 0,
      status: 'Pending',
      priority: params.priority,
      outcome: null,
      notes: (params.notes || 'Scheduled operator callback; no automated message dispatched.').trim().slice(0, 600),
      preferredLanguage: params.preferredLanguage ?? 'Hindi',
    };
    this.tasks.set(task.id, task);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'task.manual_created',
      targetType: 'task',
      targetId: task.id,
      summary: `Scheduled ${task.desk} callback task "${task.title}" (${task.priority}).`,
    });
    this.flush();
    return task;
  }

  completeTask(params: {
    instituteId: string;
    taskId: string;
    status: TaskStatus;
    outcome: string;
    notes: string;
    flagHold?: boolean;
    actorUserId: string;
    actorRole: string;
  }): OperatorTask {
    const task = this.tasks.get(params.taskId);
    if (!task || task.instituteId !== params.instituteId) {
      throw new Error('Task not found in tenant.');
    }
    if (task.status === 'Completed') {
      throw new Error('Completed task cannot be modified.');
    }
    const updated: OperatorTask = {
      ...task,
      status: params.status,
      outcome: params.outcome.trim().slice(0, 120),
      notes: params.notes.trim().slice(0, 600),
    };
    this.tasks.set(task.id, updated);

    if (params.flagHold && task.desk === 'fees') {
      const fee = this.feeAccounts.get(task.entityId);
      if (fee && fee.instituteId === params.instituteId) {
        this.feeAccounts.set(fee.id, {
          ...fee,
          holdSensitive: true,
          holdReason: 'Hardship reported during operator call; Principal review required.',
          cadenceStage: 'Hold',
        });
      }
    }

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'task.completed',
      targetType: 'task',
      targetId: task.id,
      summary: `Task marked ${updated.status}: ${updated.outcome}`,
    });
    this.flush();
    return updated;
  }

  createParentRequest(params: {
    instituteId: string;
    studentAccountId: string;
    type: ParentSupportRequest['type'];
    message: string;
    actorUserId: string;
  }): ParentSupportRequest {
    const acc = this.feeAccounts.get(params.studentAccountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Student fee account not found.');
    }
    const cleanMsg = params.message.trim().slice(0, 600);
    if (!cleanMsg) throw new Error('Request message is required.');

    const req: ParentSupportRequest = {
      id: `preq-${randomUUID()}`,
      instituteId: params.instituteId,
      studentAccountId: params.studentAccountId,
      type: params.type,
      message: cleanMsg,
      status: 'open',
      createdAt: new Date().toISOString(),
      createdBy: params.actorUserId,
    };
    this.parentRequests.set(req.id, req);

    // Automatically place account on Principal Hold if guardian raises a formal payment dispute
    if (params.type === 'dispute' && !acc.holdSensitive) {
      this.feeAccounts.set(acc.id, {
        ...acc,
        holdSensitive: true,
        holdReason: 'Guardian raised payment dispute via self-service portal.',
        cadenceStage: 'Hold',
      });
    }

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: 'Parent',
      action: 'parent.request_submitted',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Parent submitted ${params.type} request.`,
    });
    this.flush();
    return req;
  }

  listParentRequests(instituteId: string, studentIds?: string[]): ParentSupportRequest[] {
    return Array.from(this.parentRequests.values()).filter((r) => {
      if (r.instituteId !== instituteId) return false;
      if (studentIds && !studentIds.includes(r.studentAccountId)) return false;
      return true;
    });
  }

  anonymizeDsarByPhone(params: {
    instituteId: string;
    phone: string;
    actorUserId: string;
    actorRole: string;
  }): { anonymizedLeads: number; clearedConsents: number; preservedFinancialAccounts: number } {
    const digits = params.phone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) throw new Error('Valid 10-digit phone required.');

    let anonymizedLeads = 0;
    for (const [id, lead] of this.leads.entries()) {
      if (
        lead.instituteId === params.instituteId &&
        lead.phone.replace(/\D/g, '').slice(-10) === digits
      ) {
        this.leads.set(id, {
          ...lead,
          studentName: '[REDACTED]',
          guardianName: '[REDACTED]',
          phone: '[REDACTED]',
          lastNote: 'Anonymized under DSAR erasure workflow.',
        });
        anonymizedLeads++;
      }
    }

    let clearedConsents = 0;
    const consKey = `${params.instituteId}:${digits}`;
    if (this.consents.has(consKey)) {
      this.consents.delete(consKey);
      clearedConsents++;
    }

    // Financial ledger records & immutable receipts are retained per Indian accounting rules, counted only.
    const preservedFinancialAccounts = this.listFeeAccounts(params.instituteId).filter(
      (f) => f.phone.replace(/\D/g, '').slice(-10) === digits,
    ).length;

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'privacy.dsar_anonymized',
      targetType: 'guardian_phone',
      targetId: `***${digits.slice(-4)}`,
      summary: `Anonymized ${anonymizedLeads} lead(s) & ${clearedConsents} consent record(s); preserved ${preservedFinancialAccounts} financial ledger(s) per retention boundary.`,
    });
    this.flush();

    return { anonymizedLeads, clearedConsents, preservedFinancialAccounts };
  }

  addInteractionNote(params: {
    instituteId: string;
    entityId: string;
    entityType: 'lead' | 'fee';
    channel: TimelineInteraction['channel'];
    outcome: string;
    summary: string;
    actorUserId: string;
    actorRole: string;
  }): TimelineInteraction {
    const cleanSummary = params.summary.trim().slice(0, 600);
    const cleanOutcome = params.outcome.trim().slice(0, 120) || 'Manual Note Logged';
    if (!cleanSummary) {
      throw new Error('Note summary is required.');
    }
    if (params.entityType === 'fee') {
      const fee = this.feeAccounts.get(params.entityId);
      if (!fee || fee.instituteId !== params.instituteId) {
        throw new Error('Fee account not found in tenant.');
      }
    } else if (params.entityId !== 'campaign') {
      const lead = this.leads.get(params.entityId);
      if (!lead || lead.instituteId !== params.instituteId) {
        throw new Error('Lead not found in tenant.');
      }
    }
    const entry: TimelineInteraction = {
      id: `int-${randomUUID()}`,
      instituteId: params.instituteId,
      entityId: params.entityId,
      entityType: params.entityType,
      channel: params.channel,
      actor: params.actorRole,
      outcome: cleanOutcome,
      summary: cleanSummary,
      timestamp: new Date().toISOString(),
    };
    this.interactions.set(entry.id, entry);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: `${params.entityType}.note_logged`,
      targetType: params.entityType === 'fee' ? 'feeAccount' : 'lead',
      targetId: params.entityId,
      summary: `${cleanOutcome}: ${cleanSummary.slice(0, 160)}`,
    });
    this.flush();
    return entry;
  }

  /**
   * Records a tenant-scoped operator shift handover without attaching internal shift
   * notes onto an arbitrary student's lead or fee timeline.
   */
  logShiftHandover(params: {
    instituteId: string;
    summary: string;
    actorUserId: string;
    actorRole: string;
  }): TimelineInteraction {
    if (!this.institutes.has(params.instituteId)) {
      throw new Error('Institute not found.');
    }
    const cleanSummary = params.summary.trim().slice(0, 600);
    if (cleanSummary.length < 3) {
      throw new Error('Shift handover summary must be at least 3 characters.');
    }
    const entry: TimelineInteraction = {
      id: `int-${randomUUID()}`,
      instituteId: params.instituteId,
      entityId: 'shift-handover',
      entityType: 'lead',
      channel: 'Audit',
      actor: params.actorRole,
      outcome: 'Shift Handover',
      summary: cleanSummary,
      timestamp: new Date().toISOString(),
    };
    this.interactions.set(entry.id, entry);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'shift.handover_logged',
      targetType: 'task',
      targetId: entry.id,
      summary: cleanSummary.slice(0, 160),
    });
    this.flush();
    return entry;
  }

  recordRefund(params: {
    instituteId: string;
    accountId: string;
    amount: number;
    reason: string;
    reference: string;
    approvedBy: string;
    status?: RefundStatus;
    actorUserId: string;
    actorRole: string;
  }): { account: FeeAccountRecord; refund: RefundRecord } {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const cleanReason = params.reason.trim().slice(0, 200);
    const cleanRef = params.reference.trim().toUpperCase().slice(0, 80);
    const cleanApprover = params.approvedBy.trim().slice(0, 80) || params.actorRole;
    if (!cleanReason || !cleanRef) {
      throw new Error('Refund reason and reversal reference are required.');
    }
    const duplicateRef = Array.from(this.refunds.values()).some(
      (r) => r.instituteId === params.instituteId && r.reference === cleanRef,
    );
    if (duplicateRef) {
      throw new Error('Refund reference already recorded.');
    }
    const refundPaise = asPaise(params.amount);
    const paidPaise = asPaise(acc.paidAmount);
    if (refundPaise <= 0 || refundPaise > paidPaise) {
      throw new Error('Refund amount must be positive and cannot exceed paid balance.');
    }

    const updatedPaid = (paidPaise - refundPaise) / 100;
    const nextAccount: FeeAccountRecord = {
      ...acc,
      paidAmount: updatedPaid,
      cadenceStage: acc.holdSensitive ? 'Hold' : 'Manual review',
    };
    nextAccount.daysOverdue = computeFeeDue(nextAccount) > 0 ? overdueDays(nextAccount.dueDate) : 0;
    this.feeAccounts.set(acc.id, nextAccount);

    const nowIso = new Date().toISOString();
    const refund: RefundRecord = {
      id: `ref-${randomUUID()}`,
      instituteId: params.instituteId,
      accountId: acc.id,
      amount: refundPaise / 100,
      reason: cleanReason,
      reference: cleanRef,
      approvedBy: cleanApprover,
      status: params.status ?? 'processed',
      statusUpdatedAt: nowIso,
      statusUpdatedBy: params.actorUserId,
      createdAt: nowIso,
      createdBy: params.actorUserId,
    };
    this.refunds.set(refund.id, refund);

    const intId = `int-${randomUUID()}`;
    this.interactions.set(intId, {
      id: intId,
      instituteId: params.instituteId,
      entityId: acc.id,
      entityType: 'fee',
      channel: 'Payment',
      actor: cleanApprover,
      outcome: 'Refund recorded',
      summary: `Reversed ₹${refund.amount} (Ref: ${cleanRef}) — ${cleanReason}`,
      timestamp: nowIso,
    });
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.refund_recorded',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Approved refund ₹${refund.amount} (${cleanRef}) by ${cleanApprover}.`,
    });
    this.flush();
    return { account: nextAccount, refund };
  }

  listRefunds(instituteId: string): RefundRecord[] {
    return Array.from(this.refunds.values()).filter((r) => r.instituteId === instituteId);
  }

  bulkAssignLeads(params: {
    instituteId: string;
    leadIds: string[];
    assigneeName: string;
    actorUserId: string;
    actorRole: string;
  }): { updatedCount: number; leads: LeadRecord[] } {
    const cleanAssignee = params.assigneeName.trim().slice(0, 80);
    if (cleanAssignee.length < 2) throw new Error('Valid assignee name is required.');
    const targetIds = new Set(params.leadIds.slice(0, 100));
    const updatedLeads: LeadRecord[] = [];
    for (const id of targetIds) {
      const lead = this.leads.get(id);
      if (!lead || lead.instituteId !== params.instituteId) continue;
      if (lead.stage === 'Admitted' || lead.stage === 'Lost') continue;
      const next: LeadRecord = { ...lead, assignedTo: cleanAssignee };
      this.leads.set(id, next);
      updatedLeads.push(next);
    }
    if (updatedLeads.length > 0) {
      this.logAudit({
        instituteId: params.instituteId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'leads.bulk_assigned',
        targetType: 'institute',
        targetId: params.instituteId,
        summary: `Assigned ${updatedLeads.length} lead(s) to ${cleanAssignee}.`,
      });
      this.flush();
    }
    return { updatedCount: updatedLeads.length, leads: updatedLeads };
  }

  resolveParentRequest(params: {
    instituteId: string;
    requestId: string;
    resolutionNote: string;
    actorUserId: string;
    actorRole: string;
  }): ParentSupportRequest {
    const existing = this.parentRequests.get(params.requestId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Parent support request not found.');
    }
    const cleanNote = params.resolutionNote.trim().slice(0, 400);
    if (!cleanNote) throw new Error('Resolution note is required.');
    const updated: ParentSupportRequest = {
      ...existing,
      status: 'resolved',
      resolutionNote: cleanNote,
    };
    this.parentRequests.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'parent.request_resolved',
      targetType: 'feeAccount',
      targetId: existing.studentAccountId,
      summary: `Resolved guardian ${existing.type} request: ${cleanNote.slice(0, 140)}`,
    });
    this.flush();
    return updated;
  }

  listWorkflowRules(instituteId: string): WorkflowRuleDefinition[] {
    const custom = Array.from(this.workflowRules.values()).filter((r) => r.instituteId === instituteId);
    if (custom.length > 0) return custom;
    return defaultWorkflowRulesForInstitute(instituteId);
  }

  listWorkflowExecutions(instituteId: string): WorkflowExecutionRecord[] {
    return Array.from(this.workflowExecutions.values())
      .filter((e) => e.instituteId === instituteId)
      .sort((a, b) => b.executedAt.localeCompare(a.executedAt));
  }

  upsertWorkflowRule(params: {
    instituteId: string;
    id?: string;
    name: string;
    trigger: WorkflowRuleDefinition['trigger'];
    channel: WorkflowRuleDefinition['channel'];
    actionType: WorkflowRuleDefinition['actionType'];
    enabled: boolean;
    cooldownHours?: number;
    actorUserId: string;
    actorRole: string;
  }): WorkflowRuleDefinition {
    const cleanName = params.name.trim().slice(0, 120);
    if (cleanName.length < 3) throw new Error('Workflow rule name must be at least 3 characters.');
    if (!Array.from(this.workflowRules.values()).some((r) => r.instituteId === params.instituteId)) {
      for (const seed of defaultWorkflowRulesForInstitute(params.instituteId)) {
        this.workflowRules.set(seed.id, seed);
      }
    }
    const id = params.id && this.workflowRules.get(params.id)?.instituteId === params.instituteId
      ? params.id
      : `wf-${randomUUID()}`;
    const rule: WorkflowRuleDefinition = {
      id,
      instituteId: params.instituteId,
      name: cleanName,
      trigger: params.trigger,
      channel: params.channel,
      actionType: params.actionType,
      enabled: Boolean(params.enabled),
      dryRunOnly: true,
      cooldownHours: Math.max(1, Math.min(168, Number(params.cooldownHours ?? 24))),
      maxRetries: 3,
    };
    this.workflowRules.set(id, rule);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'workflow.rule_saved',
      targetType: 'workflowRule',
      targetId: id,
      summary: `${rule.enabled ? 'Enabled' : 'Paused'} workflow "${rule.name}" (${rule.trigger}).`,
    });
    this.flush();
    return rule;
  }

  runWorkflowEngineDryRun(params: {
    instituteId: string;
    templates?: MessageTemplate[];
    now?: Date;
    actorUserId: string;
    actorRole: string;
  }): WorkflowExecutionRecord[] {
    const consentsByPhone = new Map<string, ConsentSnapshot>();
    for (const c of this.listConsents(params.instituteId)) {
      const digits = c.guardianPhone.replace(/\D/g, '').slice(-10);
      consentsByPhone.set(digits, {
        whatsappOptIn: c.whatsappOptIn,
        smsOptIn: c.smsOptIn,
        voiceOptIn: c.voiceOptIn,
        guardianVerifiedForMinor: c.guardianVerifiedForMinor,
        optOutChannels: c.optOutChannels,
      });
    }
    const existingKeys = new Set<string>();
    for (const exec of this.workflowExecutions.values()) {
      if (exec.instituteId === params.instituteId) {
        existingKeys.add(exec.idempotencyKey);
      }
    }
    const dailyCounts = new Map<string, number>();
    const prefix = `${params.instituteId}:`;
    for (const [k, count] of this.outboundDailyCounts.entries()) {
      if (k.startsWith(prefix)) {
        dailyCounts.set(k.slice(prefix.length), count);
      }
    }
    const results = evaluateWorkflowRules({
      instituteId: params.instituteId,
      rules: this.listWorkflowRules(params.instituteId),
      leads: this.listLeads(params.instituteId),
      feeAccounts: this.listFeeAccounts(params.instituteId),
      consentsByPhone,
      templates: params.templates ?? [],
      existingExecutionKeys: existingKeys,
      dailyChannelCounts: dailyCounts,
      now: params.now,
      providerConfigured: false,
    });
    for (const r of results) {
      if (r.status !== 'duplicate_skipped') {
        this.workflowExecutions.set(r.idempotencyKey, r);
      }
    }
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'workflow.dry_run_executed',
      targetType: 'institute',
      targetId: params.instituteId,
      summary: `Evaluated ${results.length} workflow trigger item(s) in dry-run mode.`,
    });
    this.flush();
    return results;
  }

  createSupportTicket(params: {
    instituteId: string;
    category: SupportTicketRecord['category'];
    priority: SupportTicketRecord['priority'];
    subject: string;
    description: string;
    actorUserId: string;
    actorRole: string;
  }): SupportTicketRecord {
    const subject = params.subject.trim().slice(0, 160);
    const description = params.description.trim().slice(0, 1000);
    if (subject.length < 3 || description.length < 5) {
      throw new Error('Ticket subject and description are required.');
    }
    const now = new Date().toISOString();
    const ticket: SupportTicketRecord = {
      id: `tkt-${randomUUID()}`,
      instituteId: params.instituteId,
      category: params.category,
      priority: params.priority,
      status: 'open',
      subject,
      description,
      createdBy: params.actorUserId,
      createdAt: now,
      updatedAt: now,
    };
    this.supportTickets.set(ticket.id, ticket);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'support.ticket_created',
      targetType: 'supportTicket',
      targetId: ticket.id,
      summary: `Opened ${ticket.priority} ${ticket.category} support ticket: ${ticket.subject}`,
    });
    this.flush();
    return ticket;
  }

  listSupportTickets(instituteId: string): SupportTicketRecord[] {
    return Array.from(this.supportTickets.values())
      .filter((t) => t.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  resolveSupportTicket(params: {
    instituteId: string;
    ticketId: string;
    status: SupportTicketRecord['status'];
    resolutionNote: string;
    actorUserId: string;
    actorRole: string;
  }): SupportTicketRecord {
    const existing = this.supportTickets.get(params.ticketId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Support ticket not found.');
    }
    const updated: SupportTicketRecord = {
      ...existing,
      status: params.status,
      resolutionNote: params.resolutionNote.trim().slice(0, 400) || existing.resolutionNote,
      updatedAt: new Date().toISOString(),
    };
    this.supportTickets.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'support.ticket_updated',
      targetType: 'supportTicket',
      targetId: existing.id,
      summary: `Support ticket set to ${updated.status}.`,
    });
    this.flush();
    return updated;
  }

  getSubscription(instituteId: string): TenantSubscriptionRecord {
    const existing = this.subscriptions.get(instituteId);
    if (existing) return existing;
    const inst = this.institutes.get(instituteId);
    return {
      instituteId,
      planCode: 'PILOT_STARTER',
      billingCycle: 'monthly',
      retainerInr: inst?.retainerFee ?? 0,
      status: 'pilot',
      note: 'Controlled pilot status; commercial invoicing & GST schedules require signed MSA/order form.',
      updatedAt: new Date().toISOString(),
    };
  }

  updateSubscriptionPlan(params: {
    instituteId: string;
    planCode: TenantSubscriptionRecord['planCode'];
    billingCycle: TenantSubscriptionRecord['billingCycle'];
    retainerInr: number;
    status: TenantSubscriptionRecord['status'];
    note?: string;
    actorUserId: string;
    actorRole: string;
  }): TenantSubscriptionRecord {
    const retainer = Math.max(0, Math.round(Number(params.retainerInr || 0)));
    const record: TenantSubscriptionRecord = {
      instituteId: params.instituteId,
      planCode: params.planCode,
      billingCycle: params.billingCycle,
      retainerInr: retainer,
      status: params.status,
      note:
        params.note?.trim().slice(0, 240) ||
        'Service plan separated strictly from student tuition fee collections.',
      updatedAt: new Date().toISOString(),
    };
    this.subscriptions.set(params.instituteId, record);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'billing.subscription_updated',
      targetType: 'institute',
      targetId: params.instituteId,
      summary: `Updated EduYield service subscription to ${record.planCode} (${record.status}).`,
    });
    this.flush();
    return record;
  }

  submitPublicDemoRequest(params: {
    contactName: string;
    roleTitle: string;
    institutionName: string;
    city: string;
    segment: Institute['segment'];
    contactChannel: string;
    monthlyEnquiries: string;
    preferredDesk: Institute['deskMode'];
    notes?: string;
  }): PublicDemoRequest {
    const contactName = params.contactName.trim().slice(0, 120);
    const institutionName = params.institutionName.trim().slice(0, 140);
    const city = params.city.trim().slice(0, 80);
    const contactChannel = params.contactChannel.trim().slice(0, 160);
    if (contactName.length < 2 || institutionName.length < 2 || city.length < 2 || contactChannel.length < 5) {
      throw new Error('Contact name, institution name, city, and work email or phone are required.');
    }
    const req: PublicDemoRequest = {
      id: `demo-${randomUUID()}`,
      contactName,
      roleTitle: params.roleTitle.trim().slice(0, 80) || 'Decision Maker',
      institutionName,
      city,
      segment: params.segment,
      contactChannel,
      monthlyEnquiries: params.monthlyEnquiries.trim().slice(0, 60) || 'Unspecified',
      preferredDesk: params.preferredDesk,
      notes: (params.notes ?? '').trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    this.publicDemoRequests.push(req);
    if (this.publicDemoRequests.length > 500) {
      this.publicDemoRequests.shift();
    }
    this.flush();
    return req;
  }

  listPublicDemoRequests(): PublicDemoRequest[] {
    return [...this.publicDemoRequests].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  getPlatformAdminSummary(actorUserId: string): PlatformAdminSummary {
    const institutes = Array.from(this.institutes.values()).map((inst) => ({
      id: inst.id,
      name: inst.name,
      city: inst.city,
      segment: inst.segment,
      accountStatus: this.getInstituteStatus(inst.id),
      openTickets: this.listSupportTickets(inst.id).filter((t) => t.status !== 'resolved').length,
      subscriptionStatus: this.getSubscription(inst.id).status,
    }));
    const activeMemberships = Array.from(this.memberships.values()).filter((m) => m.status === 'active').length;
    const openSupportTickets = Array.from(this.supportTickets.values()).filter(
      (t) => t.status !== 'resolved',
    ).length;

    if (institutes[0]) {
      this.logAudit({
        instituteId: institutes[0].id,
        actorUserId,
        actorRole: 'EduYield Super Administrator',
        action: 'platform.admin_summary_viewed',
        targetType: 'platform',
        targetId: 'global',
        summary: 'Super Administrator inspected aggregate PII-free platform summary.',
      });
      this.flush();
    }

    return {
      totalInstitutes: institutes.length,
      activeMemberships,
      totalLeads: this.leads.size,
      totalFeeAccounts: this.feeAccounts.size,
      totalReceipts: this.payments.size,
      openSupportTickets,
      demoRequestsCount: this.publicDemoRequests.length,
      institutes,
    };
  }

  getParentCommunicationPreferences(instituteId: string, studentAccountId: string): ConsentRecord {
    const acc = this.feeAccounts.get(studentAccountId);
    if (!acc || acc.instituteId !== instituteId) {
      throw new Error('Student fee account not found.');
    }
    const digits = acc.phone.replace(/\D/g, '').slice(-10);
    const existing = this.consents.get(`${instituteId}:${digits}`);
    if (existing) return existing;
    return {
      id: `cons-default-${digits}`,
      instituteId,
      guardianPhone: digits,
      guardianName: acc.guardianName,
      whatsappOptIn: false,
      smsOptIn: false,
      voiceOptIn: false,
      guardianVerifiedForMinor: false,
      optOutChannels: [],
      updatedAt: new Date().toISOString(),
      updatedBy: 'default',
    };
  }

  updateParentCommunicationPreferences(params: {
    instituteId: string;
    studentAccountId: string;
    whatsappOptIn: boolean;
    smsOptIn: boolean;
    voiceOptIn: boolean;
    actorUserId: string;
  }): ConsentRecord {
    const acc = this.feeAccounts.get(params.studentAccountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Student fee account not found.');
    }
    const digits = acc.phone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) {
      throw new Error('Valid 10-digit guardian phone required on account.');
    }
    const optOutChannels: Array<'WhatsApp' | 'SMS' | 'Call'> = [];
    if (!params.whatsappOptIn) optOutChannels.push('WhatsApp');
    if (!params.smsOptIn) optOutChannels.push('SMS');
    if (!params.voiceOptIn) optOutChannels.push('Call');

    const record = this.upsertConsent({
      instituteId: params.instituteId,
      guardianPhone: digits,
      guardianName: acc.guardianName,
      whatsappOptIn: params.whatsappOptIn,
      smsOptIn: params.smsOptIn,
      voiceOptIn: params.voiceOptIn,
      guardianVerifiedForMinor: true,
      optOutChannels,
      actorUserId: params.actorUserId,
      actorRole: 'Parent',
    });
    return record;
  }

  saveInstallmentPlan(params: {
    instituteId: string;
    accountId: string;
    count: number;
    startDate: string;
    intervalDays?: number;
    actorUserId: string;
    actorRole: string;
  }): { plan: PersistedInstallmentPlan; items: FeeInstallmentPlanItem[] } {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const schedule = buildInstallmentSchedule({
      totalFee: acc.totalFee,
      concessionAmount: acc.concessionAmount,
      count: params.count,
      startDate: params.startDate,
      intervalDays: params.intervalDays,
    });
    const plan: PersistedInstallmentPlan = {
      accountId: acc.id,
      instituteId: params.instituteId,
      count: schedule.length,
      startDate: params.startDate,
      intervalDays: params.intervalDays ?? 30,
      updatedAt: new Date().toISOString(),
      updatedBy: params.actorUserId,
    };
    this.installmentPlans.set(acc.id, plan);
    const items = allocatePaidToInstallments({ schedule, paidAmount: acc.paidAmount });
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.installment_plan_saved',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Saved ${plan.count}-installment fee schedule starting ${plan.startDate}.`,
    });
    this.flush();
    return { plan, items };
  }

  getInstallmentScheduleForAccount(
    instituteId: string,
    accountId: string,
  ): { plan: PersistedInstallmentPlan | null; items: FeeInstallmentPlanItem[] } {
    const acc = this.feeAccounts.get(accountId);
    if (!acc || acc.instituteId !== instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const existing = this.installmentPlans.get(acc.id) ?? null;
    if (!existing) {
      const schedule = buildInstallmentSchedule({
        totalFee: acc.totalFee,
        concessionAmount: acc.concessionAmount,
        count: 1,
        startDate: acc.dueDate,
      });
      return {
        plan: null,
        items: allocatePaidToInstallments({ schedule, paidAmount: acc.paidAmount }),
      };
    }
    const schedule = buildInstallmentSchedule({
      totalFee: acc.totalFee,
      concessionAmount: acc.concessionAmount,
      count: existing.count,
      startDate: existing.startDate,
      intervalDays: existing.intervalDays,
    });
    return {
      plan: existing,
      items: allocatePaidToInstallments({ schedule, paidAmount: acc.paidAmount }),
    };
  }

  exportInstitutionArchive(params: { instituteId: string; actorUserId: string; actorRole: string }) {
    const institute = this.institutes.get(params.instituteId);
    if (!institute) throw new Error('Institute not found.');
    const members = this.listMemberships(params.instituteId).map((m) => ({
      id: m.id,
      userId: m.userId,
      email: m.email,
      displayName: m.displayName,
      role: m.role,
      status: m.status,
      branchIds: m.branchIds,
      createdAt: m.createdAt,
    }));
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      institute,
      branches: this.listBranches(params.instituteId),
      sessions: this.listSessions(params.instituteId),
      members,
      leads: this.listLeads(params.instituteId),
      feeAccounts: this.listFeeAccounts(params.instituteId),
      payments: this.listReceipts(params.instituteId),
      refunds: this.listRefunds(params.instituteId),
      installmentPlans: Array.from(this.installmentPlans.values()).filter(
        (p) => p.instituteId === params.instituteId,
      ),
      tasks: this.listTasks(params.instituteId),
      interactions: this.listInteractions(params.instituteId),
      consents: this.listConsents(params.instituteId),
      parentRequests: this.listParentRequests(params.instituteId),
      supportTickets: this.listSupportTickets(params.instituteId),
      subscription: this.getSubscription(params.instituteId),
      auditLogs: this.listAuditLogs(params.instituteId),
    };
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'tenant.full_archive_exported',
      targetType: 'institute',
      targetId: params.instituteId,
      summary: `Exported complete portable institution JSON archive (${payload.leads.length} leads, ${payload.feeAccounts.length} fee accounts).`,
    });
    this.flush();
    return payload;
  }

  createPaymentIntent(params: {
    instituteId: string;
    accountId: string;
    amount: number;
    providerConfigured?: boolean;
    actorUserId: string;
    actorRole: string;
  }): PaymentIntentRecord {
    const acc = this.feeAccounts.get(params.accountId);
    if (!acc || acc.instituteId !== params.instituteId) {
      throw new Error('Fee account not found in tenant.');
    }
    const amountPaise = asPaise(params.amount);
    const duePaise = asPaise(computeFeeDue(acc));
    if (amountPaise <= 0 || amountPaise > duePaise) {
      throw new Error('Payment intent amount must be positive and not exceed net fee due.');
    }
    const now = new Date().toISOString();
    const intent: PaymentIntentRecord = {
      id: `pint-${randomUUID()}`,
      instituteId: params.instituteId,
      accountId: acc.id,
      amountPaise,
      currency: 'INR',
      status: 'initiated',
      provider: params.providerConfigured ? 'razorpay' : 'unconfigured',
      createdAt: now,
      updatedAt: now,
      createdBy: params.actorUserId,
    };
    this.paymentIntents.set(intent.id, intent);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.payment_intent_initiated',
      targetType: 'feeAccount',
      targetId: acc.id,
      summary: `Initiated unverified payment intent ₹${amountPaise / 100} (${intent.provider}).`,
    });
    this.flush();
    return intent;
  }

  listPaymentIntents(instituteId: string): PaymentIntentRecord[] {
    return Array.from(this.paymentIntents.values()).filter((i) => i.instituteId === instituteId);
  }

  addCourse(params: {
    instituteId: string;
    name: string;
    batchCode: string;
    annualFeeInr: number;
    actorUserId: string;
    actorRole: string;
  }): CourseCatalogEntry {
    const cleanName = params.name.trim().slice(0, 120);
    const cleanBatch = params.batchCode.trim().slice(0, 60);
    const annualFeeInr = Math.max(0, Math.round(Number(params.annualFeeInr || 0)));
    if (cleanName.length < 2) throw new Error('Course name must be at least 2 characters.');
    const course: CourseCatalogEntry = {
      id: `crs-${randomUUID()}`,
      instituteId: params.instituteId,
      name: cleanName,
      batchCode: cleanBatch || 'DEFAULT',
      annualFeeInr,
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.courses.set(course.id, course);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'course.created',
      targetType: 'course',
      targetId: course.id,
      summary: `Added course catalog item ${course.name} (₹${course.annualFeeInr}).`,
    });
    this.flush();
    return course;
  }

  listCourses(instituteId: string): CourseCatalogEntry[] {
    return Array.from(this.courses.values()).filter((c) => c.instituteId === instituteId);
  }

  runRetentionSweep(params: {
    instituteId: string;
    olderThanDays: number;
    dryRun: boolean;
    now?: Date;
    actorUserId: string;
    actorRole: string;
  }): {
    dryRun: boolean;
    olderThanDays: number;
    eligibleLeadsCount: number;
    affectedLeadIds: string[];
    preservedFinancialAccounts: number;
  } {
    const days = Math.trunc(params.olderThanDays);
    if (!Number.isFinite(days) || days < 30 || days > 3650) {
      throw new Error('Retention threshold must be between 30 and 3650 days.');
    }
    const cutoffMs = (params.now ?? new Date()).getTime() - days * 86400000;
    const eligible = this.listLeads(params.instituteId).filter(
      (lead) =>
        (lead.stage === 'Lost' || lead.stage === 'Nurture') &&
        lead.studentName !== '[REDACTED]' &&
        Date.parse(lead.createdAt) < cutoffMs,
    );
    const preservedFinancialAccounts = this.listFeeAccounts(params.instituteId).length;

    if (!params.dryRun && eligible.length > 0) {
      for (const lead of eligible) {
        this.leads.set(lead.id, {
          ...lead,
          studentName: '[REDACTED]',
          guardianName: '[REDACTED]',
          phone: '[REDACTED]',
          lastNote: `Anonymized by ${days}-day DPDP retention sweep.`,
        });
      }
      this.logAudit({
        instituteId: params.instituteId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'privacy.retention_sweep_executed',
        targetType: 'institute',
        targetId: params.instituteId,
        summary: `Retention sweep (${days}d) anonymized ${eligible.length} expired non-enrolled lead(s); preserved ${preservedFinancialAccounts} statutory financial ledger(s).`,
      });
      this.flush();
    }

    return {
      dryRun: params.dryRun,
      olderThanDays: days,
      eligibleLeadsCount: eligible.length,
      affectedLeadIds: eligible.map((l) => l.id),
      preservedFinancialAccounts,
    };
  }

  getOnboardingChecklist(instituteId: string): TenantOnboardingChecklist {
    return (
      this.onboardingChecklists.get(instituteId) ?? {
        instituteId,
        version: 0,
        items: {},
        updatedAt: '',
        updatedBy: '',
      }
    );
  }

  saveOnboardingChecklist(params: {
    instituteId: string;
    expectedVersion: number;
    items: Record<string, boolean>;
    actorUserId: string;
    actorRole: string;
  }): TenantOnboardingChecklist {
    const existing = this.onboardingChecklists.get(params.instituteId);
    const currentVersion = existing?.version ?? 0;
    if (params.expectedVersion !== currentVersion) {
      throw Object.assign(
        new Error(`Onboarding checklist version conflict: expected ${params.expectedVersion}, current is ${currentVersion}.`),
        {
          statusCode: 409,
          code: 'ONBOARDING_VERSION_CONFLICT',
          currentVersion,
          expectedVersion: params.expectedVersion,
        },
      );
    }

    const sanitizedItems: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(params.items).slice(0, 32)) {
      const cleanKey = key.trim().slice(0, 48);
      if (!cleanKey || ['__proto__', 'constructor', 'prototype'].includes(cleanKey)) continue;
      sanitizedItems[cleanKey] = Boolean(value);
    }

    const next: TenantOnboardingChecklist = {
      instituteId: params.instituteId,
      version: currentVersion + 1,
      items: sanitizedItems,
      updatedAt: new Date().toISOString(),
      updatedBy: params.actorUserId,
    };
    this.onboardingChecklists.set(params.instituteId, next);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'onboarding.checklist_updated',
      targetType: 'onboarding',
      targetId: params.instituteId,
      summary: `Updated onboarding readiness checklist to revision v${next.version}.`,
    });
    this.flush();
    return next;
  }

  getLead(instituteId: string, leadId: string): LeadRecord | undefined {
    const lead = this.leads.get(leadId);
    if (!lead || lead.instituteId !== instituteId) return undefined;
    return lead;
  }

  getFeeAccount(instituteId: string, accountId: string): FeeAccountRecord | undefined {
    const acc = this.feeAccounts.get(accountId);
    if (!acc || acc.instituteId !== instituteId) return undefined;
    return acc;
  }

  getReceiptDetailsForAccess(params: {
    instituteId: string;
    receiptId: string;
    linkedStudentIds?: string[];
  }): { receipt: ServerPaymentReceipt; account: FeeAccountRecord; institute: Institute } | null {
    const receipt = this.payments.get(params.receiptId);
    if (!receipt || receipt.instituteId !== params.instituteId) return null;
    const account = this.feeAccounts.get(receipt.accountId);
    const institute = this.institutes.get(params.instituteId);
    if (!account || !institute) return null;
    if (params.linkedStudentIds && !params.linkedStudentIds.includes(account.id)) {
      return null;
    }
    return { receipt, account, institute };
  }

  requestLeadStageApproval(params: {
    instituteId: string;
    leadId: string;
    toStage: LeadStage;
    reason: string;
    actorUserId: string;
    actorRole: string;
  }): PersistedStageApprovalRequest {
    const lead = this.leads.get(params.leadId);
    if (!lead || lead.instituteId !== params.instituteId) {
      throw new Error('Lead not found in tenant.');
    }
    const reason = params.reason.trim().slice(0, 300);
    if (reason.length < 4) {
      throw new Error('Approval reason must be at least 4 characters.');
    }
    const reqRecord: PersistedStageApprovalRequest = {
      id: `stgreq-${randomUUID()}`,
      instituteId: params.instituteId,
      leadId: lead.id,
      studentName: lead.studentName,
      fromStage: lead.stage,
      toStage: params.toStage,
      reason,
      status: 'pending',
      requestedByUserId: params.actorUserId,
      requestedAt: new Date().toISOString(),
    };
    this.stageApprovalRequests.set(reqRecord.id, reqRecord);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'lead.stage_approval_requested',
      targetType: 'lead',
      targetId: lead.id,
      summary: `Requested manager approval to move ${lead.studentName} from ${lead.stage} to ${params.toStage}.`,
    });
    this.flush();
    return reqRecord;
  }

  listStageApprovalRequests(instituteId: string): PersistedStageApprovalRequest[] {
    return Array.from(this.stageApprovalRequests.values())
      .filter((r) => r.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
  }

  decideStageApprovalRequest(params: {
    instituteId: string;
    requestId: string;
    decision: 'approved' | 'rejected';
    decisionNote?: string;
    actorUserId: string;
    actorRole: string;
  }): { request: PersistedStageApprovalRequest; lead?: LeadRecord } {
    const reqRecord = this.stageApprovalRequests.get(params.requestId);
    if (!reqRecord || reqRecord.instituteId !== params.instituteId) {
      throw new Error('Stage approval request not found in tenant.');
    }
    if (reqRecord.status !== 'pending') {
      throw new Error(`Stage approval request already ${reqRecord.status}.`);
    }
    const nowIso = new Date().toISOString();
    const note = params.decisionNote?.trim().slice(0, 300) || reqRecord.reason;
    let updatedLead: LeadRecord | undefined;
    if (params.decision === 'approved') {
      updatedLead = this.advanceLeadStage({
        instituteId: params.instituteId,
        leadId: reqRecord.leadId,
        nextStage: reqRecord.toStage,
        note: `Manager approved transition (${reqRecord.fromStage} -> ${reqRecord.toStage}): ${note}`,
        lostReason: reqRecord.toStage === 'Lost' ? note : undefined,
        managerApproved: true,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
      });
    }
    const nextReq: PersistedStageApprovalRequest = {
      ...reqRecord,
      status: params.decision,
      decidedByUserId: params.actorUserId,
      decidedAt: nowIso,
      decisionNote: note,
    };
    this.stageApprovalRequests.set(reqRecord.id, nextReq);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.decision === 'approved' ? 'lead.stage_approval_approved' : 'lead.stage_approval_rejected',
      targetType: 'lead',
      targetId: reqRecord.leadId,
      summary: `${params.decision === 'approved' ? 'Approved' : 'Rejected'} stage change ${reqRecord.fromStage} -> ${reqRecord.toStage}.`,
    });
    this.flush();
    return { request: nextReq, lead: updatedLead };
  }

  createSupportImpersonationGrant(params: {
    instituteId: string;
    supportTicketId: string;
    grantedToSuperAdminUid: string;
    ttlMinutes?: number;
    actorUserId: string;
    actorRole: string;
  }): PersistedSupportImpersonationGrant {
    const ticket = this.supportTickets.get(params.supportTicketId);
    if (!ticket || ticket.instituteId !== params.instituteId) {
      throw new Error('Support ticket not found in tenant. Impersonation grants must reference an open ticket.');
    }
    const superAdminUid = params.grantedToSuperAdminUid.trim().slice(0, 128);
    if (!superAdminUid) {
      throw new Error('Target EduYield Super Admin UID is required.');
    }
    const clampedMinutes = Math.max(15, Math.min(240, Math.round(params.ttlMinutes ?? 60)));
    const nowMs = Date.now();
    const grant: PersistedSupportImpersonationGrant = {
      grantId: `supgrant-${randomUUID()}`,
      instituteId: params.instituteId,
      supportTicketId: ticket.id,
      approvedByOwnerUserId: params.actorUserId,
      grantedToSuperAdminUid: superAdminUid,
      scope: 'read_only_diagnostics',
      expiresAtIso: new Date(nowMs + clampedMinutes * 60_000).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    };
    this.supportGrants.set(grant.grantId, grant);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'support.impersonation_grant_created',
      targetType: 'supportTicket',
      targetId: ticket.id,
      summary: `Granted ${clampedMinutes}m read-only diagnostic support access (${grant.grantId}) for Super Admin.`,
    });
    this.flush();
    return grant;
  }

  revokeSupportImpersonationGrant(params: {
    instituteId: string;
    grantId: string;
    actorUserId: string;
    actorRole: string;
  }): PersistedSupportImpersonationGrant {
    const grant = this.supportGrants.get(params.grantId);
    if (!grant || grant.instituteId !== params.instituteId) {
      throw new Error('Support access grant not found in tenant.');
    }
    const updated: PersistedSupportImpersonationGrant = {
      ...grant,
      revokedAtIso: new Date().toISOString(),
      revokedByUserId: params.actorUserId,
    };
    this.supportGrants.set(grant.grantId, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'support.impersonation_grant_revoked',
      targetType: 'supportTicket',
      targetId: grant.supportTicketId,
      summary: `Revoked read-only diagnostic support grant ${grant.grantId}.`,
    });
    this.flush();
    return updated;
  }

  listSupportImpersonationGrants(instituteId: string): PersistedSupportImpersonationGrant[] {
    return Array.from(this.supportGrants.values())
      .filter((g) => g.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  getActiveSupportGrant(instituteId: string, superAdminUid: string): PersistedSupportImpersonationGrant | null {
    const grants = Array.from(this.supportGrants.values()).filter(
      (g) => g.instituteId === instituteId && g.grantedToSuperAdminUid === superAdminUid,
    );
    return grants.find((g) => isSupportImpersonationGrantActive(g)) ?? null;
  }

  recordSettlementReconciliation(params: {
    instituteId: string;
    utrNumber: string;
    settlementAmountPaise: number;
    receiptIds: string[];
    actorUserId: string;
    actorRole: string;
  }): SettlementReconciliationRecord {
    const utr = params.utrNumber.trim().toUpperCase().slice(0, 64);
    if (utr.length < 4) throw new Error('Valid bank UTR / settlement reference is required.');
    if (!Number.isFinite(params.settlementAmountPaise) || params.settlementAmountPaise <= 0 || !Number.isInteger(params.settlementAmountPaise)) {
      throw new Error('Settlement amount must be a positive integer paise value.');
    }
    const targetPaise = params.settlementAmountPaise;
    let matchedReceiptsPaise = 0;
    const validIds: string[] = [];

    for (const rId of params.receiptIds.slice(0, 200)) {
      const rec = this.payments.get(rId);
      if (!rec || rec.instituteId !== params.instituteId) continue;
      validIds.push(rec.id);
      matchedReceiptsPaise += asPaise(rec.amount);
    }

    const isMatched = validIds.length > 0 && matchedReceiptsPaise === targetPaise;
    if (isMatched) {
      for (const rId of validIds) {
        const rec = this.payments.get(rId);
        if (!rec) continue;
        this.payments.set(rId, { ...rec, verified: true });
        const acc = this.feeAccounts.get(rec.accountId);
        if (acc && acc.reconciliationStatus !== 'Matched') {
          this.feeAccounts.set(acc.id, { ...acc, reconciliationStatus: 'Matched' });
        }
      }
    }

    const record: SettlementReconciliationRecord = {
      id: `stl-${randomUUID()}`,
      instituteId: params.instituteId,
      utrNumber: utr,
      settlementAmountPaise: targetPaise,
      matchedReceiptsPaise,
      paymentIds: validIds,
      status: isMatched ? 'matched' : 'exception',
      exceptionReason: isMatched
        ? undefined
        : validIds.length === 0
          ? 'No valid tenant receipts found in settlement batch.'
          : `UTR settlement ${targetPaise} paise != receipts sum ${matchedReceiptsPaise} paise.`,
      reconciledAt: new Date().toISOString(),
      reconciledBy: params.actorUserId,
    };
    this.settlementReconciliations.set(record.id, record);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: isMatched ? 'fee.settlement_reconciled' : 'fee.settlement_exception',
      targetType: 'settlement',
      targetId: record.id,
      summary: `UTR ${utr}: ${record.status} (${matchedReceiptsPaise}/${targetPaise} paise across ${validIds.length} receipt(s)).`,
    });
    this.flush();
    return record;
  }

  listSettlementReconciliations(instituteId: string): SettlementReconciliationRecord[] {
    return Array.from(this.settlementReconciliations.values())
      .filter((s) => s.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.reconciledAt) - Date.parse(a.reconciledAt));
  }

  applyInboundMessagingOptOutOrReply(params: {
    instituteId: string;
    phone: string;
    channel: 'WhatsApp' | 'SMS';
    bodyText: string;
    inboundMessageId: string;
  }): { duplicate: boolean; optedOut: boolean; consentUpdated: boolean } {
    const idempKey = `inbound:${params.instituteId}:${params.inboundMessageId}`;
    if (this.webhookIdempotency.has(idempKey)) {
      return { duplicate: true, optedOut: false, consentUpdated: false };
    }
    this.webhookIdempotency.add(idempKey);
    const digits = normalizeIndianMobile(params.phone);
    if (!digits) {
      this.flush();
      return { duplicate: false, optedOut: false, consentUpdated: false };
    }
    const cleanText = params.bodyText.trim().slice(0, 500);
    const optedOut = /\b(stop|unsubscribe|optout|opt-out|cancel)\b/i.test(cleanText);
    const consKey = `${params.instituteId}:${digits}`;
    const existing = this.consents.get(consKey);

    if (optedOut) {
      const nextOptOuts = new Set<'WhatsApp' | 'SMS' | 'Call'>(existing?.optOutChannels ?? []);
      nextOptOuts.add(params.channel);
      const updatedConsent: ConsentRecord = {
        id: existing?.id ?? `cons-${digits}`,
        instituteId: params.instituteId,
        guardianPhone: digits,
        guardianName: existing?.guardianName ?? 'Parent / Guardian',
        whatsappOptIn: params.channel === 'WhatsApp' ? false : (existing?.whatsappOptIn ?? false),
        smsOptIn: params.channel === 'SMS' ? false : (existing?.smsOptIn ?? false),
        voiceOptIn: existing?.voiceOptIn ?? false,
        guardianVerifiedForMinor: existing?.guardianVerifiedForMinor ?? false,
        optOutChannels: Array.from(nextOptOuts),
        updatedAt: new Date().toISOString(),
        updatedBy: 'system:inbound_webhook',
      };
      this.consents.set(consKey, updatedConsent);
      this.logAudit({
        instituteId: params.instituteId,
        actorUserId: 'system:inbound_webhook',
        actorRole: 'system',
        action: 'privacy.inbound_optout_applied',
        targetType: 'consent',
        targetId: updatedConsent.id,
        summary: `Applied automated ${params.channel} opt-out from inbound parent keyword.`,
      });
    } else {
      this.interactions.set(`int-${randomUUID()}`, {
        id: `int-${randomUUID()}`,
        instituteId: params.instituteId,
        entityId: digits,
        entityType: 'fee',
        channel: params.channel,
        actor: 'Parent Inbound',
        outcome: 'Inbound reply received',
        summary: cleanText || '(Empty inbound message)',
        timestamp: new Date().toISOString(),
      });
    }

    this.flush();
    return { duplicate: false, optedOut, consentUpdated: optedOut };
  }

  ensureLaunchGatesInitialized(defaults: Array<import('./launchGateRegistry.ts').LaunchBlockerRecord>) {
    let changed = false;
    for (const def of defaults) {
      if (!this.launchGates.has(def.blockerId)) {
        this.launchGates.set(def.blockerId, def);
        changed = true;
      }
    }
    if (changed && this.launchGates.size === defaults.length && this.launchGateAuditTrail.length === 0) {
      // Initialized cleanly in memory; persisted alongside next tenant mutation
    }
  }

  listLaunchGates(): Array<import('./launchGateRegistry.ts').LaunchBlockerRecord> {
    return Array.from(this.launchGates.values()).sort((a, b) => a.blockerId.localeCompare(b.blockerId));
  }

  getLaunchGateMap(): Map<import('./launchGateRegistry.ts').LaunchBlockerId, import('./launchGateRegistry.ts').LaunchBlockerRecord> {
    return new Map(this.launchGates) as Map<
      import('./launchGateRegistry.ts').LaunchBlockerId,
      import('./launchGateRegistry.ts').LaunchBlockerRecord
    >;
  }

  listLaunchGateAuditTrail(): Array<import('./launchGateRegistry.ts').LaunchGateAuditEntry> {
    return [...this.launchGateAuditTrail];
  }

  saveLaunchGateUpdate(
    updated: import('./launchGateRegistry.ts').LaunchBlockerRecord,
    auditEntry: import('./launchGateRegistry.ts').LaunchGateAuditEntry,
  ) {
    this.launchGates.set(updated.blockerId, updated);
    this.launchGateAuditTrail.unshift(auditEntry);
    if (this.launchGateAuditTrail.length > 500) {
      this.launchGateAuditTrail.length = 500;
    }
    this.logAudit({
      instituteId: 'platform',
      actorUserId: auditEntry.changedByUserId,
      actorRole: 'EduYield Super Administrator',
      action: 'platform.launch_gate_updated',
      targetType: 'launchGate',
      targetId: updated.blockerId,
      summary: `${updated.blockerId} transitioned ${auditEntry.fromStatus} -> ${auditEntry.toStatus} (Reviewer: ${auditEntry.reviewer || 'unassigned'}).`,
    });
    this.flush();
  }

  getDataClassification(instituteId: string): TenantDataClassification {
    return this.dataClassifications.get(instituteId) ?? 'synthetic';
  }

  setDataClassification(params: {
    instituteId: string;
    classification: TenantDataClassification;
    actorUserId: string;
    actorRole: string;
  }): TenantDataClassification {
    if (!this.institutes.has(params.instituteId)) {
      throw new Error('Institute not found.');
    }
    this.dataClassifications.set(params.instituteId, params.classification);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'tenant.data_classification_updated',
      targetType: 'institute',
      targetId: params.instituteId,
      summary: `Set workspace data classification to ${params.classification}.`,
    });
    this.flush();
    return params.classification;
  }

  correctDsarSubject(params: {
    instituteId: string;
    phone: string;
    studentName?: string;
    guardianName?: string;
    courseInterest?: string;
    reason: string;
    actorUserId: string;
    actorRole: string;
  }): { updatedLeads: number; updatedFeeAccounts: number } {
    const digits = normalizeIndianMobile(params.phone);
    if (!digits) throw new Error('Valid 10-digit Indian mobile number required for DSAR correction.');
    const cleanReason = params.reason.trim().slice(0, 240);
    if (cleanReason.length < 4) throw new Error('A correction reason (min 4 characters) is required for audit trail.');
    const cleanStudent = params.studentName?.trim().slice(0, 120);
    const cleanGuardian = params.guardianName?.trim().slice(0, 120);
    const cleanCourse = params.courseInterest?.trim().slice(0, 100);
    if (!cleanStudent && !cleanGuardian && !cleanCourse) {
      throw new Error('Provide at least one corrected field (studentName, guardianName, or courseInterest).');
    }

    let updatedLeads = 0;
    for (const [id, lead] of this.leads.entries()) {
      if (lead.instituteId === params.instituteId && lead.phone.replace(/\D/g, '').slice(-10) === digits) {
        this.leads.set(id, {
          ...lead,
          studentName: cleanStudent || lead.studentName,
          guardianName: cleanGuardian || lead.guardianName,
          courseInterest: cleanCourse || lead.courseInterest,
          lastNote: `DSAR correction applied: ${cleanReason}`,
        });
        updatedLeads += 1;
      }
    }

    let updatedFeeAccounts = 0;
    for (const [id, acc] of this.feeAccounts.entries()) {
      if (acc.instituteId === params.instituteId && acc.phone.replace(/\D/g, '').slice(-10) === digits) {
        this.feeAccounts.set(id, {
          ...acc,
          studentName: cleanStudent || acc.studentName,
          guardianName: cleanGuardian || acc.guardianName,
        });
        updatedFeeAccounts += 1;
      }
    }

    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'privacy.dsar_corrected',
      targetType: 'guardian_phone',
      targetId: `***${digits.slice(-4)}`,
      summary: `Corrected ${updatedLeads} lead(s) and ${updatedFeeAccounts} fee account(s): ${cleanReason}`,
    });
    this.flush();
    return { updatedLeads, updatedFeeAccounts };
  }

  getPaymentMerchantConfig(instituteId: string): MerchantPaymentConfig | null {
    return this.merchantPaymentConfigs.get(instituteId) ?? null;
  }

  setPaymentMerchantConfig(params: {
    instituteId: string;
    provider: 'razorpay' | 'cashfree';
    merchantId: string;
    settlementAccountLast4: string;
    accountHolderName: string;
    sandboxMode: boolean;
    directSettlementVerified: boolean;
    actorUserId: string;
    actorRole: string;
  }): MerchantPaymentConfig {
    if (!this.institutes.has(params.instituteId)) throw new Error('Institute not found.');
    const merchantId = params.merchantId.trim().slice(0, 80);
    const last4 = params.settlementAccountLast4.replace(/\D/g, '').slice(-4);
    const holder = params.accountHolderName.trim().slice(0, 120);
    if (merchantId.length < 4 || last4.length !== 4 || holder.length < 3) {
      throw new Error('Valid provider merchantId, 4-digit settlement account suffix, and legal holder name required.');
    }
    const cfg: MerchantPaymentConfig = {
      instituteId: params.instituteId,
      provider: params.provider,
      merchantId,
      settlementAccountLast4: last4,
      accountHolderName: holder,
      sandboxMode: Boolean(params.sandboxMode),
      directSettlementVerified: Boolean(params.directSettlementVerified),
      updatedAtIso: new Date().toISOString(),
      updatedBy: params.actorUserId,
    };
    this.merchantPaymentConfigs.set(params.instituteId, cfg);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'integrations.payment_merchant_updated',
      targetType: 'paymentConfig',
      targetId: params.instituteId,
      summary: `Configured ${cfg.provider} merchant ${cfg.merchantId} (Direct A/C ***${cfg.settlementAccountLast4}, sandbox=${cfg.sandboxMode}).`,
    });
    this.flush();
    return cfg;
  }

  transitionRefundStatus(params: {
    instituteId: string;
    refundId: string;
    status: 'processed' | 'failed';
    reason?: string;
    actorUserId: string;
    actorRole: string;
  }): RefundRecord {
    const existing = this.refunds.get(params.refundId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Refund record not found in tenant.');
    }
    const current = existing.status ?? 'processed';
    if (current === params.status) {
      return existing;
    }
    if (current === 'processed' && params.status === 'failed') {
      throw new Error('Processed refunds cannot move backward to failed; record an explicit adjustment instead.');
    }
    const updated: RefundRecord = {
      ...existing,
      status: params.status,
      statusUpdatedAt: new Date().toISOString(),
      statusUpdatedBy: params.actorUserId,
    };
    this.refunds.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'fee.refund_status_updated',
      targetType: 'refund',
      targetId: existing.id,
      summary: `Updated refund ${existing.reference} status ${current} -> ${params.status}${params.reason ? ` (${params.reason.slice(0, 120)})` : ''}.`,
    });
    this.flush();
    return updated;
  }

  getCommsChannelConfig(instituteId: string): CommsChannelConfig | null {
    return this.commsChannelConfigs.get(instituteId) ?? null;
  }

  setCommsChannelConfig(params: {
    instituteId: string;
    whatsappWabaId?: string;
    whatsappBspProvider?: string;
    metaBusinessVerified: boolean;
    traiDltPrincipalEntityId?: string;
    smsHeader?: string;
    verifiedEmailDomain?: string;
    emailFromAddress?: string;
    actorUserId: string;
    actorRole: string;
  }): CommsChannelConfig {
    if (!this.institutes.has(params.instituteId)) throw new Error('Institute not found.');
    const cfg: CommsChannelConfig = {
      instituteId: params.instituteId,
      whatsappWabaId: (params.whatsappWabaId || '').trim().slice(0, 80),
      whatsappBspProvider: (params.whatsappBspProvider || 'unconfigured').trim().slice(0, 60),
      metaBusinessVerified: Boolean(params.metaBusinessVerified),
      traiDltPrincipalEntityId: (params.traiDltPrincipalEntityId || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 32),
      smsHeader: (params.smsHeader || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 11),
      verifiedEmailDomain: (params.verifiedEmailDomain || '').trim().toLowerCase().slice(0, 120),
      emailFromAddress: (params.emailFromAddress || '').trim().toLowerCase().slice(0, 160),
      updatedAtIso: new Date().toISOString(),
      updatedBy: params.actorUserId,
    };
    this.commsChannelConfigs.set(params.instituteId, cfg);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'integrations.comms_config_updated',
      targetType: 'commsConfig',
      targetId: params.instituteId,
      summary: `Updated messaging config (MetaVerified=${cfg.metaBusinessVerified}, DLT=${cfg.traiDltPrincipalEntityId || 'unset'}, EmailDomain=${cfg.verifiedEmailDomain || 'unset'}).`,
    });
    this.flush();
    return cfg;
  }

  listB2bInvoiceDrafts(instituteId: string): B2bInvoiceDraftRecord[] {
    return Array.from(this.b2bInvoiceDrafts.values())
      .filter((d) => d.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso));
  }

  getB2bInvoiceDraft(instituteId: string, draftId: string): B2bInvoiceDraftRecord | null {
    const found = this.b2bInvoiceDrafts.get(draftId);
    return found && found.instituteId === instituteId ? found : null;
  }

  saveB2bInvoiceDraft(draft: B2bInvoiceDraftRecord, actorUserId: string, actorRole: string): B2bInvoiceDraftRecord {
    this.b2bInvoiceDrafts.set(draft.id, draft);
    this.logAudit({
      instituteId: draft.instituteId,
      actorUserId,
      actorRole,
      action: 'billing.b2b_draft_created',
      targetType: 'b2bInvoiceDraft',
      targetId: draft.id,
      summary: `Created ${draft.status} document ${draft.draftNumber} (Net ₹${(draft.netPayableAfterTdsPaise / 100).toFixed(2)}).`,
    });
    this.flush();
    return draft;
  }

  listB2bCreditNotes(instituteId: string): B2bCreditNoteRecord[] {
    return Array.from(this.b2bCreditNotes.values())
      .filter((c) => c.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso));
  }

  saveB2bCreditNote(note: B2bCreditNoteRecord, actorUserId: string, actorRole: string): B2bCreditNoteRecord {
    this.b2bCreditNotes.set(note.id, note);
    this.logAudit({
      instituteId: note.instituteId,
      actorUserId,
      actorRole,
      action: 'billing.b2b_credit_note_created',
      targetType: 'b2bCreditNote',
      targetId: note.id,
      summary: `Created ${note.status} credit note ${note.creditNoteNumber} (Total ₹${(note.totalCreditPaise / 100).toFixed(2)}).`,
    });
    this.flush();
    return note;
  }

  // ==================== EDUYIELD OS 2027 ERP METHODS ====================

  getModuleEntitlements(instituteId: string): InstituteModuleEntitlements {
    return this.moduleEntitlements.get(instituteId) ?? defaultModuleEntitlements();
  }

  updateInstituteSettings(params: {
    instituteId: string;
    segment?: Institute['segment'];
    deskMode?: Institute['deskMode'];
    entitlements?: Partial<InstituteModuleEntitlements>;
    actorUserId: string;
    actorRole: string;
  }): { institute: Institute; entitlements: InstituteModuleEntitlements } {
    const inst = this.institutes.get(params.instituteId);
    if (!inst) throw new Error('Institute not found.');
    const updatedInst: Institute = {
      ...inst,
      segment: params.segment ?? inst.segment,
      deskMode: params.deskMode ?? inst.deskMode,
    };
    this.institutes.set(inst.id, updatedInst);

    const prev = this.getModuleEntitlements(inst.id);
    const nextEnt: InstituteModuleEntitlements = {
      admissions: params.entitlements?.admissions ?? prev.admissions,
      fees: params.entitlements?.fees ?? prev.fees,
      students: params.entitlements?.students ?? prev.students,
      academics: params.entitlements?.academics ?? prev.academics,
      operations: params.entitlements?.operations ?? prev.operations,
      parent: params.entitlements?.parent ?? prev.parent,
    };
    this.moduleEntitlements.set(inst.id, nextEnt);

    this.logAudit({
      instituteId: inst.id,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'institute.settings_updated',
      targetType: 'institute',
      targetId: inst.id,
      summary: `Updated settings (segment=${updatedInst.segment}, modules=${Object.entries(nextEnt).filter(([, v]) => v).map(([k]) => k).join(',')}).`,
    });
    this.flush();
    return { institute: updatedInst, entitlements: nextEnt };
  }

  listClassesBatches(instituteId: string, branchIds?: string[]): ErpClassBatchRecord[] {
    return Array.from(this.classesBatches.values())
      .filter((c) => {
        if (c.instituteId !== instituteId) return false;
        if (branchIds && branchIds.length > 0 && c.branchId && !branchIds.includes(c.branchId)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  createClassBatch(params: {
    instituteId: string;
    branchId?: string;
    sessionLabel?: string;
    mode?: ErpClassMode;
    name: string;
    code?: string;
    capacity: number;
    annualFeeInr: number;
    homeroomTeacher?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpClassBatchRecord {
    const inst = this.institutes.get(params.instituteId);
    if (!inst) throw new Error('Institute not found.');
    const name = params.name.trim().slice(0, 120);
    if (name.length < 2) throw new Error('Class or batch name must be at least 2 characters.');
    const sessionLabel = (params.sessionLabel || '2026-27').trim().slice(0, 40) || '2026-27';
    const dup = this.listClassesBatches(params.instituteId).find(
      (c) => c.sessionLabel === sessionLabel && c.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (dup) throw new Error(`"${name}" already exists in session ${sessionLabel}.`);
    const capacity = Math.trunc(Number(params.capacity));
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 1000) {
      throw new Error('Capacity must be between 1 and 1000.');
    }
    const fee = Number(params.annualFeeInr);
    if (!Number.isFinite(fee) || fee < 0 || fee > 50_000_000) {
      throw new Error('Annual fee must be a valid non-negative INR amount.');
    }
    const mode: ErpClassMode =
      params.mode ?? (inst.segment === 'Coaching' || inst.segment === 'Skill Institute' ? 'Coaching' : 'School');
    const code = (params.code || name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10) || 'CLS').slice(0, 40);
    const rec: ErpClassBatchRecord = {
      id: `cls-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId,
      sessionLabel,
      mode,
      name,
      code,
      capacity,
      annualFeeInr: fee,
      homeroomTeacher: params.homeroomTeacher?.trim().slice(0, 120) || undefined,
      createdAt: new Date().toISOString(),
    };
    this.classesBatches.set(rec.id, rec);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.class_created',
      targetType: 'classBatch',
      targetId: rec.id,
      summary: `Created ${mode} unit "${name}" (capacity ${capacity}, session ${sessionLabel}).`,
    });
    this.flush();
    return rec;
  }

  listStudents(instituteId: string, branchIds?: string[]): ErpStudentRecord[] {
    return Array.from(this.erpStudents.values())
      .filter((s) => {
        if (s.instituteId !== instituteId) return false;
        if (branchIds && branchIds.length > 0 && (!s.branchId || !branchIds.includes(s.branchId))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.admissionNo.localeCompare(b.admissionNo));
  }

  createStudent(params: {
    instituteId: string;
    branchId?: string;
    classBatchId?: string;
    classBatchName?: string;
    sessionLabel?: string;
    originLeadId?: string;
    studentName: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail?: string;
    rollNo?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpStudentRecord {
    const inst = this.institutes.get(params.instituteId);
    if (!inst) throw new Error('Institute not found.');
    const studentName = params.studentName.trim().slice(0, 120);
    const guardianName = params.guardianName.trim().slice(0, 120);
    if (studentName.length < 2 || guardianName.length < 2) {
      throw new Error('Student and guardian names must be at least 2 characters.');
    }
    const phoneDigits = normalizeIndianMobile(params.guardianPhone);
    if (!phoneDigits) {
      throw new Error('Valid 10-digit Indian guardian mobile number is required.');
    }

    if (params.originLeadId) {
      const existingByLead = this.listStudents(params.instituteId).find(
        (s) => s.originLeadId === params.originLeadId,
      );
      if (existingByLead) {
        return existingByLead;
      }
    }

    let cls = params.classBatchId ? this.classesBatches.get(params.classBatchId) : undefined;
    if (cls && cls.instituteId !== params.instituteId) {
      throw new Error('Class or batch not found in tenant.');
    }
    const sessionLabel = (params.sessionLabel || cls?.sessionLabel || '2026-27').trim().slice(0, 40);
    const classBatchName = (cls?.name || params.classBatchName || 'General Batch').trim().slice(0, 120);

    if (cls) {
      const enrolledInClass = this.listStudents(params.instituteId).filter(
        (s) => s.classBatchId === cls.id && s.status === 'active',
      ).length;
      if (enrolledInClass >= cls.capacity) {
        throw new Error(`Capacity reached for "${cls.name}" (${cls.capacity} seats).`);
      }
    }

    const existingCount = this.listStudents(params.instituteId).length;
    const now = new Date().toISOString();
    const record: ErpStudentRecord = {
      id: `stu-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId ?? cls?.branchId,
      classBatchId: cls?.id,
      originLeadId: params.originLeadId,
      admissionNo: normalizeAdmissionNo(existingCount + 1, sessionLabel),
      studentName,
      guardianName,
      guardianPhone: `+91 ${phoneDigits}`,
      guardianEmail: params.guardianEmail?.trim().toLowerCase().slice(0, 200) || undefined,
      sessionLabel,
      classBatchName,
      rollNo: params.rollNo?.trim().slice(0, 32) || String(existingCount + 1),
      status: 'active',
      enrolledAt: now,
      updatedAt: now,
    };
    this.erpStudents.set(record.id, record);
    this.institutes.set(inst.id, { ...inst, activeStudents: Math.max(inst.activeStudents, existingCount + 1) });
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'sis.student_enrolled',
      targetType: 'student',
      targetId: record.id,
      summary: `Enrolled student ${record.studentName} (${record.admissionNo}) into ${record.classBatchName}.`,
    });
    this.flush();
    return record;
  }

  enrollLeadIntoStudent(params: {
    instituteId: string;
    leadId: string;
    classBatchId?: string;
    createFeeAccount?: boolean;
    totalFeeInr?: number;
    actorUserId: string;
    actorRole: string;
  }): { student: ErpStudentRecord; lead: LeadRecord; feeAccount?: FeeAccountRecord; alreadyEnrolled: boolean } {
    const lead = this.leads.get(params.leadId);
    if (!lead || lead.instituteId !== params.instituteId) {
      throw new Error('Lead not found in tenant.');
    }

    const existingStudent = this.listStudents(params.instituteId).find((s) => s.originLeadId === lead.id);
    if (existingStudent) {
      const existingFee = this.listFeeAccounts(params.instituteId).find(
        (f) =>
          normalizeIndianMobile(f.phone) === normalizeIndianMobile(existingStudent.guardianPhone) &&
          f.studentName.trim().toLowerCase() === existingStudent.studentName.trim().toLowerCase(),
      );
      return { student: existingStudent, lead, feeAccount: existingFee, alreadyEnrolled: true };
    }

    let cls = params.classBatchId ? this.classesBatches.get(params.classBatchId) : undefined;
    if (!cls) {
      cls = this.listClassesBatches(params.instituteId).find(
        (c) => c.name.trim().toLowerCase() === lead.courseInterest.trim().toLowerCase(),
      );
    }
    if (!cls) {
      cls = this.createClassBatch({
        instituteId: params.instituteId,
        branchId: lead.branchId,
        name: lead.courseInterest || 'Admissions Intake Cohort',
        capacity: 60,
        annualFeeInr: Math.max(0, lead.feeValue || 0),
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
      });
    }

    const student = this.createStudent({
      instituteId: params.instituteId,
      branchId: lead.branchId ?? cls.branchId,
      classBatchId: cls.id,
      classBatchName: cls.name,
      sessionLabel: cls.sessionLabel,
      originLeadId: lead.id,
      studentName: lead.studentName,
      guardianName: lead.guardianName,
      guardianPhone: lead.phone,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
    });

    const now = new Date().toISOString();
    const updatedLead: LeadRecord = {
      ...lead,
      stage: 'Admitted',
      firstContactedAt: lead.firstContactedAt ?? now,
      responseMinutes: lead.responseMinutes ?? 0,
      lastNote: `Converted to Student ${student.admissionNo} (${student.classBatchName}).`,
    };
    this.leads.set(lead.id, updatedLead);
    const intId = `int-${randomUUID()}`;
    this.interactions.set(intId, {
      id: intId,
      instituteId: params.instituteId,
      entityId: lead.id,
      entityType: 'lead',
      channel: 'Call',
      outcome: 'Admitted & Enrolled',
      summary: `Atomic Admission Conversion -> Student ${student.admissionNo} (${student.classBatchName}).`,
      timestamp: now,
      actor: params.actorUserId,
    });

    let feeAccount = this.listFeeAccounts(params.instituteId).find(
      (f) =>
        normalizeIndianMobile(f.phone) === normalizeIndianMobile(student.guardianPhone) &&
        f.studentName.trim().toLowerCase() === student.studentName.trim().toLowerCase() &&
        f.classBatch.trim().toLowerCase() === student.classBatchName.trim().toLowerCase(),
    );
    const feeTotal = params.totalFeeInr ?? (lead.feeValue > 0 ? lead.feeValue : cls.annualFeeInr);
    if (params.createFeeAccount !== false && !feeAccount && feeTotal > 0) {
      feeAccount = this.addFeeAccount(
        {
          instituteId: params.instituteId,
          branchId: student.branchId,
          studentName: student.studentName,
          guardianName: student.guardianName,
          phone: student.guardianPhone,
          classBatch: student.classBatchName,
          termLabel: `${student.sessionLabel} Admission Fee`,
          totalFee: feeTotal,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 0,
          dueDate: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
          daysOverdue: 0,
          paymentMode: 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: lead.preferredLanguage,
          cadenceStage: 'Manual review',
          lastOutboundAt: null,
        },
        params.actorUserId,
        params.actorRole,
      );
    }

    this.flush();
    return { student, lead: updatedLead, feeAccount, alreadyEnrolled: false };
  }

  updateStudentStatus(params: {
    instituteId: string;
    studentId: string;
    status: ErpStudentStatus;
    classBatchId?: string;
    sessionLabel?: string;
    reason?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpStudentRecord {
    const existing = this.erpStudents.get(params.studentId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Student not found in tenant.');
    }
    let classBatchId = existing.classBatchId;
    let classBatchName = existing.classBatchName;
    if (params.classBatchId) {
      const cls = this.classesBatches.get(params.classBatchId);
      if (!cls || cls.instituteId !== params.instituteId) {
        throw new Error('Target class or batch not found in tenant.');
      }
      classBatchId = cls.id;
      classBatchName = cls.name;
    }
    const updated: ErpStudentRecord = {
      ...existing,
      status: params.status,
      classBatchId,
      classBatchName,
      sessionLabel: params.sessionLabel?.trim().slice(0, 40) || existing.sessionLabel,
      updatedAt: new Date().toISOString(),
    };
    this.erpStudents.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'sis.student_lifecycle_updated',
      targetType: 'student',
      targetId: existing.id,
      summary: `Student ${existing.admissionNo} status ${existing.status} -> ${updated.status} (${updated.classBatchName}, session ${updated.sessionLabel})${params.reason ? `: ${params.reason.slice(0, 100)}` : ''}.`,
    });
    this.flush();
    return updated;
  }

  listAttendanceSessions(instituteId: string, branchIds?: string[]): ErpAttendanceSessionRecord[] {
    return Array.from(this.attendanceSessions.values())
      .filter((s) => {
        if (s.instituteId !== instituteId) return false;
        if (branchIds && branchIds.length > 0 && s.branchId && !branchIds.includes(s.branchId)) return false;
        return true;
      })
      .sort((a, b) => b.schoolDate.localeCompare(a.schoolDate));
  }

  saveAttendanceSession(params: {
    instituteId: string;
    classBatchId: string;
    schoolDate: string;
    status: 'draft' | 'submitted';
    entries: Array<{ studentId: string; status: AttendanceStatus; note?: string }>;
    correctionReason?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpAttendanceSessionRecord {
    const cls = this.classesBatches.get(params.classBatchId);
    if (!cls || cls.instituteId !== params.instituteId) {
      throw new Error('Class or batch not found in tenant.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(params.schoolDate)) {
      throw new Error('Attendance schoolDate must use YYYY-MM-DD format.');
    }
    const existing = Array.from(this.attendanceSessions.values()).find(
      (s) =>
        s.instituteId === params.instituteId &&
        s.classBatchId === cls.id &&
        s.schoolDate === params.schoolDate,
    );
    if (existing?.status === 'submitted') {
      const reason = (params.correctionReason || '').trim();
      if (reason.length < 5) {
        throw new Error('Submitted attendance requires a correction reason (min 5 characters) to edit.');
      }
    }

    const mappedEntries: ErpAttendanceEntry[] = [];
    for (const item of params.entries) {
      const stu = this.erpStudents.get(item.studentId);
      if (!stu || stu.instituteId !== params.instituteId) {
        throw new Error(`Student ${item.studentId} does not belong to this institute.`);
      }
      mappedEntries.push({
        studentId: stu.id,
        studentName: stu.studentName,
        admissionNo: stu.admissionNo,
        status: item.status,
        note: (item.note || '').trim().slice(0, 200),
      });
    }

    const now = new Date().toISOString();
    const record: ErpAttendanceSessionRecord = {
      id: existing?.id ?? `att-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: cls.branchId,
      classBatchId: cls.id,
      classBatchName: cls.name,
      schoolDate: params.schoolDate,
      sessionLabel: cls.sessionLabel,
      status: params.status,
      markedBy: params.actorUserId,
      lastCorrectionReason: existing?.status === 'submitted' ? params.correctionReason?.trim().slice(0, 240) : undefined,
      updatedAt: now,
      entries: mappedEntries,
    };
    this.attendanceSessions.set(record.id, record);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: existing?.status === 'submitted' ? 'academics.attendance_corrected' : 'academics.attendance_saved',
      targetType: 'attendanceSession',
      targetId: record.id,
      summary: `${existing?.status === 'submitted' ? 'Corrected submitted' : `Saved ${params.status}`} attendance for ${cls.name} on ${params.schoolDate} (${mappedEntries.length} students).`,
    });
    this.flush();
    return record;
  }

  listTimetableSlots(instituteId: string): ErpTimetableSlotRecord[] {
    return Array.from(this.timetableSlots.values()).filter((s) => s.instituteId === instituteId);
  }

  createTimetableSlot(params: {
    instituteId: string;
    classBatchId: string;
    dayOfWeek: DayOfWeek;
    periodNo: number;
    startTime: string;
    endTime: string;
    subjectName: string;
    teacherName: string;
    room?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpTimetableSlotRecord {
    const cls = this.classesBatches.get(params.classBatchId);
    if (!cls || cls.instituteId !== params.instituteId) {
      throw new Error('Class or batch not found in tenant.');
    }
    const teacherName = params.teacherName.trim().slice(0, 120);
    const subjectName = params.subjectName.trim().slice(0, 80);
    if (!teacherName || !subjectName) {
      throw new Error('Subject and teacher name are required.');
    }
    const periodNo = Math.trunc(Number(params.periodNo));
    if (!Number.isFinite(periodNo) || periodNo < 1 || periodNo > 12) {
      throw new Error('Period number must be between 1 and 12.');
    }

    const conflict = detectTimetableConflict(this.listTimetableSlots(params.instituteId), {
      instituteId: params.instituteId,
      sessionLabel: cls.sessionLabel,
      classBatchId: cls.id,
      dayOfWeek: params.dayOfWeek,
      periodNo,
      teacherName,
    });
    if (conflict) {
      const msg =
        conflict.kind === 'teacher_busy'
          ? `Schedule conflict: ${teacherName} is already assigned to ${conflict.conflictingSlot.classBatchName} on ${params.dayOfWeek} Period ${periodNo}.`
          : `Class slot taken: ${cls.name} already has ${conflict.conflictingSlot.subjectName} on ${params.dayOfWeek} Period ${periodNo}.`;
      const err = new Error(msg) as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = conflict.kind === 'teacher_busy' ? 'TEACHER_SCHEDULE_CONFLICT' : 'CLASS_SLOT_TAKEN';
      throw err;
    }

    const slot: ErpTimetableSlotRecord = {
      id: `tt-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: cls.branchId,
      sessionLabel: cls.sessionLabel,
      classBatchId: cls.id,
      classBatchName: cls.name,
      dayOfWeek: params.dayOfWeek,
      periodNo,
      startTime: params.startTime.trim().slice(0, 16),
      endTime: params.endTime.trim().slice(0, 16),
      subjectName,
      teacherName,
      room: (params.room || '').trim().slice(0, 48),
    };
    this.timetableSlots.set(slot.id, slot);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.timetable_slot_created',
      targetType: 'timetableSlot',
      targetId: slot.id,
      summary: `Scheduled ${slot.classBatchName} P${slot.periodNo} (${slot.dayOfWeek}): ${slot.subjectName} with ${slot.teacherName}.`,
    });
    this.flush();
    return slot;
  }

  listSubstitutions(instituteId: string): ErpSubstitutionRecord[] {
    return Array.from(this.substitutions.values())
      .filter((s) => s.instituteId === instituteId)
      .sort((a, b) => b.substituteDate.localeCompare(a.substituteDate));
  }

  assignSubstitution(params: {
    instituteId: string;
    slotId: string;
    substituteDate: string;
    substituteTeacher: string;
    reason: string;
    actorUserId: string;
    actorRole: string;
  }): ErpSubstitutionRecord {
    const slot = this.timetableSlots.get(params.slotId);
    if (!slot || slot.instituteId !== params.instituteId) {
      throw new Error('Timetable slot not found in tenant.');
    }
    const subTeacher = params.substituteTeacher.trim().slice(0, 120);
    if (subTeacher.length < 2) throw new Error('Substitute teacher name required.');
    if (subTeacher.toLowerCase() === slot.teacherName.trim().toLowerCase()) {
      throw new Error('Substitute teacher must differ from the regular teacher.');
    }
    const busyConflict = detectTimetableConflict(this.listTimetableSlots(params.instituteId), {
      id: slot.id,
      instituteId: params.instituteId,
      sessionLabel: slot.sessionLabel,
      classBatchId: slot.classBatchId,
      dayOfWeek: slot.dayOfWeek,
      periodNo: slot.periodNo,
      teacherName: subTeacher,
    });
    if (busyConflict?.kind === 'teacher_busy') {
      const err = new Error(
        `Conflict: ${subTeacher} already teaches ${busyConflict.conflictingSlot.classBatchName} during ${slot.dayOfWeek} Period ${slot.periodNo}.`,
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = 'SUBSTITUTE_TEACHER_BUSY';
      throw err;
    }

    const rec: ErpSubstitutionRecord = {
      id: `sub-${randomUUID()}`,
      instituteId: params.instituteId,
      slotId: slot.id,
      classBatchId: slot.classBatchId,
      classBatchName: slot.classBatchName,
      dayOfWeek: slot.dayOfWeek,
      periodNo: slot.periodNo,
      subjectName: slot.subjectName,
      substituteDate: params.substituteDate,
      originalTeacher: slot.teacherName,
      substituteTeacher: subTeacher,
      reason: params.reason.trim().slice(0, 200) || 'Scheduled teacher unavailable',
      createdAt: new Date().toISOString(),
    };
    this.substitutions.set(rec.id, rec);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.substitution_assigned',
      targetType: 'substitution',
      targetId: rec.id,
      summary: `Assigned ${rec.substituteTeacher} to cover ${rec.classBatchName} (${rec.subjectName}) on ${rec.substituteDate}.`,
    });
    this.flush();
    return rec;
  }

  listHomework(instituteId: string): ErpHomeworkRecord[] {
    return Array.from(this.homeworkAssignments.values())
      .filter((h) => h.instituteId === instituteId)
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  }

  createHomework(params: {
    instituteId: string;
    classBatchId: string;
    subjectName: string;
    title: string;
    description: string;
    dueDate: string;
    actorUserId: string;
    actorRole: string;
  }): ErpHomeworkRecord {
    const cls = this.classesBatches.get(params.classBatchId);
    if (!cls || cls.instituteId !== params.instituteId) {
      throw new Error('Class or batch not found in tenant.');
    }
    const title = params.title.trim().slice(0, 160);
    if (title.length < 3) throw new Error('Homework title must be at least 3 characters.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(params.dueDate)) throw new Error('Valid due date required.');

    const hw: ErpHomeworkRecord = {
      id: `hw-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: cls.branchId,
      sessionLabel: cls.sessionLabel,
      classBatchId: cls.id,
      classBatchName: cls.name,
      subjectName: params.subjectName.trim().slice(0, 80) || 'General',
      title,
      description: params.description.trim().slice(0, 1000),
      dueDate: params.dueDate,
      assignedBy: params.actorUserId,
      createdAt: new Date().toISOString(),
    };
    this.homeworkAssignments.set(hw.id, hw);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.homework_created',
      targetType: 'homework',
      targetId: hw.id,
      summary: `Assigned "${hw.title}" (${hw.subjectName}) to ${hw.classBatchName}, due ${hw.dueDate}.`,
    });
    this.flush();
    return hw;
  }

  listExamTerms(instituteId: string): ErpExamTermRecord[] {
    return Array.from(this.examTerms.values())
      .filter((e) => e.instituteId === instituteId)
      .sort((a, b) => b.examDate.localeCompare(a.examDate));
  }

  createExamTerm(params: {
    instituteId: string;
    classBatchId: string;
    title: string;
    subjectName: string;
    examDate: string;
    maxMarks: number;
    passMarks: number;
    actorUserId: string;
    actorRole: string;
  }): ErpExamTermRecord {
    const cls = this.classesBatches.get(params.classBatchId);
    if (!cls || cls.instituteId !== params.instituteId) {
      throw new Error('Class or batch not found in tenant.');
    }
    const maxMarks = Math.trunc(Number(params.maxMarks));
    const passMarks = Math.trunc(Number(params.passMarks));
    if (!Number.isFinite(maxMarks) || maxMarks < 1 || maxMarks > 1000) {
      throw new Error('Max marks must be between 1 and 1000.');
    }
    if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > maxMarks) {
      throw new Error('Pass marks must be between 0 and max marks.');
    }

    const exam: ErpExamTermRecord = {
      id: `exm-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: cls.branchId,
      sessionLabel: cls.sessionLabel,
      classBatchId: cls.id,
      classBatchName: cls.name,
      title: params.title.trim().slice(0, 120),
      subjectName: params.subjectName.trim().slice(0, 80),
      examDate: params.examDate,
      maxMarks,
      passMarks,
      status: 'draft',
    };
    this.examTerms.set(exam.id, exam);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.exam_created',
      targetType: 'examTerm',
      targetId: exam.id,
      summary: `Created draft assessment "${exam.title}" (${exam.subjectName}) for ${cls.name} (Max ${maxMarks}).`,
    });
    this.flush();
    return exam;
  }

  listExamMarks(instituteId: string, examTermId?: string): ErpExamMarkRecord[] {
    return Array.from(this.examMarks.values()).filter(
      (m) => m.instituteId === instituteId && (!examTermId || m.examTermId === examTermId),
    );
  }

  saveExamMarks(params: {
    instituteId: string;
    examTermId: string;
    entries: Array<{ studentId: string; marksObtained: number | null; isAbsent: boolean; remarks?: string }>;
    actorUserId: string;
    actorRole: string;
  }): ErpExamMarkRecord[] {
    const term = this.examTerms.get(params.examTermId);
    if (!term || term.instituteId !== params.instituteId) {
      throw new Error('Exam term not found in tenant.');
    }
    if (term.status === 'published') {
      throw new Error('Published exam results are locked; create a moderation revision or new term instead.');
    }
    const now = new Date().toISOString();
    const saved: ErpExamMarkRecord[] = [];
    for (const item of params.entries) {
      const stu = this.erpStudents.get(item.studentId);
      if (!stu || stu.instituteId !== params.instituteId) {
        throw new Error(`Student ${item.studentId} not found in tenant.`);
      }
      const normalizedMarks = validateExamMarkInput(item.marksObtained, Boolean(item.isAbsent), term.maxMarks);
      const grade = computeIndianGrade(normalizedMarks, term.maxMarks, term.passMarks, Boolean(item.isAbsent));
      const existing = Array.from(this.examMarks.values()).find(
        (m) => m.examTermId === term.id && m.studentId === stu.id,
      );
      const rec: ErpExamMarkRecord = {
        id: existing?.id ?? `mrk-${randomUUID()}`,
        instituteId: params.instituteId,
        examTermId: term.id,
        studentId: stu.id,
        studentName: stu.studentName,
        admissionNo: stu.admissionNo,
        marksObtained: normalizedMarks,
        isAbsent: Boolean(item.isAbsent),
        grade,
        remarks: (item.remarks || '').trim().slice(0, 240),
        updatedAt: now,
      };
      this.examMarks.set(rec.id, rec);
      saved.push(rec);
    }
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.marks_saved',
      targetType: 'examTerm',
      targetId: term.id,
      summary: `Saved ${saved.length} marks entries for "${term.title}" (${term.classBatchName}).`,
    });
    this.flush();
    return saved;
  }

  publishExamResults(params: {
    instituteId: string;
    examTermId: string;
    actorUserId: string;
    actorRole: string;
  }): ErpExamTermRecord {
    const term = this.examTerms.get(params.examTermId);
    if (!term || term.instituteId !== params.instituteId) {
      throw new Error('Exam term not found in tenant.');
    }
    const marks = this.listExamMarks(params.instituteId, term.id);
    if (marks.length === 0) {
      throw new Error('Record at least one student mark before publishing results.');
    }
    const updated: ErpExamTermRecord = {
      ...term,
      status: 'published',
      publishedBy: params.actorUserId,
      publishedAt: new Date().toISOString(),
    };
    this.examTerms.set(term.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.exam_published',
      targetType: 'examTerm',
      targetId: term.id,
      summary: `Published report cards for "${term.title}" (${term.classBatchName}, ${marks.length} students).`,
    });
    this.flush();
    return updated;
  }

  getParentAcademicView(instituteId: string, linkedIds: string[]): {
    students: ErpStudentRecord[];
    attendanceByStudent: Record<string, ReturnType<typeof summarizeAttendanceForStudent>>;
    timetableSlots: ErpTimetableSlotRecord[];
    homework: ErpHomeworkRecord[];
    academicEvents: ErpAcademicEventRecord[];
    publishedReports: Array<{ studentId: string; studentName: string; admissionNo: string; classBatchName: string; term: ErpExamTermRecord; mark: ErpExamMarkRecord }>;
  } {
    // Allow linkedIds to match either feeAccount.id (via matching normalized guardian phone + student name) OR direct erpStudent.id
    const allStudents = this.listStudents(instituteId);
    const linkedFeeAccounts = this.listFeeAccounts(instituteId, linkedIds);
    const linkedPhoneNames = new Set(
      linkedFeeAccounts.map(
        (f) => `${normalizeIndianMobile(f.phone) || ''}|${f.studentName.trim().toLowerCase()}`,
      ),
    );
    const matchedStudents = allStudents.filter(
      (s) =>
        linkedIds.includes(s.id) ||
        linkedPhoneNames.has(`${normalizeIndianMobile(s.guardianPhone) || ''}|${s.studentName.trim().toLowerCase()}`),
    );

    const sessions = this.listAttendanceSessions(instituteId);
    const attendanceByStudent: Record<string, ReturnType<typeof summarizeAttendanceForStudent>> = {};
    const classIds = new Set<string>();
    const allTerms = this.listExamTerms(instituteId);
    const allMarks = this.listExamMarks(instituteId);
    const publishedReports: Array<{
      studentId: string;
      studentName: string;
      admissionNo: string;
      classBatchName: string;
      term: ErpExamTermRecord;
      mark: ErpExamMarkRecord;
    }> = [];

    for (const stu of matchedStudents) {
      if (stu.classBatchId) classIds.add(stu.classBatchId);
      attendanceByStudent[stu.id] = summarizeAttendanceForStudent(stu.id, sessions);
      const pub = filterPublishedReportCardsForStudent(allTerms, allMarks, stu.id);
      for (const item of pub) {
        publishedReports.push({
          studentId: stu.id,
          studentName: stu.studentName,
          admissionNo: stu.admissionNo,
          classBatchName: stu.classBatchName,
          term: item.term,
          mark: item.mark,
        });
      }
    }

    const timetableSlots = this.listTimetableSlots(instituteId).filter((slot) => classIds.has(slot.classBatchId));
    const homework = this.listHomework(instituteId).filter((hw) => classIds.has(hw.classBatchId));
    const academicEvents = this.listAcademicEvents(instituteId);
    return { students: matchedStudents, attendanceByStudent, timetableSlots, homework, publishedReports, academicEvents };
  }

  listStaffLeaves(instituteId: string): ErpStaffLeaveRecord[] {
    return Array.from(this.staffLeaves.values())
      .filter((l) => l.instituteId === instituteId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  createStaffLeave(params: {
    instituteId: string;
    branchId?: string;
    staffName: string;
    staffEmail: string;
    leaveType: ErpStaffLeaveRecord['leaveType'];
    startDate: string;
    endDate: string;
    reason: string;
    actorUserId: string;
    actorRole: string;
  }): ErpStaffLeaveRecord {
    if (params.endDate < params.startDate) {
      throw new Error('Leave end date cannot precede start date.');
    }
    const rec: ErpStaffLeaveRecord = {
      id: `lv-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId,
      staffName: params.staffName.trim().slice(0, 120) || 'Staff Member',
      staffEmail: params.staffEmail.trim().toLowerCase().slice(0, 200),
      leaveType: params.leaveType,
      startDate: params.startDate,
      endDate: params.endDate,
      reason: params.reason.trim().slice(0, 240),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.staffLeaves.set(rec.id, rec);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.leave_requested',
      targetType: 'staffLeave',
      targetId: rec.id,
      summary: `${rec.staffName} requested ${rec.leaveType} leave (${rec.startDate} to ${rec.endDate}).`,
    });
    this.flush();
    return rec;
  }

  decideStaffLeave(params: {
    instituteId: string;
    leaveId: string;
    status: 'approved' | 'rejected';
    actorUserId: string;
    actorRole: string;
  }): ErpStaffLeaveRecord {
    const existing = this.staffLeaves.get(params.leaveId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Leave request not found in tenant.');
    }
    const updated: ErpStaffLeaveRecord = {
      ...existing,
      status: params.status,
      reviewedBy: params.actorUserId,
      reviewedAt: new Date().toISOString(),
    };
    this.staffLeaves.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: `operations.leave_${params.status}`,
      targetType: 'staffLeave',
      targetId: existing.id,
      summary: `Marked leave request for ${existing.staffName} as ${params.status}.`,
    });
    this.flush();
    return updated;
  }

  listLibraryBooks(instituteId: string): ErpLibraryBookRecord[] {
    return Array.from(this.libraryBooks.values())
      .filter((b) => b.instituteId === instituteId)
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  listLibraryLoans(instituteId: string): ErpLibraryLoanRecord[] {
    return Array.from(this.libraryLoans.values())
      .filter((l) => l.instituteId === instituteId)
      .sort((a, b) => b.issuedDate.localeCompare(a.issuedDate));
  }

  createLibraryBook(params: {
    instituteId: string;
    isbn: string;
    title: string;
    author: string;
    category: string;
    totalCopies: number;
    actorUserId: string;
    actorRole: string;
  }): ErpLibraryBookRecord {
    const copies = Math.trunc(Number(params.totalCopies));
    if (!Number.isFinite(copies) || copies < 1 || copies > 500) {
      throw new Error('Total copies must be between 1 and 500.');
    }
    const book: ErpLibraryBookRecord = {
      id: `bk-${randomUUID()}`,
      instituteId: params.instituteId,
      isbn: params.isbn.trim().slice(0, 40) || `ISBN-${randomUUID().slice(0, 6)}`,
      title: params.title.trim().slice(0, 180),
      author: params.author.trim().slice(0, 120),
      category: params.category.trim().slice(0, 60) || 'Reference',
      totalCopies: copies,
      availableCopies: copies,
    };
    this.libraryBooks.set(book.id, book);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.library_book_added',
      targetType: 'libraryBook',
      targetId: book.id,
      summary: `Added library title "${book.title}" (${copies} copies).`,
    });
    this.flush();
    return book;
  }

  issueLibraryBook(params: {
    instituteId: string;
    bookId: string;
    studentId: string;
    dueDate: string;
    actorUserId: string;
    actorRole: string;
  }): { book: ErpLibraryBookRecord; loan: ErpLibraryLoanRecord } {
    const book = this.libraryBooks.get(params.bookId);
    if (!book || book.instituteId !== params.instituteId) {
      throw new Error('Book not found in tenant.');
    }
    if (book.availableCopies <= 0) {
      const err = new Error(`No available copies remaining for "${book.title}".`) as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 409;
      err.code = 'NO_COPIES_AVAILABLE';
      throw err;
    }
    const stu = this.erpStudents.get(params.studentId);
    if (!stu || stu.instituteId !== params.instituteId) {
      throw new Error('Borrower student not found in tenant.');
    }
    const updatedBook: ErpLibraryBookRecord = { ...book, availableCopies: book.availableCopies - 1 };
    this.libraryBooks.set(book.id, updatedBook);
    const loan: ErpLibraryLoanRecord = {
      id: `ln-${randomUUID()}`,
      instituteId: params.instituteId,
      bookId: book.id,
      bookTitle: book.title,
      borrowerStudentId: stu.id,
      borrowerName: stu.studentName,
      issuedDate: indiaDate(),
      dueDate: params.dueDate,
      status: 'issued',
    };
    this.libraryLoans.set(loan.id, loan);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.library_issued',
      targetType: 'libraryLoan',
      targetId: loan.id,
      summary: `Issued "${book.title}" to ${stu.studentName} (${stu.admissionNo}), due ${params.dueDate}.`,
    });
    this.flush();
    return { book: updatedBook, loan };
  }

  returnLibraryBook(params: {
    instituteId: string;
    loanId: string;
    actorUserId: string;
    actorRole: string;
  }): { book: ErpLibraryBookRecord; loan: ErpLibraryLoanRecord } {
    const loan = this.libraryLoans.get(params.loanId);
    if (!loan || loan.instituteId !== params.instituteId) {
      throw new Error('Loan record not found in tenant.');
    }
    if (loan.status === 'returned') {
      throw new Error('Book copy has already been returned.');
    }
    const book = this.libraryBooks.get(loan.bookId);
    if (!book || book.instituteId !== params.instituteId) {
      throw new Error('Book catalog record missing.');
    }
    const updatedBook: ErpLibraryBookRecord = {
      ...book,
      availableCopies: Math.min(book.totalCopies, book.availableCopies + 1),
    };
    this.libraryBooks.set(book.id, updatedBook);
    const updatedLoan: ErpLibraryLoanRecord = {
      ...loan,
      returnedDate: indiaDate(),
      status: 'returned',
    };
    this.libraryLoans.set(loan.id, updatedLoan);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.library_returned',
      targetType: 'libraryLoan',
      targetId: loan.id,
      summary: `Returned "${book.title}" from ${loan.borrowerName}.`,
    });
    this.flush();
    return { book: updatedBook, loan: updatedLoan };
  }

  listTransportRoutes(instituteId: string): ErpTransportRouteRecord[] {
    return Array.from(this.transportRoutes.values()).filter((r) => r.instituteId === instituteId);
  }

  listTransportAllocations(instituteId: string): ErpTransportAllocationRecord[] {
    return Array.from(this.transportAllocations.values()).filter((a) => a.instituteId === instituteId);
  }

  createTransportRoute(params: {
    instituteId: string;
    routeCode: string;
    routeName: string;
    vehicleNo: string;
    driverName: string;
    driverPhone: string;
    capacity: number;
    monthlyFeeInr: number;
    actorUserId: string;
    actorRole: string;
  }): ErpTransportRouteRecord {
    const cap = Math.trunc(Number(params.capacity));
    if (!Number.isFinite(cap) || cap < 1 || cap > 200) throw new Error('Route capacity must be 1–200.');
    if (!Number.isFinite(params.monthlyFeeInr) || params.monthlyFeeInr < 0 || params.monthlyFeeInr > 1_000_000) {
      throw new Error('Monthly transport fee must be a valid non-negative INR amount.');
    }
    const route: ErpTransportRouteRecord = {
      id: `rt-${randomUUID()}`,
      instituteId: params.instituteId,
      routeCode: params.routeCode.trim().toUpperCase().slice(0, 40),
      routeName: params.routeName.trim().slice(0, 140),
      vehicleNo: params.vehicleNo.trim().toUpperCase().slice(0, 40),
      driverName: params.driverName.trim().slice(0, 120),
      driverPhone: params.driverPhone.trim().slice(0, 24),
      capacity: cap,
      monthlyFeeInr: params.monthlyFeeInr,
    };
    this.transportRoutes.set(route.id, route);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.transport_route_created',
      targetType: 'transportRoute',
      targetId: route.id,
      summary: `Added route ${route.routeCode} "${route.routeName}" (Vehicle ${route.vehicleNo}, ${cap} seats).`,
    });
    this.flush();
    return route;
  }

  allocateTransportStudent(params: {
    instituteId: string;
    routeId: string;
    studentId: string;
    stopName: string;
    actorUserId: string;
    actorRole: string;
  }): ErpTransportAllocationRecord {
    const route = this.transportRoutes.get(params.routeId);
    if (!route || route.instituteId !== params.instituteId) {
      throw new Error('Transport route not found in tenant.');
    }
    const stu = this.erpStudents.get(params.studentId);
    if (!stu || stu.instituteId !== params.instituteId) {
      throw new Error('Student not found in tenant.');
    }
    const activeAllocs = this.listTransportAllocations(params.instituteId).filter((a) => a.status === 'active');
    if (activeAllocs.some((a) => a.studentId === stu.id)) {
      const err = new Error(`${stu.studentName} already has an active transport allocation.`) as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 409;
      err.code = 'ALREADY_ALLOCATED';
      throw err;
    }
    const onRoute = activeAllocs.filter((a) => a.routeId === route.id).length;
    if (onRoute >= route.capacity) {
      const err = new Error(`Route ${route.routeCode} is at full capacity (${route.capacity} seats).`) as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 409;
      err.code = 'ROUTE_FULL';
      throw err;
    }

    const alloc: ErpTransportAllocationRecord = {
      id: `tra-${randomUUID()}`,
      instituteId: params.instituteId,
      routeId: route.id,
      routeCode: route.routeCode,
      routeName: route.routeName,
      studentId: stu.id,
      studentName: stu.studentName,
      stopName: params.stopName.trim().slice(0, 120) || 'Main Stop',
      status: 'active',
      assignedAt: new Date().toISOString(),
    };
    this.transportAllocations.set(alloc.id, alloc);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.transport_allocated',
      targetType: 'transportAllocation',
      targetId: alloc.id,
      summary: `Allocated ${stu.studentName} to route ${route.routeCode} (${alloc.stopName}).`,
    });
    this.flush();
    return alloc;
  }

  endTransportAllocation(params: {
    instituteId: string;
    allocationId: string;
    actorUserId: string;
    actorRole: string;
  }): ErpTransportAllocationRecord {
    const existing = this.transportAllocations.get(params.allocationId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Transport allocation not found in tenant.');
    }
    const updated: ErpTransportAllocationRecord = { ...existing, status: 'ended' };
    this.transportAllocations.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'operations.transport_ended',
      targetType: 'transportAllocation',
      targetId: existing.id,
      summary: `Ended transport allocation for ${existing.studentName} on route ${existing.routeCode}.`,
    });
    this.flush();
    return updated;
  }

  // --- OS-08 Bulk Session Promotion ---
  bulkPromoteStudents(params: {
    instituteId: string;
    studentIds: string[];
    targetClassBatchId: string;
    targetSessionLabel: string;
    reason?: string;
    actorUserId: string;
    actorRole: string;
  }): { promotedCount: number; skippedCount: number; students: ErpStudentRecord[] } {
    const targetCls = this.classesBatches.get(params.targetClassBatchId);
    if (!targetCls || targetCls.instituteId !== params.instituteId) {
      throw new Error('Target class or batch not found in tenant.');
    }
    const targetSession = params.targetSessionLabel.trim().slice(0, 40) || targetCls.sessionLabel;
    if (!targetSession) {
      throw new Error('Target academic session label is required.');
    }
    const uniqueIds = Array.from(new Set(params.studentIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('Select at least one student to promote.');
    }

    const candidates: ErpStudentRecord[] = [];
    let skippedCount = 0;
    for (const sid of uniqueIds) {
      const stu = this.erpStudents.get(sid);
      if (!stu || stu.instituteId !== params.instituteId) {
        skippedCount += 1;
        continue;
      }
      if (stu.status !== 'active' && stu.status !== 'promoted') {
        skippedCount += 1;
        continue;
      }
      if (stu.classBatchId === targetCls.id && stu.sessionLabel === targetSession) {
        skippedCount += 1;
        continue;
      }
      candidates.push(stu);
    }

    const currentlyEnrolledInTarget = Array.from(this.erpStudents.values()).filter(
      (s) =>
        s.instituteId === params.instituteId &&
        s.classBatchId === targetCls.id &&
        (s.status === 'active' || s.status === 'promoted'),
    ).length;

    if (currentlyEnrolledInTarget + candidates.length > targetCls.capacity) {
      const err = new Error(
        `Capacity exceeded for "${targetCls.name}" (${currentlyEnrolledInTarget}/${targetCls.capacity} occupied, attempted +${candidates.length}).`,
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = 'CAPACITY_EXCEEDED';
      throw err;
    }

    const now = new Date().toISOString();
    const updatedList: ErpStudentRecord[] = [];
    for (const stu of candidates) {
      const next: ErpStudentRecord = {
        ...stu,
        classBatchId: targetCls.id,
        classBatchName: targetCls.name,
        sessionLabel: targetSession,
        status: 'promoted',
        updatedAt: now,
      };
      this.erpStudents.set(stu.id, next);
      updatedList.push(next);
    }

    if (updatedList.length > 0) {
      this.logAudit({
        instituteId: params.instituteId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'sis.bulk_students_promoted',
        targetType: 'studentBatch',
        targetId: targetCls.id,
        summary: `Promoted ${updatedList.length} student(s) into "${targetCls.name}" (session ${targetSession})${params.reason ? `: ${params.reason.slice(0, 100)}` : ''}.`,
      });
      this.flush();
    }

    return {
      promotedCount: updatedList.length,
      skippedCount,
      students: updatedList,
    };
  }

  // --- OS-11 Academic Calendar & Holiday Guard ---
  listAcademicEvents(instituteId: string, sessionLabel?: string): ErpAcademicEventRecord[] {
    return Array.from(this.academicEvents.values())
      .filter((e) => e.instituteId === instituteId && (!sessionLabel || e.sessionLabel === sessionLabel))
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  }

  createAcademicEvent(params: {
    instituteId: string;
    branchId?: string;
    sessionLabel: string;
    title: string;
    eventType: AcademicEventType;
    eventDate: string;
    endDate?: string;
    affectsAttendance?: boolean;
    description?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpAcademicEventRecord {
    const cleanTitle = params.title.trim().slice(0, 160);
    if (cleanTitle.length < 2) {
      throw new Error('Event title must be at least 2 characters.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(params.eventDate)) {
      throw new Error('Event date must be YYYY-MM-DD.');
    }
    const endDate = params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate) ? params.endDate : params.eventDate;
    if (endDate < params.eventDate) {
      throw new Error('Event end date cannot precede event start date.');
    }
    const ev: ErpAcademicEventRecord = {
      id: `evt-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId,
      sessionLabel: params.sessionLabel.trim().slice(0, 40) || '2026-27',
      title: cleanTitle,
      eventType: params.eventType,
      eventDate: params.eventDate,
      endDate,
      affectsAttendance: params.affectsAttendance ?? params.eventType === 'Holiday',
      description: (params.description || '').trim().slice(0, 300),
      createdBy: params.actorUserId,
      createdAt: new Date().toISOString(),
    };
    this.academicEvents.set(ev.id, ev);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'academics.calendar_event_created',
      targetType: 'academicEvent',
      targetId: ev.id,
      summary: `Scheduled ${ev.eventType} "${ev.title}" (${ev.eventDate}${ev.endDate !== ev.eventDate ? ` to ${ev.endDate}` : ''}).`,
    });
    this.flush();
    return ev;
  }

  // --- OS-10 Institutional Accounting Subledger & Period Locks (Integer Paise) ---
  private assertPeriodUnlocked(instituteId: string, periodKey: string): void {
    const lock = Array.from(this.accountingPeriodLocks.values()).find(
      (l) => l.instituteId === instituteId && l.periodKey === periodKey,
    );
    if (lock) {
      const err = new Error(
        `Accounting period ${periodKey} is locked (locked by ${lock.lockedBy}). Retroactive entries are blocked.`,
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = 'PERIOD_LOCKED';
      throw err;
    }
  }

  listAccountingPeriodLocks(instituteId: string): ErpAccountingPeriodLockRecord[] {
    return Array.from(this.accountingPeriodLocks.values())
      .filter((l) => l.instituteId === instituteId)
      .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  }

  lockAccountingPeriod(params: {
    instituteId: string;
    periodKey: string;
    note?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpAccountingPeriodLockRecord {
    const periodKey = extractPeriodKey(params.periodKey);
    const existing = Array.from(this.accountingPeriodLocks.values()).find(
      (l) => l.instituteId === params.instituteId && l.periodKey === periodKey,
    );
    if (existing) return existing;

    const lock: ErpAccountingPeriodLockRecord = {
      id: `plk-${randomUUID()}`,
      instituteId: params.instituteId,
      periodKey,
      lockedBy: params.actorUserId,
      lockedAt: new Date().toISOString(),
      note: (params.note || 'Monthly accounts frozen for internal reconciliation review').trim().slice(0, 240),
    };
    this.accountingPeriodLocks.set(lock.id, lock);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'accounting.period_locked',
      targetType: 'accountingPeriod',
      targetId: lock.id,
      summary: `Locked accounting period ${periodKey}: ${lock.note}`,
    });
    this.flush();
    return lock;
  }

  listExpenses(instituteId: string): ErpExpenseRecord[] {
    return Array.from(this.expenses.values())
      .filter((e) => e.instituteId === instituteId)
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.createdAt.localeCompare(a.createdAt));
  }

  createExpense(params: {
    instituteId: string;
    branchId?: string;
    sessionLabel: string;
    expenseDate: string;
    category: ExpenseCategory;
    vendorName: string;
    description?: string;
    amountInr: number;
    paymentMode: ExpensePaymentMode;
    autoPost?: boolean;
    actorUserId: string;
    actorRole: string;
  }): ErpExpenseRecord {
    const periodKey = extractPeriodKey(params.expenseDate);
    this.assertPeriodUnlocked(params.instituteId, periodKey);

    const vendorName = params.vendorName.trim().slice(0, 120);
    if (vendorName.length < 2) {
      throw new Error('Vendor or payee name is required.');
    }
    const amountPaise = inrToPaise(params.amountInr);
    if (amountPaise <= 0) {
      throw new Error('Expense voucher amount must exceed INR 0.');
    }
    const seq = this.listExpenses(params.instituteId).length + 1;
    const now = new Date().toISOString();
    const shouldPost = Boolean(params.autoPost);
    const expense: ErpExpenseRecord = {
      id: `exp-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId,
      sessionLabel: params.sessionLabel.trim().slice(0, 40) || '2026-27',
      voucherNo: `VCH-${periodKey.replace('-', '')}-${String(seq).padStart(4, '0')}`,
      expenseDate: params.expenseDate.slice(0, 10),
      category: params.category,
      vendorName,
      description: (params.description || '').trim().slice(0, 240),
      amountPaise,
      paymentMode: params.paymentMode,
      accountCode: params.category === 'Salaries & Stipends' ? '5010' : '5020',
      status: shouldPost ? 'posted' : 'pending',
      recordedBy: params.actorUserId,
      approvedBy: shouldPost ? params.actorUserId : undefined,
      createdAt: now,
      approvedAt: shouldPost ? now : undefined,
    };
    this.expenses.set(expense.id, expense);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'accounting.expense_recorded',
      targetType: 'expense',
      targetId: expense.id,
      summary: `Recorded expense voucher ${expense.voucherNo} (${expense.category}) for INR ${params.amountInr.toFixed(2)} [${expense.status}].`,
    });
    this.flush();
    return expense;
  }

  decideExpense(params: {
    instituteId: string;
    expenseId: string;
    status: 'approved' | 'posted' | 'rejected';
    actorUserId: string;
    actorRole: string;
  }): ErpExpenseRecord {
    const existing = this.expenses.get(params.expenseId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Expense voucher not found in tenant.');
    }
    const periodKey = extractPeriodKey(existing.expenseDate);
    this.assertPeriodUnlocked(params.instituteId, periodKey);

    const updated: ErpExpenseRecord = {
      ...existing,
      status: params.status,
      approvedBy: params.actorUserId,
      approvedAt: new Date().toISOString(),
    };
    this.expenses.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'accounting.expense_updated',
      targetType: 'expense',
      targetId: existing.id,
      summary: `Updated voucher ${existing.voucherNo} status ${existing.status} -> ${updated.status}.`,
    });
    this.flush();
    return updated;
  }

  getTrialBalance(instituteId: string, sessionLabel?: string): TrialBalanceReport {
    return buildDoubleEntryTrialBalance({
      feeAccounts: this.listFeeAccounts(instituteId),
      expenses: this.listExpenses(instituteId),
      payrollRuns: this.listPayrollRuns(instituteId),
      sessionLabel,
    });
  }

  // --- OS-10 Staff Payroll Engine (Integer Paise, Isolated RBAC/RLS) ---
  listPayrollProfiles(instituteId: string): ErpPayrollProfileRecord[] {
    return Array.from(this.payrollProfiles.values())
      .filter((p) => p.instituteId === instituteId)
      .sort((a, b) => a.staffName.localeCompare(b.staffName));
  }

  upsertPayrollProfile(params: {
    instituteId: string;
    branchId?: string;
    staffName: string;
    staffEmail: string;
    designation: string;
    department?: string;
    bankAccountMasked?: string;
    panMasked?: string;
    basicInr: number;
    hraInr?: number;
    allowancesInr?: number;
    pfDeductionInr?: number;
    ptDeductionInr?: number;
    tdsDeductionInr?: number;
    active?: boolean;
    actorUserId: string;
    actorRole: string;
  }): ErpPayrollProfileRecord {
    const staffEmail = params.staffEmail.trim().toLowerCase().slice(0, 200);
    const staffName = params.staffName.trim().slice(0, 120);
    if (!staffEmail.includes('@') || staffName.length < 2) {
      throw new Error('Staff payroll profile requires a valid name and email.');
    }
    const existing = Array.from(this.payrollProfiles.values()).find(
      (p) => p.instituteId === params.instituteId && p.staffEmail === staffEmail,
    );
    const prof: ErpPayrollProfileRecord = {
      id: existing?.id ?? `payp-${randomUUID()}`,
      instituteId: params.instituteId,
      branchId: params.branchId ?? existing?.branchId,
      staffName,
      staffEmail,
      designation: params.designation.trim().slice(0, 80) || 'Faculty',
      department: (params.department || 'Academics').trim().slice(0, 64),
      bankAccountMasked: (params.bankAccountMasked || '').trim().slice(0, 32),
      panMasked: (params.panMasked || '').trim().toUpperCase().slice(0, 16),
      basicPaise: inrToPaise(params.basicInr),
      hraPaise: inrToPaise(params.hraInr ?? 0),
      allowancesPaise: inrToPaise(params.allowancesInr ?? 0),
      pfDeductionPaise: inrToPaise(params.pfDeductionInr ?? 0),
      ptDeductionPaise: inrToPaise(params.ptDeductionInr ?? 0),
      tdsDeductionPaise: inrToPaise(params.tdsDeductionInr ?? 0),
      active: params.active ?? true,
      updatedAt: new Date().toISOString(),
    };
    this.payrollProfiles.set(prof.id, prof);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'payroll.profile_upserted',
      targetType: 'payrollProfile',
      targetId: prof.id,
      summary: `Saved salary structure for ${prof.staffName} (${prof.designation}).`,
    });
    this.flush();
    return prof;
  }

  listPayrollRuns(instituteId: string): ErpPayrollRunRecord[] {
    return Array.from(this.payrollRuns.values())
      .filter((r) => r.instituteId === instituteId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }

  generatePayrollRun(params: {
    instituteId: string;
    monthKey: string;
    sessionLabel: string;
    unpaidLeaveDaysByEmail?: Record<string, number>;
    note?: string;
    actorUserId: string;
    actorRole: string;
  }): ErpPayrollRunRecord {
    const monthKey = extractPeriodKey(params.monthKey);
    this.assertPeriodUnlocked(params.instituteId, monthKey);

    const existing = Array.from(this.payrollRuns.values()).find(
      (r) => r.instituteId === params.instituteId && r.monthKey === monthKey,
    );
    if (existing && existing.status !== 'draft') {
      const err = new Error(
        `Payroll run for ${monthKey} is already ${existing.status}. Locked payroll runs are immutable.`,
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = 'PAYROLL_RUN_LOCKED';
      throw err;
    }

    const activeProfiles = this.listPayrollProfiles(params.instituteId).filter((p) => p.active);
    if (activeProfiles.length === 0) {
      throw new Error('Create at least one active staff payroll profile before generating a monthly payroll run.');
    }

    const runId = existing?.id ?? `prun-${randomUUID()}`;
    const items: ErpPayrollItemRecord[] = activeProfiles.map((prof) => {
      const unpaidDays = params.unpaidLeaveDaysByEmail?.[prof.staffEmail] ?? 0;
      const calc = computePayrollItemAmounts({ profile: prof, unpaidLeaveDays: unpaidDays });
      return {
        id: `pitem-${randomUUID()}`,
        instituteId: params.instituteId,
        runId,
        profileId: prof.id,
        staffName: prof.staffName,
        designation: prof.designation,
        basicPaise: calc.basicPaise,
        hraPaise: calc.hraPaise,
        allowancesPaise: calc.allowancesPaise,
        grossPaise: calc.grossPaise,
        pfDeductionPaise: calc.pfDeductionPaise,
        ptDeductionPaise: calc.ptDeductionPaise,
        tdsDeductionPaise: calc.tdsDeductionPaise,
        leaveDeductionPaise: calc.leaveDeductionPaise,
        netPayPaise: calc.netPayPaise,
        payoutStatus: 'pending',
      };
    });

    const totalGrossPaise = items.reduce((s, it) => s + it.grossPaise, 0);
    const totalNetPaise = items.reduce((s, it) => s + it.netPayPaise, 0);
    const totalDeductionsPaise = totalGrossPaise - totalNetPaise;

    const run: ErpPayrollRunRecord = {
      id: runId,
      instituteId: params.instituteId,
      monthKey,
      sessionLabel: params.sessionLabel.trim().slice(0, 40) || '2026-27',
      status: 'draft',
      staffCount: items.length,
      totalGrossPaise,
      totalDeductionsPaise,
      totalNetPaise,
      generatedBy: params.actorUserId,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      note: (params.note || 'Monthly staff payroll draft — verify attendance/leaves before locking').trim().slice(0, 240),
      items,
    };
    this.payrollRuns.set(run.id, run);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'payroll.run_generated',
      targetType: 'payrollRun',
      targetId: run.id,
      summary: `Generated payroll draft for ${run.monthKey} (${run.staffCount} staff).`,
    });
    this.flush();
    return run;
  }

  transitionPayrollRunStatus(params: {
    instituteId: string;
    runId: string;
    nextStatus: 'locked' | 'paid_recorded';
    actorUserId: string;
    actorRole: string;
  }): ErpPayrollRunRecord {
    const existing = this.payrollRuns.get(params.runId);
    if (!existing || existing.instituteId !== params.instituteId) {
      throw new Error('Payroll run not found in tenant.');
    }
    this.assertPeriodUnlocked(params.instituteId, existing.monthKey);

    if (existing.status === 'paid_recorded') {
      const err = new Error('Paid payroll run is immutable.') as Error & { statusCode?: number; code?: string };
      err.statusCode = 409;
      err.code = 'PAYROLL_IMMUTABLE';
      throw err;
    }
    if (params.nextStatus === 'locked' && existing.status !== 'draft') {
      throw new Error('Only draft payroll runs can be locked.');
    }
    if (params.nextStatus === 'paid_recorded' && existing.status !== 'locked') {
      throw new Error('Lock payroll run before recording payout.');
    }

    const updated: ErpPayrollRunRecord = {
      ...existing,
      status: params.nextStatus,
      lockedBy: params.nextStatus === 'locked' ? params.actorUserId : existing.lockedBy,
      lockedAt: params.nextStatus === 'locked' ? new Date().toISOString() : existing.lockedAt,
      items:
        params.nextStatus === 'paid_recorded'
          ? existing.items.map((it) => ({ ...it, payoutStatus: 'paid_recorded' }))
          : existing.items,
    };
    this.payrollRuns.set(existing.id, updated);
    this.logAudit({
      instituteId: params.instituteId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.nextStatus === 'locked' ? 'payroll.run_locked' : 'payroll.run_paid_recorded',
      targetType: 'payrollRun',
      targetId: existing.id,
      summary: `Payroll run ${existing.monthKey} transitioned ${existing.status} -> ${updated.status}.`,
    });
    this.flush();
    return updated;
  }

  private logAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>) {
    this.auditLogs.push({
      ...entry,
      id: `aud-${randomUUID()}`,
      createdAt: new Date().toISOString(),
    });
  }
}
