import { auth } from './firebase';
import { parseJsonSafe } from './aiClient';
import type { PlatformOrTenantRole, TenantMembership } from '../utils/rbac';
import type {
  FeeAccountRecord,
  Institute,
  LeadRecord,
  LeadStage,
  MessageTemplate,
  OperatorTask,
  PaymentMode,
  ReconciliationStatus,
  TaskStatus,
  TimelineInteraction,
} from '../utils/revenueLogic';
import type {
  AcademicSessionRecord,
  ConsentRecord,
  CourseCatalogEntry,
  InstituteLifecycleStatus,
  ParentSupportRequest,
  PaymentIntentRecord,
  PersistedInstallmentPlan,
  PersistedStageApprovalRequest,
  PersistedSupportImpersonationGrant,
  PlatformAdminSummary,
  PublicDemoRequest,
  RefundRecord,
  ServerPaymentReceipt,
  SettlementReconciliationRecord,
  SupportTicketRecord,
  TenantOnboardingChecklist,
  TenantSubscriptionRecord,
} from '../utils/tenantEngine';
import type { FeeInstallmentPlanItem } from '../utils/installmentEngine';
import type { WorkflowExecutionRecord, WorkflowRuleDefinition } from '../utils/workflowEngine';
import type {
  LaunchBlockerId,
  LaunchBlockerRecord,
  LaunchGateAuditEntry,
  LaunchGateStatus,
  ProductionSafetyGateEvaluation,
  PublicLaunchGateSummary,
} from '../utils/launchGateRegistry';
import type {
  CommsChannelConfig,
  MerchantPaymentConfig,
  TenantDataClassification,
} from '../utils/tenantEngine';
import type { B2bCreditNote, B2bInvoiceDraft, TdsSectionCode } from '../utils/b2bBillingEngine';
import type { TelemetryConfigSummary } from '../utils/telemetry';
import type {
  AttendanceStatus,
  DayOfWeek,
  ErpAttendanceSessionRecord,
  ErpClassBatchRecord,
  ErpExamMarkRecord,
  ErpExamTermRecord,
  ErpHomeworkRecord,
  ErpLibraryBookRecord,
  ErpLibraryLoanRecord,
  ErpStaffLeaveRecord,
  ErpStudentRecord,
  ErpStudentStatus,
  ErpSubstitutionRecord,
  ErpTimetableSlotRecord,
  ErpTransportAllocationRecord,
  ErpTransportRouteRecord,
  InstituteModuleEntitlements,
  StudentAttendanceSummary,
} from '../utils/erpEngine';
import type {
  AcademicEventType,
  ErpAcademicEventRecord,
  ErpAccountingPeriodLockRecord,
  ErpExpenseRecord,
  ErpPayrollProfileRecord,
  ErpPayrollRunRecord,
  ExpenseCategory,
  ExpensePaymentMode,
  TrialBalanceReport,
} from '../utils/accountingPayrollEngine';

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  existingLeadId?: string;
  existingLeadName?: string;
  existingAccountId?: string;
  existingStudentName?: string;

  constructor(
    message: string,
    status: number,
    meta?: {
      code?: string;
      existingLeadId?: string;
      existingLeadName?: string;
      existingAccountId?: string;
      existingStudentName?: string;
    },
  ) {
    super(message);
    this.status = status;
    this.code = meta?.code;
    this.existingLeadId = meta?.existingLeadId;
    this.existingLeadName = meta?.existingLeadName;
    this.existingAccountId = meta?.existingAccountId;
    this.existingStudentName = meta?.existingStudentName;
  }
}

async function authedJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!auth.currentUser) {
    throw new Error('Sign in with a verified Firebase account to manage server RBAC records.');
  }
  const token = await auth.currentUser.getIdToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiRequestError(String(data.error || `Request failed (${res.status}).`), res.status, {
      code: typeof data.code === 'string' ? data.code : undefined,
      existingLeadId: typeof data.existingLeadId === 'string' ? data.existingLeadId : undefined,
      existingLeadName: typeof data.existingLeadName === 'string' ? data.existingLeadName : undefined,
      existingAccountId: typeof data.existingAccountId === 'string' ? data.existingAccountId : undefined,
      existingStudentName: typeof data.existingStudentName === 'string' ? data.existingStudentName : undefined,
    });
  }
  return data as T;
}

/** True when the API rejected lead creation with HTTP 409 DUPLICATE_LEAD. */
export function isDuplicateLeadError(
  err: unknown,
): err is ApiRequestError & { code: 'DUPLICATE_LEAD'; existingLeadId?: string } {
  return err instanceof ApiRequestError && err.code === 'DUPLICATE_LEAD';
}

export function isDuplicateFeeAccountError(
  err: unknown,
): err is ApiRequestError & { code: 'DUPLICATE_FEE_ACCOUNT'; existingAccountId?: string } {
  return err instanceof ApiRequestError && err.code === 'DUPLICATE_FEE_ACCOUNT';
}

export interface ServerTenantEntry {
  institute: { id: string; name: string; city: string; segment: string };
  membership: TenantMembership;
}

export interface ServerBranchEntry {
  id: string;
  instituteId: string;
  name: string;
  city: string;
  workingHoursStartIst: number;
  workingHoursEndIst: number;
}

export interface ServerConsentEntry {
  id: string;
  guardianPhone: string;
  guardianName: string;
  whatsappOptIn: boolean;
  smsOptIn: boolean;
  voiceOptIn: boolean;
  guardianVerifiedForMinor: boolean;
  optOutChannels: Array<'WhatsApp' | 'SMS' | 'Call'>;
  updatedAt: string;
}

export interface ServerAuditEntry {
  id: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface ServerWorkspaceResponse {
  institute: Institute;
  accountStatus?: InstituteLifecycleStatus;
  membership: TenantMembership;
  moduleEntitlements?: InstituteModuleEntitlements;
  branches: ServerBranchEntry[];
  sessions: Array<{
    id: string;
    instituteId: string;
    label: string;
    startDate: string;
    endDate: string;
    active: boolean;
  }>;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  tasks: OperatorTask[];
  interactions: TimelineInteraction[];
  payments: ServerPaymentReceipt[];
  parentRequests?: ParentSupportRequest[];
  refunds?: RefundRecord[];
  classesBatches?: ErpClassBatchRecord[];
  erpStudents?: ErpStudentRecord[];
  attendanceSessions?: ErpAttendanceSessionRecord[];
  timetableSlots?: ErpTimetableSlotRecord[];
  substitutions?: ErpSubstitutionRecord[];
  homeworkAssignments?: ErpHomeworkRecord[];
  examTerms?: ErpExamTermRecord[];
  examMarks?: ErpExamMarkRecord[];
  staffLeaves?: ErpStaffLeaveRecord[];
  libraryBooks?: ErpLibraryBookRecord[];
  libraryLoans?: ErpLibraryLoanRecord[];
  transportRoutes?: ErpTransportRouteRecord[];
  transportAllocations?: ErpTransportAllocationRecord[];
  academicEvents?: ErpAcademicEventRecord[];
  expenses?: ErpExpenseRecord[];
  accountingPeriodLocks?: ErpAccountingPeriodLockRecord[];
  trialBalance?: TrialBalanceReport | null;
  payrollProfiles?: ErpPayrollProfileRecord[];
  payrollRuns?: ErpPayrollRunRecord[];
}

export const tenantApi = {
  listTenants: () =>
    authedJson<{ institutes: ServerTenantEntry[]; isPlatformSuperAdmin?: boolean }>('/api/tenants'),
  getWorkspace: (instituteId: string) =>
    authedJson<ServerWorkspaceResponse>(`/api/tenants/${encodeURIComponent(instituteId)}/workspace`),
  createTenant: (payload: { name: string; city: string; segment: string; ownerName?: string }) =>
    authedJson<{ institute: { id: string; name: string; city: string; segment: string }; membership: TenantMembership }>(
      '/api/tenants',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listMembers: (instituteId: string) =>
    authedJson<{ members: TenantMembership[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/members`),
  inviteMember: (
    instituteId: string,
    payload: { email: string; role: PlatformOrTenantRole; branchIds?: string[] },
  ) =>
    authedJson<{ invitation: { id: string; email: string; role: string; expiresAt: string }; inviteToken: string }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/invites`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  acceptInvite: (payload: { token: string; displayName?: string }) =>
    authedJson<{ membership: TenantMembership }>('/api/invites/accept', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeMember: (instituteId: string, userId: string) =>
    authedJson<{ membership: TenantMembership }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/members/${encodeURIComponent(userId)}/revoke`,
      { method: 'POST' },
    ),
  updateMemberRole: (
    instituteId: string,
    userId: string,
    payload: { role: PlatformOrTenantRole; branchIds?: string[] },
  ) =>
    authedJson<{ membership: TenantMembership }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  listBranches: (instituteId: string) =>
    authedJson<{ branches: ServerBranchEntry[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/branches`),
  addBranch: (instituteId: string, payload: { name: string; city: string }) =>
    authedJson<{ branch: ServerBranchEntry }>(`/api/tenants/${encodeURIComponent(instituteId)}/branches`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSessions: (instituteId: string) =>
    authedJson<{ sessions: AcademicSessionRecord[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/sessions`),
  addSession: (
    instituteId: string,
    payload: { label: string; startDate: string; endDate: string; setActive?: boolean },
  ) =>
    authedJson<{ session: AcademicSessionRecord }>(`/api/tenants/${encodeURIComponent(instituteId)}/sessions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  activateSession: (instituteId: string, sessionId: string) =>
    authedJson<{ session: AcademicSessionRecord; sessions: AcademicSessionRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/sessions/${encodeURIComponent(sessionId)}/activate`,
      { method: 'PATCH' },
    ),
  listConsents: (instituteId: string) =>
    authedJson<{ consents: ServerConsentEntry[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/consent`),
  upsertConsent: (
    instituteId: string,
    payload: {
      guardianPhone: string;
      guardianName: string;
      whatsappOptIn: boolean;
      smsOptIn: boolean;
      voiceOptIn: boolean;
      guardianVerifiedForMinor: boolean;
      optOutChannels: Array<'WhatsApp' | 'SMS' | 'Call'>;
    },
  ) =>
    authedJson<{ consent: ServerConsentEntry }>(`/api/tenants/${encodeURIComponent(instituteId)}/consent`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportDsar: (instituteId: string, phone: string) =>
    authedJson<Record<string, unknown>>(
      `/api/tenants/${encodeURIComponent(instituteId)}/dsar/export?phone=${encodeURIComponent(phone)}`,
    ),
  anonymizeDsar: (instituteId: string, phone: string) =>
    authedJson<{ anonymizedLeads: number; clearedConsents: number; preservedFinancialAccounts: number }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/dsar/anonymize`,
      { method: 'POST', body: JSON.stringify({ phone }) },
    ),
  listImportJobs: (instituteId: string) =>
    authedJson<{
      jobs: Array<{
        id: string;
        mode: 'leads' | 'fees';
        importedCount: number;
        duplicateCount: number;
        status: 'committed' | 'rolled_back';
        createdAt: string;
      }>;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/imports`),
  rollbackImportJob: (instituteId: string, jobId: string) =>
    authedJson<{ job: { id: string; status: string } }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/imports/${encodeURIComponent(jobId)}/rollback`,
      { method: 'POST' },
    ),
  listParentRequests: (instituteId: string) =>
    authedJson<{
      requests: Array<{
        id: string;
        studentAccountId: string;
        type: string;
        message: string;
        status: string;
        createdAt: string;
      }>;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/parent/requests`),
  listAuditLogs: (instituteId: string) =>
    authedJson<{ logs: ServerAuditEntry[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/audit-logs`),
  listDuplicateLeads: (instituteId: string) =>
    authedJson<{ duplicateGroups: Array<{ phoneKey: string; count: number; leads: LeadRecord[] }> }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/leads/duplicates`,
    ),
  createLead: (
    instituteId: string,
    payload: Partial<LeadRecord> & { allowDuplicate?: boolean; duplicateReason?: string },
  ) =>
    authedJson<{ lead: LeadRecord }>(`/api/tenants/${encodeURIComponent(instituteId)}/leads`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  advanceLeadStage: (
    instituteId: string,
    leadId: string,
    payload: { nextStage: LeadStage; note: string; demoSlot?: string; lostReason?: string },
  ) =>
    authedJson<{ lead: LeadRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/leads/${encodeURIComponent(leadId)}/stage`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  createFeeAccount: (instituteId: string, payload: Partial<FeeAccountRecord>) =>
    authedJson<{ account: FeeAccountRecord }>(`/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  recordManualPayment: (
    instituteId: string,
    accountId: string,
    payload: { amount: number; mode: PaymentMode; reference: string },
  ) =>
    authedJson<{ account: FeeAccountRecord; receipt: ServerPaymentReceipt }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/payments`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  toggleHold: (instituteId: string, accountId: string, payload: { holdSensitive: boolean; reason: string }) =>
    authedJson<{ account: FeeAccountRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/hold`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  logPromise: (instituteId: string, accountId: string, payload: { amount: number; promiseDate: string }) =>
    authedJson<{ account: FeeAccountRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/promise`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  approveConcession: (
    instituteId: string,
    accountId: string,
    payload: { amount: number; reason: string; approver: string },
  ) =>
    authedJson<{ account: FeeAccountRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/concessions`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateReconciliation: (
    instituteId: string,
    accountId: string,
    payload: { status: ReconciliationStatus; note: string },
  ) =>
    authedJson<{ account: FeeAccountRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/reconciliation`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  importCsvBatch: (
    instituteId: string,
    payload: { mode: 'leads' | 'fees'; csvText: string; avgAdmissionValue?: number },
  ) =>
    authedJson<{
      job: {
        id: string;
        mode: 'leads' | 'fees';
        importedCount: number;
        duplicateCount: number;
        status: 'committed' | 'rolled_back';
        createdAt: string;
      };
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/imports`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateFeeReviews: (instituteId: string) =>
    authedJson<{ generatedCount: number; tasks: OperatorTask[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/tasks/generate-fee-reviews`,
      { method: 'POST' },
    ),
  createTask: (
    instituteId: string,
    payload: {
      desk: 'admissions' | 'fees';
      studentName: string;
      contactName: string;
      phone: string;
      title: string;
      channel: OperatorTask['channel'];
      priority: OperatorTask['priority'];
      notes?: string;
    },
  ) =>
    authedJson<{ task: OperatorTask }>(`/api/tenants/${encodeURIComponent(instituteId)}/tasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeTask: (
    instituteId: string,
    taskId: string,
    payload: { status: TaskStatus; outcome: string; notes: string; flagHold?: boolean },
  ) =>
    authedJson<{ task: OperatorTask }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/tasks/${encodeURIComponent(taskId)}/complete`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  submitParentRequest: (
    instituteId: string,
    payload: {
      studentAccountId: string;
      type: 'callback' | 'payment_plan' | 'dispute' | 'assistance';
      message: string;
    },
  ) =>
    authedJson<{
      request: {
        id: string;
        studentAccountId: string;
        type: string;
        message: string;
        status: string;
        createdAt: string;
      };
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/parent/requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addNote: (
    instituteId: string,
    payload: {
      entityId: string;
      entityType: 'lead' | 'fee';
      channel: TimelineInteraction['channel'];
      outcome: string;
      summary: string;
    },
  ) =>
    authedJson<{ interaction: TimelineInteraction }>(`/api/tenants/${encodeURIComponent(instituteId)}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logShiftHandover: (instituteId: string, summary: string) =>
    authedJson<{ handover: TimelineInteraction }>(`/api/tenants/${encodeURIComponent(instituteId)}/handovers`, {
      method: 'POST',
      body: JSON.stringify({ summary }),
    }),
  bulkAssignLeads: (instituteId: string, payload: { leadIds: string[]; assigneeName: string }) =>
    authedJson<{ updatedCount: number; leads: LeadRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/leads/bulk-assign`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  recordRefund: (
    instituteId: string,
    accountId: string,
    payload: { amount: number; reason: string; reference: string; approvedBy: string },
  ) =>
    authedJson<{ account: FeeAccountRecord; refund: RefundRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/refunds`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  resolveParentRequest: (instituteId: string, requestId: string, resolutionNote: string) =>
    authedJson<{ request: ParentSupportRequest }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/parent/requests/${encodeURIComponent(requestId)}`,
      { method: 'PATCH', body: JSON.stringify({ resolutionNote }) },
    ),
  getInstallmentSchedule: (instituteId: string, accountId: string) =>
    authedJson<{ plan: PersistedInstallmentPlan | null; items: FeeInstallmentPlanItem[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/installments`,
    ),
  listWorkflowRules: (instituteId: string) =>
    authedJson<{ rules: WorkflowRuleDefinition[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/workflow-rules`,
    ),
  saveWorkflowRule: (
    instituteId: string,
    payload: Partial<WorkflowRuleDefinition> & {
      name: string;
      trigger: WorkflowRuleDefinition['trigger'];
      channel: WorkflowRuleDefinition['channel'];
      actionType: WorkflowRuleDefinition['actionType'];
      enabled: boolean;
    },
  ) =>
    authedJson<{ rule: WorkflowRuleDefinition }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/workflow-rules`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listWorkflowExecutions: (instituteId: string) =>
    authedJson<{ executions: WorkflowExecutionRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/workflows/executions`,
    ),
  evaluateWorkflows: (instituteId: string, templates: MessageTemplate[]) =>
    authedJson<{ dryRunOnly: boolean; executions: WorkflowExecutionRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/workflows/evaluate`,
      { method: 'POST', body: JSON.stringify({ templates }) },
    ),
  listSupportTickets: (instituteId: string) =>
    authedJson<{ tickets: SupportTicketRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-tickets`,
    ),
  createSupportTicket: (
    instituteId: string,
    payload: {
      category: SupportTicketRecord['category'];
      priority: SupportTicketRecord['priority'];
      subject: string;
      description: string;
    },
  ) =>
    authedJson<{ ticket: SupportTicketRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-tickets`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateSupportTicket: (
    instituteId: string,
    ticketId: string,
    payload: { status: SupportTicketRecord['status']; resolutionNote: string },
  ) =>
    authedJson<{ ticket: SupportTicketRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-tickets/${encodeURIComponent(ticketId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  getSubscription: (instituteId: string) =>
    authedJson<{ subscription: TenantSubscriptionRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/subscription`,
    ),
  updateSubscription: (
    instituteId: string,
    payload: {
      planCode: TenantSubscriptionRecord['planCode'];
      billingCycle: TenantSubscriptionRecord['billingCycle'];
      retainerInr: number;
      status: TenantSubscriptionRecord['status'];
      note?: string;
    },
  ) =>
    authedJson<{ subscription: TenantSubscriptionRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/subscription`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  getImpactSummary: (instituteId: string) =>
    authedJson<Record<string, unknown>>(`/api/tenants/${encodeURIComponent(instituteId)}/impact`),
  getAdminOverview: () => authedJson<{ summary: PlatformAdminSummary }>('/api/admin/overview'),
  listAdminDemoRequests: () => authedJson<{ requests: PublicDemoRequest[] }>('/api/admin/demo-requests'),
  getParentSummary: (instituteId: string, studentId: string) =>
    authedJson<{
      accounts: FeeAccountRecord[];
      receipts: ServerPaymentReceipt[];
      requests: ParentSupportRequest[];
      preferences: ConsentRecord | null;
      installments: { plan: PersistedInstallmentPlan | null; items: FeeInstallmentPlanItem[] } | null;
      academics?: {
        students: ErpStudentRecord[];
        attendanceByStudent: Record<string, StudentAttendanceSummary>;
        timetableSlots: ErpTimetableSlotRecord[];
        homework: ErpHomeworkRecord[];
        academicEvents?: ErpAcademicEventRecord[];
        publishedReports: Array<{
          studentId: string;
          studentName: string;
          admissionNo: string;
          classBatchName: string;
          term: ErpExamTermRecord;
          mark: ErpExamMarkRecord;
        }>;
      };
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/parent/summary?studentId=${encodeURIComponent(studentId)}`),
  updateParentPreferences: (
    instituteId: string,
    payload: { studentAccountId: string; whatsappOptIn: boolean; smsOptIn: boolean; voiceOptIn: boolean },
  ) =>
    authedJson<{ preferences: ConsentRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/parent/preferences`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  saveInstallmentPlan: (
    instituteId: string,
    accountId: string,
    payload: { count: number; startDate: string; intervalDays?: number },
  ) =>
    authedJson<{ plan: PersistedInstallmentPlan; items: FeeInstallmentPlanItem[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/installments`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  exportInstitutionArchive: (instituteId: string) =>
    authedJson<Record<string, unknown>>(`/api/tenants/${encodeURIComponent(instituteId)}/export-archive`),
  listPaymentIntents: (instituteId: string) =>
    authedJson<{ intents: PaymentIntentRecord[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/payment-intents`),
  createPaymentIntent: (instituteId: string, accountId: string, amount: number) =>
    authedJson<{ intent: PaymentIntentRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/payment-intents`,
      { method: 'POST', body: JSON.stringify({ amount }) },
    ),
  listCourses: (instituteId: string) =>
    authedJson<{ courses: CourseCatalogEntry[] }>(`/api/tenants/${encodeURIComponent(instituteId)}/courses`),
  getOnboardingChecklist: (instituteId: string) =>
    authedJson<{ onboarding: TenantOnboardingChecklist }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/onboarding`,
    ),
  saveOnboardingChecklist: (
    instituteId: string,
    payload: { expectedVersion: number; items: Record<string, boolean> },
  ) =>
    authedJson<{ onboarding: TenantOnboardingChecklist }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/onboarding`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  addCourse: (instituteId: string, payload: { name: string; batchCode: string; annualFeeInr: number }) =>
    authedJson<{ course: CourseCatalogEntry }>(`/api/tenants/${encodeURIComponent(instituteId)}/courses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runRetentionSweep: (instituteId: string, payload: { olderThanDays: number; dryRun: boolean }) =>
    authedJson<{
      dryRun: boolean;
      olderThanDays: number;
      eligibleLeadsCount: number;
      affectedLeadIds: string[];
      preservedFinancialAccounts: number;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/privacy/retention-sweep`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getHealth: async () => {
    const res = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
    const data = await parseJsonSafe(res);
    if (!res.ok) throw new Error(String(data.error || `Health check failed (${res.status}).`));
    return data as {
      ok: boolean;
      service: string;
      environment: string;
      persistenceMode?: string;
      aiEnabled: boolean;
      paymentWebhooksEnabled: boolean;
    };
  },
  listAdminBackups: () =>
    authedJson<{ backups: Array<{ name: string; sizeBytes: number; savedAt: string }> }>('/api/admin/backups'),
  createAdminBackup: (label = 'admin') =>
    authedJson<{ backup: { name: string; sizeBytes: number; sha256: string; savedAt: string } }>(
      '/api/admin/backups',
      { method: 'POST', body: JSON.stringify({ label }) },
    ),
  updateInstituteStatus: (
    instituteId: string,
    payload: { status: InstituteLifecycleStatus; reason: string },
  ) =>
    authedJson<{ instituteId: string; status: InstituteLifecycleStatus }>(
      `/api/admin/institutes/${encodeURIComponent(instituteId)}/status`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  downloadReceiptPdf: async (instituteId: string, receiptId: string): Promise<Blob> => {
    if (!auth.currentUser) {
      throw new Error('Sign in with a verified Firebase account to download official PDF receipts.');
    }
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(
      `/api/tenants/${encodeURIComponent(instituteId)}/receipts/${encodeURIComponent(receiptId)}/pdf`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiRequestError(data.error || `PDF receipt download failed (${res.status}).`, res.status);
    }
    return res.blob();
  },
  createHostedPaymentLink: (instituteId: string, accountId: string, amount: number) =>
    authedJson<{
      intent: PaymentIntentRecord;
      paymentLink: { provider: 'razorpay' | 'cashfree'; providerLinkId: string; hostedUrl: string; expiresAt: string };
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/fee-accounts/${encodeURIComponent(accountId)}/payment-links`, {
      method: 'POST',
      body: JSON.stringify({ amount }),
    }),
  listSettlements: (instituteId: string) =>
    authedJson<{ settlements: SettlementReconciliationRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/reconciliation/settlements`,
    ),
  reconcileSettlementBatch: (
    instituteId: string,
    payload: { utrNumber: string; settlementAmountPaise: number; receiptIds: string[] },
  ) =>
    authedJson<{ settlement: SettlementReconciliationRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/reconciliation/settlement-batch`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listStageApprovalRequests: (instituteId: string) =>
    authedJson<{ requests: PersistedStageApprovalRequest[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/stage-approval-requests`,
    ),
  requestStageApproval: (
    instituteId: string,
    leadId: string,
    payload: { toStage: LeadStage; reason: string },
  ) =>
    authedJson<{ request: PersistedStageApprovalRequest }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/leads/${encodeURIComponent(leadId)}/stage-approval-request`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  decideStageApproval: (
    instituteId: string,
    requestId: string,
    payload: { decision: 'approved' | 'rejected'; decisionNote?: string },
  ) =>
    authedJson<{ request: PersistedStageApprovalRequest; lead?: LeadRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/stage-approval-requests/${encodeURIComponent(requestId)}/decide`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listSupportGrants: (instituteId: string) =>
    authedJson<{ grants: PersistedSupportImpersonationGrant[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-grants`,
    ),
  createSupportGrant: (
    instituteId: string,
    payload: { supportTicketId: string; grantedToSuperAdminUid: string; ttlMinutes?: number },
  ) =>
    authedJson<{ grant: PersistedSupportImpersonationGrant }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-grants`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  revokeSupportGrant: (instituteId: string, grantId: string) =>
    authedJson<{ grant: PersistedSupportImpersonationGrant }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/support-grants/${encodeURIComponent(grantId)}/revoke`,
      { method: 'POST' },
    ),
  listDurableJobs: (instituteId: string) =>
    authedJson<{ jobs: Array<{ id: string; queueName: string; status: string; attempts: number }>; enabled: boolean }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/jobs`,
    ),
  triggerDurableSweep: (
    instituteId: string,
    queueName: 'fees.reminder.sweep' | 'workflows.rule.evaluate',
    processNow = false,
  ) =>
    authedJson<{ jobId: string; deduplicated?: boolean }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/jobs/sweep`,
      { method: 'POST', body: JSON.stringify({ queueName, processNow }) },
    ),
  getSafetyGates: (instituteId: string) =>
    authedJson<{
      dataClassification: TenantDataClassification;
      safetyGates: ProductionSafetyGateEvaluation;
      launchGates: PublicLaunchGateSummary[];
      paymentConfig: MerchantPaymentConfig | null;
      commsConfig: CommsChannelConfig | null;
      telemetrySummary: TelemetryConfigSummary;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/safety-gates`),
  updateDataClassification: (instituteId: string, classification: TenantDataClassification) =>
    authedJson<{ dataClassification: TenantDataClassification; safetyGates: ProductionSafetyGateEvaluation }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/data-classification`,
      { method: 'PUT', body: JSON.stringify({ classification }) },
    ),
  listB2bBillingDrafts: (instituteId: string) =>
    authedJson<{
      drafts: B2bInvoiceDraft[];
      creditNotes: B2bCreditNote[];
      officialGstInvoicingAllowed: boolean;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/billing/drafts`),
  createB2bBillingDraft: (
    instituteId: string,
    payload: {
      billingPeriod: string;
      retainerPaise: number;
      outcomeFeePaise: number;
      outcomeNotes?: string;
      sacCode?: string;
      gstRatePercent?: number;
      interStateIgst: boolean;
      issuerGstin?: string;
      recipientGstin?: string;
      tdsSection?: TdsSectionCode;
    },
  ) =>
    authedJson<{ draft: B2bInvoiceDraft }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/billing/drafts`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listAdminLaunchGates: () =>
    authedJson<{
      gates: LaunchBlockerRecord[];
      auditTrail: LaunchGateAuditEntry[];
      telemetrySummary: TelemetryConfigSummary;
    }>('/api/admin/launch-gates'),
  updateAdminLaunchGate: (
    blockerId: LaunchBlockerId,
    payload: {
      status: LaunchGateStatus;
      responsibleOwner?: string;
      reviewer?: string;
      evidenceReference?: string;
      reviewDateIso?: string;
      expirationDateIso?: string | null;
      remainingActions?: string[];
      note?: string;
    },
  ) =>
    authedJson<{ gate: LaunchBlockerRecord; auditEntry: LaunchGateAuditEntry }>(
      `/api/admin/launch-gates/${encodeURIComponent(blockerId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  updateInstituteSettings: (
    instituteId: string,
    payload: {
      segment?: Institute['segment'];
      deskMode?: Institute['deskMode'];
      entitlements?: Partial<InstituteModuleEntitlements>;
    },
  ) =>
    authedJson<{ institute: Institute; entitlements: InstituteModuleEntitlements }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/settings`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  createClassBatch: (
    instituteId: string,
    payload: {
      branchId?: string;
      sessionLabel?: string;
      mode?: 'School' | 'Coaching';
      name: string;
      code?: string;
      capacity: number;
      annualFeeInr: number;
      homeroomTeacher?: string;
    },
  ) =>
    authedJson<{ classBatch: ErpClassBatchRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/classes-batches`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  createStudent: (
    instituteId: string,
    payload: {
      branchId?: string;
      classBatchId?: string;
      classBatchName?: string;
      sessionLabel?: string;
      studentName: string;
      guardianName: string;
      guardianPhone: string;
      guardianEmail?: string;
      rollNo?: string;
    },
  ) =>
    authedJson<{ student: ErpStudentRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/students`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  enrollLeadIntoStudent: (
    instituteId: string,
    leadId: string,
    payload: { classBatchId?: string; createFeeAccount?: boolean; totalFeeInr?: number } = {},
  ) =>
    authedJson<{
      student: ErpStudentRecord;
      lead: LeadRecord;
      feeAccount?: FeeAccountRecord;
      alreadyEnrolled: boolean;
    }>(`/api/tenants/${encodeURIComponent(instituteId)}/leads/${encodeURIComponent(leadId)}/enroll`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateStudentStatus: (
    instituteId: string,
    studentId: string,
    payload: { status: ErpStudentStatus; classBatchId?: string; sessionLabel?: string; reason?: string },
  ) =>
    authedJson<{ student: ErpStudentRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/students/${encodeURIComponent(studentId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  bulkPromoteStudents: (
    instituteId: string,
    payload: { studentIds: string[]; targetClassBatchId: string; targetSessionLabel: string; reason?: string },
  ) =>
    authedJson<{ promotedCount: number; skippedCount: number; students: ErpStudentRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/students/bulk-promote`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listAcademicEvents: (instituteId: string, sessionLabel?: string) =>
    authedJson<{ events: ErpAcademicEventRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/academics/calendar${sessionLabel ? `?sessionLabel=${encodeURIComponent(sessionLabel)}` : ''}`,
    ),
  createAcademicEvent: (
    instituteId: string,
    payload: {
      sessionLabel: string;
      title: string;
      eventType: AcademicEventType;
      eventDate: string;
      endDate?: string;
      affectsAttendance?: boolean;
      description?: string;
    },
  ) =>
    authedJson<{ event: ErpAcademicEventRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/academics/calendar`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  saveAttendanceSession: (
    instituteId: string,
    payload: {
      classBatchId: string;
      schoolDate: string;
      status: 'draft' | 'submitted';
      entries: Array<{ studentId: string; status: AttendanceStatus; note?: string }>;
      correctionReason?: string;
    },
  ) =>
    authedJson<{ session: ErpAttendanceSessionRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/attendance`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  createTimetableSlot: (
    instituteId: string,
    payload: {
      classBatchId: string;
      dayOfWeek: DayOfWeek;
      periodNo: number;
      startTime: string;
      endTime: string;
      subjectName: string;
      teacherName: string;
      room?: string;
    },
  ) =>
    authedJson<{ slot: ErpTimetableSlotRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/timetable`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  assignSubstitution: (
    instituteId: string,
    payload: { slotId: string; substituteDate: string; substituteTeacher: string; reason: string },
  ) =>
    authedJson<{ substitution: ErpSubstitutionRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/substitutions`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  createHomework: (
    instituteId: string,
    payload: { classBatchId: string; subjectName: string; title: string; description: string; dueDate: string },
  ) =>
    authedJson<{ homework: ErpHomeworkRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/homework`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  createExamTerm: (
    instituteId: string,
    payload: {
      classBatchId: string;
      title: string;
      subjectName: string;
      examDate: string;
      maxMarks: number;
      passMarks: number;
    },
  ) =>
    authedJson<{ exam: ErpExamTermRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/exams`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  saveExamMarks: (
    instituteId: string,
    examTermId: string,
    entries: Array<{ studentId: string; marksObtained: number | null; isAbsent: boolean; remarks?: string }>,
  ) =>
    authedJson<{ marks: ErpExamMarkRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/exams/${encodeURIComponent(examTermId)}/marks`,
      { method: 'PUT', body: JSON.stringify({ entries }) },
    ),
  publishExamResults: (instituteId: string, examTermId: string) =>
    authedJson<{ exam: ErpExamTermRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/exams/${encodeURIComponent(examTermId)}/publish`,
      { method: 'POST' },
    ),
  downloadReportCardPdf: async (instituteId: string, studentId: string, examTermId: string): Promise<Blob> => {
    if (!auth.currentUser) {
      throw new Error('Sign in with a verified Firebase account to download report cards.');
    }
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(
      `/api/tenants/${encodeURIComponent(instituteId)}/students/${encodeURIComponent(studentId)}/report-cards/${encodeURIComponent(examTermId)}/pdf`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiRequestError(data.error || `Report card download failed (${res.status}).`, res.status);
    }
    return res.blob();
  },
  createStaffLeave: (
    instituteId: string,
    payload: {
      staffName: string;
      staffEmail?: string;
      leaveType: ErpStaffLeaveRecord['leaveType'];
      startDate: string;
      endDate: string;
      reason: string;
    },
  ) =>
    authedJson<{ leave: ErpStaffLeaveRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/leaves`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  decideStaffLeave: (instituteId: string, leaveId: string, status: 'approved' | 'rejected') =>
    authedJson<{ leave: ErpStaffLeaveRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/leaves/${encodeURIComponent(leaveId)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    ),
  createLibraryBook: (
    instituteId: string,
    payload: { isbn: string; title: string; author: string; category: string; totalCopies: number },
  ) =>
    authedJson<{ book: ErpLibraryBookRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/library/books`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  issueLibraryBook: (
    instituteId: string,
    payload: { bookId: string; studentId: string; dueDate: string },
  ) =>
    authedJson<{ book: ErpLibraryBookRecord; loan: ErpLibraryLoanRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/library/loans`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  returnLibraryBook: (instituteId: string, loanId: string) =>
    authedJson<{ book: ErpLibraryBookRecord; loan: ErpLibraryLoanRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/library/loans/${encodeURIComponent(loanId)}/return`,
      { method: 'POST' },
    ),
  createTransportRoute: (
    instituteId: string,
    payload: {
      routeCode: string;
      routeName: string;
      vehicleNo: string;
      driverName: string;
      driverPhone: string;
      capacity: number;
      monthlyFeeInr: number;
    },
  ) =>
    authedJson<{ route: ErpTransportRouteRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/transport/routes`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  allocateTransportStudent: (
    instituteId: string,
    payload: { routeId: string; studentId: string; stopName: string },
  ) =>
    authedJson<{ allocation: ErpTransportAllocationRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/transport/allocations`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  endTransportAllocation: (instituteId: string, allocationId: string) =>
    authedJson<{ allocation: ErpTransportAllocationRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/operations/transport/allocations/${encodeURIComponent(allocationId)}/end`,
      { method: 'POST' },
    ),
  getAccountingOverview: (instituteId: string, sessionLabel?: string) =>
    authedJson<{
      trialBalance: TrialBalanceReport;
      expenses: ErpExpenseRecord[];
      periodLocks: ErpAccountingPeriodLockRecord[];
    }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/accounting/overview${sessionLabel ? `?sessionLabel=${encodeURIComponent(sessionLabel)}` : ''}`,
    ),
  createExpense: (
    instituteId: string,
    payload: {
      sessionLabel: string;
      expenseDate: string;
      category: ExpenseCategory;
      vendorName: string;
      description?: string;
      amountInr: number;
      paymentMode: ExpensePaymentMode;
      autoPost?: boolean;
    },
  ) =>
    authedJson<{ expense: ErpExpenseRecord; trialBalance: TrialBalanceReport }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/accounting/expenses`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  decideExpense: (
    instituteId: string,
    expenseId: string,
    status: 'approved' | 'posted' | 'rejected',
  ) =>
    authedJson<{ expense: ErpExpenseRecord; trialBalance: TrialBalanceReport }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/accounting/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    ),
  lockAccountingPeriod: (instituteId: string, payload: { periodKey: string; note?: string }) =>
    authedJson<{ lock: ErpAccountingPeriodLockRecord; periodLocks: ErpAccountingPeriodLockRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/accounting/period-locks`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  getPayrollOverview: (instituteId: string) =>
    authedJson<{ profiles: ErpPayrollProfileRecord[]; runs: ErpPayrollRunRecord[] }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/payroll`,
    ),
  upsertPayrollProfile: (
    instituteId: string,
    payload: {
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
    },
  ) =>
    authedJson<{ profile: ErpPayrollProfileRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/payroll/profiles`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  generatePayrollRun: (
    instituteId: string,
    payload: { monthKey: string; sessionLabel: string; unpaidLeaveDaysByEmail?: Record<string, number>; note?: string },
  ) =>
    authedJson<{ run: ErpPayrollRunRecord }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/payroll/runs`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  transitionPayrollRunStatus: (
    instituteId: string,
    runId: string,
    nextStatus: 'locked' | 'paid_recorded',
  ) =>
    authedJson<{ run: ErpPayrollRunRecord; trialBalance: TrialBalanceReport }>(
      `/api/tenants/${encodeURIComponent(instituteId)}/payroll/runs/${encodeURIComponent(runId)}/status`,
      { method: 'POST', body: JSON.stringify({ nextStatus }) },
    ),
};
