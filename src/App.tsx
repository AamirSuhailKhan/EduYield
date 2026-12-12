import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  UserPlus,
  IndianRupee,
  PhoneCall,
  BookOpen,
  FileSpreadsheet,
  Menu,
  X,
  LogIn,
  LogOut,
  ArrowUpRight,
  ChevronRight,
  ShieldCheck,
  Plus,
  Lock,
  Users,
  Search,
  ArrowRight,
  GraduationCap,
  CalendarDays,
  Building2,
} from 'lucide-react';
import {
  auth,
  cloudConfigured,
  legacyFirestoreFallbackEnabled,
  logOut,
  phoneAuthEnabled,
  resendCurrentUserEmailVerification,
} from './lib/firebase';
import type { Change, PaymentReceipt, WorkspaceSnapshot } from './lib/firestoreStore';
import {
  computeConcessionPatch,
  computePaymentPatch,
  feeReviewTask,
  firstCallTask,
  indiaDate,
  overdueDays,
  validateFee,
} from './utils/pilotSafety';
import {
  SEED_ACADEMIC_EVENTS,
  SEED_ACCOUNTING_LOCKS,
  SEED_ATTENDANCE_SESSIONS,
  SEED_CLASSES_BATCHES,
  SEED_ERP_STUDENTS,
  SEED_EXAM_MARKS,
  SEED_EXAM_TERMS,
  SEED_EXPENSES,
  SEED_FEE_ACCOUNTS,
  SEED_HOMEWORK,
  SEED_INSTITUTES,
  SEED_INTERACTIONS,
  SEED_LEADS,
  SEED_LIBRARY_BOOKS,
  SEED_LIBRARY_LOANS,
  SEED_PAYROLL_PROFILES,
  SEED_PAYROLL_RUNS,
  SEED_SESSIONS,
  SEED_STAFF_LEAVES,
  SEED_SUBSTITUTIONS,
  SEED_TASKS,
  SEED_TIMETABLE_SLOTS,
  SEED_TRANSPORT_ALLOCATIONS,
  SEED_TRANSPORT_ROUTES,
} from './data/seedData';
import {
  buildDoubleEntryTrialBalance,
  computePayrollItemAmounts,
  inrToPaise,
  type AcademicEventType,
  type ErpAcademicEventRecord,
  type ErpAccountingPeriodLockRecord,
  type ErpExpenseRecord,
  type ErpPayrollProfileRecord,
  type ErpPayrollRunRecord,
  type ExpenseCategory,
  type ExpensePaymentMode,
  type TrialBalanceReport,
} from './utils/accountingPayrollEngine';
import {
  computeIndianGrade,
  defaultModuleEntitlements,
  detectTimetableConflict,
  normalizeAdmissionNo,
  validateExamMarkInput,
  type AttendanceStatus,
  type DayOfWeek,
  type ErpAttendanceSessionRecord,
  type ErpClassBatchRecord,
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
} from './utils/erpEngine';
import {
  computeFeeDue,
  feeImportKey,
  normalizeIndianMobile,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
  type LeadStage,
  type OperatorTask,
  type PaymentMode,
  type ReconciliationStatus,
  type TaskStatus,
  type TimelineInteraction,
  type UserRole,
} from './utils/revenueLogic';
import { useDialogFocus } from './lib/useDialogFocus';
import { isDuplicateLeadError, tenantApi, type ServerBranchEntry, type ServerWorkspaceResponse } from './lib/tenantApiClient';
import { hasRolePermission, type PlatformOrTenantRole, type TenantMembership } from './utils/rbac';
import type { InstituteLifecycleStatus, ParentSupportRequest } from './utils/tenantEngine';
import { Brand } from './components/Brand';
import { MotionBackdrop } from './components/MotionBackdrop';
import { OperationsHome } from './components/OperationsHome';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { FeeLeadPrefill } from './components/FeeDeskView';

const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const TimelineDrawer = lazy(() =>
  import('./components/TimelineDrawer').then((m) => ({ default: m.TimelineDrawer })),
);

const OverviewView = lazy(() => import('./components/OverviewView').then((m) => ({ default: m.OverviewView })));
const AdmissionsDeskView = lazy(() =>
  import('./components/AdmissionsDeskView').then((m) => ({ default: m.AdmissionsDeskView })),
);
const FeeDeskView = lazy(() => import('./components/FeeDeskView').then((m) => ({ default: m.FeeDeskView })));
const TaskQueueView = lazy(() => import('./components/TaskQueueView').then((m) => ({ default: m.TaskQueueView })));
const PlaybooksAiView = lazy(() =>
  import('./components/PlaybooksAiView').then((m) => ({ default: m.PlaybooksAiView })),
);
const AuditImportView = lazy(() =>
  import('./components/AuditImportView').then((m) => ({ default: m.AuditImportView })),
);
const GovernanceView = lazy(() =>
  import('./components/GovernanceView').then((m) => ({ default: m.GovernanceView })),
);
const ParentPortalView = lazy(() =>
  import('./components/ParentPortalView').then((m) => ({ default: m.ParentPortalView })),
);
const StudentsView = lazy(() =>
  import('./components/StudentsView').then((m) => ({ default: m.StudentsView })),
);
const AcademicsView = lazy(() =>
  import('./components/AcademicsView').then((m) => ({ default: m.AcademicsView })),
);
const OperationsView = lazy(() =>
  import('./components/OperationsView').then((m) => ({ default: m.OperationsView })),
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const PublicEnquiryPage = lazy(() =>
  import('./components/PublicEnquiryPage').then((m) => ({ default: m.PublicEnquiryPage })),
);

type ActiveTab =
  | 'reports'
  | 'overview'
  | 'students'
  | 'admissions'
  | 'fees'
  | 'academics'
  | 'tasks'
  | 'operations'
  | 'playbooks'
  | 'audit'
  | 'governance'
  | 'parent';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Today', icon: LayoutDashboard },
  { id: 'tasks', label: 'My tasks', icon: PhoneCall },
  { id: 'students', label: 'Students', icon: GraduationCap },
  { id: 'admissions', label: 'Admissions', icon: UserPlus },
  { id: 'fees', label: 'Fees', icon: IndianRupee },
  { id: 'academics', label: 'Academics', icon: CalendarDays },
  { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
  { id: 'operations', label: 'Operations', icon: Building2 },
  { id: 'playbooks', label: 'Automation', icon: BookOpen },
  { id: 'audit', label: 'Import data', icon: FileSpreadsheet },
  { id: 'parent', label: 'Family portal', icon: Users },
  { id: 'governance', label: 'Settings', icon: Lock },
];

const NAV_GROUPS: Array<{ label: string; ids: ActiveTab[] }> = [
  { label: 'Workspace', ids: ['overview', 'tasks', 'students', 'admissions', 'fees', 'academics', 'reports'] },
  { label: 'Operations tools', ids: ['operations', 'playbooks', 'audit', 'parent'] },
  { label: 'Administration', ids: ['governance'] },
];
const NAV_HINTS: Record<ActiveTab, string> = {
  overview: 'Daily priorities and institute snapshot',
  reports: 'Revenue analysis and monthly impact',
  tasks: 'Follow-ups that need attention',
  students: 'Canonical student directory and class batches',
  admissions: 'Manage enquiries and enrolments',
  fees: 'Review balances and payments',
  academics: 'Attendance, timetable, homework and exams',
  operations: 'Staff leave, library and transport',
  playbooks: 'Templates and communication tools',
  audit: 'Import records and check readiness',
  parent: 'Family balances, academics and report cards',
  governance: 'Permissions, security, modes and policy',
};

const KNOWN_PUBLIC_PATHS = new Set([
  '/',
  '/welcome',
  '/privacy',
  '/terms',
  '/trust',
  '/security',
  '/demo',
  '/pricing',
  '/schools',
  '/coaching',
  '/how-it-works',
  '/contact',
  '/about',
]);

function normalizePathname(raw: string): string {
  return raw.length > 1 ? raw.replace(/\/+$/, '').toLowerCase() : '/';
}

const ROLES: UserRole[] = ['Owner', 'Principal', 'Counsellor', 'Caller', 'Accountant', 'Teacher'];

function mapMembershipToViewRole(role: PlatformOrTenantRole): UserRole {
  if (role === 'Principal' || role === 'Branch Manager') return 'Principal';
  if (role === 'Admission Counsellor' || role === 'Institution Staff') return 'Counsellor';
  if (role === 'EduYield Revenue Desk Executive' || role === 'EduYield Operations Manager') return 'Caller';
  if (role === 'Accountant' || role === 'Finance Manager' || role === 'Read-only Auditor') return 'Accountant';
  if (role === 'Teacher') return 'Teacher';
  return 'Owner';
}

function EduYieldWorkspace() {
  useDialogFocus();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!cloudConfigured);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rawPathname, setRawPathname] = useState(() => window.location.pathname);
  const [currentPath, setCurrentPath] = useState(() => normalizePathname(window.location.pathname));
  const [showLanding, setShowLanding] = useState(() => {
    const p = normalizePathname(window.location.pathname);
    const hasInvite = Boolean(new URLSearchParams(window.location.search).get('invite')?.trim());
    return p !== '/workspace' && !hasInvite;
  });
  const busy = useRef(false);
  const generation = useRef(0);
  const lastErrorRef = useRef<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceCity, setWorkspaceCity] = useState('');
  const [workspaceSegment, setWorkspaceSegment] = useState<Institute['segment']>('Coaching');
  const [showAddInstituteModal, setShowAddInstituteModal] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cloudNeedsSeed, setCloudNeedsSeed] = useState(false);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [serverApiReachable, setServerApiReachable] = useState(false);
  const [serverRbacMode, setServerRbacMode] = useState(false);
  const [activeMembership, setActiveMembership] = useState<TenantMembership | null>(null);
  const [inviteTokenInput, setInviteTokenInput] = useState(
    () => new URLSearchParams(window.location.search).get('invite')?.trim() || '',
  );
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [acceptingInvite, setAcceptingInvite] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [taskFocus, setTaskFocus] = useState<{ id: string; instituteId: string } | null>(null);
  useEffect(() => { if (activeTab !== 'tasks') setTaskFocus(null); }, [activeTab]);
  const openLanding = () => {
    window.history.pushState({}, '', '/welcome');
    setRawPathname('/welcome');
    setCurrentPath('/welcome');
    setShowLanding(true);
    window.scrollTo(0, 0);
  };
  const openDemo = (desk?: 'admissions' | 'fees' | 'students' | 'academics' | 'operations' | 'tasks') => {
    window.history.pushState({}, '', '/workspace');
    setRawPathname('/workspace');
    setCurrentPath('/workspace');
    setActiveTab(desk || 'overview');
    setShowLanding(false);
    window.scrollTo(0, 0);
  };
  const openPublicEnquiry = (instId: string) => {
    const target = `/enquire/${encodeURIComponent(instId)}`;
    window.history.pushState({}, '', target);
    setRawPathname(target);
    setCurrentPath(normalizePathname(target));
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const handlePop = () => {
      const nextRaw = window.location.pathname;
      const next = normalizePathname(nextRaw);
      setRawPathname(nextRaw);
      setCurrentPath(next);
      setShowLanding(next !== '/workspace');
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);
  useEffect(() => {
    const isPrivate = !showLanding || Boolean(user) || !KNOWN_PUBLIC_PATHS.has(currentPath);
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = isPrivate ? 'noindex, nofollow' : 'index, follow';
    document.title = !KNOWN_PUBLIC_PATHS.has(currentPath) && showLanding && !user
      ? 'Page Not Found — EduYield'
      : showLanding && !user
        ? 'EduYield — The Revenue Operations Partner for Educational Institutions'
        : 'EduYield Revenue Desk Workspace';
  }, [showLanding, user, currentPath]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [quickNavOpen, setQuickNavOpen] = useState(false);
  const [quickNavQuery, setQuickNavQuery] = useState('');
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if (showLanding || !document.querySelector('.ey-app') || document.querySelector('[role=dialog][aria-modal=true]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setQuickNavQuery(''); setQuickNavOpen(true);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [showLanding]);
  useEffect(() => {
    if (showLanding) setQuickNavOpen(false);
  }, [showLanding]);
  useEffect(() => {
    if (!quickNavOpen) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setQuickNavOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [quickNavOpen]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    const mql = window.matchMedia('(min-width: 1024px)');
    const onDesktop = (evt: MediaQueryListEvent) => {
      if (evt.matches) setMobileNavOpen(false);
    };
    window.addEventListener('keydown', close);
    mql.addEventListener('change', onDesktop);
    return () => {
      window.removeEventListener('keydown', close);
      mql.removeEventListener('change', onDesktop);
    };
  }, [mobileNavOpen]);
  const [role, setRole] = useState<UserRole>('Owner');

  // Workspace Data (starts with deterministic Indian coaching/school pilot dataset)
  const [institutes, setInstitutes] = useState<Institute[]>(SEED_INSTITUTES);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string>(SEED_INSTITUTES[0].id);
  const [leads, setLeads] = useState<LeadRecord[]>(SEED_LEADS);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>(SEED_FEE_ACCOUNTS);
  const [tasks, setTasks] = useState<OperatorTask[]>(SEED_TASKS);
  const [interactions, setInteractions] = useState<TimelineInteraction[]>(SEED_INTERACTIONS);
  const [payments, setPayments] = useState<PaymentReceipt[]>([]);
  const [parentRequests, setParentRequests] = useState<ParentSupportRequest[]>([]);
  const [demoInstallmentPlans, setDemoInstallmentPlans] = useState<Record<string, { count: number; startDate: string }>>({});
  const [workspaceBranches, setWorkspaceBranches] = useState<ServerBranchEntry[]>([]);
  const [workspaceSessions, setWorkspaceSessions] = useState<ServerWorkspaceResponse['sessions']>(SEED_SESSIONS);
  const [accountStatus, setAccountStatus] = useState<InstituteLifecycleStatus>('active');
  const [feeLeadPrefill, setFeeLeadPrefill] = useState<FeeLeadPrefill | null>(null);
  const [moduleEntitlements, setModuleEntitlements] = useState<InstituteModuleEntitlements>(defaultModuleEntitlements);
  const [classesBatches, setClassesBatches] = useState<ErpClassBatchRecord[]>(SEED_CLASSES_BATCHES);
  const [erpStudents, setErpStudents] = useState<ErpStudentRecord[]>(SEED_ERP_STUDENTS);
  const [attendanceSessions, setAttendanceSessions] = useState<ErpAttendanceSessionRecord[]>(SEED_ATTENDANCE_SESSIONS);
  const [timetableSlots, setTimetableSlots] = useState<ErpTimetableSlotRecord[]>(SEED_TIMETABLE_SLOTS);
  const [substitutions, setSubstitutions] = useState<ErpSubstitutionRecord[]>(SEED_SUBSTITUTIONS);
  const [homeworkAssignments, setHomeworkAssignments] = useState<ErpHomeworkRecord[]>(SEED_HOMEWORK);
  const [examTerms, setExamTerms] = useState<ErpExamTermRecord[]>(SEED_EXAM_TERMS);
  const [examMarks, setExamMarks] = useState<ErpExamMarkRecord[]>(SEED_EXAM_MARKS);
  const [staffLeaves, setStaffLeaves] = useState<ErpStaffLeaveRecord[]>(SEED_STAFF_LEAVES);
  const [libraryBooks, setLibraryBooks] = useState<ErpLibraryBookRecord[]>(SEED_LIBRARY_BOOKS);
  const [libraryLoans, setLibraryLoans] = useState<ErpLibraryLoanRecord[]>(SEED_LIBRARY_LOANS);
  const [transportRoutes, setTransportRoutes] = useState<ErpTransportRouteRecord[]>(SEED_TRANSPORT_ROUTES);
  const [transportAllocations, setTransportAllocations] = useState<ErpTransportAllocationRecord[]>(SEED_TRANSPORT_ALLOCATIONS);
  const [academicEvents, setAcademicEvents] = useState<ErpAcademicEventRecord[]>(SEED_ACADEMIC_EVENTS);
  const [expenses, setExpenses] = useState<ErpExpenseRecord[]>(SEED_EXPENSES);
  const [accountingLocks, setAccountingLocks] = useState<ErpAccountingPeriodLockRecord[]>(SEED_ACCOUNTING_LOCKS);
  const [serverTrialBalance, setServerTrialBalance] = useState<TrialBalanceReport | null>(null);
  const [payrollProfiles, setPayrollProfiles] = useState<ErpPayrollProfileRecord[]>(SEED_PAYROLL_PROFILES);
  const [payrollRuns, setPayrollRuns] = useState<ErpPayrollRunRecord[]>(SEED_PAYROLL_RUNS);
  const [activeSessionLabel, setActiveSessionLabel] = useState<string>('2026-27');

  // Unified Timeline Drawer State
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [selectedFeeId, setSelectedFeeId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  function resetDemo() {
    setInstitutes(SEED_INSTITUTES);
    setSelectedInstituteId(SEED_INSTITUTES[0].id);
    setLeads(SEED_LEADS);
    setFeeAccounts(SEED_FEE_ACCOUNTS);
    setTasks(SEED_TASKS);
    setInteractions(SEED_INTERACTIONS);
    setPayments([]);
    setParentRequests([]);
    setDemoInstallmentPlans({});
    setWorkspaceBranches([]);
    setWorkspaceSessions(SEED_SESSIONS);
    setAccountStatus('active');
    setModuleEntitlements(defaultModuleEntitlements());
    setClassesBatches(SEED_CLASSES_BATCHES);
    setErpStudents(SEED_ERP_STUDENTS);
    setAttendanceSessions(SEED_ATTENDANCE_SESSIONS);
    setTimetableSlots(SEED_TIMETABLE_SLOTS);
    setSubstitutions(SEED_SUBSTITUTIONS);
    setHomeworkAssignments(SEED_HOMEWORK);
    setExamTerms(SEED_EXAM_TERMS);
    setExamMarks(SEED_EXAM_MARKS);
    setStaffLeaves(SEED_STAFF_LEAVES);
    setLibraryBooks(SEED_LIBRARY_BOOKS);
    setLibraryLoans(SEED_LIBRARY_LOANS);
    setTransportRoutes(SEED_TRANSPORT_ROUTES);
    setTransportAllocations(SEED_TRANSPORT_ALLOCATIONS);
    setAcademicEvents(SEED_ACADEMIC_EVENTS);
    setExpenses(SEED_EXPENSES);
    setAccountingLocks(SEED_ACCOUNTING_LOCKS);
    setServerTrialBalance(null);
    setPayrollProfiles(SEED_PAYROLL_PROFILES);
    setPayrollRuns(SEED_PAYROLL_RUNS);
    setActiveSessionLabel('2026-27');
  }

  function applySnapshot(snap: WorkspaceSnapshot) {
    setInstitutes(snap.institutes);
    setSelectedInstituteId((old) =>
      snap.institutes.some((i) => i.id === old) ? old : snap.institutes[0]?.id || '',
    );
    setLeads(snap.leads);
    setFeeAccounts(snap.feeAccounts);
    setTasks(snap.tasks);
    setInteractions(snap.interactions);
    setPayments(snap.payments);
    setCloudNeedsSeed(snap.institutes.length === 0);
  }

  function applyServerWorkspace(ws: ServerWorkspaceResponse, allInstitutes?: Institute[]) {
    if (allInstitutes) {
      setInstitutes(allInstitutes);
    } else {
      setInstitutes((prev) =>
        prev.some((i) => i.id === ws.institute.id)
          ? prev.map((i) => (i.id === ws.institute.id ? ws.institute : i))
          : [...prev, ws.institute],
      );
    }
    setSelectedInstituteId(ws.institute.id);
    setActiveMembership(ws.membership);
    setRole(mapMembershipToViewRole(ws.membership.role));
    setLeads(ws.leads);
    setFeeAccounts(ws.feeAccounts);
    setTasks(ws.tasks);
    setInteractions(ws.interactions);
    setPayments(
      ws.payments.map((r) => ({
        id: r.id,
        instituteId: r.instituteId,
        accountId: r.accountId,
        amount: r.amount,
        mode: r.mode,
        reference: r.reference,
        source: r.source === 'gateway_webhook' ? 'gateway' : 'manual',
        createdAt: r.createdAt,
      })),
    );
    setParentRequests(ws.parentRequests ?? []);
    setWorkspaceBranches(ws.branches ?? []);
    setWorkspaceSessions(ws.sessions ?? []);
    setAccountStatus(ws.accountStatus ?? 'active');
    setModuleEntitlements(ws.moduleEntitlements ?? defaultModuleEntitlements());
    setClassesBatches(ws.classesBatches ?? []);
    setErpStudents(ws.erpStudents ?? []);
    setAttendanceSessions(ws.attendanceSessions ?? []);
    setTimetableSlots(ws.timetableSlots ?? []);
    setSubstitutions(ws.substitutions ?? []);
    setHomeworkAssignments(ws.homeworkAssignments ?? []);
    setExamTerms(ws.examTerms ?? []);
    setExamMarks(ws.examMarks ?? []);
    setStaffLeaves(ws.staffLeaves ?? []);
    setLibraryBooks(ws.libraryBooks ?? []);
    setLibraryLoans(ws.libraryLoans ?? []);
    setTransportRoutes(ws.transportRoutes ?? []);
    setTransportAllocations(ws.transportAllocations ?? []);
    setAcademicEvents(ws.academicEvents ?? []);
    setExpenses(ws.expenses ?? []);
    setAccountingLocks(ws.accountingPeriodLocks ?? []);
    setServerTrialBalance(ws.trialBalance ?? null);
    setPayrollProfiles(ws.payrollProfiles ?? []);
    setPayrollRuns(ws.payrollRuns ?? []);
    const activeSess = (ws.sessions ?? []).find((s) => s.active)?.label;
    if (activeSess) setActiveSessionLabel(activeSess);
    setCloudNeedsSeed(false);
  }

  async function refreshServerWorkspace(targetInstituteId?: string) {
    const listRes = await tenantApi.listTenants();
    setServerApiReachable(true);
    const baseInstitutes: Institute[] = listRes.institutes.map((t) => ({
      id: t.institute.id,
      name: t.institute.name,
      city: t.institute.city,
      segment: (['Coaching', 'School', 'Preschool', 'Skill Institute'].includes(t.institute.segment)
        ? t.institute.segment
        : 'Coaching') as Institute['segment'],
      deskMode: 'both',
      monthlyAdSpend: 0,
      avgAdmissionValue: 0,
      activeStudents: 0,
      retainerFee: 0,
      performanceRate: 0,
    }));
    if (baseInstitutes.length === 0) {
      setServerRbacMode(false);
      setActiveMembership(null);
      setInstitutes([]);
      setSelectedInstituteId('');
      setCloudNeedsSeed(true);
      return;
    }
    const chosenId =
      targetInstituteId && baseInstitutes.some((i) => i.id === targetInstituteId)
        ? targetInstituteId
        : baseInstitutes[0].id;
    const ws = await tenantApi.getWorkspace(chosenId);
    const mergedInstitutes = baseInstitutes.map((i) => (i.id === ws.institute.id ? ws.institute : i));
    setServerRbacMode(true);
    applyServerWorkspace(ws, mergedInstitutes);
  }

  useEffect(() => {
    if (!cloudConfigured) return;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const version = ++generation.current;
      setUser(nextUser);
      setAuthReady(true);
      setAuthError(null);
      setInviteError(null);
      setNotice(null);
      setRole('Owner');
      setSelectedLeadId(null);
      setSelectedFeeId(null);
      setCloudNeedsSeed(false);
      setNeedsEmailVerification(false);
      setServerApiReachable(false);
      setServerRbacMode(false);
      setActiveMembership(null);
      setInstitutes([]);
      setSelectedInstituteId('');
      setLeads([]);
      setFeeAccounts([]);
      setTasks([]);
      setInteractions([]);
      setPayments([]);
      setParentRequests([]);
      if (!nextUser) {
        resetDemo();
        setSyncingCloud(false);
        return;
      }
      if (!(nextUser.emailVerified || (phoneAuthEnabled && nextUser.phoneNumber))) {
        setNeedsEmailVerification(true);
        setSyncingCloud(false);
        return;
      }
      setSyncingCloud(true);
      try {
        let apiReachable = false;
        let hasServerTenants = false;
        try {
          const tenantRes = await tenantApi.listTenants();
          if (version !== generation.current) return;
          apiReachable = true;
          setServerApiReachable(true);
          if (tenantRes.institutes.length > 0) {
            hasServerTenants = true;
            const ws = await tenantApi.getWorkspace(tenantRes.institutes[0].institute.id);
            if (version !== generation.current) return;
            const mergedInsts: Institute[] = tenantRes.institutes.map((t) =>
              t.institute.id === ws.institute.id
                ? ws.institute
                : {
                  id: t.institute.id,
                  name: t.institute.name,
                  city: t.institute.city,
                  segment: (['Coaching', 'School', 'Preschool', 'Skill Institute'].includes(t.institute.segment)
                    ? t.institute.segment
                    : 'Coaching') as Institute['segment'],
                  deskMode: 'both',
                  monthlyAdSpend: 0,
                  avgAdmissionValue: 0,
                  activeStudents: 0,
                  retainerFee: 0,
                  performanceRate: 0,
                },
            );
            setServerRbacMode(true);
            applyServerWorkspace(ws, mergedInsts);
          }
        } catch {
          // Server API unreachable (static hosting) or unconfigured; fall back cleanly to Firestore Owner mode.
          if (version === generation.current) setServerApiReachable(false);
        }

        if (!hasServerTenants) {
          if (!(__LEGACY_FIRESTORE_FALLBACK__ && legacyFirestoreFallbackEnabled)) {
            if (apiReachable) {
              if (version === generation.current) {
                setServerRbacMode(true);
                setCloudNeedsSeed(true);
              }
            } else {
              throw new Error(
                'Server RBAC API is unavailable and legacy browser Firestore fallback is disabled.',
              );
            }
          } else {
            try {
              const { fetchWorkspaceData, syncUserProfile } = await import('./lib/firestoreStore');
              await syncUserProfile({
                uid: nextUser.uid,
                email: nextUser.email || '',
                displayName: nextUser.displayName || 'Owner',
                role: 'Owner',
              });
              const snap = await fetchWorkspaceData(nextUser.uid);
              if (version === generation.current) applySnapshot(snap);
            } catch (firestoreErr) {
              if (apiReachable) {
                if (version === generation.current) setCloudNeedsSeed(true);
              } else {
                throw firestoreErr;
              }
            }
          }
        }
      } catch (err) {
        if (version === generation.current) {
          setAuthError(err instanceof Error ? err.message : 'Unable to sync workspace.');
        }
      } finally {
        if (version === generation.current) setSyncingCloud(false);
      }
    });
    return () => {
      ++generation.current;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    setSelectedLeadId(null);
    setSelectedFeeId(null);
  }, [selectedInstituteId]);

  const activeInstitute = useMemo(
    () => institutes.find((i) => i.id === selectedInstituteId) ?? institutes[0],
    [institutes, selectedInstituteId],
  );

  const instituteLeads = useMemo(
    () => leads.filter((l) => l.instituteId === activeInstitute?.id),
    [leads, activeInstitute?.id],
  );

  const instituteFees = useMemo(
    () =>
      feeAccounts
        .filter((f) => f.instituteId === activeInstitute?.id)
        .map((f) => ({
          ...f,
          daysOverdue: computeFeeDue(f) > 0 ? overdueDays(f.dueDate, new Date(clock)) : 0,
        })),
    [feeAccounts, activeInstitute?.id, clock],
  );

  const instituteTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            t.instituteId === activeInstitute?.id &&
            !(
              t.desk === 'fees' &&
              feeAccounts.find((f) => f.id === t.entityId)?.holdSensitive &&
              t.channel !== 'Principal Review'
            ),
        )
        .map((t) => ({
          ...t,
          elapsedMinutes:
            t.status === 'Pending'
              ? Math.max(0, Math.floor((clock - Date.parse(t.dueAt)) / 60000) + t.slaMinutes)
              : t.elapsedMinutes,
        })),
    [tasks, activeInstitute?.id, feeAccounts, clock],
  );

  const institutePayments = useMemo(
    () => payments.filter((p) => p.instituteId === activeInstitute?.id),
    [payments, activeInstitute?.id],
  );

  const instituteClasses = useMemo(
    () => classesBatches.filter((c) => c.instituteId === activeInstitute?.id),
    [classesBatches, activeInstitute?.id],
  );
  const instituteStudents = useMemo(
    () => erpStudents.filter((s) => s.instituteId === activeInstitute?.id),
    [erpStudents, activeInstitute?.id],
  );
  const instituteAttendance = useMemo(
    () => attendanceSessions.filter((s) => s.instituteId === activeInstitute?.id),
    [attendanceSessions, activeInstitute?.id],
  );
  const instituteTimetable = useMemo(
    () => timetableSlots.filter((s) => s.instituteId === activeInstitute?.id),
    [timetableSlots, activeInstitute?.id],
  );
  const instituteSubstitutions = useMemo(
    () => substitutions.filter((s) => s.instituteId === activeInstitute?.id),
    [substitutions, activeInstitute?.id],
  );
  const instituteHomework = useMemo(
    () => homeworkAssignments.filter((h) => h.instituteId === activeInstitute?.id),
    [homeworkAssignments, activeInstitute?.id],
  );
  const instituteExamTerms = useMemo(
    () => examTerms.filter((t) => t.instituteId === activeInstitute?.id),
    [examTerms, activeInstitute?.id],
  );
  const instituteExamMarks = useMemo(
    () => examMarks.filter((m) => m.instituteId === activeInstitute?.id),
    [examMarks, activeInstitute?.id],
  );
  const instituteLeaves = useMemo(
    () => staffLeaves.filter((l) => l.instituteId === activeInstitute?.id),
    [staffLeaves, activeInstitute?.id],
  );
  const instituteLibraryBooks = useMemo(
    () => libraryBooks.filter((b) => b.instituteId === activeInstitute?.id),
    [libraryBooks, activeInstitute?.id],
  );
  const instituteLibraryLoans = useMemo(
    () => libraryLoans.filter((l) => l.instituteId === activeInstitute?.id),
    [libraryLoans, activeInstitute?.id],
  );
  const instituteTransportRoutes = useMemo(
    () => transportRoutes.filter((r) => r.instituteId === activeInstitute?.id),
    [transportRoutes, activeInstitute?.id],
  );
  const instituteTransportAllocations = useMemo(
    () => transportAllocations.filter((a) => a.instituteId === activeInstitute?.id),
    [transportAllocations, activeInstitute?.id],
  );
  const instituteSessions = useMemo(
    () => (workspaceSessions ?? []).filter((s) => !s.instituteId || s.instituteId === activeInstitute?.id),
    [workspaceSessions, activeInstitute?.id],
  );
  const instituteAcademicEvents = useMemo(
    () => academicEvents.filter((e) => e.instituteId === activeInstitute?.id),
    [academicEvents, activeInstitute?.id],
  );
  const instituteExpenses = useMemo(
    () => expenses.filter((e) => e.instituteId === activeInstitute?.id),
    [expenses, activeInstitute?.id],
  );
  const instituteAccountingLocks = useMemo(
    () => accountingLocks.filter((l) => l.instituteId === activeInstitute?.id),
    [accountingLocks, activeInstitute?.id],
  );
  const institutePayrollProfiles = useMemo(
    () => payrollProfiles.filter((p) => p.instituteId === activeInstitute?.id),
    [payrollProfiles, activeInstitute?.id],
  );
  const institutePayrollRuns = useMemo(
    () => payrollRuns.filter((r) => r.instituteId === activeInstitute?.id),
    [payrollRuns, activeInstitute?.id],
  );
  const instituteTrialBalance = useMemo(() => {
    if (user && serverRbacMode) return serverTrialBalance;
    return buildDoubleEntryTrialBalance({
      feeAccounts: instituteFees,
      expenses: instituteExpenses,
      payrollRuns: institutePayrollRuns,
    });
  }, [user, serverRbacMode, serverTrialBalance, instituteFees, instituteExpenses, institutePayrollRuns]);

  const pendingTaskCount = useMemo(
    () => instituteTasks.filter((t) => t.status === 'Pending').length,
    [instituteTasks],
  );

  const selectedLead = useMemo(
    () => (selectedLeadId ? instituteLeads.find((l) => l.id === selectedLeadId) ?? null : null),
    [instituteLeads, selectedLeadId],
  );

  const selectedFeeAccount = useMemo(
    () => (selectedFeeId ? instituteFees.find((f) => f.id === selectedFeeId) ?? null : null),
    [instituteFees, selectedFeeId],
  );

  const visibleNavItems = useMemo(() => {
    const filterByEntitlement = (items: typeof NAV_ITEMS) =>
      items.filter((item) => {
        if (item.id === 'admissions' && !moduleEntitlements.admissions) return false;
        if (item.id === 'fees' && !moduleEntitlements.fees) return false;
        if (item.id === 'students' && !moduleEntitlements.students) return false;
        if (item.id === 'academics' && !moduleEntitlements.academics) return false;
        if (item.id === 'operations' && !moduleEntitlements.operations) return false;
        if (item.id === 'parent' && !moduleEntitlements.parent) return false;
        return true;
      });

    if (!user || !serverRbacMode || !activeMembership) {
      if (role === 'Teacher') {
        return filterByEntitlement(
          NAV_ITEMS.filter((item) => ['overview', 'tasks', 'students', 'academics', 'operations'].includes(item.id)),
        );
      }
      return filterByEntitlement(NAV_ITEMS);
    }
    const r = activeMembership.role;
    if (r === 'Parent') {
      return NAV_ITEMS.filter((item) => item.id === 'parent');
    }
    return filterByEntitlement(
      NAV_ITEMS.filter((item) => {
        switch (item.id) {
          case 'overview':
          case 'reports':
            return hasRolePermission(r, 'tenant:view');
          case 'students':
            return hasRolePermission(r, 'students:view');
          case 'admissions':
            return hasRolePermission(r, 'leads:view');
          case 'fees':
            return hasRolePermission(r, 'fees:view');
          case 'academics':
            return hasRolePermission(r, 'academics:view');
          case 'tasks':
            return hasRolePermission(r, 'tasks:work');
          case 'operations':
            return hasRolePermission(r, 'operations:view');
          case 'playbooks':
            return hasRolePermission(r, 'tenant:view');
          case 'audit':
            return (
              hasRolePermission(r, 'audit:view') ||
              hasRolePermission(r, 'leads:write') ||
              hasRolePermission(r, 'fees:write')
            );
          case 'parent':
            return hasRolePermission(r, 'fees:view') || hasRolePermission(r, 'parent:self_view');
          case 'governance':
            return hasRolePermission(r, 'tenant:view');
        }
      }),
    );
  }, [user, serverRbacMode, activeMembership, moduleEntitlements, role]);

  useEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === activeTab)) {
      setActiveTab(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeTab]);

  async function handleSelectInstitute(nextId: string) {
    setSelectedInstituteId(nextId);
    if (user && serverRbacMode && nextId) {
      setSyncingCloud(true);
      setAuthError(null);
      try {
        const ws = await tenantApi.getWorkspace(nextId);
        applyServerWorkspace(ws);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to switch institute workspace.');
      } finally {
        setSyncingCloud(false);
      }
    }
  }

  async function handleAcceptInviteOnboard(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !inviteTokenInput.trim()) return;
    setAcceptingInvite(true);
    setInviteError(null);
    try {
      const accepted = await tenantApi.acceptInvite({
        token: inviteTokenInput.trim(),
        displayName: user.displayName || user.email || 'Team Member',
      });
      setInviteTokenInput('');
      if (new URLSearchParams(window.location.search).has('invite')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      await refreshServerWorkspace(accepted.membership.instituteId);
      setNotice('Joined workspace via invitation link.');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    } finally {
      setAcceptingInvite(false);
    }
  }

  async function handleDownloadFeeReceiptPdf(receiptId: string, reference: string) {
    if (!activeInstitute || !user || !serverRbacMode) return;
    try {
      const blob = await tenantApi.downloadReceiptPdf(activeInstitute.id, receiptId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `eduyield-receipt-${reference}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Server PDF receipt is disabled until ENABLE_PDF_RECEIPTS=true.');
    }
  }

  async function handleSignIn() {
    setAuthError(null);
    setAuthModalOpen(true);
  }

  const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
  function auditRecord(params: Omit<TimelineInteraction, 'id' | 'timestamp' | 'actor'>): TimelineInteraction {
    return {
      ...params,
      summary: params.summary.trim().slice(0, 800) || 'No additional note.',
      id: id('int'),
      timestamp: new Date().toISOString(),
      actor: user ? user.uid : 'Demo operator',
    };
  }
  function create(collection: Change['collection'], data: { id: string }): Change {
    return { collection, id: data.id, data, create: true };
  }
  function update(collection: Change['collection'], id: string, data: object): Change {
    return { collection, id, data };
  }

  async function run(action: () => Promise<void>): Promise<boolean> {
    if (busy.current || syncingCloud || (user && !activeInstitute && !cloudNeedsSeed)) return false;
    busy.current = true;
    setSaving(true);
    setAuthError(null);
    setNotice(null);
    lastErrorRef.current = null;
    try {
      await action();
      setNotice(user ? 'Workspace action completed.' : 'Demo updated (not saved).');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed. No changes confirmed.';
      lastErrorRef.current = msg;
      setAuthError(msg);
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function save(changes: Change[], local: () => void) {
    if (user) {
      if (!(__LEGACY_FIRESTORE_FALLBACK__ && legacyFirestoreFallbackEnabled)) {
        throw new Error('Legacy client Firestore fallback is disabled. Use an authenticated server RBAC tenant.');
      }
      const { commitChanges, fetchWorkspaceData } = await import('./lib/firestoreStore');
      const uid = user.uid;
      await commitChanges(uid, changes);
      try {
        const snap = await fetchWorkspaceData(uid);
        if (auth.currentUser?.uid === uid) applySnapshot(snap);
      } catch {
        throw new Error('Write committed, but refresh failed. Reload before retrying to avoid duplicates.');
      }
    } else {
      local();
    }
  }

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const name = workspaceName.trim();
    const city = workspaceCity.trim();
    if (name.length < 2 || city.length < 2) {
      setAuthError('Enter institute name and city.');
      return;
    }
    const ok = await run(async () => {
      if (serverApiReachable || serverRbacMode) {
        const created = await tenantApi.createTenant({
          name,
          city,
          segment: workspaceSegment,
          ownerName: user.displayName || 'Owner',
        });
        await refreshServerWorkspace(created.institute.id);
      } else {
        const institute: Institute = {
          id: id('inst'),
          name,
          city,
          segment: workspaceSegment,
          deskMode: 'both',
          monthlyAdSpend: 0,
          avgAdmissionValue: 0,
          activeStudents: 0,
          retainerFee: 0,
          performanceRate: 0,
        };
        await save([create('institutes', institute)], () => { });
        setSelectedInstituteId(institute.id);
      }
    });
    if (ok) {
      setWorkspaceName('');
      setWorkspaceCity('');
      setShowAddInstituteModal(false);
    }
  }

  function appendAudit(params: Omit<TimelineInteraction, 'id' | 'timestamp'>) {
    if (user && serverRbacMode && activeInstitute) {
      void run(async () => {
        await tenantApi.addNote(activeInstitute.id, {
          entityId: params.entityId,
          entityType: params.entityType,
          channel: params.channel,
          outcome: params.outcome,
          summary: params.summary,
        });
        await refreshServerWorkspace(activeInstitute.id);
      });
      return;
    }
    const record = auditRecord(params);
    void run(() => save([create('interactions', record)], () => setInteractions((prev) => [record, ...prev])));
  }

  function handleAddLead(
    input: Omit<LeadRecord, 'id' | 'createdAt'>,
    options?: { allowDuplicate?: boolean; duplicateReason?: string },
  ): Promise<boolean> {
    return run(async () => {
      const canonicalPhone = normalizeIndianMobile(input.phone);
      if (
        !input.studentName.trim() ||
        !input.guardianName.trim() ||
        !input.courseInterest.trim() ||
        !canonicalPhone ||
        !Number.isFinite(input.feeValue) ||
        input.feeValue < 0 ||
        input.feeValue > 10000000
      ) {
        throw new Error('Invalid lead data or 10-digit Indian mobile number.');
      }
      if (user && serverRbacMode && activeInstitute) {
        try {
          await tenantApi.createLead(activeInstitute.id, { ...input, ...(options || {}) });
        } finally {
          await refreshServerWorkspace(activeInstitute.id);
        }
        return;
      }
      const existing = instituteLeads.find((l) => normalizeIndianMobile(l.phone) === canonicalPhone);
      if (existing && !options?.allowDuplicate) {
        throw new Error(`Duplicate guardian mobile (+91 ${canonicalPhone}) already exists: ${existing.studentName}.`);
      }
      if (existing && options?.allowDuplicate && (!options.duplicateReason || options.duplicateReason.trim().length < 3)) {
        throw new Error('Enter a short reason (at least 3 characters) to record a duplicate lead override.');
      }
      const normalizedItem = { ...input, phone: `+91 ${canonicalPhone}` };
      const record: LeadRecord = {
        ...normalizedItem,
        assignedTo: user ? 'Owner' : normalizedItem.assignedTo || 'Owner',
        id: id('lead'),
        createdAt: new Date().toISOString(),
      };
      const newTask = firstCallTask(record);
      const note = auditRecord({
        instituteId: record.instituteId,
        entityId: record.id,
        entityType: 'lead',
        channel: 'Audit',
        outcome: existing ? 'Duplicate override approved' : 'Lead created',
        summary: existing
          ? `Duplicate override approved (existing lead ${existing.id}) — ${(options?.duplicateReason || '').trim()}`
          : 'Manual follow-up task created. No message sent.',
      });
      await save(
        [create('leads', record), create('tasks', newTask), create('interactions', note)],
        () => {
          setLeads((prev) => [record, ...prev]);
          setTasks((prev) => [newTask, ...prev]);
          setInteractions((prev) => [note, ...prev]);
        },
      );
    });
  }

  function handleImportLeads(imported: Omit<LeadRecord, 'id' | 'createdAt'>[]): Promise<boolean> {
    return run(async () => {
      if (imported.length > 100) throw new Error('Import at most 100 rows at a time.');
      for (const item of imported) {
        if (
          !item.studentName.trim() ||
          !item.guardianName.trim() ||
          !item.courseInterest.trim() ||
          !/^\+?[\d\s-]{10,24}$/.test(item.phone) ||
          !Number.isFinite(item.feeValue) ||
          item.feeValue < 0 ||
          item.feeValue > 10000000
        ) {
          throw new Error('Invalid lead data.');
        }
      }
      if (user && serverRbacMode && activeInstitute) {
        const skipped: string[] = [];
        let added = 0;
        try {
          for (const item of imported) {
            try {
              await tenantApi.createLead(activeInstitute.id, item);
              added += 1;
            } catch (err) {
              if (!isDuplicateLeadError(err)) throw err;
              skipped.push(item.guardianName);
            }
          }
        } finally {
          await refreshServerWorkspace(activeInstitute.id);
        }
        if (skipped.length > 0) {
          if (added === 0 && imported.length === 1) {
            throw new Error('A lead with this guardian phone already exists. Open the existing lead instead.');
          }
          throw new Error(
            `${added} added. ${skipped.length} skipped: guardian phone already on record (${skipped.join(', ')}).`,
          );
        }
        return;
      }
      const records = imported.map((item) => ({
        ...item,
        assignedTo: user ? 'Owner' : item.assignedTo || 'Owner',
        id: id('lead'),
        createdAt: new Date().toISOString(),
      }));
      const newTasks = records.map(firstCallTask);
      const notes = records.map((l) =>
        auditRecord({
          instituteId: l.instituteId,
          entityId: l.id,
          entityType: 'lead',
          channel: 'Audit',
          outcome: 'Lead created',
          summary: 'Manual follow-up task created. No message sent.',
        }),
      );
      await save(
        [
          ...records.map((l) => create('leads', l)),
          ...newTasks.map((t) => create('tasks', t)),
          ...notes.map((n) => create('interactions', n)),
        ],
        () => {
          setLeads((prev) => [...records, ...prev]);
          setTasks((prev) => [...newTasks, ...prev]);
          setInteractions((prev) => [...notes, ...prev]);
        },
      );
    });
  }

  function handleAdvanceLeadStage(
    leadId: string,
    nextStage: LeadStage,
    note: string,
    demoSlot?: string,
    lostReason?: string,
  ): Promise<boolean> {
    const target = instituteLeads.find((l) => l.id === leadId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      if (['Admitted', 'Lost'].includes(target.stage)) throw new Error('Closed lead cannot be changed.');
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.advanceLeadStage(activeInstitute.id, leadId, {
          nextStage,
          note,
          demoSlot,
          lostReason,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const contacted = nextStage === 'Contacted' && target.firstContactedAt === null;
      const patch = {
        stage: nextStage,
        firstContactedAt: contacted ? new Date().toISOString() : target.firstContactedAt,
        responseMinutes: contacted
          ? Math.max(0, Math.ceil((Date.now() - Date.parse(target.createdAt)) / 60000))
          : target.responseMinutes,
        demoSlot: demoSlot ?? target.demoSlot,
        lostReason: nextStage === 'Lost' ? (lostReason || 'Not specified').slice(0, 120) : target.lostReason,
        lastNote: note.slice(0, 600),
      };
      const entry = auditRecord({
        instituteId: target.instituteId,
        entityId: leadId,
        entityType: 'lead',
        channel: 'Audit',
        outcome: `Stage -> ${nextStage}`,
        summary: note,
      });
      const initialTask = contacted
        ? instituteTasks.find((t) => t.id === `task-${leadId}` && t.status === 'Pending')
        : undefined;
      const taskPatch = {
        status: 'Completed' as const,
        outcome: 'First contact logged',
        notes: 'Operator recorded contact in admissions desk.',
      };
      await save(
        [
          update('leads', leadId, patch),
          create('interactions', entry),
          ...(initialTask ? [update('tasks', initialTask.id, taskPatch)] : []),
        ],
        () => {
          setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, ...patch } : l)));
          setInteractions((prev) => [entry, ...prev]);
          if (initialTask) {
            setTasks((prev) => prev.map((t) => (t.id === initialTask.id ? { ...t, ...taskPatch } : t)));
          }
        },
      );
    });
  }

  function handleRecordPayment(
    accountId: string,
    amount: number,
    mode: PaymentMode,
    reference: string,
  ): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      const normalizedRef = reference.trim().toUpperCase();
      if (!normalizedRef) throw new Error('Enter the actual payment reference.');
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.recordManualPayment(activeInstitute.id, accountId, {
          amount,
          mode,
          reference: normalizedRef,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const entry = auditRecord({
        instituteId: target.instituteId,
        entityId: accountId,
        entityType: 'fee',
        channel: 'Payment',
        outcome: 'Manual payment logged (unverified)',
        summary: `₹${amount} via ${mode} (Ref: ${normalizedRef}). Bank verification pending.`,
      });
      if (user) {
        if (!(__LEGACY_FIRESTORE_FALLBACK__ && legacyFirestoreFallbackEnabled)) {
          throw new Error('Legacy client Firestore fallback is disabled. Use an authenticated server RBAC tenant.');
        }
        const { fetchWorkspaceData, recordManualPayment } = await import('./lib/firestoreStore');
        const uid = user.uid;
        await recordManualPayment(uid, target, amount, mode, normalizedRef, entry);
        try {
          const snap = await fetchWorkspaceData(uid);
          if (auth.currentUser?.uid === uid) applySnapshot(snap);
        } catch {
          throw new Error('Payment entry committed, but refresh failed. Reload before retrying.');
        }
      } else {
        if (
          payments.some(
            (p) => p.instituteId === target.instituteId && p.reference.toUpperCase() === normalizedRef,
          )
        ) {
          throw new Error('Payment reference already recorded.');
        }
        const patch = computePaymentPatch(target, amount, mode);
        const receipt: PaymentReceipt = {
          id: id('pay'),
          instituteId: target.instituteId,
          accountId: target.id,
          amount,
          mode,
          reference: normalizedRef,
          source: 'manual',
          createdAt: new Date().toISOString(),
        };
        setFeeAccounts((prev) => prev.map((f) => (f.id === accountId ? { ...f, ...patch } : f)));
        setPayments((prev) => [receipt, ...prev]);
        setInteractions((prev) => [entry, ...prev]);
      }
    });
  }

  function feeChange(
    target: FeeAccountRecord,
    patch: Partial<FeeAccountRecord>,
    outcome: string,
    summary: string,
  ) {
    const entry = auditRecord({
      instituteId: target.instituteId,
      entityId: target.id,
      entityType: 'fee',
      channel: 'Audit',
      outcome,
      summary,
    });
    return save([update('feeAccounts', target.id, patch), create('interactions', entry)], () => {
      setFeeAccounts((prev) => prev.map((f) => (f.id === target.id ? { ...f, ...patch } : f)));
      setInteractions((prev) => [entry, ...prev]);
    });
  }

  function handleLogPromise(accountId: string, amount: number, promiseDate: string): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      if (
        target.holdSensitive ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > computeFeeDue(target) ||
        promiseDate < indiaDate()
      ) {
        throw new Error('Invalid promise or account on hold.');
      }
      overdueDays(promiseDate);
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.logPromise(activeInstitute.id, accountId, { amount, promiseDate });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      await feeChange(
        target,
        { promiseStatus: 'Active', promiseAmount: amount, promiseDate },
        'Promise logged',
        `Parent commitment ₹${amount} by ${promiseDate}. No automated reminder scheduled.`,
      );
    });
  }

  function handleToggleHold(accountId: string, nextHold: boolean, reason: string): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.toggleHold(activeInstitute.id, accountId, {
          holdSensitive: nextHold,
          reason: reason.trim().slice(0, 240) || 'Sensitive case',
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      await feeChange(
        target,
        {
          holdSensitive: nextHold,
          holdReason: nextHold ? reason.trim().slice(0, 240) || 'Sensitive case' : null,
          cadenceStage: nextHold ? 'Hold' : computeFeeDue(target) === 0 ? 'Settled' : 'Manual review',
        },
        nextHold ? 'Hold enabled' : 'Hold released',
        nextHold
          ? `Principal Hold enabled: ${reason.trim().slice(0, 240) || 'Sensitive case'}.`
          : 'Operator released sensitive-case hold.',
      );
    });
  }

  function handleApplyConcession(
    accountId: string,
    concessionAmount: number,
    reason: string,
    approver: string,
  ): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      const patch = computeConcessionPatch(target, concessionAmount, reason, approver);
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.approveConcession(activeInstitute.id, accountId, {
          amount: concessionAmount,
          reason,
          approver,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      await feeChange(
        target,
        patch,
        concessionAmount > 0 ? 'Concession approved' : 'Concession cleared',
        concessionAmount > 0
          ? `Approved ₹${patch.concessionAmount} concession (${patch.concessionReason}) by ${patch.concessionApprover}.`
          : 'Concession reset to ₹0.',
      );
    });
  }

  function handleUpdateReconciliation(
    accountId: string,
    nextStatus: ReconciliationStatus,
    note: string,
  ): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      const cleanNote = note.trim().slice(0, 240);
      if (!cleanNote) throw new Error('Reconciliation note is required.');
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.updateReconciliation(activeInstitute.id, accountId, {
          status: nextStatus,
          note: cleanNote,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      await feeChange(
        target,
        { reconciliationStatus: nextStatus },
        `Reconciliation -> ${nextStatus}`,
        cleanNote,
      );
    });
  }

  function handleBulkAssignLeads(leadIds: string[], assigneeName: string): Promise<boolean> {
    if (!leadIds.length || !assigneeName.trim()) return Promise.resolve(false);
    const cleanName = assigneeName.trim().slice(0, 80);
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.bulkAssignLeads(activeInstitute.id, { leadIds, assigneeName: cleanName });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const targetSet = new Set(leadIds);
      const validIds = instituteLeads
        .filter((l) => targetSet.has(l.id) && l.stage !== 'Admitted' && l.stage !== 'Lost')
        .map((l) => l.id);
      if (!validIds.length) throw new Error('No open leads selected.');
      await save(
        validIds.map((lid) => update('leads', lid, { assignedTo: cleanName })),
        () => {
          setLeads((prev) =>
            prev.map((l) => (validIds.includes(l.id) ? { ...l, assignedTo: cleanName } : l)),
          );
        },
      );
    });
  }

  function handleRecordRefund(
    accountId: string,
    amount: number,
    reason: string,
    reference: string,
    approvedBy: string,
  ): Promise<boolean> {
    const target = instituteFees.find((f) => f.id === accountId);
    if (!target) return Promise.resolve(false);
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.recordRefund(activeInstitute.id, accountId, {
          amount,
          reason,
          reference,
          approvedBy,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (user) {
        throw new Error('Server RBAC API is required to record approved fee refunds.');
      }
      const paidPaise = Math.round(target.paidAmount * 100);
      const refPaise = Math.round(amount * 100);
      if (refPaise <= 0 || refPaise > paidPaise) {
        throw new Error('Invalid refund amount.');
      }
      const nextPaid = (paidPaise - refPaise) / 100;
      const entry = auditRecord({
        instituteId: target.instituteId,
        entityId: accountId,
        entityType: 'fee',
        channel: 'Payment',
        outcome: 'Refund recorded',
        summary: `Reversed ₹${amount} (Ref: ${reference.toUpperCase()}) — ${reason}`,
      });
      setFeeAccounts((prev) =>
        prev.map((f) =>
          f.id === accountId ? { ...f, paidAmount: nextPaid, cadenceStage: f.holdSensitive ? 'Hold' : 'Manual review' } : f,
        ),
      );
      setInteractions((prev) => [entry, ...prev]);
    });
  }

  function handleResolveParentRequest(requestId: string, resolutionNote: string): Promise<boolean> {
    return run(async () => {
      const note = resolutionNote.trim() || 'Reviewed and actioned by Fee Desk.';
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.resolveParentRequest(activeInstitute.id, requestId, note);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (user) {
        throw new Error('Server RBAC API is required to resolve guardian requests.');
      }
      const targetReq = parentRequests.find((r) => r.id === requestId);
      if (!targetReq) throw new Error('Guardian request not found.');
      setParentRequests((prev) =>
        prev.map((r) =>
          r.id === requestId ? { ...r, status: 'resolved', resolutionNote: note } : r,
        ),
      );
      setInteractions((prev) => [
        auditRecord({
          instituteId: activeInstitute.id,
          entityId: targetReq.studentAccountId,
          entityType: 'fee',
          channel: 'Audit',
          outcome: 'Guardian request resolved',
          summary: note,
        }),
        ...prev,
      ]);
    });
  }

  function handleSaveInstallmentPlan(accountId: string, count: number, startDate: string): Promise<boolean> {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.saveInstallmentPlan(activeInstitute.id, accountId, { count, startDate });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (user) {
        throw new Error('Server RBAC API is required to save installment plans.');
      }
      const targetAcc = instituteFees.find((f) => f.id === accountId);
      if (!targetAcc) throw new Error('Fee account not found.');
      if (!Number.isInteger(count) || count < 1 || count > 12) {
        throw new Error('Installment count must be between 1 and 12.');
      }
      overdueDays(startDate);
      setDemoInstallmentPlans((prev) => ({
        ...prev,
        [accountId]: { count, startDate },
      }));
      setInteractions((prev) => [
        auditRecord({
          instituteId: activeInstitute.id,
          entityId: accountId,
          entityType: 'fee',
          channel: 'Audit',
          outcome: `Saved ${count}-part installment plan`,
          summary: `Installment schedule starting ${startDate} configured for ${targetAcc.studentName}.`,
        }),
        ...prev,
      ]);
    });
  }

  async function handleInitiatePaymentIntent(accountId: string, amount: number): Promise<string | null> {
    let createdId: string | null = null;
    await run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        const res = await tenantApi.createPaymentIntent(activeInstitute.id, accountId, amount);
        createdId = res.intent.id;
      } else {
        throw new Error('Server RBAC mode is required to track payment gateway intents.');
      }
    });
    return createdId;
  }

  async function handleBatchCsvImport(
    mode: 'leads' | 'fees',
    csvText: string,
  ): Promise<{ id: string; importedCount: number; duplicateCount: number } | null> {
    if (!user || !serverRbacMode || !activeInstitute) return null;
    let jobResult: { id: string; importedCount: number; duplicateCount: number } | null = null;
    await run(async () => {
      const res = await tenantApi.importCsvBatch(activeInstitute.id, {
        mode,
        csvText,
        avgAdmissionValue: activeInstitute.avgAdmissionValue,
      });
      jobResult = {
        id: res.job.id,
        importedCount: res.job.importedCount,
        duplicateCount: res.job.duplicateCount,
      };
      await refreshServerWorkspace(activeInstitute.id);
    });
    return jobResult;
  }

  function handleAddFeeAccount(input: Omit<FeeAccountRecord, 'id'>): Promise<boolean> {
    if (!user || !serverRbacMode) {
      const canonicalPhone = normalizeIndianMobile(input.phone);
      const existing = instituteFees.find(
        (f) =>
          canonicalPhone &&
          normalizeIndianMobile(f.phone) === canonicalPhone &&
          f.studentName.trim().toLowerCase() === input.studentName.trim().toLowerCase() &&
          f.classBatch.trim().toLowerCase() === input.classBatch.trim().toLowerCase(),
      );
      if (existing) {
        return run(async () => {
          throw new Error(
            `Fee account for "${existing.studentName}" (+91 ${canonicalPhone}) already exists in ${existing.classBatch}.`,
          );
        });
      }
    }
    return handleImportFees([input]);
  }

  function handleImportFees(imported: Omit<FeeAccountRecord, 'id'>[]): Promise<boolean> {
    return run(async () => {
      if (imported.length > 100) throw new Error('Import at most 100 rows at a time.');
      const records = imported.map((f) => {
        const record = {
          ...f,
          id: id('fee'),
          daysOverdue: computeFeeDue(f) > 0 ? overdueDays(f.dueDate) : 0,
        };
        validateFee(record);
        return record;
      });
      if (user && serverRbacMode && activeInstitute) {
        try {
          for (const item of imported) {
            await tenantApi.createFeeAccount(activeInstitute.id, item);
          }
        } finally {
          await refreshServerWorkspace(activeInstitute.id);
        }
        return;
      }
      const notes = records.map((f) =>
        auditRecord({
          instituteId: f.instituteId,
          entityId: f.id,
          entityType: 'fee',
          channel: 'Audit',
          outcome: 'Ledger added',
          summary: 'Manual ledger record created.',
        }),
      );
      await save(
        [...records.map((f) => create('feeAccounts', f)), ...notes.map((n) => create('interactions', n))],
        () => {
          setFeeAccounts((prev) => [...records, ...prev]);
          setInteractions((prev) => [...notes, ...prev]);
        },
      );
    });
  }

  function handleConvertLeadToFee(lead: LeadRecord) {
    const canonicalPhone = normalizeIndianMobile(lead.phone);
    const existingAccount = instituteFees.find(
      (f) =>
        canonicalPhone &&
        normalizeIndianMobile(f.phone) === canonicalPhone &&
        f.studentName.trim().toLowerCase() === lead.studentName.trim().toLowerCase() &&
        f.classBatch.trim().toLowerCase() === lead.courseInterest.trim().toLowerCase(),
    );
    if (existingAccount) {
      setFeeLeadPrefill(null);
      setActiveTab('fees');
      setSelectedLeadId(null);
      setSelectedFeeId(existingAccount.id);
      setNotice(
        `Fee account already exists for ${existingAccount.studentName} (${existingAccount.classBatch}) — opened existing ledger instead of creating a duplicate.`,
      );
      return;
    }
    setFeeLeadPrefill({
      studentName: lead.studentName,
      guardianName: lead.guardianName,
      phone: lead.phone,
      classBatch: lead.courseInterest,
      totalFee: lead.feeValue,
      preferredLanguage: lead.preferredLanguage,
      ...(lead.branchId ? { branchId: lead.branchId } : {}),
    });
    setActiveTab('fees');
  }

  // ==================== EDUYIELD OS 2027 ERP HANDLERS ====================

  function handleUpdateInstituteSettings(payload: {
    segment?: Institute['segment'];
    entitlements?: Partial<InstituteModuleEntitlements>;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.updateInstituteSettings(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (payload.segment) {
        setInstitutes((prev) =>
          prev.map((inst) => (inst.id === activeInstitute.id ? { ...inst, segment: payload.segment! } : inst)),
        );
      }
      if (payload.entitlements) {
        setModuleEntitlements((prev) => ({ ...prev, ...payload.entitlements }));
      }
      setNotice('Updated institution mode and module entitlements.');
    });
  }

  function handleCreateClassBatch(payload: {
    name: string;
    capacity: number;
    annualFeeInr: number;
    homeroomTeacher: string;
    sessionLabel: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createClassBatch(activeInstitute.id, {
          ...payload,
          mode: activeInstitute.segment === 'Coaching' || activeInstitute.segment === 'Skill Institute' ? 'Coaching' : 'School',
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const cleanName = payload.name.trim();
      if (cleanName.length < 2) throw new Error('Class/batch name must be at least 2 characters.');
      if (instituteClasses.some((c) => c.name.trim().toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`"${cleanName}" already exists.`);
      }
      const next: ErpClassBatchRecord = {
        id: id('cls'),
        instituteId: activeInstitute.id,
        sessionLabel: payload.sessionLabel || activeSessionLabel,
        mode: activeInstitute.segment === 'Coaching' || activeInstitute.segment === 'Skill Institute' ? 'Coaching' : 'School',
        name: cleanName,
        code: cleanName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10) || 'CLS',
        capacity: Math.max(1, payload.capacity),
        annualFeeInr: Math.max(0, payload.annualFeeInr),
        homeroomTeacher: payload.homeroomTeacher || undefined,
        createdAt: new Date().toISOString(),
      };
      setClassesBatches((prev) => [next, ...prev]);
    });
  }

  function handleCreateStudent(payload: {
    studentName: string;
    guardianName: string;
    guardianPhone: string;
    classBatchId?: string;
    sessionLabel: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createStudent(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const digits = normalizeIndianMobile(payload.guardianPhone);
      if (!digits) throw new Error('Valid 10-digit Indian guardian mobile number is required.');
      const cls = instituteClasses.find((c) => c.id === payload.classBatchId);
      if (cls) {
        const occupied = instituteStudents.filter((s) => s.classBatchId === cls.id && s.status === 'active').length;
        if (occupied >= cls.capacity) throw new Error(`Capacity reached for "${cls.name}" (${cls.capacity} seats).`);
      }
      const now = new Date().toISOString();
      const stu: ErpStudentRecord = {
        id: id('stu'),
        instituteId: activeInstitute.id,
        classBatchId: cls?.id,
        admissionNo: normalizeAdmissionNo(instituteStudents.length + 1, payload.sessionLabel || activeSessionLabel),
        studentName: payload.studentName.trim(),
        guardianName: payload.guardianName.trim(),
        guardianPhone: `+91 ${digits}`,
        sessionLabel: payload.sessionLabel || activeSessionLabel,
        classBatchName: cls?.name || 'General Batch',
        rollNo: String(instituteStudents.length + 1),
        status: 'active',
        enrolledAt: now,
        updatedAt: now,
      };
      setErpStudents((prev) => [stu, ...prev]);
    });
  }

  function handleEnrollLeadToStudent(lead: LeadRecord) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        const res = await tenantApi.enrollLeadIntoStudent(activeInstitute.id, lead.id, {});
        await refreshServerWorkspace(activeInstitute.id);
        setNotice(
          res.alreadyEnrolled
            ? `Student already enrolled (${res.student.admissionNo}) — prevented duplicate.`
            : `Enrolled ${res.student.studentName} (${res.student.admissionNo}) cleanly.`,
        );
        setActiveTab('students');
        return;
      }
      const existing = instituteStudents.find((s) => s.originLeadId === lead.id);
      if (existing) {
        setNotice(`Student already enrolled (${existing.admissionNo}) — opened Students directory.`);
        setActiveTab('students');
        return;
      }
      const cls = instituteClasses.find(
        (c) => c.name.trim().toLowerCase() === lead.courseInterest.trim().toLowerCase(),
      );
      if (cls) {
        const occupied = instituteStudents.filter((s) => s.classBatchId === cls.id && s.status === 'active').length;
        if (occupied >= cls.capacity) throw new Error(`Capacity reached for "${cls.name}".`);
      }
      const now = new Date().toISOString();
      const digits = normalizeIndianMobile(lead.phone) || '9000000000';
      const stu: ErpStudentRecord = {
        id: id('stu'),
        instituteId: activeInstitute.id,
        classBatchId: cls?.id,
        originLeadId: lead.id,
        admissionNo: normalizeAdmissionNo(instituteStudents.length + 1, activeSessionLabel),
        studentName: lead.studentName,
        guardianName: lead.guardianName,
        guardianPhone: `+91 ${digits}`,
        sessionLabel: activeSessionLabel,
        classBatchName: cls?.name || lead.courseInterest,
        rollNo: String(instituteStudents.length + 1),
        status: 'active',
        enrolledAt: now,
        updatedAt: now,
      };
      setErpStudents((prev) => [stu, ...prev]);
      setLeads((prev) =>
        prev.map((l) =>
          l.id === lead.id
            ? { ...l, stage: 'Admitted', lastNote: `Enrolled as ${stu.admissionNo} (${stu.classBatchName}).` }
            : l,
        ),
      );
      const existingFee = instituteFees.find(
        (f) =>
          normalizeIndianMobile(f.phone) === digits &&
          f.studentName.trim().toLowerCase() === stu.studentName.trim().toLowerCase() &&
          f.classBatch.trim().toLowerCase() === stu.classBatchName.trim().toLowerCase(),
      );
      if (!existingFee && lead.feeValue > 0) {
        const feeAcc: FeeAccountRecord = {
          id: id('fee'),
          instituteId: activeInstitute.id,
          studentName: stu.studentName,
          guardianName: stu.guardianName,
          phone: stu.guardianPhone,
          classBatch: stu.classBatchName,
          termLabel: `${activeSessionLabel} Admission Fee`,
          totalFee: lead.feeValue,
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
        };
        setFeeAccounts((prev) => [feeAcc, ...prev]);
      }
      setNotice(`Enrolled ${stu.studentName} (${stu.admissionNo}) cleanly.`);
      setActiveTab('students');
    });
  }

  function handleUpdateStudentStatus(
    studentId: string,
    payload: { status: ErpStudentStatus; classBatchId?: string; sessionLabel?: string; reason?: string },
  ) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.updateStudentStatus(activeInstitute.id, studentId, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const cls = payload.classBatchId ? instituteClasses.find((c) => c.id === payload.classBatchId) : undefined;
      setErpStudents((prev) =>
        prev.map((s) =>
          s.id === studentId
            ? {
                ...s,
                status: payload.status,
                classBatchId: cls?.id ?? s.classBatchId,
                classBatchName: cls?.name ?? s.classBatchName,
                sessionLabel: payload.sessionLabel || s.sessionLabel,
                updatedAt: new Date().toISOString(),
              }
            : s,
        ),
      );
    });
  }

  function handleSaveAttendance(payload: {
    classBatchId: string;
    schoolDate: string;
    status: 'draft' | 'submitted';
    entries: Array<{ studentId: string; status: AttendanceStatus; note: string }>;
    correctionReason?: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.saveAttendanceSession(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const existing = instituteAttendance.find(
        (s) => s.classBatchId === payload.classBatchId && s.schoolDate === payload.schoolDate,
      );
      if (existing?.status === 'submitted' && (!payload.correctionReason || payload.correctionReason.trim().length < 5)) {
        throw new Error('Submitted attendance requires a correction reason (min 5 characters) to edit.');
      }
      const cls = instituteClasses.find((c) => c.id === payload.classBatchId);
      const next: ErpAttendanceSessionRecord = {
        id: existing?.id ?? id('att'),
        instituteId: activeInstitute.id,
        classBatchId: payload.classBatchId,
        classBatchName: cls?.name ?? 'Class',
        schoolDate: payload.schoolDate,
        sessionLabel: activeSessionLabel,
        status: payload.status,
        markedBy: `${role} Desk`,
        lastCorrectionReason: existing?.status === 'submitted' ? payload.correctionReason?.trim() : undefined,
        updatedAt: new Date().toISOString(),
        entries: payload.entries.map((e) => {
          const stu = instituteStudents.find((st) => st.id === e.studentId);
          return {
            studentId: e.studentId,
            studentName: stu?.studentName ?? 'Student',
            admissionNo: stu?.admissionNo ?? 'EY-000',
            status: e.status,
            note: e.note,
          };
        }),
      };
      setAttendanceSessions((prev) =>
        existing ? prev.map((s) => (s.id === existing.id ? next : s)) : [next, ...prev],
      );
    });
  }

  function handleCreateTimetableSlot(payload: {
    classBatchId: string;
    dayOfWeek: DayOfWeek;
    periodNo: number;
    startTime: string;
    endTime: string;
    subjectName: string;
    teacherName: string;
    room: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createTimetableSlot(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const cls = instituteClasses.find((c) => c.id === payload.classBatchId);
      if (!cls) throw new Error('Select a valid class or batch.');
      const conflict = detectTimetableConflict(instituteTimetable, {
        instituteId: activeInstitute.id,
        sessionLabel: cls.sessionLabel,
        classBatchId: cls.id,
        dayOfWeek: payload.dayOfWeek,
        periodNo: payload.periodNo,
        teacherName: payload.teacherName,
      });
      if (conflict) {
        throw new Error(
          conflict.kind === 'teacher_busy'
            ? `Schedule conflict: ${payload.teacherName} is already teaching ${conflict.conflictingSlot.classBatchName} on ${payload.dayOfWeek} Period ${payload.periodNo}.`
            : `Slot already occupied for ${cls.name} on ${payload.dayOfWeek} Period ${payload.periodNo}.`,
        );
      }
      const next: ErpTimetableSlotRecord = {
        id: id('tt'),
        instituteId: activeInstitute.id,
        sessionLabel: cls.sessionLabel,
        classBatchId: cls.id,
        classBatchName: cls.name,
        dayOfWeek: payload.dayOfWeek,
        periodNo: payload.periodNo,
        startTime: payload.startTime,
        endTime: payload.endTime,
        subjectName: payload.subjectName,
        teacherName: payload.teacherName,
        room: payload.room,
      };
      setTimetableSlots((prev) => [...prev, next]);
    });
  }

  function handleAssignSubstitution(payload: {
    slotId: string;
    substituteDate: string;
    substituteTeacher: string;
    reason: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.assignSubstitution(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const slot = instituteTimetable.find((s) => s.id === payload.slotId);
      if (!slot) throw new Error('Period slot not found.');
      if (payload.substituteTeacher.trim().toLowerCase() === slot.teacherName.trim().toLowerCase()) {
        throw new Error('Substitute teacher must differ from regular faculty.');
      }
      const conflict = detectTimetableConflict(instituteTimetable, {
        id: slot.id,
        instituteId: activeInstitute.id,
        sessionLabel: slot.sessionLabel,
        classBatchId: slot.classBatchId,
        dayOfWeek: slot.dayOfWeek,
        periodNo: slot.periodNo,
        teacherName: payload.substituteTeacher,
      });
      if (conflict?.kind === 'teacher_busy') {
        throw new Error(`${payload.substituteTeacher} is busy in ${conflict.conflictingSlot.classBatchName} during ${slot.dayOfWeek} Period ${slot.periodNo}.`);
      }
      const rec: ErpSubstitutionRecord = {
        id: id('sub'),
        instituteId: activeInstitute.id,
        slotId: slot.id,
        classBatchId: slot.classBatchId,
        classBatchName: slot.classBatchName,
        dayOfWeek: slot.dayOfWeek,
        periodNo: slot.periodNo,
        subjectName: slot.subjectName,
        substituteDate: payload.substituteDate,
        originalTeacher: slot.teacherName,
        substituteTeacher: payload.substituteTeacher.trim(),
        reason: payload.reason.trim(),
        createdAt: new Date().toISOString(),
      };
      setSubstitutions((prev) => [rec, ...prev]);
    });
  }

  function handleCreateHomework(payload: {
    classBatchId: string;
    subjectName: string;
    title: string;
    description: string;
    dueDate: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createHomework(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const cls = instituteClasses.find((c) => c.id === payload.classBatchId);
      if (!cls) throw new Error('Select a class or batch.');
      const hw: ErpHomeworkRecord = {
        id: id('hw'),
        instituteId: activeInstitute.id,
        sessionLabel: cls.sessionLabel,
        classBatchId: cls.id,
        classBatchName: cls.name,
        subjectName: payload.subjectName,
        title: payload.title,
        description: payload.description,
        dueDate: payload.dueDate,
        assignedBy: `${role} Desk`,
        createdAt: new Date().toISOString(),
      };
      setHomeworkAssignments((prev) => [hw, ...prev]);
    });
  }

  function handleCreateExamTerm(payload: {
    classBatchId: string;
    title: string;
    subjectName: string;
    examDate: string;
    maxMarks: number;
    passMarks: number;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createExamTerm(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const cls = instituteClasses.find((c) => c.id === payload.classBatchId);
      if (!cls) throw new Error('Select a valid class or batch.');
      if (payload.passMarks > payload.maxMarks || payload.maxMarks <= 0) {
        throw new Error('Pass marks must be between 0 and max marks.');
      }
      const exam: ErpExamTermRecord = {
        id: id('exm'),
        instituteId: activeInstitute.id,
        sessionLabel: cls.sessionLabel,
        classBatchId: cls.id,
        classBatchName: cls.name,
        title: payload.title,
        subjectName: payload.subjectName,
        examDate: payload.examDate,
        maxMarks: payload.maxMarks,
        passMarks: payload.passMarks,
        status: 'draft',
      };
      setExamTerms((prev) => [exam, ...prev]);
    });
  }

  function handleSaveExamMarks(
    examTermId: string,
    entries: Array<{ studentId: string; marksObtained: number | null; isAbsent: boolean; remarks: string }>,
  ) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.saveExamMarks(activeInstitute.id, examTermId, entries);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const term = instituteExamTerms.find((t) => t.id === examTermId);
      if (!term) throw new Error('Exam term not found.');
      const now = new Date().toISOString();
      const nextRows: ErpExamMarkRecord[] = entries.map((e) => {
        const stu = instituteStudents.find((st) => st.id === e.studentId);
        const val = validateExamMarkInput(e.marksObtained, e.isAbsent, term.maxMarks);
        const existing = instituteExamMarks.find((m) => m.examTermId === term.id && m.studentId === e.studentId);
        return {
          id: existing?.id ?? id('mrk'),
          instituteId: activeInstitute.id,
          examTermId: term.id,
          studentId: e.studentId,
          studentName: stu?.studentName ?? 'Student',
          admissionNo: stu?.admissionNo ?? 'EY-000',
          marksObtained: val,
          isAbsent: e.isAbsent,
          grade: computeIndianGrade(val, term.maxMarks, term.passMarks, e.isAbsent),
          remarks: e.remarks,
          updatedAt: now,
        };
      });
      setExamMarks((prev) => {
        const filtered = prev.filter(
          (m) => !(m.examTermId === term.id && entries.some((e) => e.studentId === m.studentId)),
        );
        return [...nextRows, ...filtered];
      });
    });
  }

  function handlePublishExam(examTermId: string) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.publishExamResults(activeInstitute.id, examTermId);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (instituteExamMarks.filter((m) => m.examTermId === examTermId).length === 0) {
        throw new Error('Save at least one student mark before publishing results.');
      }
      setExamTerms((prev) =>
        prev.map((t) =>
          t.id === examTermId
            ? { ...t, status: 'published', publishedBy: role, publishedAt: new Date().toISOString() }
            : t,
        ),
      );
    });
  }

  async function handleDownloadReportCardPdf(studentId: string, examTermId: string) {
    if (user && serverRbacMode && activeInstitute) {
      const blob = await tenantApi.downloadReportCardPdf(activeInstitute.id, studentId, examTermId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eduyield-report-${examTermId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const stu = instituteStudents.find((s) => s.id === studentId);
    const term = instituteExamTerms.find((t) => t.id === examTermId);
    const mark = instituteExamMarks.find((m) => m.examTermId === examTermId && m.studentId === studentId);
    if (!stu || !term || !mark) return;
    const summaryText = [
      `PROVISIONAL REPORT STATEMENT (${activeInstitute.name})`,
      `Student: ${stu.studentName} (${stu.admissionNo}) · ${stu.classBatchName}`,
      `Assessment: ${term.title} — ${term.subjectName}`,
      `Score: ${mark.isAbsent ? 'ABSENT' : `${mark.marksObtained}/${term.maxMarks}`} · Grade: ${mark.grade}`,
      `Status: ${term.status.toUpperCase()}`,
    ].join('\n');
    const blob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `provisional-report-${stu.admissionNo}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCreateStaffLeave(payload: {
    staffName: string;
    leaveType: ErpStaffLeaveRecord['leaveType'];
    startDate: string;
    endDate: string;
    reason: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createStaffLeave(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (payload.endDate < payload.startDate) throw new Error('Leave end date cannot precede start date.');
      const lv: ErpStaffLeaveRecord = {
        id: id('lv'),
        instituteId: activeInstitute.id,
        staffName: payload.staffName,
        staffEmail: 'faculty@demo.example',
        leaveType: payload.leaveType,
        startDate: payload.startDate,
        endDate: payload.endDate,
        reason: payload.reason,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      setStaffLeaves((prev) => [lv, ...prev]);
    });
  }

  function handleDecideStaffLeave(leaveId: string, status: 'approved' | 'rejected') {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.decideStaffLeave(activeInstitute.id, leaveId, status);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      setStaffLeaves((prev) =>
        prev.map((l) =>
          l.id === leaveId ? { ...l, status, reviewedBy: role, reviewedAt: new Date().toISOString() } : l,
        ),
      );
    });
  }

  function handleCreateBook(payload: { isbn: string; title: string; author: string; category: string; totalCopies: number }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createLibraryBook(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const bk: ErpLibraryBookRecord = {
        id: id('bk'),
        instituteId: activeInstitute.id,
        ...payload,
        availableCopies: payload.totalCopies,
      };
      setLibraryBooks((prev) => [bk, ...prev]);
    });
  }

  function handleIssueBook(payload: { bookId: string; studentId: string; dueDate: string }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.issueLibraryBook(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const bk = instituteLibraryBooks.find((b) => b.id === payload.bookId);
      const stu = instituteStudents.find((s) => s.id === payload.studentId);
      if (!bk || !stu) throw new Error('Select a valid book and student.');
      if (bk.availableCopies <= 0) throw new Error(`No available copies remaining for "${bk.title}".`);
      setLibraryBooks((prev) =>
        prev.map((b) => (b.id === bk.id ? { ...b, availableCopies: b.availableCopies - 1 } : b)),
      );
      setLibraryLoans((prev) => [
        {
          id: id('ln'),
          instituteId: activeInstitute.id,
          bookId: bk.id,
          bookTitle: bk.title,
          borrowerStudentId: stu.id,
          borrowerName: stu.studentName,
          issuedDate: indiaDate(),
          dueDate: payload.dueDate,
          status: 'issued',
        },
        ...prev,
      ]);
    });
  }

  function handleReturnBook(loanId: string) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.returnLibraryBook(activeInstitute.id, loanId);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const ln = instituteLibraryLoans.find((l) => l.id === loanId);
      if (!ln || ln.status === 'returned') throw new Error('Loan already returned.');
      setLibraryLoans((prev) =>
        prev.map((l) => (l.id === loanId ? { ...l, status: 'returned', returnedDate: indiaDate() } : l)),
      );
      setLibraryBooks((prev) =>
        prev.map((b) =>
          b.id === ln.bookId ? { ...b, availableCopies: Math.min(b.totalCopies, b.availableCopies + 1) } : b,
        ),
      );
    });
  }

  function handleCreateRoute(payload: {
    routeCode: string;
    routeName: string;
    vehicleNo: string;
    driverName: string;
    driverPhone: string;
    capacity: number;
    monthlyFeeInr: number;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createTransportRoute(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      setTransportRoutes((prev) => [...prev, { id: id('rt'), instituteId: activeInstitute.id, ...payload }]);
    });
  }

  function handleAllocateTransport(payload: { routeId: string; studentId: string; stopName: string }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.allocateTransportStudent(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const rt = instituteTransportRoutes.find((r) => r.id === payload.routeId);
      const stu = instituteStudents.find((s) => s.id === payload.studentId);
      if (!rt || !stu) throw new Error('Select a route and student.');
      const activeAllocs = instituteTransportAllocations.filter((a) => a.status === 'active');
      if (activeAllocs.some((a) => a.studentId === stu.id)) {
        throw new Error(`${stu.studentName} already holds an active transport allocation.`);
      }
      if (activeAllocs.filter((a) => a.routeId === rt.id).length >= rt.capacity) {
        throw new Error(`Route ${rt.routeCode} is full (${rt.capacity} seats).`);
      }
      setTransportAllocations((prev) => [
        {
          id: id('tra'),
          instituteId: activeInstitute.id,
          routeId: rt.id,
          routeCode: rt.routeCode,
          routeName: rt.routeName,
          studentId: stu.id,
          studentName: stu.studentName,
          stopName: payload.stopName,
          status: 'active',
          assignedAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    });
  }

  function handleEndTransport(allocationId: string) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.endTransportAllocation(activeInstitute.id, allocationId);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      setTransportAllocations((prev) =>
        prev.map((a) => (a.id === allocationId ? { ...a, status: 'ended' } : a)),
      );
    });
  }

  async function handleSwitchAcademicSession(sessionLabelOrId: string) {
    const match = instituteSessions.find((s) => s.id === sessionLabelOrId || s.label === sessionLabelOrId);
    if (!match) return;
    if (user && serverRbacMode && activeInstitute) {
      if (activeMembership && hasRolePermission(activeMembership.role, 'tenant:manage')) {
        await run(async () => {
          await tenantApi.activateSession(activeInstitute.id, match.id);
          await refreshServerWorkspace(activeInstitute.id);
        });
        return;
      }
      setActiveSessionLabel(match.label);
      return;
    }
    setActiveSessionLabel(match.label);
    setWorkspaceSessions((prev) =>
      (prev ?? []).map((s) =>
        !s.instituteId || s.instituteId === activeInstitute.id ? { ...s, active: s.id === match.id } : s,
      ),
    );
    setNotice(`Switched view to academic session ${match.label}.`);
  }

  async function handleBulkPromoteStudents(payload: {
    studentIds: string[];
    targetClassBatchId: string;
    targetSessionLabel: string;
    reason?: string;
  }): Promise<{ promotedCount: number; skippedCount: number } | null> {
    let result: { promotedCount: number; skippedCount: number } | null = null;
    await run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        const res = await tenantApi.bulkPromoteStudents(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        result = { promotedCount: res.promotedCount, skippedCount: res.skippedCount };
        return;
      }
      const cls = instituteClasses.find((c) => c.id === payload.targetClassBatchId);
      if (!cls) throw new Error('Target class/batch not found.');
      const targetIds = new Set(payload.studentIds);
      const candidates = instituteStudents.filter(
        (s) => targetIds.has(s.id) && (s.status === 'active' || s.status === 'promoted'),
      );
      const occupied = instituteStudents.filter(
        (s) => s.classBatchId === cls.id && (s.status === 'active' || s.status === 'promoted'),
      ).length;
      if (occupied + candidates.length > cls.capacity) {
        throw new Error(`Capacity exceeded for "${cls.name}".`);
      }
      const now = new Date().toISOString();
      const targetSess = payload.targetSessionLabel.trim() || activeSessionLabel;
      const promotedIds = new Set(candidates.map((c) => c.id));
      setErpStudents((prev) =>
        prev.map((s) =>
          promotedIds.has(s.id)
            ? { ...s, classBatchId: cls.id, classBatchName: cls.name, sessionLabel: targetSess, status: 'promoted', updatedAt: now }
            : s,
        ),
      );
      result = {
        promotedCount: candidates.length,
        skippedCount: payload.studentIds.length - candidates.length,
      };
    });
    return result;
  }

  function handleCreateAcademicEvent(payload: {
    sessionLabel: string;
    title: string;
    eventType: AcademicEventType;
    eventDate: string;
    endDate?: string;
    affectsAttendance?: boolean;
    description?: string;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createAcademicEvent(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const ev: ErpAcademicEventRecord = {
        id: id('evt'),
        instituteId: activeInstitute.id,
        sessionLabel: payload.sessionLabel || activeSessionLabel,
        title: payload.title.trim(),
        eventType: payload.eventType,
        eventDate: payload.eventDate,
        endDate: payload.endDate || payload.eventDate,
        affectsAttendance: payload.affectsAttendance ?? payload.eventType === 'Holiday',
        description: payload.description?.trim() || '',
        createdBy: role,
        createdAt: new Date().toISOString(),
      };
      setAcademicEvents((prev) => [ev, ...prev]);
    });
  }

  function handleCreateExpense(payload: {
    sessionLabel: string;
    expenseDate: string;
    category: ExpenseCategory;
    vendorName: string;
    description?: string;
    amountInr: number;
    paymentMode: ExpensePaymentMode;
    autoPost?: boolean;
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.createExpense(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const periodKey = payload.expenseDate.slice(0, 7);
      if (instituteAccountingLocks.some((l) => l.periodKey === periodKey)) {
        throw new Error(`Accounting period ${periodKey} is locked. Retroactive entries are blocked.`);
      }
      const voucher: ErpExpenseRecord = {
        id: id('exp'),
        instituteId: activeInstitute.id,
        sessionLabel: payload.sessionLabel || activeSessionLabel,
        voucherNo: `VCH-${periodKey.replace('-', '')}-${String(instituteExpenses.length + 1).padStart(4, '0')}`,
        expenseDate: payload.expenseDate,
        category: payload.category,
        vendorName: payload.vendorName,
        description: payload.description || '',
        amountPaise: inrToPaise(payload.amountInr),
        paymentMode: payload.paymentMode,
        accountCode: payload.category === 'Salaries & Stipends' ? '5010' : '5020',
        status: payload.autoPost ? 'posted' : 'pending',
        recordedBy: role,
        approvedBy: payload.autoPost ? role : undefined,
        createdAt: new Date().toISOString(),
      };
      setExpenses((prev) => [voucher, ...prev]);
    });
  }

  function handleDecideExpense(expenseId: string, status: 'approved' | 'posted' | 'rejected') {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.decideExpense(activeInstitute.id, expenseId, status);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const target = instituteExpenses.find((e) => e.id === expenseId);
      if (target && instituteAccountingLocks.some((l) => l.periodKey === target.expenseDate.slice(0, 7))) {
        throw new Error('Accounting period is locked.');
      }
      setExpenses((prev) =>
        prev.map((e) =>
          e.id === expenseId ? { ...e, status, approvedBy: role, approvedAt: new Date().toISOString() } : e,
        ),
      );
    });
  }

  function handleLockAccountingPeriod(payload: { periodKey: string; note?: string }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.lockAccountingPeriod(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      if (instituteAccountingLocks.some((l) => l.periodKey === payload.periodKey)) return;
      const lock: ErpAccountingPeriodLockRecord = {
        id: id('plk'),
        instituteId: activeInstitute.id,
        periodKey: payload.periodKey,
        lockedBy: role,
        lockedAt: new Date().toISOString(),
        note: payload.note || 'Monthly close freeze',
      };
      setAccountingLocks((prev) => [lock, ...prev]);
    });
  }

  function handleUpsertPayrollProfile(payload: {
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
  }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.upsertPayrollProfile(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const email = payload.staffEmail.trim().toLowerCase();
      const prof: ErpPayrollProfileRecord = {
        id: id('payp'),
        instituteId: activeInstitute.id,
        staffName: payload.staffName.trim(),
        staffEmail: email,
        designation: payload.designation.trim(),
        department: payload.department || 'Academics',
        bankAccountMasked: payload.bankAccountMasked || '',
        panMasked: payload.panMasked || '',
        basicPaise: inrToPaise(payload.basicInr),
        hraPaise: inrToPaise(payload.hraInr ?? 0),
        allowancesPaise: inrToPaise(payload.allowancesInr ?? 0),
        pfDeductionPaise: inrToPaise(payload.pfDeductionInr ?? 0),
        ptDeductionPaise: inrToPaise(payload.ptDeductionInr ?? 0),
        tdsDeductionPaise: inrToPaise(payload.tdsDeductionInr ?? 0),
        active: true,
        updatedAt: new Date().toISOString(),
      };
      setPayrollProfiles((prev) => [prof, ...prev.filter((p) => !(p.instituteId === activeInstitute.id && p.staffEmail === email))]);
    });
  }

  function handleGeneratePayrollRun(payload: { monthKey: string; sessionLabel: string; note?: string }) {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.generatePayrollRun(activeInstitute.id, payload);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const runId = id('prun');
      const items = institutePayrollProfiles.filter((p) => p.active).map((prof) => {
        const calc = computePayrollItemAmounts({ profile: prof });
        return {
          id: id('pitem'),
          instituteId: activeInstitute.id,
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
          payoutStatus: 'pending' as const,
        };
      });
      if (items.length === 0) throw new Error('Add at least one staff compensation profile first.');
      const totalGrossPaise = items.reduce((s, it) => s + it.grossPaise, 0);
      const totalNetPaise = items.reduce((s, it) => s + it.netPayPaise, 0);
      const runRec: ErpPayrollRunRecord = {
        id: runId,
        instituteId: activeInstitute.id,
        monthKey: payload.monthKey,
        sessionLabel: payload.sessionLabel || activeSessionLabel,
        status: 'draft',
        staffCount: items.length,
        totalGrossPaise,
        totalDeductionsPaise: totalGrossPaise - totalNetPaise,
        totalNetPaise,
        generatedBy: role,
        createdAt: new Date().toISOString(),
        note: payload.note || 'Monthly draft payroll run',
        items,
      };
      setPayrollRuns((prev) => [runRec, ...prev.filter((r) => !(r.instituteId === activeInstitute.id && r.monthKey === payload.monthKey))]);
    });
  }

  function handleTransitionPayrollRun(runId: string, nextStatus: 'locked' | 'paid_recorded') {
    return run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.transitionPayrollRunStatus(activeInstitute.id, runId, nextStatus);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      setPayrollRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                status: nextStatus,
                lockedBy: nextStatus === 'locked' ? role : r.lockedBy,
                lockedAt: nextStatus === 'locked' ? new Date().toISOString() : r.lockedAt,
                items: nextStatus === 'paid_recorded' ? r.items.map((it) => ({ ...it, payoutStatus: 'paid_recorded' })) : r.items,
              }
            : r,
        ),
      );
    });
  }

  function generateFeeReviews() {
    void run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        const res = await tenantApi.generateFeeReviews(activeInstitute.id);
        if (res.generatedCount === 0) throw new Error('No new fee reviews are due today.');
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const existing = new Set(tasks.map((t) => t.id));
      const records = instituteFees
        .map((f) => feeReviewTask(f))
        .filter((t): t is OperatorTask => Boolean(t))
        .filter((t) => !existing.has(t.id))
        .slice(0, 100);
      if (!records.length) throw new Error('No new fee reviews are due today.');
      await save(records.map((t) => create('tasks', t)), () => setTasks((prev) => [...records, ...prev]));
    });
  }

  function handleCreateTask(params: {
    desk: 'admissions' | 'fees';
    studentName: string;
    contactName: string;
    phone: string;
    title: string;
    channel: OperatorTask['channel'];
    priority: OperatorTask['priority'];
    notes?: string;
  }): Promise<boolean> {
    if (!activeInstitute) return Promise.resolve(false);
    return run(async () => {
      if (user && serverRbacMode) {
        await tenantApi.createTask(activeInstitute.id, params);
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const task: OperatorTask = {
        id: id('task'),
        instituteId: activeInstitute.id,
        desk: params.desk,
        entityId: id('manual'),
        contactName: params.contactName,
        studentName: params.studentName,
        phone: params.phone,
        channel: params.channel,
        title: params.title,
        assignee: role,
        dueAt: new Date(Date.now() + 60 * 60000).toISOString(),
        slaMinutes: 60,
        elapsedMinutes: 0,
        status: 'Pending',
        priority: params.priority,
        outcome: null,
        notes: params.notes || 'Scheduled operator callback; no automated message sent.',
        preferredLanguage: 'Hindi',
      };
      await save([create('tasks', task)], () => setTasks((prev) => [task, ...prev]));
    });
  }

  function handleCompleteTask(params: {
    taskId: string;
    status: TaskStatus;
    outcome: string;
    notes: string;
    flagHold?: boolean;
  }) {
    const task = instituteTasks.find((t) => t.id === params.taskId);
    if (!task || task.status === 'Completed') return;
    void run(async () => {
      if (user && serverRbacMode && activeInstitute) {
        await tenantApi.completeTask(activeInstitute.id, params.taskId, {
          status: params.status,
          outcome: params.outcome,
          notes: params.notes,
          flagHold: params.flagHold,
        });
        await refreshServerWorkspace(activeInstitute.id);
        return;
      }
      const patch = {
        status: params.status,
        outcome: params.outcome.slice(0, 120),
        notes: params.notes.slice(0, 600),
      };
      const entry = auditRecord({
        instituteId: task.instituteId,
        entityId: task.entityId,
        entityType: task.desk === 'admissions' ? 'lead' : 'fee',
        channel: task.channel === 'Principal Review' ? 'Escalation' : task.channel,
        outcome: patch.outcome,
        summary: patch.notes,
      });
      const target =
        params.flagHold && task.desk === 'fees'
          ? instituteFees.find((f) => f.id === task.entityId)
          : undefined;
      const hold = {
        holdSensitive: true,
        holdReason: 'Hardship reported; owner review required.',
        cadenceStage: 'Hold',
      };
      await save(
        [
          update('tasks', task.id, patch),
          create('interactions', entry),
          ...(target ? [update('feeAccounts', target.id, hold)] : []),
        ],
        () => {
          setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, ...patch } : t)));
          setInteractions((prev) => [entry, ...prev]);
          if (target) {
            setFeeAccounts((prev) => prev.map((f) => (f.id === target.id ? { ...f, ...hold } : f)));
          }
        },
      );
    });
  }

  async function handleResendVerificationEmail() {
    setResendingVerification(true);
    setAuthError(null);
    setNotice(null);
    try {
      await resendCurrentUserEmailVerification();
      setNotice('Verification link re-sent. Check your inbox or spam folder.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to send verification link.');
    } finally {
      setResendingVerification(false);
    }
  }

  async function handleCheckEmailVerified() {
    if (!auth.currentUser) return;
    setCheckingVerification(true);
    setAuthError(null);
    setNotice(null);
    try {
      await auth.currentUser.reload();
      const refreshed = auth.currentUser;
      if (!refreshed?.emailVerified) {
        setAuthError('Email is not verified yet. Open the verification link sent to your email first.');
        return;
      }
      await refreshed.getIdToken(true);
      setNeedsEmailVerification(false);
      setSyncingCloud(true);
      await refreshServerWorkspace();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to refresh verification status.');
    } finally {
      setSyncingCloud(false);
      setCheckingVerification(false);
    }
  }

  const publicEnquiryMatch = /^\/enquire\/([a-zA-Z0-9._-]+)\/?$/.exec(rawPathname.trim());
  const publicEnquiryInstituteId = publicEnquiryMatch ? decodeURIComponent(publicEnquiryMatch[1]) : null;
  if (publicEnquiryInstituteId) {
    const demoMetaInst = institutes.find((i) => i.id === publicEnquiryInstituteId) || null;
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-[#f6f7f1] text-sm text-slate-600">Loading Admission Form…</div>}>
        <PublicEnquiryPage
          instituteId={publicEnquiryInstituteId}
          demoFallbackMeta={
            demoMetaInst
              ? {
                  id: demoMetaInst.id,
                  name: demoMetaInst.name,
                  city: demoMetaInst.city,
                  segment: demoMetaInst.segment,
                  branches: [{ id: 'branch-main', name: `${demoMetaInst.city} Main Campus`, city: demoMetaInst.city }],
                  courses: classesBatches
                    .filter((c) => c.instituteId === demoMetaInst.id)
                    .map((c) => ({ id: c.id, name: c.name, batchCode: c.code })),
                }
              : null
          }
          onDemoSubmit={(payload) => {
            const digits = normalizeIndianMobile(payload.phone);
            if (!digits) throw new Error('Enter a valid 10-digit Indian mobile starting 6-9.');
            const existing = leads.find(
              (l) => l.instituteId === payload.instituteId && normalizeIndianMobile(l.phone) === digits,
            );
            if (existing) {
              return {
                ok: true,
                duplicate: true,
                reference: existing.id,
                message: `We already have an active enquiry for ${existing.studentName} on file.`,
              };
            }
            const now = new Date().toISOString();
            const created: LeadRecord = {
              id: id('lead'),
              instituteId: payload.instituteId,
              studentName: payload.studentName,
              guardianName: payload.guardianName,
              phone: `+91 ${digits}`,
              courseInterest: payload.courseInterest,
              source: 'Walk-in QR',
              campaign: 'Public Enquiry Link',
              stage: 'New',
              temperature: 'Warm',
              decisionMaker: 'Parent',
              assignedTo: 'Counselor Desk',
              createdAt: now,
              firstContactedAt: null,
              responseMinutes: null,
              demoSlot: null,
              feeValue: demoMetaInst?.avgAdmissionValue || 48000,
              lostReason: null,
              preferredLanguage: payload.preferredLanguage,
              lastNote: payload.notes || 'Submitted via public admission form.',
            };
            setLeads((prev) => [created, ...prev]);
            setTasks((prev) => [firstCallTask(created), ...prev]);
            return {
              ok: true,
              duplicate: false,
              reference: created.id,
              message: `Thank you! Enquiry recorded cleanly for ${demoMetaInst?.name || payload.instituteId}.`,
            };
          }}
          onBackHome={openLanding}
        />
      </Suspense>
    );
  }

  if (!authReady || syncingCloud || (user && !activeInstitute)) {
    return (
      <div className="ey-onboarding loop-onboarding min-h-screen flex items-center justify-center p-6">
        <MotionBackdrop />
        <div className="relative z-10 w-full max-w-md bg-white border-[1.5px] border-[#1e2220] rounded-xl p-6 space-y-4 shadow-[6px_8px_0_#c6d3b6]"><Brand />
          <h1 className="text-xl font-bold">EduYield workspace</h1>
          {authError && (
            <p role="alert" className="text-red-700 text-sm">
              {authError}
            </p>
          )}
          {notice && (
            <p role="status" className="text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2.5 text-xs">
              {notice}
            </p>
          )}
          {needsEmailVerification && user ? (
            <div className="space-y-4 text-sm">
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs leading-relaxed">
                <strong>Verify your email address:</strong> Confirm the link sent to{' '}
                <code className="font-mono">{user.email}</code> before creating or joining an institute workspace.
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={checkingVerification}
                  onClick={() => void handleCheckEmailVerified()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] disabled:opacity-50"
                >
                  {checkingVerification ? 'Checking…' : "I've verified my email — Continue"}
                </button>
                <button
                  type="button"
                  disabled={resendingVerification}
                  onClick={() => void handleResendVerificationEmail()}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-50"
                >
                  {resendingVerification ? 'Sending…' : 'Resend link'}
                </button>
              </div>
            </div>
          ) : cloudNeedsSeed && !syncingCloud ? (
            <div className="space-y-5">
              <form onSubmit={handleCreateWorkspace} className="space-y-3">
                <p className="text-sm text-slate-600">
                  Create a clean, private institute workspace. No sample records are imported.
                </p>
                <label className="block text-sm">
                  Institute name
                  <input
                    required
                    maxLength={140}
                    className="mt-1 block w-full border p-2 rounded"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                  />
                </label>
                <label className="block text-sm">
                  City
                  <input
                    required
                    maxLength={80}
                    className="mt-1 block w-full border p-2 rounded"
                    value={workspaceCity}
                    onChange={(e) => setWorkspaceCity(e.target.value)}
                  />
                </label>
                <label className="block text-sm">
                  Segment
                  <select
                    className="mt-1 block w-full border p-2 rounded bg-white"
                    value={workspaceSegment}
                    onChange={(e) => setWorkspaceSegment(e.target.value as Institute['segment'])}
                  >
                    {['Coaching', 'School', 'Preschool', 'Skill Institute'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <button disabled={saving} className="bg-emerald-900 text-white rounded px-4 py-2 text-sm" type="submit">
                  {saving ? 'Saving…' : 'Create workspace'}
                </button>
              </form>

              {serverApiReachable && (
                <form onSubmit={handleAcceptInviteOnboard} className="pt-4 border-t border-slate-200 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-700">Invited as staff or guardian?</p>
                  {inviteError && (
                    <p role="alert" className="text-xs text-red-700">
                      {inviteError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Paste invitation token (eyinv_...)"
                      value={inviteTokenInput}
                      onChange={(e) => setInviteTokenInput(e.target.value)}
                      className="flex-1 border border-slate-200 p-2 rounded text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={acceptingInvite || !inviteTokenInput.trim()}
                      className="px-3 py-2 text-xs font-medium border border-slate-300 rounded bg-slate-50 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {acceptingInvite ? 'Joining…' : 'Join team'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              {syncingCloud || !authReady
                ? 'Loading private workspace…'
                : 'Workspace unavailable. Reload or sign out.'}
            </p>
          )}
          {user && (
            <button disabled={saving} onClick={() => void logOut()} className="underline text-sm">
              Sign out
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!activeInstitute) return null;
  if (!user && showLanding) {
    if (!KNOWN_PUBLIC_PATHS.has(currentPath)) {
      return (
        <main className="loop-site nx-site atlas-site min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#fafbf7] border-[1.5px] border-[#1e2220] rounded-2xl p-8 space-y-4 text-center shadow-[7px_9px_0_#c6d3b6]">
            <div className="motion-side-label mx-auto">HTTP 404</div>
            <h1 className="text-2xl font-bold text-[#1e2220]">Page Not Found</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              The requested EduYield URL (<code className="font-mono">{currentPath}</code>) does not match a public page or workspace route.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={openLanding}
                className="ey-404-btn px-4 py-2 text-sm font-semibold rounded-full"
              >
                Back to EduYield Home
              </button>
              <button
                type="button"
                onClick={() => openDemo()}
                className="px-4 py-2 text-sm font-medium text-[#1e2220] bg-white border border-[#1e2220] rounded-full hover:bg-[#d7fa79]"
              >
                Explore Demo Workspace
              </button>
            </div>
          </div>
        </main>
      );
    }
    return (
      <>
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-[#F7F8F2] text-sm text-slate-600">Loading EduYield…</div>}>
          <LandingPage onDemo={openDemo} onSignIn={handleSignIn} canSignIn={cloudConfigured} error={authError} />
        </Suspense>
        {authModalOpen && (
          <Suspense fallback={null}>
            <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
          </Suspense>
        )}
      </>
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Home';

  return (
    <div className={`ey-app nx-app loop-app min-h-screen flex text-slate-900 ${activeTab === 'parent' ? 'ey-family-shell' : ''} ${activeTab === 'parent' && user && activeMembership?.role === 'Parent' ? 'ey-guardian-shell' : ''}`}><MotionBackdrop subtle /><a className="ey-workspace-skip" href="#workspace-main">Skip to workspace content</a>
      {/* Desktop Sidebar Navigation */}
      <aside className="ey-sidebar hidden lg:flex lg:flex-col w-64 shrink-0">
        <div className="ey-sidebar-brand h-16 px-5 flex items-center">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <Brand />
          </button>
          {!user && (
            <button
              className="ey-about ml-auto"
              aria-label="Marketing website"
              title="Marketing website"
              onClick={openLanding}
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Multi-Tenant Institute Switcher */}
        <div className="ey-switcher p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="institute-switcher" className="block text-xs font-medium text-slate-500">
              INSTITUTE
            </label>
            {user && (!activeMembership || activeMembership.role !== 'Parent') && (
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setShowAddInstituteModal(true);
                }}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#1f5944] hover:underline"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            )}
          </div>
          <select
            id="institute-switcher"
            value={activeInstitute.id}
            onChange={(e) => void handleSelectInstitute(e.target.value)}
            className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 bg-[#F8F9FB] border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
          >
            {institutes.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.name} ({inst.city})
              </option>
            ))}
          </select>
        </div>

        {/* Nav Links */}
        <nav aria-label="Main navigation" className="ey-main-nav flex-1 p-3 space-y-1">
          {NAV_GROUPS.map(group => {
            const items = group.ids.map(id => visibleNavItems.find(item => item.id === id)).filter((item): item is typeof NAV_ITEMS[number] => Boolean(item));
            if (!items.length) return null;
            return <div className="ey-nav-group" key={group.label}><div className="ey-nav-section">{group.label}</div>{items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${active ? 'ey-nav-active' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </span>
                  {item.id === 'tasks' && pendingTaskCount > 0 && (
                    <span
                      className={`text-xs font-mono-num ${active ? 'text-emerald-800' : 'text-amber-700 font-semibold'
                        }`}
                    >
                      {pendingTaskCount}
                    </span>
                  )}
                </button>
              );
            })}</div>;
          })}
        </nav>

        <div className="ey-sidebar-note">
          <span className="ey-sidebar-note-icon">
            <ShieldCheck className="w-4 h-4" />
          </span>
          <div>
            <strong>{user ? 'Private workspace' : 'Sample workspace'}</strong>
            <p>
              {user
                ? activeMembership
                  ? `Access: ${activeMembership.role}`
                  : 'Owner-managed records'
                : 'Explore with fictional data'}
            </p>
          </div>
        </div>
        {/* Role Perspective Selector */}
        <div className="p-4 border-t border-slate-200 space-y-2">
          <label htmlFor="role-switcher" className="block text-xs font-medium text-slate-500">
            {user && activeMembership
              ? 'Your access role'
              : 'Preview as (demo only)'}
          </label>
          {user && activeMembership ? (
            <div
              id="role-switcher"
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-[#0F4C3A] bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              {activeMembership.role}
            </div>
          ) : (
            <select
              id="role-switcher"
              value={role}
              disabled={Boolean(user)}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-[#F8F9FB] border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
            className="ey-mobile-sidebar relative z-10 w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200"
          >
            <div className="h-16 w-full px-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <Brand />
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 text-slate-600 rounded-lg hover:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 border-b border-slate-200">
              <label htmlFor="mobile-inst-switcher" className="block text-xs font-medium text-slate-500 mb-1">
                Active Institute
              </label>
              <select
                id="mobile-inst-switcher"
                value={activeInstitute.id}
                onChange={(e) => void handleSelectInstitute(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-medium bg-[#F8F9FB] border border-slate-200 rounded-lg"
              >
                {institutes.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>
            <nav aria-label="Mobile navigation" className="ey-main-nav flex-1 p-3 space-y-1">
              {NAV_GROUPS.map(group => {
                const items = group.ids.map(id => visibleNavItems.find(item => item.id === id)).filter((item): item is typeof NAV_ITEMS[number] => Boolean(item));
                if (!items.length) return null;
                return <div className="ey-nav-group" key={group.label}><div className="ey-nav-section">{group.label}</div>{items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileNavOpen(false);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${active ? 'ey-nav-active' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </button>
                  );
                })}</div>;
              })}
              {!user && (
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openLanding();
                  }}
                >
                  Marketing website ↗
                </button>
              )}
            </nav>
            <div className="ey-mobile-role p-4 border-t border-slate-200">
              <label htmlFor="mobile-role-switcher" className="block text-xs font-medium mb-2">{user && activeMembership ? 'Server-enforced role' : 'Preview as (demo only)'}</label>
              {user && activeMembership ? <p id="mobile-role-switcher">{activeMembership.role}</p> : <select id="mobile-role-switcher" className="w-full rounded-lg border border-slate-200 p-2" value={role} disabled={Boolean(user)} onChange={e => setRole(e.target.value as UserRole)}>{ROLES.map(r => <option key={r}>{r}</option>)}</select>}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="ey-topbar h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-display font-semibold text-slate-900 lg:hidden">EduYield</span>
              <span className="hidden lg:inline text-slate-400">Workspace</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span className="font-medium text-slate-900 truncate">{activeNavLabel}</span>
              <span className="hidden md:inline-flex items-center px-2 py-0.5 text-[10px] font-mono-num font-semibold rounded border border-slate-300 bg-white text-slate-700">
                {activeInstitute.segment}
              </span>
              {instituteSessions.length > 0 ? (
                <select
                  aria-label="Active academic session"
                  value={activeSessionLabel}
                  onChange={(e) => void handleSwitchAcademicSession(e.target.value)}
                  className="hidden sm:inline-flex px-2 py-0.5 text-[10px] font-mono-num font-semibold rounded border border-slate-300 bg-white text-slate-800"
                >
                  {instituteSessions.map((s) => (
                    <option key={s.id} value={s.label}>
                      {s.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-mono-num font-semibold rounded border border-slate-300 bg-white text-slate-700">
                  {activeSessionLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button type="button" className="ey-quick-trigger" aria-label="Find a workspace page" onClick={() => { setQuickNavQuery(''); setQuickNavOpen(true); }}><Search className="w-4 h-4" /><span>Find a page</span><kbd>Ctrl K</kbd></button>
            <span className="ey-mode hidden md:inline-flex">
              <i />
              {user ? 'Private pilot' : 'Demo mode'}
            </span>
            {authReady && user ? (
              <div className="flex items-center gap-2.5">
                <span className="hidden sm:inline text-xs text-slate-600 max-w-[180px] truncate">
                  {user.email}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void logOut()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={saving}
                title={!cloudConfigured ? 'Preview sign-in & parent access options (configure Firebase for live cloud sync)' : undefined}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in
              </button>
            )}
          </div>
        </header>

        <div className="ey-status px-5 py-2 text-xs" role="status">
          {user
            ? activeMembership
              ? `Signed in as ${activeMembership.role} · Manual pilot · No automated outreach or gateway verification.`
              : 'Private owner workspace · Manual pilot · No automated outreach or gateway verification.'
            : 'You’re exploring a demo. Changes aren’t saved; please use fictional records only.'}
          {!cloudConfigured && ' Sign-in is not available here.'}
        </div>
        {user && serverRbacMode && accountStatus !== 'active' && (
          <div role="alert" className="bg-amber-50 border-b border-amber-200 px-5 py-2 text-xs text-amber-900 font-medium">
            Notice: This institute workspace is currently <strong>{accountStatus}</strong>. Operational writes are paused; read views and archive/DSAR exports remain available.
          </div>
        )}
        {saving && (
          <div role="status" className="fixed inset-0 z-[100] bg-white/70 flex items-center justify-center">
            <span className="bg-white border rounded p-4">Saving workspace…</span>
          </div>
        )}
        {notice && (
          <div role="status" className="px-5 py-2 bg-emerald-50 text-emerald-900 text-xs">
            {notice}
          </div>
        )}
        {authError && (
          <div className="bg-red-50 border-b border-red-200 px-4 sm:px-6 lg:px-8 py-2.5 text-xs text-red-800 flex items-center justify-between">
            <span>{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="underline ml-3">
              Dismiss
            </button>
          </div>
        )}

        {quickNavOpen && <div role="dialog" aria-modal="true" aria-label="Find a workspace page" className="ey-command-backdrop fixed inset-0 z-50 flex items-start justify-center p-4" onClick={() => setQuickNavOpen(false)}>
          <div className="ey-command" onClick={e => e.stopPropagation()}>
            <div className="ey-command-search"><Search className="w-5 h-5" /><input autoFocus aria-label="Search workspace pages" placeholder="Search pages, fees, tasks…" value={quickNavQuery} onChange={e => setQuickNavQuery(e.target.value)} onKeyDown={e => {
              if (e.key !== 'Enter') return;
              const match = visibleNavItems.find(item => `${item.label} ${NAV_HINTS[item.id]}`.toLowerCase().includes(quickNavQuery.trim().toLowerCase()));
              if (match) { setActiveTab(match.id); setQuickNavOpen(false); }
            }} /><button type="button" aria-label="Close page search" onClick={() => setQuickNavOpen(false)}><X className="w-5 h-5" /></button></div>
            <p className="ey-command-caption">GO TO A PAGE · only available workspace pages</p>
            <div className="ey-command-results">{visibleNavItems.filter(item => `${item.label} ${NAV_HINTS[item.id]}`.toLowerCase().includes(quickNavQuery.trim().toLowerCase())).map(item => <button type="button" key={item.id} onClick={() => { setActiveTab(item.id); setQuickNavOpen(false); }}><item.icon className="w-5 h-5" /><span><strong>{item.label}</strong><small>{NAV_HINTS[item.id]}</small></span><ArrowRight className="w-4 h-4" /></button>)}{!visibleNavItems.some(item => `${item.label} ${NAV_HINTS[item.id]}`.toLowerCase().includes(quickNavQuery.trim().toLowerCase())) && <p className="p-4 text-sm text-slate-500">No matching pages. Try “fees” or “tasks”.</p>}</div>
            <div className="ey-command-footer">Enter to open first match · Esc to close</div>
          </div>
        </div>}
        <main id="workspace-main" tabIndex={-1}
          key={`${activeInstitute.id}:${activeTab}`}
          className="ey-main flex-1 w-full max-w-[1540px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
        >
          {inviteTokenInput && (!user || serverApiReachable) && (
            <div role="status" className="mb-5 p-3.5 rounded-xl border-[1.5px] border-[#1e2220] bg-[#c8fb73]/40 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span>
                <strong>Invitation Token Ready:</strong>{' '}
                {user
                  ? 'Click Accept Invitation to join this workspace.'
                  : 'Sign in with your invited email address to join the workspace.'}
              </span>
              {user ? (
                <button
                  type="button"
                  disabled={acceptingInvite}
                  onClick={(e) => void handleAcceptInviteOnboard(e as unknown as React.FormEvent)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#0F4C3A] text-white font-semibold"
                >
                  {acceptingInvite ? 'Accepting…' : 'Accept Invitation'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#0F4C3A] text-white font-semibold"
                >
                  Sign in to Accept
                </button>
              )}
            </div>
          )}
          <Suspense fallback={<div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500"><span className="ey-loading-dot" /> Loading workspace module…</div>}>
            {activeTab === 'overview' && (
              <OperationsHome
                institute={activeInstitute}
                leads={instituteLeads}
                fees={instituteFees}
                tasks={instituteTasks}
                allowed={visibleNavItems.map(item => item.id)}
                activeSessionLabel={activeSessionLabel}
                students={instituteStudents}
                classesBatches={instituteClasses}
                attendanceSessions={instituteAttendance}
                timetableSlots={instituteTimetable}
                examTerms={instituteExamTerms}
                staffLeaves={instituteLeaves}
                academicEvents={instituteAcademicEvents}
                onboardingProgress={{
                  completed:
                    Number(instituteClasses.length > 0) +
                    Number(instituteStudents.length > 0) +
                    Number(instituteAcademicEvents.length > 0) +
                    Number(instituteFees.length > 0),
                  total: 4,
                }}
                onNavigate={tab => { if (visibleNavItems.some(item => item.id === tab)) setActiveTab(tab); }}
                onTask={id => { if (visibleNavItems.some(item => item.id === 'tasks')) { setTaskFocus({ id, instituteId: activeInstitute.id }); setActiveTab('tasks'); } }}
              />
            )}
            {activeTab === 'reports' && (
              <OverviewView reportsOnly
                institute={activeInstitute}
                role={role}
                leads={instituteLeads}
                feeAccounts={instituteFees}
                payments={institutePayments}
                branches={workspaceBranches}
                sessions={workspaceSessions}
                onNavigate={(tab) => { if (visibleNavItems.some(item => item.id === tab)) setActiveTab(tab); }}
                allowedDestinations={visibleNavItems.map(item => item.id)}
              />
            )}

            {activeTab === 'admissions' && (
              <AdmissionsDeskView
                instituteId={activeInstitute.id}
                instituteName={activeInstitute.name}
                defaultFeeValue={activeInstitute.avgAdmissionValue}
                branches={workspaceBranches}
                leads={instituteLeads}
                onOpenPublicEnquiry={openPublicEnquiry}
                onAddLead={handleAddLead}
                onAdvanceLeadStage={handleAdvanceLeadStage}
                onSelectLead={(lead) => {
                  setSelectedFeeId(null);
                  setSelectedLeadId(lead.id);
                }}
                onTriggerReactivation={(count) => {
                  appendAudit({
                    instituteId: activeInstitute.id,
                    entityId: instituteLeads[0]?.id || 'campaign',
                    entityType: 'lead',
                    channel: 'WhatsApp',
                    actor: `${role} Desk`,
                    outcome: 'Reactivation reviewed',
                    summary: `Reviewed ${count} cold/nurture leads for manual follow-up; no messages sent.`,
                  });
                }}
                onConvertToFeeAccount={handleConvertLeadToFee}
                onEnrollLeadToStudent={handleEnrollLeadToStudent}
                onBulkAssign={handleBulkAssignLeads}
                getLastError={() => lastErrorRef.current}
              />
            )}

            {activeTab === 'students' && (
              <StudentsView
                instituteId={activeInstitute.id}
                instituteSegment={activeInstitute.segment}
                activeSessionLabel={activeSessionLabel}
                sessions={instituteSessions}
                classesBatches={instituteClasses}
                students={instituteStudents}
                feeAccounts={instituteFees}
                attendanceSessions={instituteAttendance}
                examTerms={instituteExamTerms}
                examMarks={instituteExamMarks}
                canWrite={!user || !activeMembership || hasRolePermission(activeMembership.role, 'students:write')}
                canPromote={!user || !activeMembership || hasRolePermission(activeMembership.role, 'students:promote')}
                onCreateClassBatch={handleCreateClassBatch}
                onCreateStudent={handleCreateStudent}
                onUpdateStudentStatus={handleUpdateStudentStatus}
                onBulkPromoteStudents={handleBulkPromoteStudents}
                getLastError={() => lastErrorRef.current}
              />
            )}

            {activeTab === 'academics' && (
              <AcademicsView
                instituteSegment={activeInstitute.segment}
                activeSessionLabel={activeSessionLabel}
                classesBatches={instituteClasses}
                students={instituteStudents}
                attendanceSessions={instituteAttendance}
                timetableSlots={instituteTimetable}
                substitutions={instituteSubstitutions}
                homework={instituteHomework}
                examTerms={instituteExamTerms}
                examMarks={instituteExamMarks}
                academicEvents={instituteAcademicEvents}
                canMarkAttendance={!user || !activeMembership || hasRolePermission(activeMembership.role, 'attendance:mark')}
                canWriteAcademics={!user || !activeMembership || hasRolePermission(activeMembership.role, 'academics:write')}
                canEnterMarks={!user || !activeMembership || hasRolePermission(activeMembership.role, 'exams:marks_entry')}
                canPublishExams={!user || !activeMembership ? role === 'Owner' || role === 'Principal' : hasRolePermission(activeMembership.role, 'exams:publish')}
                onSaveAttendance={handleSaveAttendance}
                onCreateTimetableSlot={handleCreateTimetableSlot}
                onAssignSubstitution={handleAssignSubstitution}
                onCreateHomework={handleCreateHomework}
                onCreateExamTerm={handleCreateExamTerm}
                onSaveExamMarks={handleSaveExamMarks}
                onPublishExam={handlePublishExam}
                onCreateAcademicEvent={handleCreateAcademicEvent}
                onDownloadReportCardPdf={handleDownloadReportCardPdf}
                getLastError={() => lastErrorRef.current}
              />
            )}

            {activeTab === 'operations' && (
              <OperationsView
                students={instituteStudents}
                staffLeaves={instituteLeaves}
                libraryBooks={instituteLibraryBooks}
                libraryLoans={instituteLibraryLoans}
                transportRoutes={instituteTransportRoutes}
                transportAllocations={instituteTransportAllocations}
                activeSessionLabel={activeSessionLabel}
                expenses={instituteExpenses}
                periodLocks={instituteAccountingLocks}
                trialBalance={instituteTrialBalance}
                payrollProfiles={institutePayrollProfiles}
                payrollRuns={institutePayrollRuns}
                canWrite={!user || !activeMembership || hasRolePermission(activeMembership.role, 'operations:write')}
                canApproveLeaves={!user || !activeMembership ? role === 'Owner' || role === 'Principal' : hasRolePermission(activeMembership.role, 'tenant:manage')}
                canViewAccounting={!user || !activeMembership ? (role === 'Owner' || role === 'Principal' || role === 'Accountant') : hasRolePermission(activeMembership.role, 'accounting:view')}
                canWriteAccounting={!user || !activeMembership ? (role === 'Owner' || role === 'Principal' || role === 'Accountant') : hasRolePermission(activeMembership.role, 'accounting:write')}
                canLockAccounting={!user || !activeMembership ? (role === 'Owner' || role === 'Principal') : hasRolePermission(activeMembership.role, 'accounting:lock')}
                canViewPayroll={!user || !activeMembership ? (role === 'Owner' || role === 'Principal' || role === 'Accountant') : hasRolePermission(activeMembership.role, 'payroll:view')}
                canManagePayroll={!user || !activeMembership ? (role === 'Owner' || role === 'Principal' || role === 'Accountant') : hasRolePermission(activeMembership.role, 'payroll:manage')}
                onCreateLeave={handleCreateStaffLeave}
                onDecideLeave={handleDecideStaffLeave}
                onCreateBook={handleCreateBook}
                onIssueBook={handleIssueBook}
                onReturnBook={handleReturnBook}
                onCreateRoute={handleCreateRoute}
                onAllocateTransport={handleAllocateTransport}
                onEndTransport={handleEndTransport}
                onCreateExpense={handleCreateExpense}
                onDecideExpense={handleDecideExpense}
                onLockAccountingPeriod={handleLockAccountingPeriod}
                onUpsertPayrollProfile={handleUpsertPayrollProfile}
                onGeneratePayrollRun={handleGeneratePayrollRun}
                onTransitionPayrollRun={handleTransitionPayrollRun}
                getLastError={() => lastErrorRef.current}
              />
            )}

            {activeTab === 'fees' && (
              <FeeDeskView
                instituteId={activeInstitute.id}
                instituteName={activeInstitute.name}
                branches={workspaceBranches}
                accounts={instituteFees}
                payments={institutePayments}
                prefillLead={feeLeadPrefill}
                onClearPrefill={() => setFeeLeadPrefill(null)}
                onRecordPayment={handleRecordPayment}
                onLogPromise={handleLogPromise}
                onToggleHold={handleToggleHold}
                onAddAccount={handleAddFeeAccount}
                onApplyConcession={handleApplyConcession}
                onUpdateReconciliation={handleUpdateReconciliation}
                onSelectAccount={(acc) => {
                  setSelectedLeadId(null);
                  setSelectedFeeId(acc.id);
                }}
                onRecordRefund={handleRecordRefund}
                onDownloadReceiptPdf={user && serverRbacMode ? handleDownloadFeeReceiptPdf : undefined}
                parentRequests={parentRequests}
                onResolveParentRequest={handleResolveParentRequest}
                onSaveInstallmentPlan={handleSaveInstallmentPlan}
                onInitiatePaymentIntent={handleInitiatePaymentIntent}
                getLastError={() => lastErrorRef.current}
              />
            )}

            {activeTab === 'tasks' && (
              <TaskQueueView
                initialTaskId={taskFocus?.instituteId === activeInstitute.id ? taskFocus.id : undefined}
                onGenerateReviews={generateFeeReviews}
                instituteName={activeInstitute.name}
                tasks={instituteTasks}
                shiftHandovers={interactions.filter(
                  (i) =>
                    i.instituteId === activeInstitute.id &&
                    (i.entityId === 'shift-handover' || i.outcome === 'Shift Handover'),
                )}
                onCompleteTask={handleCompleteTask}
                onCreateTask={handleCreateTask}
                onLogShiftHandover={(summary) =>
                  run(async () => {
                    if (user && serverRbacMode && activeInstitute) {
                      await tenantApi.logShiftHandover(activeInstitute.id, summary);
                      await refreshServerWorkspace(activeInstitute.id);
                      return;
                    }
                    const record: TimelineInteraction = {
                      ...auditRecord({
                        instituteId: activeInstitute.id,
                        entityId: 'shift-handover',
                        entityType: 'lead',
                        channel: 'Audit',
                        outcome: 'Shift Handover',
                        summary,
                      }),
                      actor: `${activeMembership?.role ?? role}`,
                    };
                    await save([create('interactions', record)], () =>
                      setInteractions((prev) => [record, ...prev]),
                    );
                  })
                }
              />
            )}

            {activeTab === 'playbooks' && (
              <PlaybooksAiView
                instituteName={activeInstitute.name}
                instituteId={activeInstitute.id}
                isServerRbac={Boolean(user && serverRbacMode)}
                leads={instituteLeads}
                feeAccounts={instituteFees}
                onRefreshWorkspace={() => refreshServerWorkspace(activeInstitute.id)}
              />
            )}

            {activeTab === 'audit' && (
              <AuditImportView
                isDemo={!user}
                isServerRbac={Boolean(user && serverRbacMode)}
                instituteId={activeInstitute.id}
                instituteName={activeInstitute.name}
                avgAdmissionValue={activeInstitute.avgAdmissionValue}
                existingLeadPhones={instituteLeads.map((l) => l.phone)}
                existingFeePhones={instituteFees.map((f) =>
                  feeImportKey(f.phone, f.studentName, f.classBatch, f.dueDate),
                )}
                onImportLeads={handleImportLeads}
                onImportFees={handleImportFees}
                onBatchCsvImport={user && serverRbacMode ? handleBatchCsvImport : undefined}
                onRefreshWorkspace={user && serverRbacMode ? () => refreshServerWorkspace(activeInstitute.id) : undefined}
              />
            )}

            {activeTab === 'governance' && (
              <GovernanceView
                institute={activeInstitute}
                isDemo={!user}
                leads={instituteLeads}
                feeAccounts={instituteFees}
                receiptCount={institutePayments.length}
                moduleEntitlements={moduleEntitlements}
                onUpdateInstituteSettings={handleUpdateInstituteSettings}
              />
            )}

            {activeTab === 'parent' && (
              <ParentPortalView
                instituteId={activeInstitute.id}
                instituteName={activeInstitute.name}
                isDemo={!user}
                isServerRbac={Boolean(user && serverRbacMode)}
                canUseParentApi={Boolean(
                  user &&
                    serverRbacMode &&
                    activeMembership &&
                    hasRolePermission(activeMembership.role, 'parent:self_view'),
                )}
                canViewInstallments={Boolean(
                  user &&
                    serverRbacMode &&
                    activeMembership &&
                    hasRolePermission(activeMembership.role, 'fees:view'),
                )}
                accounts={instituteFees}
                payments={institutePayments}
                persistedRequests={parentRequests}
                demoInstallmentPlans={demoInstallmentPlans}
                erpStudents={instituteStudents}
                attendanceSessions={instituteAttendance}
                timetableSlots={instituteTimetable}
                homework={instituteHomework}
                examTerms={instituteExamTerms}
                examMarks={instituteExamMarks}
                academicEvents={instituteAcademicEvents}
                onSubmitParentRequest={(acc, type, message) => {
                  if (user && serverRbacMode && activeInstitute) {
                    void run(async () => {
                      await tenantApi.submitParentRequest(activeInstitute.id, {
                        studentAccountId: acc.id,
                        type,
                        message,
                      });
                      await refreshServerWorkspace(activeInstitute.id);
                    });
                  } else {
                    const cleanMsg = message.trim().slice(0, 600);
                    const createdReq: ParentSupportRequest = {
                      id: id('preq'),
                      instituteId: activeInstitute.id,
                      studentAccountId: acc.id,
                      type,
                      message: cleanMsg,
                      status: 'open',
                      createdAt: new Date().toISOString(),
                      createdBy: acc.guardianName,
                    };
                    setParentRequests((prev) => [createdReq, ...prev]);
                    if (type === 'dispute' && !acc.holdSensitive) {
                      void handleToggleHold(acc.id, true, `Guardian dispute via portal: ${cleanMsg}`);
                    } else {
                      appendAudit({
                        instituteId: activeInstitute.id,
                        entityId: acc.id,
                        entityType: 'fee',
                        channel: 'Audit',
                        actor: acc.guardianName,
                        outcome: `Parent portal ${type}`,
                        summary: cleanMsg,
                      });
                    }
                  }
                }}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Add Additional Institute Modal (Signed-in Owners) */}
      {showAddInstituteModal && user && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create additional institute workspace"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Create Additional Institute</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowAddInstituteModal(false)}
                className="p-1 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateWorkspace} className="space-y-3">
              <label className="block text-xs font-medium text-slate-700">
                Institute Name
                <input
                  required
                  maxLength={140}
                  className="mt-1 block w-full border border-slate-200 p-2 rounded-lg text-sm"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                City
                <input
                  required
                  maxLength={80}
                  className="mt-1 block w-full border border-slate-200 p-2 rounded-lg text-sm"
                  value={workspaceCity}
                  onChange={(e) => setWorkspaceCity(e.target.value)}
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Segment
                <select
                  className="mt-1 block w-full border border-slate-200 p-2 rounded-lg text-sm bg-white"
                  value={workspaceSegment}
                  onChange={(e) => setWorkspaceSegment(e.target.value as Institute['segment'])}
                >
                  {['Coaching', 'School', 'Preschool', 'Skill Institute'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddInstituteModal(false)}
                  className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  disabled={saving}
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg"
                >
                  Create Institute
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified Student / Lead Timeline Drawer */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
        </Suspense>
      )}
      {(selectedLead || selectedFeeAccount) && (
        <Suspense fallback={null}>
          <TimelineDrawer
            lead={selectedLead}
            feeAccount={selectedFeeAccount}
            interactions={interactions}
            allLeads={instituteLeads}
            allFeeAccounts={instituteFees}
            onClose={() => {
              setSelectedLeadId(null);
              setSelectedFeeId(null);
            }}
            onAddNote={(entityId, entityType, summary) => {
              appendAudit({
                instituteId: activeInstitute.id,
                entityId,
                entityType,
                channel: 'Audit',
                actor: `${role}`,
                outcome: 'Manual Note Logged',
                summary,
              });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EduYieldWorkspace />
    </ErrorBoundary>
  );
}
