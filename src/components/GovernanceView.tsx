import { FocusSections } from './FocusSections';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Play,
  Server,
  CheckCircle2,
  AlertTriangle,
  Users,
  Building2,
  FileDown,
  UserPlus,
  UserX,
  ClipboardList,
  RotateCcw,
} from 'lucide-react';
import {
  canContactParent,
  computeFeeDue,
  escapeCsvCell,
  formatINR,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
} from '../utils/revenueLogic';
import { indiaHour } from '../utils/pilotSafety';
import { listPermissionsForRole, type PlatformOrTenantRole, type TenantMembership } from '../utils/rbac';
import {
  tenantApi,
  type ServerAuditEntry,
  type ServerBranchEntry,
  type ServerConsentEntry,
  type ServerTenantEntry,
} from '../lib/tenantApiClient';
import type { MultiFactorInfo, TotpSecret } from 'firebase/auth';
import {
  auth,
  beginSmsMfaEnrollment,
  beginTotpMfaEnrollment,
  completeSmsMfaEnrollment,
  completeTotpMfaEnrollment,
  listEnrolledMfaFactors,
  phoneAuthEnabled,
  resendCurrentUserEmailVerification,
  unenrollMfaFactor,
} from '../lib/firebase';
import {
  AcademicSessionRecord,
  CourseCatalogEntry,
  type PersistedSupportImpersonationGrant,
  PlatformAdminSummary,
  PublicDemoRequest,
  SupportTicketRecord,
  type TenantDataClassification,
  TenantSubscriptionRecord,
} from '../utils/tenantEngine';
import type {
  LaunchBlockerRecord,
  ProductionSafetyGateEvaluation,
  PublicLaunchGateSummary,
} from '../utils/launchGateRegistry';

interface GovernanceViewProps {
  institute: Institute;
  isDemo: boolean;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  receiptCount: number;
  moduleEntitlements?: import('../utils/erpEngine').InstituteModuleEntitlements;
  onUpdateInstituteSettings?: (payload: {
    segment?: Institute['segment'];
    entitlements?: Partial<import('../utils/erpEngine').InstituteModuleEntitlements>;
  }) => Promise<boolean>;
}

interface ServerHealthStatus {
  ok: boolean;
  service: string;
  environment: string;
  persistenceMode?: string;
  storageBackend?: 'postgres' | 'file' | 'memory';
  aiEnabled: boolean;
  paymentWebhooksEnabled: boolean;
}

const ALL_ROLES: PlatformOrTenantRole[] = [
  'Institution Owner',
  'Principal',
  'Branch Manager',
  'Admission Counsellor',
  'Finance Manager',
  'Accountant',
  'Teacher',
  'Institution Staff',
  'Read-only Auditor',
  'EduYield Super Administrator',
  'EduYield Operations Manager',
  'EduYield Revenue Desk Executive',
  'Quality Assurance Manager',
  'Parent',
];

const INVITABLE_ROLES: PlatformOrTenantRole[] = ALL_ROLES.filter(
  (r) => r !== 'EduYield Super Administrator',
);

export const GovernanceView: React.FC<GovernanceViewProps> = ({
  institute,
  isDemo,
  leads,
  feeAccounts,
  receiptCount,
  moduleEntitlements,
  onUpdateInstituteSettings,
}) => {
  const [selectedRole, setSelectedRole] = useState<PlatformOrTenantRole>('Institution Owner');
  const [dryRunChannel, setDryRunChannel] = useState<'WhatsApp' | 'SMS' | 'Call'>('WhatsApp');
  const [health, setHealth] = useState<ServerHealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  // B7 In-App MFA Enrollment & Email Verification state
  const [mfaFactors, setMfaFactors] = useState<readonly MultiFactorInfo[]>(() => listEnrolledMfaFactors());
  const [totpSetup, setTotpSetup] = useState<{ secret: TotpSecret; secretKey: string; otpAuthUri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [smsMfaPhone, setSmsMfaPhone] = useState('');
  const [smsMfaVerificationId, setSmsMfaVerificationId] = useState<string | null>(null);
  const [smsMfaCode, setSmsMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaFeedback, setMfaFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Authenticated Server RBAC, Branches, Consent, DSAR & Audit state
  const [serverTenants, setServerTenants] = useState<ServerTenantEntry[]>([]);
  const [activeServerTenantId, setActiveServerTenantId] = useState<string>('');
  const [members, setMembers] = useState<TenantMembership[]>([]);
  const [branches, setBranches] = useState<ServerBranchEntry[]>([]);
  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [sessionLabel, setSessionLabel] = useState('2027-28');
  const [sessionStart, setSessionStart] = useState('2027-04-01');
  const [sessionEnd, setSessionEnd] = useState('2028-03-31');
  const [consents, setConsents] = useState<ServerConsentEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<ServerAuditEntry[]>([]);
  const [importJobs, setImportJobs] = useState<
    Array<{ id: string; mode: 'leads' | 'fees'; importedCount: number; duplicateCount: number; status: 'committed' | 'rolled_back'; createdAt: string }>
  >([]);
  const [parentRequests, setParentRequests] = useState<
    Array<{ id: string; studentAccountId: string; type: string; message: string; status: string; createdAt: string }>
  >([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicketRecord[]>([]);
  const [supportGrants, setSupportGrants] = useState<PersistedSupportImpersonationGrant[]>([]);
  const [grantTicketId, setGrantTicketId] = useState('');
  const [grantAdminUid, setGrantAdminUid] = useState('');
  const [grantTtlMins, setGrantTtlMins] = useState(60);
  const [subscription, setSubscription] = useState<TenantSubscriptionRecord | null>(null);
  const [adminSummary, setAdminSummary] = useState<PlatformAdminSummary | null>(null);
  const [adminDemoRequests, setAdminDemoRequests] = useState<PublicDemoRequest[]>([]);
  const [adminBackups, setAdminBackups] = useState<Array<{ name: string; sizeBytes: number; savedAt: string }>>([]);
  const [adminNotice, setAdminNotice] = useState<string | null>(null);
  const [ticketCategory, setTicketCategory] = useState<SupportTicketRecord['category']>('technical');
  const [ticketPriority, setTicketPriority] = useState<SupportTicketRecord['priority']>('Normal');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDesc, setTicketDesc] = useState('');
  const [ticketResolutionNotes, setTicketResolutionNotes] = useState<Record<string, string>>({});
  const [courses, setCourses] = useState<CourseCatalogEntry[]>([]);
  const [courseName, setCourseName] = useState('');
  const [courseBatch, setCourseBatch] = useState('');
  const [courseFee, setCourseFee] = useState('45000');
  const [retentionDays, setRetentionDays] = useState(180);
  const [retentionPreview, setRetentionPreview] = useState<{
    eligibleLeadsCount: number;
    preservedFinancialAccounts: number;
    dryRun: boolean;
  } | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [safetyEvaluation, setSafetyEvaluation] = useState<ProductionSafetyGateEvaluation | null>(null);
  const [publicLaunchGates, setPublicLaunchGates] = useState<PublicLaunchGateSummary[]>([]);
  const [adminLaunchGates, setAdminLaunchGates] = useState<LaunchBlockerRecord[]>([]);
  const [dataClassification, setDataClassification] = useState<TenantDataClassification>('synthetic');
  const isSuperAdminRef = useRef(false);
  const [govLoading, setGovLoading] = useState(false);
  const [govError, setGovError] = useState<string | null>(null);
  const [govNotice, setGovNotice] = useState<string | null>(null);

  // Forms
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<PlatformOrTenantRole>('Admission Counsellor');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [acceptToken, setAcceptToken] = useState('');

  const [branchName, setBranchName] = useState('');
  const [branchCity, setBranchCity] = useState('');

  const [consentPhone, setConsentPhone] = useState('');
  const [consentName, setConsentName] = useState('');
  const [consentWa, setConsentWa] = useState(true);
  const [consentSms, setConsentSms] = useState(false);
  const [consentVoice, setConsentVoice] = useState(true);
  const [consentMinorVerified, setConsentMinorVerified] = useState(false);

  const [dsarPhone, setDsarPhone] = useState('');
  const [confirmDsarErasure, setConfirmDsarErasure] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/health', { signal: AbortSignal.timeout(5000) })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ServerHealthStatus;
      })
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch(() => {
        if (active) setHealthError('Backend health endpoint unreachable in current session.');
      });
    return () => {
      active = false;
    };
  }, []);

  const loadTenantDetails = useCallback(async (tenantId: string, allowPlatformAdmin?: boolean) => {
    const canFetchPlatformAdmin = allowPlatformAdmin ?? isSuperAdminRef.current;
    if (!tenantId) return;
    setGovLoading(true);
    setGovError(null);
    try {
      const [mRes, bRes, sRes, cRes, impRes, tktRes, subRes, crsRes, gRes, sgRes] = await Promise.all([
        tenantApi.listMembers(tenantId),
        tenantApi.listBranches(tenantId),
        tenantApi.listSessions(tenantId),
        tenantApi.listConsents(tenantId),
        tenantApi.listImportJobs(tenantId),
        tenantApi.listSupportTickets(tenantId),
        tenantApi.getSubscription(tenantId),
        tenantApi.listCourses(tenantId),
        tenantApi.listSupportGrants(tenantId).catch(() => ({ grants: [] as PersistedSupportImpersonationGrant[] })),
        tenantApi.getSafetyGates(tenantId).catch(() => null),
      ]);
      setMembers(mRes.members);
      setBranches(bRes.branches);
      setSessions(sRes.sessions);
      setConsents(cRes.consents);
      setImportJobs(impRes.jobs);
      setSupportTickets(tktRes.tickets);
      setSupportGrants(gRes.grants);
      setSubscription(subRes.subscription);
      setCourses(crsRes.courses);
      if (sgRes) {
        setSafetyEvaluation(sgRes.safetyGates);
        setPublicLaunchGates(sgRes.launchGates);
        setDataClassification(sgRes.dataClassification);
      }
      try {
        const [aRes, pRes] = await Promise.all([
          tenantApi.listAuditLogs(tenantId),
          tenantApi.listParentRequests(tenantId),
        ]);
        setAuditLogs(aRes.logs);
        setParentRequests(pRes.requests);
      } catch {
        setAuditLogs([]);
        setParentRequests([]);
      }
      if (!canFetchPlatformAdmin) {
        setAdminSummary(null);
        setAdminDemoRequests([]);
        setAdminBackups([]);
        setAdminLaunchGates([]);
        setAdminNotice('Platform Super Admin console requires MFA-verified Super Administrator access.');
      } else {
        try {
          const [admRes, demoRes, backupRes, lgRes] = await Promise.all([
            tenantApi.getAdminOverview(),
            tenantApi.listAdminDemoRequests(),
            tenantApi.listAdminBackups(),
            tenantApi.listAdminLaunchGates(),
          ]);
          setAdminSummary(admRes.summary);
          setAdminDemoRequests(demoRes.requests);
          setAdminBackups(backupRes.backups);
          setAdminLaunchGates(lgRes.gates);
          setAdminNotice(null);
        } catch (admErr) {
          setAdminSummary(null);
          setAdminDemoRequests([]);
          setAdminBackups([]);
          setAdminLaunchGates([]);
          setAdminNotice(admErr instanceof Error ? admErr.message : 'Platform Super Admin access requires MFA.');
        }
      }
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Unable to load server governance state.');
    } finally {
      setGovLoading(false);
    }
  }, []);

  const loadServerTenants = useCallback(async () => {
    if (isDemo) return;
    setGovLoading(true);
    setGovError(null);
    try {
      const res = await tenantApi.listTenants();
      setServerTenants(res.institutes);
      const matched =
        res.institutes.find((t) => t.institute.name === institute.name)?.institute.id ??
        res.institutes[0]?.institute.id ??
        '';
      isSuperAdminRef.current = Boolean(res.isPlatformSuperAdmin);
      setActiveServerTenantId(matched);
      if (matched) await loadTenantDetails(matched, Boolean(res.isPlatformSuperAdmin));
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Could not fetch server RBAC tenants.');
    } finally {
      setGovLoading(false);
    }
  }, [isDemo, institute.name, loadTenantDetails]);

  useEffect(() => {
    if (!isDemo) {
      void loadServerTenants();
    }
  }, [isDemo, loadServerTenants]);

  async function handleProvisionServerTenant() {
    setGovError(null);
    setGovNotice(null);
    try {
      const res = await tenantApi.createTenant({
        name: institute.name,
        city: institute.city,
        segment: institute.segment,
      });
      setGovNotice(`Registered "${res.institute.name}" on RBAC server as Institution Owner.`);
      await loadServerTenants();
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Failed to register server tenant.');
    }
  }

  async function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    setIssuedToken(null);
    try {
      const res = await tenantApi.inviteMember(activeServerTenantId, {
        email: inviteEmail,
        role: inviteRole,
      });
      setIssuedToken(res.inviteToken);
      setGovNotice(`Created invitation for ${res.invitation.email} (${res.invitation.role}).`);
      setInviteEmail('');
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Invite failed.');
    }
  }

  async function handleAcceptInvite(e: React.FormEvent) {
    e.preventDefault();
    setGovError(null);
    setGovNotice(null);
    try {
      const res = await tenantApi.acceptInvite({ token: acceptToken });
      setGovNotice(`Joined institute as ${res.membership.role}.`);
      setAcceptToken('');
      await loadServerTenants();
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Accept invite failed.');
    }
  }

  async function handleRevokeMember(userId: string) {
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    try {
      await tenantApi.revokeMember(activeServerTenantId, userId);
      setGovNotice('Staff membership revoked immediately.');
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Could not revoke membership.');
    }
  }

  async function handleAddBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    try {
      const res = await tenantApi.addBranch(activeServerTenantId, { name: branchName, city: branchCity });
      setGovNotice(`Added branch "${res.branch.name}".`);
      setBranchName('');
      setBranchCity('');
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Could not add branch.');
    }
  }

  async function handleSaveConsent(e: React.FormEvent) {
    e.preventDefault();
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    const optOutChannels: Array<'WhatsApp' | 'SMS' | 'Call'> = [];
    if (!consentWa) optOutChannels.push('WhatsApp');
    if (!consentSms) optOutChannels.push('SMS');
    if (!consentVoice) optOutChannels.push('Call');
    try {
      await tenantApi.upsertConsent(activeServerTenantId, {
        guardianPhone: consentPhone,
        guardianName: consentName,
        whatsappOptIn: consentWa,
        smsOptIn: consentSms,
        voiceOptIn: consentVoice,
        guardianVerifiedForMinor: consentMinorVerified,
        optOutChannels,
      });
      setGovNotice('Guardian consent & channel opt-out preferences saved.');
      setConsentPhone('');
      setConsentName('');
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Could not save consent record.');
    }
  }

  async function handleExportDsar(e: React.FormEvent) {
    e.preventDefault();
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    try {
      const bundle = await tenantApi.exportDsar(activeServerTenantId, dsarPhone);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${activeServerTenantId}-dsar-export.json`;
      link.click();
      URL.revokeObjectURL(url);
      setGovNotice('DSAR guardian record bundle downloaded and logged to audit trail.');
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Could not export DSAR bundle.');
    }
  }

  async function handleAnonymizeDsar() {
    if (!activeServerTenantId || !dsarPhone.trim() || !confirmDsarErasure) return;
    setGovError(null);
    setGovNotice(null);
    try {
      const res = await tenantApi.anonymizeDsar(activeServerTenantId, dsarPhone);
      setGovNotice(
        `DSAR anonymization complete: redacted ${res.anonymizedLeads} lead(s), cleared ${res.clearedConsents} consent record(s), preserved ${res.preservedFinancialAccounts} statutory financial ledger(s).`,
      );
      setConfirmDsarErasure(false);
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'DSAR anonymization failed.');
    }
  }

  async function handleRollbackImport(jobId: string) {
    if (!activeServerTenantId) return;
    setGovError(null);
    setGovNotice(null);
    try {
      await tenantApi.rollbackImportJob(activeServerTenantId, jobId);
      setGovNotice(`Import batch ${jobId} rolled back.`);
      await loadTenantDetails(activeServerTenantId);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Import rollback failed.');
    }
  }

  const rolePermissions = useMemo(() => listPermissionsForRole(selectedRole), [selectedRole]);

  const currentIstHour = indiaHour();
  const dryRunResults = useMemo(() => {
    return feeAccounts
      .filter((acc) => computeFeeDue(acc) > 0)
      .map((acc) => {
        const base = canContactParent({
          holdSensitive: acc.holdSensitive,
          localHour: currentIstHour,
          outboundCountTodayOnChannel: 0,
        });
        const reasons = [...base.reasons];
        reasons.push(`Missing live ${dryRunChannel} opt-in & BSP provider activation.`);
        return {
          id: acc.id,
          studentName: acc.studentName,
          due: computeFeeDue(acc),
          cadenceStage: acc.cadenceStage,
          holdSensitive: acc.holdSensitive,
          reasons,
        };
      });
  }, [feeAccounts, currentIstHour, dryRunChannel]);

  const impact = useMemo(() => {
    const admitted = leads.filter((l) => l.stage === 'Admitted');
    const recoveredLate = admitted.filter(
      (l) => l.responseMinutes !== null && l.responseMinutes > 5,
    ).length;
    const totalPaid = feeAccounts.reduce((sum, f) => sum + f.paidAmount, 0);
    return {
      totalPaid,
      admittedCount: admitted.length,
      admittedValue: admitted.reduce((sum, l) => sum + l.feeValue, 0),
      recoveredLate,
    };
  }, [leads, feeAccounts]);

  const [focusSection, setFocusSection] = useState('access');

  return (
    <div className="ey-view studio-governance space-y-6">
      <div className="ey-page-heading">
        <p className="text-xs text-slate-500">
          Manage workspace access, system readiness and communication safeguards · {institute.name}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
          Settings & security
        </h1>
      </div>

      <FocusSections items={[{ id: 'access', label: 'Institute & access' }, { id: 'health', label: 'System status' }, { id: 'permissions', label: 'Permissions' }, { id: 'security', label: 'Account security' }, { id: 'outreach', label: 'Outreach safety' }]} value={focusSection} onChange={setFocusSection} />
      {/* Backend Capability & Attribution Summary Row */}
      <div hidden={focusSection !== 'all' && focusSection !== 'health'} id="ey-panel-health" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Integration availability</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                See which services are available in this workspace.
              </p>
            </div>
            <Server className="w-5 h-5 text-[#0F4C3A] shrink-0" />
          </div>

          {healthError ? (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              {healthError}
            </div>
          ) : !health ? (
            <div className="text-xs text-slate-500">Checking API capability status…</div>
          ) : (
            <dl className="divide-y divide-slate-100 text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-600">API Service Status</dt>
                <dd className="font-semibold text-emerald-700 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {health.ok ? 'Healthy' : 'Degraded'} ({health.environment})
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-600">Server Tenant Persistence</dt>
                <dd className="font-medium text-slate-900">
                  {health.storageBackend === 'postgres'
                    ? 'PostgreSQL Database (Transactional CAS)'
                    : health.persistenceMode === 'configured'
                      ? 'Atomic JSON Snapshot (.data)'
                      : 'In-Memory'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-600">AI Copilot (`/api/ai/*`)</dt>
                <dd className={`font-semibold ${health.aiEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {health.aiEnabled ? 'Enabled (PII-screened)' : 'Disabled by default'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-600">Payment Webhooks (`/api/webhooks/razorpay`)</dt>
                <dd className={`font-semibold ${health.paymentWebhooksEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {health.paymentWebhooksEnabled ? 'HMAC Verifier Active' : 'Disabled (Manual Ledger Only)'}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Transparent Impact Attribution</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Associated workspace totals only; never conflates gross receivables with proven incremental lift.
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-[#0F4C3A] shrink-0" />
          </div>

          <dl className="divide-y divide-slate-100 text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Associated Fee Ledger Receipts Logged</dt>
              <dd className="font-mono-num font-semibold text-slate-900">
                {formatINR(impact.totalPaid)} ({receiptCount} session/cloud receipt{receiptCount === 1 ? '' : 's'})
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Gateway-Verified Settlement</dt>
              <dd className="font-mono-num font-semibold text-amber-700">₹0 (Gateway disconnected)</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Admitted Enquiries (Current View)</dt>
              <dd className="font-mono-num font-semibold text-slate-900">
                {impact.admittedCount} ({formatINR(impact.admittedValue, true)})
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Admitted after &gt;5m SLA Delay</dt>
              <dd className="font-mono-num font-medium text-slate-800">{impact.recoveredLate} lead(s)</dd>
            </div>
          </dl>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Methodological boundary: verified incremental attribution requires a pre-pilot baseline period and institution-signed attribution rules.
          </p>
        </section>
      </div>

      {/* Live Multi-Tenant RBAC, Staff Invites, Branches, Consent & DSAR Console (Authenticated Mode) */}
      <section hidden={focusSection !== 'all' && focusSection !== 'access'} id="ey-panel-access" className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0F4C3A]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Server Tenant RBAC, Branches, Consent & DSAR Console
              </h2>
              <p className="text-xs text-slate-500">
                {isDemo
                  ? 'Demo Mode — Sign in with a verified Firebase account to manage persistent server-side memberships, invites, consent records, and DSAR exports.'
                  : 'Authenticated Express API controls (`/api/tenants/*`). All changes are persisted and audit-logged.'}
              </p>
            </div>
          </div>

          {!isDemo && (
            <div className="flex items-center gap-2">
              {serverTenants.length > 0 && (
                <select
                  aria-label="Select RBAC server tenant"
                  value={activeServerTenantId}
                  onChange={(e) => {
                    setActiveServerTenantId(e.target.value);
                    void loadTenantDetails(e.target.value);
                  }}
                  className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  {serverTenants.map((t) => (
                    <option key={t.institute.id} value={t.institute.id}>
                      {t.institute.name} ({t.membership.role})
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={govLoading}
                onClick={() => void handleProvisionServerTenant()}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] whitespace-nowrap"
              >
                Register Current Institute on RBAC API
              </button>
            </div>
          )}
        </div>

        {govError && (
          <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
            {govError}
          </div>
        )}
        {govNotice && (
          <div role="status" className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
            {govNotice}
          </div>
        )}

        {!isDemo && activeServerTenantId && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
            {/* Staff Memberships & Invites */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <UserPlus className="w-4 h-4 text-[#0F4C3A]" />
                Staff Invitations & Active Members ({members.length})
              </div>

              <form onSubmit={handleInviteSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="staff@school.edu.in"
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as PlatformOrTenantRole)}
                  className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  {INVITABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg"
                >
                  Create Invite
                </button>
              </form>

              {issuedToken && (
                <div className="text-xs bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-900">One-Time Invite Link / Token (Share securely):</span>
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/workspace?invite=${encodeURIComponent(issuedToken)}`;
                        if (navigator.clipboard?.writeText) {
                          void navigator.clipboard.writeText(url).catch(() => undefined);
                        }
                        setCopiedInviteLink(true);
                        window.setTimeout(() => setCopiedInviteLink(false), 3000);
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-amber-300 text-amber-900 rounded hover:bg-amber-100"
                    >
                      {copiedInviteLink ? 'Invite Link Copied' : 'Copy Invite Link'}
                    </button>
                  </div>
                  <code className="block break-all font-mono-num text-[11px] text-slate-900">
                    {`${typeof window !== 'undefined' ? window.location.origin : ''}/workspace?invite=${issuedToken}`}
                  </code>
                </div>
              )}

              <form onSubmit={handleAcceptInvite} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={acceptToken}
                  onChange={(e) => setAcceptToken(e.target.value)}
                  placeholder="Paste invite token to accept..."
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Accept Token
                </button>
              </form>

              <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
                {members.map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {m.email} · <span className="text-[#1f5944]">{m.role}</span>
                      </div>
                      <div className="text-slate-500">Status: {m.status}</div>
                    </div>
                    {m.status === 'active' && m.role !== 'Institution Owner' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Change role for ${m.email}`}
                          value={m.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as PlatformOrTenantRole;
                            void tenantApi
                              .updateMemberRole(activeServerTenantId, m.userId, { role: nextRole })
                              .then(() => {
                                setGovNotice(`Updated ${m.email} role to ${nextRole}.`);
                                return loadTenantDetails(activeServerTenantId);
                              })
                              .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to update role.'));
                          }}
                          className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded"
                        >
                          {INVITABLE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleRevokeMember(m.userId)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-700 border border-red-200 rounded hover:bg-red-50"
                        >
                          <UserX className="w-3 h-3" />
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Branches & DSAR Export */}
            <div className="space-y-4">
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Building2 className="w-4 h-4 text-[#0F4C3A]" />
                  Branches ({branches.length})
                </div>
                <form onSubmit={handleAddBranch} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="Branch name (e.g. Kothrud)"
                    className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    value={branchCity}
                    onChange={(e) => setBranchCity(e.target.value)}
                    placeholder="City"
                    className="w-28 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                  <button type="submit" className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg">
                    Add Branch
                  </button>
                </form>
                <div className="flex flex-wrap gap-2 text-xs">
                  {branches.map((b) => (
                    <span key={b.id} className="px-2.5 py-1 bg-slate-100 rounded-md text-slate-800">
                      {b.name} ({b.city})
                    </span>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Academic Sessions ({sessions.length})</div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void tenantApi
                        .addSession(activeServerTenantId, {
                          label: sessionLabel,
                          startDate: sessionStart,
                          endDate: sessionEnd,
                          setActive: true,
                        })
                        .then(() => loadTenantDetails(activeServerTenantId))
                        .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to add academic session.'));
                    }}
                    className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs"
                  >
                    <input
                      type="text"
                      required
                      value={sessionLabel}
                      onChange={(e) => setSessionLabel(e.target.value)}
                      placeholder="2027-28"
                      className="px-2 py-1.5 border border-slate-200 rounded-lg"
                    />
                    <input
                      type="date"
                      required
                      value={sessionStart}
                      onChange={(e) => setSessionStart(e.target.value)}
                      className="px-2 py-1.5 border border-slate-200 rounded-lg"
                    />
                    <input
                      type="date"
                      required
                      value={sessionEnd}
                      onChange={(e) => setSessionEnd(e.target.value)}
                      className="px-2 py-1.5 border border-slate-200 rounded-lg"
                    />
                    <button type="submit" className="px-3 py-1.5 font-medium text-white bg-[#0F4C3A] rounded-lg">
                      Add Session
                    </button>
                  </form>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {sessions.map((s) => (
                      <div
                        key={s.id}
                        className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border ${
                          s.active
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span>
                          {s.label} ({s.startDate} → {s.endDate}){s.active ? ' · Active' : ''}
                        </span>
                        {!s.active && (
                          <button
                            type="button"
                            onClick={() =>
                              void tenantApi
                                .activateSession(activeServerTenantId, s.id)
                                .then(() => loadTenantDetails(activeServerTenantId))
                                .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to activate session.'))
                            }
                            className="px-2 py-0.5 text-[10px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                          >
                            Set Active
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileDown className="w-4 h-4 text-[#0F4C3A]" />
                  Guardian Consent & DSAR Export (DPDP)
                </div>
                <form onSubmit={handleSaveConsent} className="space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="tel"
                      required
                      value={consentPhone}
                      onChange={(e) => setConsentPhone(e.target.value)}
                      placeholder="10-digit guardian phone"
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg"
                    />
                    <input
                      type="text"
                      required
                      value={consentName}
                      onChange={(e) => setConsentName(e.target.value)}
                      placeholder="Guardian name"
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="flex flex-wrap gap-3 text-slate-700">
                    <label className="inline-flex items-center gap-1">
                      <input type="checkbox" checked={consentWa} onChange={(e) => setConsentWa(e.target.checked)} />
                      WhatsApp Opt-In
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <input type="checkbox" checked={consentSms} onChange={(e) => setConsentSms(e.target.checked)} />
                      SMS Opt-In
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <input type="checkbox" checked={consentVoice} onChange={(e) => setConsentVoice(e.target.checked)} />
                      Voice Opt-In
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={consentMinorVerified}
                        onChange={(e) => setConsentMinorVerified(e.target.checked)}
                      />
                      Minor Parental Consent Verified
                    </label>
                  </div>
                  <button type="submit" className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg">
                    Save Consent ({consents.length} logged)
                  </button>
                </form>

                <form onSubmit={handleExportDsar} className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <input
                      type="tel"
                      required
                      value={dsarPhone}
                      onChange={(e) => setDsarPhone(e.target.value)}
                      placeholder="Guardian phone for DSAR export / erasure..."
                      className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      Download DSAR JSON
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={confirmDsarErasure}
                        onChange={(e) => setConfirmDsarErasure(e.target.checked)}
                      />
                      <span>Confirm DSAR erasure request (Owner-only; preserves financial receipts)</span>
                    </label>
                    <button
                      type="button"
                      disabled={!confirmDsarErasure || !dsarPhone.trim()}
                      onClick={() => void handleAnonymizeDsar()}
                      className="px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50 disabled:opacity-40"
                    >
                      Anonymize Leads &amp; Consent
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void tenantApi
                          .exportInstitutionArchive(activeServerTenantId)
                          .then((archive) => {
                            const blob = new Blob([JSON.stringify(archive, null, 2)], {
                              type: 'application/json;charset=utf-8;',
                            });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `${activeServerTenantId}-full-archive.json`;
                            a.click();
                            URL.revokeObjectURL(url);
                            setGovNotice('Full portable institution JSON archive downloaded.');
                          })
                          .catch((err) =>
                            setGovError(err instanceof Error ? err.message : 'Unable to export institution archive.'),
                          )
                      }
                      className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded hover:bg-slate-50"
                    >
                      Export Full Archive JSON
                    </button>
                  </div>
                </form>

                {importJobs.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
                    <div className="font-semibold text-slate-700">Server CSV Import Batches</div>
                    {importJobs.slice(0, 5).map((j) => (
                      <div key={j.id} className="flex items-center justify-between gap-2">
                        <span>
                          {j.mode.toUpperCase()} · {j.importedCount} rows ({j.status})
                        </span>
                        {j.status === 'committed' && (
                          <button
                            type="button"
                            onClick={() => void handleRollbackImport(j.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] border border-slate-200 rounded hover:bg-slate-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Rollback
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {parentRequests.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
                    <div className="font-semibold text-slate-700">Open Guardian Requests ({parentRequests.length})</div>
                    {parentRequests.slice(0, 5).map((r) => (
                      <div key={r.id} className="text-slate-600">
                        <strong>{r.type}</strong>: {r.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {!isDemo && activeServerTenantId && (
          <div className="border-t border-slate-100 pt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Institution Support Tickets */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-700">Customer Success &amp; Support Tickets</div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!activeServerTenantId || !ticketSubject.trim() || !ticketDesc.trim()) return;
                  setGovError(null);
                  try {
                    await tenantApi.createSupportTicket(activeServerTenantId, {
                      category: ticketCategory,
                      priority: ticketPriority,
                      subject: ticketSubject.trim(),
                      description: ticketDesc.trim(),
                    });
                    setTicketSubject('');
                    setTicketDesc('');
                    setGovNotice('Support ticket opened.');
                    await loadTenantDetails(activeServerTenantId);
                  } catch (err) {
                    setGovError(err instanceof Error ? err.message : 'Unable to create support ticket.');
                  }
                }}
                className="space-y-2 text-xs border border-slate-200 rounded-lg p-3 bg-[#F8F9FB]"
              >
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value as SupportTicketRecord['category'])}
                    className="border border-slate-200 rounded p-1.5 bg-white"
                  >
                    <option value="technical">Technical</option>
                    <option value="onboarding">Onboarding</option>
                    <option value="reconciliation">Reconciliation</option>
                    <option value="billing">Billing</option>
                    <option value="compliance">Compliance</option>
                  </select>
                  <select
                    value={ticketPriority}
                    onChange={(e) => setTicketPriority(e.target.value as SupportTicketRecord['priority'])}
                    className="border border-slate-200 rounded p-1.5 bg-white"
                  >
                    <option value="Normal">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="Ticket subject..."
                  className="w-full border border-slate-200 rounded p-1.5 bg-white"
                />
                <textarea
                  rows={2}
                  required
                  maxLength={600}
                  value={ticketDesc}
                  onChange={(e) => setTicketDesc(e.target.value)}
                  placeholder="Describe onboarding, ledger, or support issue..."
                  className="w-full border border-slate-200 rounded p-1.5 bg-white"
                />
                <button type="submit" className="px-3 py-1.5 bg-[#0F4C3A] text-white rounded font-medium">
                  Open Ticket
                </button>
              </form>
              {supportTickets.length > 0 && (
                <div className="space-y-1.5 text-xs">
                  {supportTickets.slice(0, 5).map((tkt) => (
                    <div key={tkt.id} className="border border-slate-200 rounded p-2.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <strong className="text-slate-900">{tkt.subject}</strong>
                          <div className="text-slate-500">
                            {tkt.category} · {tkt.priority} · <span className="font-mono">{tkt.status}</span>
                          </div>
                          {tkt.resolutionNote && (
                            <div className="text-[11px] text-emerald-800 mt-0.5">Note: {tkt.resolutionNote}</div>
                          )}
                        </div>
                      </div>
                      {tkt.status !== 'resolved' && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={240}
                            value={ticketResolutionNotes[tkt.id] ?? ''}
                            onChange={(e) =>
                              setTicketResolutionNotes((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                            }
                            aria-label={`Resolution note for ${tkt.subject}`}
                            placeholder="Status or resolution note..."
                            className="flex-1 min-w-[140px] border border-slate-200 rounded px-2 py-1 text-[11px] bg-white"
                          />
                          {tkt.status === 'open' && (
                            <button
                              type="button"
                              onClick={() =>
                                void tenantApi
                                  .updateSupportTicket(activeServerTenantId, tkt.id, {
                                    status: 'in_review',
                                    resolutionNote:
                                      ticketResolutionNotes[tkt.id]?.trim() || 'Picked up for review in Governance Console.',
                                  })
                                  .then(() => loadTenantDetails(activeServerTenantId))
                                  .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to update ticket.'))
                              }
                              className="px-2 py-1 text-[11px] border border-amber-200 text-amber-800 rounded hover:bg-amber-50 shrink-0"
                            >
                              In Review
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void tenantApi
                                .updateSupportTicket(activeServerTenantId, tkt.id, {
                                  status: 'resolved',
                                  resolutionNote:
                                    ticketResolutionNotes[tkt.id]?.trim() || 'Resolved in Governance Console.',
                                })
                                .then(() => {
                                  setTicketResolutionNotes((prev) => {
                                    const next = { ...prev };
                                    delete next[tkt.id];
                                    return next;
                                  });
                                  return loadTenantDetails(activeServerTenantId);
                                })
                                .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to resolve ticket.'))
                            }
                            className="px-2 py-1 text-[11px] border border-slate-200 rounded hover:bg-slate-50 shrink-0"
                          >
                            Resolve
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* EduYield Commercial Plan & Separation Notice */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-700">EduYield Service Plan (Separated from Student Fees)</div>
              {subscription && (
                <div className="border border-slate-200 rounded-lg p-3.5 text-xs space-y-2 bg-[#F8F9FB]">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Plan Tier</span>
                    <strong className="font-mono-num text-slate-900">{subscription.planCode}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Billing Cycle</span>
                    <strong className="text-slate-900">{subscription.billingCycle}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Service Retainer (INR)</span>
                    <strong className="font-mono-num text-slate-900">{formatINR(subscription.retainerInr)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Status</span>
                    <span className="uppercase font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                      {subscription.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(['PILOT_STARTER', 'GROWTH_DESK', 'ENTERPRISE_MULTI'] as const).map((plan) => (
                      <button
                        key={plan}
                        type="button"
                        onClick={() =>
                          void tenantApi
                            .updateSubscription(activeServerTenantId, {
                              planCode: plan,
                              billingCycle: subscription.billingCycle,
                              retainerInr: plan === 'PILOT_STARTER' ? 20000 : plan === 'GROWTH_DESK' ? 35000 : 60000,
                              status: subscription.status,
                            })
                            .then((res) => setSubscription(res.subscription))
                            .catch((err) =>
                              setGovError(err instanceof Error ? err.message : 'Unable to update subscription.'),
                            )
                        }
                        className={`px-2 py-1 text-[11px] rounded border ${
                          subscription.planCode === plan
                            ? 'bg-[#0F4C3A] text-white border-[#0F4C3A]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {plan}
                      </button>
                    ))}
                  </div>
                  <p className="text-slate-500 pt-1 leading-relaxed">{subscription.note}</p>
                </div>
              )}

              {/* Epic 08: Customer-Approved Time-Limited Support Access Grants */}
              <div className="border border-slate-200 rounded-lg p-3 text-xs space-y-2.5 bg-white">
                <div className="font-semibold text-slate-800">
                  Customer-Approved Support Diagnostic Grants (Time-Limited)
                </div>
                <p className="text-slate-500 leading-relaxed">
                  Platform operators cannot access tenant diagnostics unless an Institution Owner issues a ticket-linked,
                  auto-expiring read-only grant. Revoke at any time.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    aria-label="Select support ticket for diagnostic access"
                    value={grantTicketId}
                    onChange={(e) => setGrantTicketId(e.target.value)}
                    className="border border-slate-200 rounded px-2 py-1.5 bg-white"
                  >
                    <option value="">Select open ticket...</option>
                    {supportTickets
                      .filter((t) => t.status !== 'resolved')
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.subject.slice(0, 32)}
                        </option>
                      ))}
                  </select>
                  <input
                    type="text"
                    value={grantAdminUid}
                    onChange={(e) => setGrantAdminUid(e.target.value)}
                    placeholder="Super Admin UID"
                    aria-label="Target EduYield Super Admin UID"
                    className="border border-slate-200 rounded px-2 py-1.5 bg-white"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={15}
                      max={240}
                      value={grantTtlMins}
                      onChange={(e) => setGrantTtlMins(Number(e.target.value || 60))}
                      aria-label="Grant duration in minutes"
                      className="w-20 border border-slate-200 rounded px-2 py-1.5 bg-white"
                    />
                    <button
                      type="button"
                      disabled={!grantTicketId || !grantAdminUid.trim()}
                      onClick={() =>
                        void tenantApi
                          .createSupportGrant(activeServerTenantId, {
                            supportTicketId: grantTicketId,
                            grantedToSuperAdminUid: grantAdminUid.trim(),
                            ttlMinutes: grantTtlMins,
                          })
                          .then(() => {
                            setGrantAdminUid('');
                            setGovNotice('Issued time-limited read-only diagnostic support grant.');
                            return loadTenantDetails(activeServerTenantId);
                          })
                          .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to grant support access.'))
                      }
                      className="flex-1 px-2.5 py-1.5 bg-[#0F4C3A] text-white rounded font-medium disabled:opacity-40"
                    >
                      Approve
                    </button>
                  </div>
                </div>
                {supportGrants.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {supportGrants.slice(0, 4).map((g) => (
                      <div key={g.grantId} className="flex items-center justify-between gap-2 border border-slate-100 rounded px-2 py-1.5 bg-slate-50">
                        <div>
                          <span className="font-mono text-[11px] text-slate-900">{g.grantedToSuperAdminUid}</span>{' '}
                          <span className="text-slate-500">
                            · {g.revokedAtIso ? 'Revoked' : `Expires ${new Date(g.expiresAtIso).toLocaleString()}`}
                          </span>
                        </div>
                        {!g.revokedAtIso && (
                          <button
                            type="button"
                            onClick={() =>
                              void tenantApi
                                .revokeSupportGrant(activeServerTenantId, g.grantId)
                                .then(() => loadTenantDetails(activeServerTenantId))
                                .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to revoke grant.'))
                            }
                            className="px-2 py-0.5 text-[11px] border border-red-200 text-red-700 rounded hover:bg-red-50"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {!isDemo && (
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="text-xs font-semibold text-slate-700">EduYield Platform Super Administrator View (MFA Gated)</div>
            {adminSummary ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="p-2.5 bg-[#F8F9FB] border border-slate-200 rounded">
                    Institutes: <strong className="font-mono-num">{adminSummary.totalInstitutes}</strong>
                  </div>
                  <div className="p-2.5 bg-[#F8F9FB] border border-slate-200 rounded">
                    Members: <strong className="font-mono-num">{adminSummary.activeMemberships}</strong>
                  </div>
                  <div className="p-2.5 bg-[#F8F9FB] border border-slate-200 rounded">
                    Leads: <strong className="font-mono-num">{adminSummary.totalLeads}</strong>
                  </div>
                  <div className="p-2.5 bg-[#F8F9FB] border border-slate-200 rounded">
                    Open Tickets: <strong className="font-mono-num">{adminSummary.openSupportTickets}</strong>
                  </div>
                  <div className="p-2.5 bg-[#F8F9FB] border border-slate-200 rounded">
                    Demo Enquiries: <strong className="font-mono-num">{adminSummary.demoRequestsCount}</strong>
                  </div>
                </div>
                {adminSummary.institutes.length > 0 && (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {adminSummary.institutes.map((inst) => (
                      <div key={inst.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>{inst.name}</strong> ({inst.city}, {inst.segment}) · Status:{' '}
                          <span className="font-mono">{inst.accountStatus}</span> · Plan: {inst.subscriptionStatus}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void tenantApi
                                .updateInstituteStatus(inst.id, {
                                  status: inst.accountStatus === 'active' ? 'suspended' : 'active',
                                  reason:
                                    inst.accountStatus === 'active'
                                      ? 'Paused via Super Admin Governance console'
                                      : 'Reactivated via Super Admin Governance console',
                                })
                                .then(() => loadTenantDetails(activeServerTenantId))
                                .catch((err) => setGovError(err instanceof Error ? err.message : 'Status update failed.'))
                            }
                            className="px-2 py-1 text-[11px] border border-slate-200 rounded bg-white hover:bg-slate-50"
                          >
                            {inst.accountStatus === 'active' ? 'Suspend' : 'Reactivate'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {adminDemoRequests.length > 0 && (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {adminDemoRequests.slice(0, 5).map((req) => (
                      <div key={req.id} className="p-2.5 flex justify-between gap-2">
                        <span>
                          <strong>{req.institutionName}</strong> ({req.city}, {req.segment}) · {req.contactName}
                        </span>
                        <span className="font-mono text-slate-500">{req.contactChannel}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-slate-600">
                    Point-in-time verified backups: <strong className="font-mono-num">{adminBackups.length}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void tenantApi
                        .createAdminBackup('console')
                        .then((bRes) => {
                          setGovNotice(
                            `Created verified backup ${bRes.backup.name} (SHA-256 ${bRes.backup.sha256.slice(0, 12)}...).`,
                          );
                          return loadTenantDetails(activeServerTenantId);
                        })
                        .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to create backup.'))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50"
                  >
                    Create Verified SHA-256 Backup
                  </button>
                </div>
                {adminBackups.length > 0 && (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {adminBackups.slice(0, 3).map((b) => (
                      <div key={b.name} className="p-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span>{b.name}</span>
                        <span className="text-slate-500">{b.sizeBytes} bytes</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {adminNotice || 'Locked: requires MFA-verified EduYield Super Administrator UID allowlist.'}
              </p>
            )}
          </div>
        )}

        {!isDemo && activeServerTenantId && (
          <div className="border-t border-slate-100 pt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-2.5 text-xs">
              <div className="font-semibold text-slate-700">Courses &amp; Fee Structure Catalog ({courses.length})</div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!courseName.trim()) return;
                  void tenantApi
                    .addCourse(activeServerTenantId, {
                      name: courseName.trim(),
                      batchCode: courseBatch.trim() || '2026-27',
                      annualFeeInr: Number(courseFee || 0),
                    })
                    .then(() => {
                      setCourseName('');
                      setCourseBatch('');
                      return loadTenantDetails(activeServerTenantId);
                    })
                    .catch((err) => setGovError(err instanceof Error ? err.message : 'Unable to add course.'));
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  required
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  placeholder="Course / Class name"
                  className="flex-1 min-w-[140px] border border-slate-200 rounded p-1.5"
                />
                <input
                  type="text"
                  value={courseBatch}
                  onChange={(e) => setCourseBatch(e.target.value)}
                  placeholder="Batch code"
                  className="w-24 border border-slate-200 rounded p-1.5"
                />
                <input
                  type="number"
                  min={0}
                  value={courseFee}
                  onChange={(e) => setCourseFee(e.target.value)}
                  placeholder="Fee ₹"
                  className="w-24 border border-slate-200 rounded p-1.5 font-mono-num"
                />
                <button type="submit" className="px-3 py-1.5 bg-[#0F4C3A] text-white rounded font-medium">
                  Add Course
                </button>
              </form>
              {courses.length > 0 && (
                <div className="space-y-1">
                  {courses.map((c) => (
                    <div key={c.id} className="flex justify-between p-2 border border-slate-200 rounded bg-[#F8F9FB]">
                      <span>
                        <strong>{c.name}</strong> ({c.batchCode})
                      </span>
                      <span className="font-mono-num">{formatINR(c.annualFeeInr)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="font-semibold text-slate-700">DPDP Non-Enrolled Lead Retention Sweep</div>
              <p className="text-slate-500">
                Scans expired Lost/Nurture leads older than the threshold; statutory fee ledgers and payment receipts are preserved untouched.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={30}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  aria-label="Retention days"
                  className="w-24 border border-slate-200 rounded p-1.5 font-mono-num"
                />
                <span className="text-slate-600">days</span>
                <button
                  type="button"
                  onClick={() =>
                    void tenantApi
                      .runRetentionSweep(activeServerTenantId, { olderThanDays: retentionDays, dryRun: true })
                      .then((res) => setRetentionPreview(res))
                      .catch((err) => setGovError(err instanceof Error ? err.message : 'Retention check failed.'))
                  }
                  className="px-3 py-1.5 border border-slate-200 rounded hover:bg-slate-50"
                >
                  Dry-Run Sweep
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void tenantApi
                      .runRetentionSweep(activeServerTenantId, { olderThanDays: retentionDays, dryRun: false })
                      .then((res) => {
                        setRetentionPreview(res);
                        setGovNotice(`Anonymized ${res.eligibleLeadsCount} expired lead(s).`);
                      })
                      .catch((err) => setGovError(err instanceof Error ? err.message : 'Retention sweep failed.'))
                  }
                  className="px-3 py-1.5 text-red-700 border border-red-200 rounded hover:bg-red-50"
                >
                  Execute Anonymization
                </button>
              </div>
              {retentionPreview && (
                <div className="p-2.5 rounded bg-[#F8F9FB] border border-slate-200">
                  Mode: <strong>{retentionPreview.dryRun ? 'Dry-Run Preview' : 'Executed'}</strong> · Eligible expired leads:{' '}
                  <strong>{retentionPreview.eligibleLeadsCount}</strong> · Financial ledgers preserved:{' '}
                  <strong>{retentionPreview.preservedFinancialAccounts}</strong>
                </div>
              )}
            </div>
          </div>
        )}

        {!isDemo && auditLogs.length > 0 && (
          <div className="border-t border-slate-100 pt-4 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <ClipboardList className="w-3.5 h-3.5" />
                Recent Server Audit Events ({auditLogs.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter action, role, summary..."
                  aria-label="Filter server audit logs"
                  className="px-2.5 py-1 text-xs border border-slate-200 rounded-md w-full sm:w-56"
                />
                <button
                  type="button"
                  onClick={() => {
                    const q = auditSearch.trim().toLowerCase();
                    const visible = auditLogs.filter(
                      (l) =>
                        !q ||
                        l.action.toLowerCase().includes(q) ||
                        l.actorRole.toLowerCase().includes(q) ||
                        l.summary.toLowerCase().includes(q),
                    );
                    const csv = [
                      ['id', 'created_at', 'actor_role', 'action', 'target_type', 'target_id', 'summary'],
                      ...visible.map((l) => [l.id, l.createdAt, l.actorRole, l.action, l.targetType, l.targetId, l.summary]),
                    ]
                      .map((row) => row.map(escapeCsvCell).join(','))
                      .join('\r\n');
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `${activeServerTenantId}-audit-logs.csv`;
                    link.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  Export Audit CSV
                </button>
              </div>
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
              {auditLogs
                .filter((log) => {
                  const q = auditSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    log.action.toLowerCase().includes(q) ||
                    log.actorRole.toLowerCase().includes(q) ||
                    log.summary.toLowerCase().includes(q)
                  );
                })
                .slice(0, 15)
                .map((log) => (
                <div key={log.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span>
                    <strong className="text-slate-900">{log.action}</strong> ({log.actorRole}) — {log.summary}
                  </span>
                  <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                    {new Date(log.createdAt).toLocaleTimeString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        {!isDemo && activeServerTenantId && safetyEvaluation && (
          <div className="border-t border-slate-100 pt-4 space-y-3" data-testid="safety-gates-panel">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Production Safety Gates &amp; External Blocker Status (Fail-Closed)
                </div>
                <p className="text-xs text-slate-500">
                  Sensitive external actions stay locked until LB-01..LB-07 pass external verification. Data mode:{' '}
                  <strong className="uppercase">{dataClassification}</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void tenantApi
                    .updateDataClassification(
                      activeServerTenantId,
                      dataClassification === 'synthetic' ? 'live_customer' : 'synthetic',
                    )
                    .then((res) => {
                      setDataClassification(res.dataClassification);
                      setSafetyEvaluation(res.safetyGates);
                      setGovNotice(`Workspace data mode set to ${res.dataClassification}.`);
                    })
                    .catch((err) => setGovError(err instanceof Error ? err.message : 'Blocked by fail-closed gate.'))
                }
                className="px-2.5 py-1.5 text-[11px] font-medium border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap self-start sm:self-center"
              >
                {dataClassification === 'synthetic'
                  ? 'Verify Live Customer Onboarding Gate'
                  : 'Switch Back to Synthetic Mode'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              {[
                {
                  label: 'Real Student Onboarding',
                  allowed: safetyEvaluation.realStudentDataOnboardingAllowed,
                  gate: 'LB-01 + LB-02',
                },
                {
                  label: 'Live Payment Settlement',
                  allowed: safetyEvaluation.livePaymentsAllowed,
                  gate: 'LB-03 + KYC',
                },
                {
                  label: 'Live WhatsApp / SMS / Email',
                  allowed: safetyEvaluation.liveMessagingAllowed,
                  gate: 'LB-05 BSP/DLT',
                },
                {
                  label: 'Official GST Tax Invoices',
                  allowed: safetyEvaluation.officialGstInvoicingAllowed,
                  gate: 'LB-04 CA Sign-off',
                },
              ].map((cap) => (
                <div key={cap.label} className="p-2.5 rounded-lg border border-slate-200 bg-[#F8F9FB]">
                  <div className="font-semibold text-slate-800">{cap.label}</div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        cap.allowed
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {cap.allowed ? 'Approved' : 'Blocked (Fail-Closed)'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{cap.gate}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
              {(adminLaunchGates.length > 0 ? adminLaunchGates : publicLaunchGates).map((g) => (
                <div key={g.blockerId} className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <div>
                    <strong className="font-mono text-slate-900">{g.blockerId}</strong> ·{' '}
                    <span className="text-slate-700">{g.category}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-slate-100 text-slate-700 self-start sm:self-center">
                    {'effectiveStatus' in g ? g.effectiveStatus : g.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Role-Based Access Control Matrix Explorer */}
      <section hidden={focusSection !== 'all' && focusSection !== 'permissions'} id="ey-panel-permissions" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#0F4C3A]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Role permissions</h2>
              <p className="text-xs text-slate-500">
                Inspect server-enforced permissions per role across tenants, branches, ledgers, holds, and DSAR exports.
              </p>
            </div>
          </div>
          <select
            aria-label="Inspect role permissions"
            value={selectedRole}
            onChange={(e) => setSelectedRole(e.target.value as PlatformOrTenantRole)}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
          >
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2">
          {rolePermissions.map((perm) => (
            <span
              key={perm}
              className="px-2.5 py-1 text-xs font-mono-num bg-[#eef5ee] text-[#1f5944] border border-[#d6e7d8] rounded-md"
            >
              {String(perm).replace(/[.:_]/g, ' ').replace(/^./, c => c.toUpperCase())}
            </span>
          ))}
        </div>
      </section>

      {/* Account Security & In-App MFA Enrollment (B7) */}
      <section hidden={focusSection !== 'all' && focusSection !== 'security'} id="ey-panel-security" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0F4C3A]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Account Authentication &amp; In-App MFA Enrollment (TOTP / SMS)
              </h2>
              <p className="text-xs text-slate-500">
                Mandatory admin MFA enforcement remains non-blocking in tenant workflows until staging enrollment verification passes end to end.
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 text-xs rounded-full bg-slate-100 text-slate-700 font-medium">
            {mfaFactors.length > 0 ? `${mfaFactors.length} MFA Factor(s) Enrolled` : 'No MFA Enrolled'}
          </span>
        </div>

        <div id="gov-mfa-recaptcha" className="hidden" />

        {mfaFeedback && (
          <div
            role={mfaFeedback.ok ? 'status' : 'alert'}
            className={`p-3 rounded-lg border text-xs ${
              mfaFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {mfaFeedback.text}
          </div>
        )}

        {isDemo || !auth.currentUser ? (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            Sign in with Staff Email/Password or Google to enroll TOTP authenticator MFA or manage account second factors.
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <div className="font-semibold text-slate-900">{auth.currentUser.email || auth.currentUser.phoneNumber || auth.currentUser.uid}</div>
                <div className="text-slate-500">
                  Email Verified: {auth.currentUser.emailVerified ? 'Yes' : 'Pending verification'} · Phone OTP Flag:{' '}
                  {phoneAuthEnabled ? 'Enabled' : 'Disabled (ENABLE_PHONE_AUTH=false)'}
                </div>
              </div>
              {!auth.currentUser.emailVerified && auth.currentUser.email && (
                <button
                  type="button"
                  disabled={mfaBusy}
                  onClick={() =>
                    void (async () => {
                      setMfaBusy(true);
                      try {
                        await resendCurrentUserEmailVerification();
                        setMfaFeedback({ ok: true, text: 'Verification link sent to your institutional email.' });
                      } catch (err) {
                        setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to resend verification.' });
                      } finally {
                        setMfaBusy(false);
                      }
                    })()
                  }
                  className="px-3 py-1.5 border border-slate-300 bg-white rounded-lg font-medium hover:bg-slate-50"
                >
                  Resend Verification Email
                </button>
              )}
            </div>

            {mfaFactors.length > 0 && (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {mfaFactors.map((factor) => (
                  <div key={factor.uid} className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">{factor.displayName || 'Second Factor'}</span>{' '}
                      <span className="font-mono text-slate-500">({factor.factorId})</span>
                    </div>
                    <button
                      type="button"
                      disabled={mfaBusy}
                      onClick={() =>
                        void (async () => {
                          setMfaBusy(true);
                          try {
                            await unenrollMfaFactor(factor.uid);
                            setMfaFactors(listEnrolledMfaFactors());
                            setMfaFeedback({ ok: true, text: `Removed MFA factor ${factor.displayName || factor.uid}.` });
                          } catch (err) {
                            setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to unenroll factor (recent sign-in required).' });
                          } finally {
                            setMfaBusy(false);
                          }
                        })()
                      }
                      className="px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50"
                    >
                      Unenroll
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="font-semibold text-slate-900">1. Enroll Authenticator App (TOTP MFA)</div>
                {!totpSetup ? (
                  <button
                    type="button"
                    disabled={mfaBusy}
                    onClick={() =>
                      void (async () => {
                        setMfaBusy(true);
                        setMfaFeedback(null);
                        try {
                          const setup = await beginTotpMfaEnrollment();
                          setTotpSetup(setup);
                        } catch (err) {
                          setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to start TOTP setup (reauthenticate if prompted).' });
                        } finally {
                          setMfaBusy(false);
                        }
                      })()
                    }
                    className="px-3.5 py-2 font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
                  >
                    Generate TOTP Secret
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void (async () => {
                        setMfaBusy(true);
                        try {
                          await completeTotpMfaEnrollment(totpSetup.secret, totpCode);
                          setTotpSetup(null);
                          setTotpCode('');
                          setMfaFactors(listEnrolledMfaFactors());
                          setMfaFeedback({ ok: true, text: 'Authenticator TOTP MFA enrolled cleanly.' });
                        } catch (err) {
                          setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Invalid TOTP verification code.' });
                        } finally {
                          setMfaBusy(false);
                        }
                      })();
                    }}
                    className="space-y-2.5"
                  >
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] break-all">
                      <div><strong>Secret Key:</strong> {totpSetup.secretKey}</div>
                      <div className="mt-1 text-slate-500">{totpSetup.otpAuthUri}</div>
                    </div>
                    <div className="flex gap-2">
                      <input
                        required
                        minLength={6}
                        maxLength={6}
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder="Enter 6-digit app code"
                        className="flex-1 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono-num"
                      />
                      <button
                        type="submit"
                        disabled={mfaBusy}
                        className="px-3 py-1.5 font-medium text-white bg-[#0F4C3A] rounded-lg"
                      >
                        Confirm TOTP
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="font-semibold text-slate-900">2. Enroll SMS Second Factor (Gated)</div>
                {!phoneAuthEnabled ? (
                  <p className="text-slate-600">
                    SMS MFA enrollment stays gated behind <code className="font-mono">ENABLE_PHONE_AUTH=true</code> until Indian carrier SMS delivery and DLT sender verification are complete.
                  </p>
                ) : !smsMfaVerificationId ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void (async () => {
                        setMfaBusy(true);
                        try {
                          const { verificationId } = await beginSmsMfaEnrollment(smsMfaPhone, 'gov-mfa-recaptcha');
                          setSmsMfaVerificationId(verificationId);
                          setMfaFeedback({ ok: true, text: 'Verification SMS sent to +91 mobile.' });
                        } catch (err) {
                          setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to send SMS MFA code.' });
                        } finally {
                          setMfaBusy(false);
                        }
                      })();
                    }}
                    className="flex gap-2"
                  >
                    <input
                      required
                      value={smsMfaPhone}
                      onChange={(e) => setSmsMfaPhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="flex-1 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono-num"
                    />
                    <button
                      type="submit"
                      disabled={mfaBusy}
                      className="px-3 py-1.5 font-medium text-white bg-[#0F4C3A] rounded-lg"
                    >
                      Send SMS Code
                    </button>
                  </form>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void (async () => {
                        setMfaBusy(true);
                        try {
                          await completeSmsMfaEnrollment(smsMfaVerificationId, smsMfaCode);
                          setSmsMfaVerificationId(null);
                          setSmsMfaCode('');
                          setMfaFactors(listEnrolledMfaFactors());
                          setMfaFeedback({ ok: true, text: 'SMS MFA factor enrolled.' });
                        } catch (err) {
                          setMfaFeedback({ ok: false, text: err instanceof Error ? err.message : 'Invalid SMS code.' });
                        } finally {
                          setMfaBusy(false);
                        }
                      })();
                    }}
                    className="flex gap-2"
                  >
                    <input
                      required
                      minLength={6}
                      maxLength={6}
                      value={smsMfaCode}
                      onChange={(e) => setSmsMfaCode(e.target.value)}
                      placeholder="6-digit OTP"
                      className="flex-1 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono-num"
                    />
                    <button
                      type="submit"
                      disabled={mfaBusy}
                      className="px-3 py-1.5 font-medium text-white bg-[#0F4C3A] rounded-lg"
                    >
                      Verify &amp; Enroll
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Workflow Automation Dry-Run Policy Gate */}
      <section hidden={focusSection !== 'all' && focusSection !== 'outreach'} id="ey-panel-outreach" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-[#0F4C3A]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Outbound Guardrail Dry-Run Simulator</h2>
              <p className="text-xs text-slate-500">
                Evaluates unpaid fee accounts against IST quiet hours (current IST hour: {currentIstHour}:00), Principal Holds, and opt-in status. Zero messages are sent.
              </p>
            </div>
          </div>
          <select
            aria-label="Dry run channel"
            value={dryRunChannel}
            onChange={(e) => setDryRunChannel(e.target.value as 'WhatsApp' | 'SMS' | 'Call')}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
          >
            <option value="WhatsApp">WhatsApp</option>
            <option value="SMS">SMS (DLT)</option>
            <option value="Call">Voice Call</option>
          </select>
        </div>

        {dryRunResults.length === 0 ? (
          <p className="text-xs text-slate-500">No unpaid fee accounts in this institute.</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
            {dryRunResults.map((item) => (
              <div key={item.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {item.studentName} · Due {formatINR(item.due)} ({item.cadenceStage})
                  </div>
                  <div className="text-slate-600 mt-0.5">{item.reasons.join(' ')}</div>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold whitespace-nowrap self-start sm:self-center">
                  <AlertTriangle className="w-3 h-3" />
                  Blocked (Fail-Closed)
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {onUpdateInstituteSettings && moduleEntitlements && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Institution Mode &amp; Enabled ERP Modules</h2>
            <p className="text-xs text-slate-500">
              Tailor EduYield OS between K-12 School (Classes/Sections) and Coaching Institute (Courses/Batches) and enforce module entitlements server-side.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-700 mr-2">Institution Mode:</span>
            {(['School', 'Coaching', 'Preschool', 'Skill Institute'] as const).map((seg) => (
              <button
                key={seg}
                type="button"
                onClick={() => void onUpdateInstituteSettings({ segment: seg })}
                className={`px-3 py-1.5 rounded-lg border font-semibold ${
                  institute.segment === seg
                    ? 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {seg}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            {(
              [
                ['admissions', 'Admissions'],
                ['fees', 'Fees'],
                ['students', 'Students SIS'],
                ['academics', 'Academics'],
                ['operations', 'Operations'],
                ['parent', 'Family Portal'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 p-2.5 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={moduleEntitlements[key]}
                  onChange={(e) => void onUpdateInstituteSettings({ entitlements: { [key]: e.target.checked } })}
                />
                <span className="font-medium text-slate-800">{label}</span>
              </label>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
