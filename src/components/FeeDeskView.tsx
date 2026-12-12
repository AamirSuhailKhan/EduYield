import { RecordWorkbench } from './RecordWorkbench';
import { indiaDate, indiaHour } from '../utils/pilotSafety';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ShieldAlert,
  IndianRupee,
  CalendarClock,
  QrCode,
  X,
  Plus,
  Download,
  Receipt,
  BadgePercent,
  CheckSquare,
  RotateCcw,
} from 'lucide-react';
import {
  buildFeesCsv,
  buildReceiptsCsv,
  canContactParent,
  classifyAgeingBucket,
  computeFeeDue,
  computeFeeMetrics,
  formatINR,
  formatReceiptText,
  type AgeingBucket,
  type FeeAccountRecord,
  type PaymentMode,
  type ReconciliationStatus,
} from '../utils/revenueLogic';
import type { PaymentReceipt } from '../lib/firestoreStore';
import type { ParentSupportRequest } from '../utils/tenantEngine';
import { allocatePaidToInstallments, buildInstallmentSchedule } from '../utils/installmentEngine';

export interface FeeLeadPrefill {
  studentName: string;
  guardianName: string;
  phone: string;
  classBatch: string;
  totalFee: number;
  preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
  branchId?: string;
}

interface FeeDeskViewProps {
  instituteId: string;
  instituteName: string;
  branches?: Array<{ id: string; name: string }>;
  accounts: FeeAccountRecord[];
  payments: PaymentReceipt[];
  prefillLead?: FeeLeadPrefill | null;
  onClearPrefill?: () => void;
  onRecordPayment: (
    accountId: string,
    amount: number,
    mode: PaymentMode,
    reference: string,
  ) => Promise<boolean>;
  onLogPromise: (accountId: string, amount: number, promiseDate: string) => Promise<boolean>;
  onToggleHold: (accountId: string, nextHold: boolean, reason: string) => Promise<boolean>;
  onAddAccount: (acc: Omit<FeeAccountRecord, 'id'>) => Promise<boolean>;
  onApplyConcession: (
    accountId: string,
    concessionAmount: number,
    reason: string,
    approver: string,
  ) => Promise<boolean>;
  onUpdateReconciliation: (
    accountId: string,
    nextStatus: ReconciliationStatus,
    note: string,
  ) => Promise<boolean>;
  onSelectAccount: (acc: FeeAccountRecord) => void;
  onRecordRefund?: (
    accountId: string,
    amount: number,
    reason: string,
    reference: string,
    approvedBy: string,
  ) => Promise<boolean>;
  onDownloadReceiptPdf?: (receiptId: string, reference: string) => Promise<void>;
  parentRequests?: ParentSupportRequest[];
  onResolveParentRequest?: (requestId: string, resolutionNote: string) => Promise<boolean>;
  onSaveInstallmentPlan?: (accountId: string, count: number, startDate: string) => Promise<boolean>;
  onInitiatePaymentIntent?: (accountId: string, amount: number) => Promise<string | null>;
  getLastError?: () => string | null;
}

const AGEING_ORDER: AgeingBucket[] = ['Current', '1-15 Days', '16-30 Days', '31-60 Days', '60+ Days'];

export const FeeDeskView: React.FC<FeeDeskViewProps> = ({
  instituteId,
  instituteName,
  branches = [],
  accounts,
  payments,
  prefillLead,
  onClearPrefill,
  onRecordPayment,
  onLogPromise,
  onToggleHold,
  onAddAccount,
  onApplyConcession,
  onUpdateReconciliation,
  onSelectAccount,
  onRecordRefund,
  onDownloadReceiptPdf,
  parentRequests = [],
  onResolveParentRequest,
  onSaveInstallmentPlan,
  onInitiatePaymentIntent,
  getLastError,
}) => {
  const [bucketFilter, setBucketFilter] = useState<'All' | AgeingBucket>('All');
  const [initiatedIntentInfo, setInitiatedIntentInfo] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'All' | 'Overdue' | 'Promise' | 'Mismatch' | 'Hold'>('All');
  const [branchFilter, setBranchFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [ledgerView,setLedgerView]=useState<'workbench'|'table'>('workbench');

  // Refund & Guardian Request Resolution State
  const [refundTarget, setRefundTarget] = useState<FeeAccountRecord | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundRef, setRefundRef] = useState('');
  const [refundApprover, setRefundApprover] = useState('Finance Manager / Owner');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  // Action Modals
  const [paymentTarget, setPaymentTarget] = useState<FeeAccountRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('UPI');
  const [payRef, setPayRef] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  const [promiseTarget, setPromiseTarget] = useState<FeeAccountRecord | null>(null);
  const [ptpAmount, setPtpAmount] = useState('');
  const [ptpDate, setPtpDate] = useState(indiaDate());
  const [ptpError, setPtpError] = useState<string | null>(null);

  const [concessionTarget, setConcessionTarget] = useState<FeeAccountRecord | null>(null);
  const [concAmount, setConcAmount] = useState('');
  const [concReason, setConcReason] = useState('');
  const [concApprover, setConcApprover] = useState('Principal / Owner');
  const [concError, setConcError] = useState<string | null>(null);

  const [reconcileTarget, setReconcileTarget] = useState<FeeAccountRecord | null>(null);
  const [reconStatus, setReconStatus] = useState<ReconciliationStatus>('Matched');
  const [reconNote, setReconNote] = useState('');
  const [reconError, setReconError] = useState<string | null>(null);

  const [holdTarget, setHoldTarget] = useState<FeeAccountRecord | null>(null);
  const [holdReasonInput, setHoldReasonInput] = useState('');
  const [holdError, setHoldError] = useState<string | null>(null);

  const [showReceiptsModal, setShowReceiptsModal] = useState(false);
  const [qrTarget, setQrTarget] = useState<FeeAccountRecord | null>(null);
  const [installmentCount, setInstallmentCount] = useState(3);
  const [qrError, setQrError] = useState<string | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [newStudent, setNewStudent] = useState('');
  const [newGuardian, setNewGuardian] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newBatch, setNewBatch] = useState('');
  const [newTotalFee, setNewTotalFee] = useState('');
  const [newDueDate, setNewDueDate] = useState(indiaDate());
  const [newPaid, setNewPaid] = useState('0');
  const [newLang, setNewLang] = useState<'English' | 'Hindi' | 'Hinglish'>('Hindi');
  const [newBranchId, setNewBranchId] = useState<string>(branches[0]?.id ?? '');
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    if (!prefillLead) return;
    setNewStudent(prefillLead.studentName);
    setNewGuardian(prefillLead.guardianName);
    setNewPhone(prefillLead.phone);
    setNewBatch(prefillLead.classBatch);
    setNewTotalFee(String(prefillLead.totalFee || ''));
    setNewPaid('0');
    setNewDueDate(indiaDate());
    setNewLang(prefillLead.preferredLanguage);
    setNewBranchId(prefillLead.branchId ?? branches[0]?.id ?? '');
    setAddError(null);
    setShowAddModal(true);
    onClearPrefill?.();
  }, [prefillLead, onClearPrefill, branches]);

  const metrics = useMemo(() => computeFeeMetrics(accounts), [accounts]);

  const currentHour = indiaHour();
  const isQuietHoursNow = currentHour >= 21 || currentHour < 8;

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((acc) => {
      const due = computeFeeDue(acc);
      const bucket = classifyAgeingBucket(acc.daysOverdue, due);
      if (branchFilter !== 'All' && acc.branchId !== branchFilter) return false;
      if (bucketFilter !== 'All' && bucket !== bucketFilter) return false;
      if (statusFilter === 'Overdue' && !(due > 0 && acc.daysOverdue > 0)) return false;
      if (statusFilter === 'Promise' && !['Active', 'Missed'].includes(acc.promiseStatus)) return false;
      if (statusFilter === 'Mismatch' && acc.reconciliationStatus !== 'Mismatch') return false;
      if (statusFilter === 'Hold' && !acc.holdSensitive) return false;
      if (!q) return true;
      return (
        acc.studentName.toLowerCase().includes(q) ||
        acc.guardianName.toLowerCase().includes(q) ||
        acc.classBatch.toLowerCase().includes(q) ||
        acc.phone.toLowerCase().includes(q)
      );
    });
  }, [accounts, branchFilter, bucketFilter, statusFilter, search]);

  function openPaymentModal(acc: FeeAccountRecord) {
    setPaymentTarget(acc);
    setPayAmount(String(computeFeeDue(acc)));
    setPayMode('UPI');
    setPayRef('');
    setPayError(null);
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!paymentTarget) return;
    const due = computeFeeDue(paymentTarget);
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > due) {
      setPayError(`Enter a valid payment amount between ₹1 and ${formatINR(due)}.`);
      return;
    }
    if (!payRef.trim()) {
      setPayError('Enter the actual payment reference.');
      return;
    }
    const ok = await onRecordPayment(paymentTarget.id, amt, payMode, payRef.trim());
    if (ok) setPaymentTarget(null);
    else setPayError(getLastError?.() || 'Payment could not be saved. Verify reference is unique and try again.');
  }

  function openPromiseModal(acc: FeeAccountRecord) {
    setPromiseTarget(acc);
    setPtpAmount(String(computeFeeDue(acc)));
    setPtpDate(indiaDate());
    setPtpError(null);
  }

  async function submitPromise(e: React.FormEvent) {
    e.preventDefault();
    if (!promiseTarget) return;
    const amt = Number(ptpAmount);
    const due = computeFeeDue(promiseTarget);
    if (!Number.isFinite(amt) || amt <= 0 || amt > due || !ptpDate || ptpDate < indiaDate()) {
      setPtpError(`Enter a valid promised amount (up to ${formatINR(due)}) and a date today or later.`);
      return;
    }
    const ok = await onLogPromise(promiseTarget.id, amt, ptpDate);
    if (ok) setPromiseTarget(null);
    else setPtpError(getLastError?.() || 'Could not save promise-to-pay.');
  }

  function openConcessionModal(acc: FeeAccountRecord) {
    setConcessionTarget(acc);
    setConcAmount(String(acc.concessionAmount || 0));
    setConcReason(acc.concessionReason || '');
    setConcApprover(acc.concessionApprover || 'Principal / Owner');
    setConcError(null);
  }

  async function submitConcession(e: React.FormEvent) {
    e.preventDefault();
    if (!concessionTarget) return;
    const amt = Number(concAmount);
    const maxAllowed = Math.max(0, concessionTarget.totalFee - concessionTarget.paidAmount);
    if (!Number.isFinite(amt) || amt < 0 || amt > maxAllowed) {
      setConcError(`Concession must be between ₹0 and ${formatINR(maxAllowed)}.`);
      return;
    }
    if (amt > 0 && (!concReason.trim() || !concApprover.trim())) {
      setConcError('Concession reason and approver name are required.');
      return;
    }
    const ok = await onApplyConcession(
      concessionTarget.id,
      amt,
      concReason.trim(),
      concApprover.trim(),
    );
    if (ok) setConcessionTarget(null);
    else setConcError(getLastError?.() || 'Could not save concession.');
  }

  function openReconcileModal(acc: FeeAccountRecord) {
    setReconcileTarget(acc);
    setReconStatus(acc.reconciliationStatus);
    setReconNote('');
    setReconError(null);
  }

  async function submitReconcile(e: React.FormEvent) {
    e.preventDefault();
    if (!reconcileTarget) return;
    if (!reconNote.trim()) {
      setReconError('Enter a verification note (e.g., bank statement or UTR check detail).');
      return;
    }
    const ok = await onUpdateReconciliation(reconcileTarget.id, reconStatus, reconNote.trim());
    if (ok) setReconcileTarget(null);
    else setReconError(getLastError?.() || 'Could not update reconciliation status.');
  }

  function openRefundModal(acc: FeeAccountRecord) {
    setRefundTarget(acc);
    setRefundAmount(String(acc.paidAmount));
    setRefundReason('');
    setRefundRef('');
    setRefundApprover('Finance Manager / Owner');
    setRefundError(null);
  }

  async function submitRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget || !onRecordRefund) return;
    const amt = Number(refundAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > refundTarget.paidAmount) {
      setRefundError(`Enter a valid refund amount up to paid balance (${formatINR(refundTarget.paidAmount)}).`);
      return;
    }
    if (!refundReason.trim() || !refundRef.trim()) {
      setRefundError('Refund reason and reversal reference are required.');
      return;
    }
    const ok = await onRecordRefund(
      refundTarget.id,
      amt,
      refundReason.trim(),
      refundRef.trim(),
      refundApprover.trim() || 'Finance Manager',
    );
    if (ok) setRefundTarget(null);
    else setRefundError(getLastError?.() || 'Refund could not be recorded (verify role permissions).');
  }

  async function submitHoldEnable(e: React.FormEvent) {
    e.preventDefault();
    if (!holdTarget) return;
    const reason = holdReasonInput.trim();
    if (!reason) {
      setHoldError('Enter a clear reason for enabling Principal Hold.');
      return;
    }
    const ok = await onToggleHold(holdTarget.id, true, reason);
    if (ok) {
      setHoldTarget(null);
      setHoldReasonInput('');
      setHoldError(null);
    } else {
      setHoldError(getLastError?.() || 'Could not enable hold.');
    }
  }

  async function submitNewAccount(e: React.FormEvent) {
    e.preventDefault();
    const total = Number(newTotalFee);
    const paid = Number(newPaid);
    if (!newStudent.trim() || !newGuardian.trim() || newPhone.replace(/\D/g, '').length < 10 || !newBatch.trim()) {
      setAddError('Fill in student name, guardian name, valid 10-digit phone, and class/batch.');
      return;
    }
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(paid) || paid < 0 || paid > total) {
      setAddError('Check fee amounts: paid amount cannot exceed total fee.');
      return;
    }
    const chosenBranch = newBranchId || branches[0]?.id || '';
    const ok = await onAddAccount({
      instituteId,
      ...(chosenBranch ? { branchId: chosenBranch } : {}),
      studentName: newStudent.trim(),
      guardianName: newGuardian.trim(),
      phone: newPhone.trim(),
      classBatch: newBatch.trim(),
      termLabel: 'Current Term',
      totalFee: total,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: paid,
      dueDate: newDueDate,
      daysOverdue: 0,
      paymentMode: 'UPI',
      reconciliationStatus: 'Pending',
      autoPayEnrolled: false,
      holdSensitive: false,
      holdReason: null,
      promiseStatus: 'None',
      promiseDate: null,
      promiseAmount: null,
      preferredLanguage: newLang,
      cadenceStage: paid === total ? 'Settled' : 'Manual review',
      lastOutboundAt: null,
    });
    if (ok) {
      setNewStudent('');
      setNewGuardian('');
      setNewPhone('');
      setNewBatch('');
      setAddError(null);
      setShowAddModal(false);
    } else {
      setAddError(getLastError?.() || 'Could not create fee account. Check details and try again.');
    }
  }

  function handleExportCsv() {
    const csv = buildFeesCsv(filteredAccounts);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${instituteId}-fee-ledger-export.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="ey-view studio-feedesk space-y-6">
      {/* Header */}
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            Review outstanding fees, record payments and manage follow-ups · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            Fees
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          <button
            type="button"
            onClick={() => setShowReceiptsModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Receipt className="w-4 h-4" />
            Receipts ({payments.length})
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredAccounts.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setAddError(null);
              setNewBranchId(branches[0]?.id ?? '');
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Fee Account
          </button>
        </div>
      </div>

      <div className="atlas-fee-summary"><div><span>Recorded payments</span><strong>{formatINR(metrics.totalCollected)}</strong><small>Ledger entries, not gateway settlement</small></div><div><span>Outstanding balance</span><strong>{formatINR(metrics.totalOutstanding)}</strong><small>{metrics.overdueAccounts} overdue accounts</small></div><div><span>Collection ratio</span><strong>{metrics.collectionEfficiency}%</strong><div className="atlas-fee-track"><i style={{width:`${Math.max(0,Math.min(100,metrics.collectionEfficiency))}%`}}/></div></div></div>
      <details className="atlas-guard"><summary>Outreach safety · {metrics.sensitiveHoldCount} protected accounts</summary>
      {/* Playbook Guard Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-900">Outreach Guardrails:</span>
          <span>Quiet hours 9 PM–8 AM ({isQuietHoursNow ? 'Quiet Hours Active' : 'Window Open'})</span>
          <span aria-hidden="true">·</span>
          <span>Max 1 reminder/channel/day</span>
          <span aria-hidden="true">·</span>
          <span>{metrics.sensitiveHoldCount} Principal-Hold accounts shielded</span>
        </div>
        <span className="font-mono-num text-emerald-700 font-medium">
          {metrics.collectionEfficiency}% collection efficiency
        </span>
      </div>

      </details>
      {/* Clickable Ageing Buckets Strip */}
      <details className="atlas-guard" open={bucketFilter!=='All' ? true : undefined}><summary>Filter by age of outstanding balance {bucketFilter!=='All' ? `· ${bucketFilter}` : ''}</summary>
      <div className="ey-ageing-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => setBucketFilter('All')}
          aria-pressed={bucketFilter === 'All'}
          className={`text-left p-3.5 rounded-xl border transition-colors ${
            bucketFilter === 'All'
              ? 'bg-[#0F4C3A] text-white border-[#0F4C3A]'
              : 'bg-white text-slate-900 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div className={`text-xs ${bucketFilter === 'All' ? 'text-emerald-100' : 'text-slate-500'}`}>
            All Buckets
          </div>
          <div className="text-base font-semibold font-mono-num mt-1">
            {formatINR(metrics.totalOutstanding, true)}
          </div>
          <div className={`text-xs mt-0.5 tabular-nums ${bucketFilter === 'All' ? 'text-emerald-100' : 'text-slate-500'}`}>
            {accounts.length} students
          </div>
        </button>

        {AGEING_ORDER.map((bucket) => {
          const item = metrics.ageingBuckets[bucket];
          const active = bucketFilter === bucket;
          return (
            <button
              key={bucket}
              type="button"
              onClick={() => setBucketFilter(bucket)}
              aria-pressed={active}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                active
                  ? 'bg-[#0F4C3A] text-white border-[#0F4C3A]'
                  : 'bg-white text-slate-900 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className={`text-xs ${active ? 'text-emerald-100' : 'text-slate-500'}`}>{bucket}</div>
              <div className="text-base font-semibold font-mono-num mt-1">
                {formatINR(item.amount, true)}
              </div>
              <div className={`text-xs mt-0.5 tabular-nums ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                {item.count} account{item.count === 1 ? '' : 's'}
              </div>
            </button>
          );
        })}
      </div>

      </details>
      {/* Status Filter + Search */}
      <div className="ey-filter-toolbar flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto"
          role="tablist"
          aria-label="Filter fee accounts"
        >
          {(['All', 'Overdue', 'Promise', 'Mismatch', 'Hold'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab}
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'Hold' ? 'Hold (Sensitive)' : tab === 'Promise' ? 'Promise-to-Pay' : tab}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          {branches.length > 0 && (
            <select
              aria-label="Filter fee accounts by branch"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="All">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          <div className="relative flex-1 lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student, class, phone..."
              aria-label="Search fee ledger"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
            />
          </div>
        </div>
      </div>

      {/* Open Guardian Support & Dispute Requests */}
      {parentRequests.filter((r) => r.instituteId === instituteId && r.status === 'open').length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
          <div className="text-xs font-semibold text-amber-950">
            Open Guardian Portal Requests ({parentRequests.filter((r) => r.instituteId === instituteId && r.status === 'open').length})
          </div>
          <div className="space-y-2">
            {parentRequests
              .filter((r) => r.instituteId === instituteId && r.status === 'open')
              .map((req) => {
                const studentAcc = accounts.find((a) => a.id === req.studentAccountId);
                return (
                  <div
                    key={req.id}
                    className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <strong className="text-slate-900">
                        {studentAcc?.studentName ?? req.studentAccountId} · {req.type.toUpperCase()}
                      </strong>
                      <p className="text-slate-600 mt-0.5">{req.message}</p>
                    </div>
                    {onResolveParentRequest && (
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="text"
                          value={resolveNotes[req.id] ?? ''}
                          onChange={(e) =>
                            setResolveNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder="Resolution note..."
                          className="px-2.5 py-1 border border-slate-200 rounded text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const note = (resolveNotes[req.id] ?? '').trim() || 'Reviewed and actioned by Fee Desk.';
                            void onResolveParentRequest(req.id, note);
                          }}
                          className="px-2.5 py-1 bg-[#0F4C3A] text-white rounded font-medium hover:bg-[#0B3B2D]"
                        >
                          Resolve
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      <div className="ey-results-bar" aria-live="polite"><span><strong>{filteredAccounts.length}</strong> of {accounts.length} accounts</span><button type="button" onClick={() => { setBucketFilter('All'); setStatusFilter('All'); setBranchFilter('All'); setSearch(''); }}>Reset filters</button></div>
      <nav className="nx-switch" aria-label="Fee account view"><button aria-pressed={ledgerView==='workbench'} onClick={()=>setLedgerView('workbench')}>Account workspace</button><button aria-pressed={ledgerView==='table'} onClick={()=>setLedgerView('table')}>Full ledger</button></nav>
      {ledgerView==='workbench'?<RecordWorkbench records={[...filteredAccounts].sort((a,b)=>Number(b.reconciliationStatus==='Mismatch')-Number(a.reconciliationStatus==='Mismatch')||b.daysOverdue-a.daysOverdue)} caption="Fee accounts" summary={a=>({sub:a.classBatch,status:a.holdSensitive?'Principal hold':`${formatINR(computeFeeDue(a))} due`})} detail={a=><><div className="nx-record-head"><span className="nx-kicker">FEE ACCOUNT</span><h2>{a.studentName}</h2><p>{a.classBatch} · {a.termLabel}</p><span className="nx-record-badge">{a.holdSensitive?'Principal hold':a.reconciliationStatus}</span></div><div className="nx-account-total"><small>Outstanding balance</small><strong>{formatINR(computeFeeDue(a))}</strong><span>Due {a.dueDate} · {a.daysOverdue} days overdue</span></div><div className="nx-record-facts"><div><small>Recorded payments</small><b>{formatINR(a.paidAmount)}</b></div><div><small>Concessions</small><b>{formatINR(a.concessionAmount)}</b></div><div><small>Guardian</small><b>{a.guardianName}</b></div><div><small>Payment mode</small><b>{a.paymentMode}</b></div><div><small>Promise status</small><b>{a.promiseStatus}</b></div><div><small>Reconciliation</small><b>{a.reconciliationStatus}</b></div></div><div className="nx-record-actions"><h3>Manage account</h3><p>{a.holdSensitive?'Sensitive case: standard reminder actions are paused.':'Record only independently confirmed payment information.'}</p><div>{computeFeeDue(a)>0&&<button className="nx-solid" onClick={()=>openPaymentModal(a)}>Record payment</button>}{computeFeeDue(a)>0&&<button className="nx-outline" disabled={a.holdSensitive} onClick={()=>openPromiseModal(a)}>Log payment promise</button>}<button className="nx-outline" onClick={()=>openReconcileModal(a)}>Reconcile</button><button className="nx-outline" onClick={()=>onSelectAccount(a)}>Open timeline</button></div><details className="nx-more-actions"><summary>More account actions</summary><div>{computeFeeDue(a)>0&&<><button className="nx-outline" onClick={()=>openConcessionModal(a)}>Concession</button><button className="nx-outline" onClick={()=>{setQrError(null);setInitiatedIntentInfo(null);setQrTarget(a);}}>Payment integration</button></>}{onRecordRefund&&a.paidAmount>0&&<button className="nx-outline" onClick={()=>openRefundModal(a)}>Refund</button>}<button className="nx-outline" onClick={()=>{if(a.holdSensitive){void onToggleHold(a.id,false,'');}else{setHoldTarget(a);setHoldReasonInput('');setHoldError(null);}}}>{a.holdSensitive?'Release hold':'Set principal hold'}</button></div></details></div></>}/>:<div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ey-data-table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8F9FB] text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Student & Guardian</th>
                <th className="py-3 px-4 text-right">Paid / Due</th>
                <th className="py-3 px-4">Ageing & Cadence</th>
                <th className="py-3 px-4">Promise & Reconciliation</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-slate-500">
                    No fee accounts match your current filter.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => {
                  const due = computeFeeDue(acc);
                  const bucket = classifyAgeingBucket(acc.daysOverdue, due);
                  const compliance = canContactParent({
                    holdSensitive: acc.holdSensitive,
                    localHour: currentHour,
                    outboundCountTodayOnChannel: 0,
                  });

                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 align-top">
                        <button
                          type="button"
                          onClick={() => onSelectAccount(acc)}
                          className="ey-person text-left group"
                        >
                          <span className="ey-avatar" aria-hidden="true">
                            {acc.studentName
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((n) => n[0])
                              .join('')
                              .toUpperCase()}
                          </span>
                          <div>
                            <div className="font-semibold text-slate-900 group-hover:text-[#0F4C3A]">
                              {acc.studentName}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {acc.classBatch} · {acc.guardianName} ·{' '}
                              <span className="font-mono-num">{acc.phone}</span>
                            </div>
                            {acc.concessionAmount > 0 && (
                              <div className="text-xs text-slate-500 mt-0.5">
                                Concession: {formatINR(acc.concessionAmount)} (
                                {acc.concessionReason || 'Not recorded'})
                              </div>
                            )}
                            {acc.holdSensitive && (
                              <div className="text-xs font-semibold text-amber-800 mt-1">
                                Principal Hold Active —{' '}
                                {acc.holdReason || 'Outbound contact blocked in task view'}
                              </div>
                            )}
                          </div>
                        </button>
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className={`font-mono-num font-semibold ${due > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                          {due > 0 ? `Due ${formatINR(due)}` : 'Settled'}
                        </div>
                        <div className="text-xs font-mono-num text-slate-500 mt-0.5">
                          Paid {formatINR(acc.paidAmount)} / {formatINR(acc.totalFee - acc.concessionAmount)}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div
                          className={`text-xs font-semibold ${
                            acc.holdSensitive
                              ? 'text-amber-800'
                              : acc.daysOverdue > 30
                                ? 'text-red-700'
                                : acc.daysOverdue > 0
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                          }`}
                        >
                          {acc.holdSensitive ? 'Principal Hold' : `${bucket} · ${acc.cadenceStage}`}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 font-mono-num">
                          Due {acc.dueDate} {acc.daysOverdue > 0 ? `(${acc.daysOverdue}d)` : ''}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <div className="text-xs font-medium text-slate-800">
                          {acc.reconciliationStatus === 'Mismatch' ? (
                            <span className="text-red-700 font-semibold">UTR Mismatch ({acc.paymentMode})</span>
                          ) : (
                            <span>
                              {acc.reconciliationStatus} · {acc.paymentMode}
                              {acc.autoPayEnrolled && acc.paymentMode !== 'UPI AutoPay' ? ' · AutoPay' : ''}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {acc.promiseStatus !== 'None' && acc.promiseDate
                            ? `Promise ${acc.promiseStatus}: ${formatINR(acc.promiseAmount || due)} by ${acc.promiseDate}`
                            : compliance.allowed
                              ? `Language: ${acc.preferredLanguage}`
                              : 'Contact review required'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {due > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(acc)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-md hover:bg-[#0B3B2D] transition-colors"
                              >
                                <IndianRupee className="w-3.5 h-3.5" />
                                Record Pay
                              </button>
                              <button
                                type="button"
                                onClick={() => openPromiseModal(acc)}
                                disabled={acc.holdSensitive}
                                title={acc.holdSensitive ? 'Account is on Principal Hold' : 'Log Promise-to-Pay'}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                                Promise
                              </button>
                              <button
                                type="button"
                                aria-label={`Approve concession for ${acc.studentName}`}
                                title="Approve Concession / Waiver"
                                onClick={() => openConcessionModal(acc)}
                                className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                              >
                                <BadgePercent className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Payment integration status for ${acc.studentName}`}
                                title="Gateway / QR Status"
                                onClick={() => {
                                  setQrError(null);
                                  setInitiatedIntentInfo(null);
                                  setQrTarget(acc);
                                }}
                                className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            aria-label={`Review reconciliation for ${acc.studentName}`}
                            title="Manual Reconciliation Review"
                            onClick={() => openReconcileModal(acc)}
                            className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                          </button>
                          {onRecordRefund && acc.paidAmount > 0 && (
                            <button
                              type="button"
                              aria-label={`Approve refund for ${acc.studentName}`}
                              title="Record Approved Refund / Reversal"
                              onClick={() => openRefundModal(acc)}
                              className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (acc.holdSensitive) {
                                void onToggleHold(acc.id, false, '');
                              } else {
                                setHoldTarget(acc);
                                setHoldReasonInput('');
                                setHoldError(null);
                              }
                            }}
                            aria-label={
                              acc.holdSensitive
                                ? `Release Principal Hold for ${acc.studentName}`
                                : `Set Principal Hold for ${acc.studentName}`
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                              acc.holdSensitive
                                ? 'text-amber-900 bg-amber-50 border-amber-300 hover:bg-amber-100'
                                : 'text-slate-600 bg-white border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {acc.holdSensitive ? 'Release Hold' : 'Hold'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      }

      {/* Record Payment Modal */}
      {paymentTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Record manual payment"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Record manual payment (unverified) — {paymentTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setPaymentTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {payError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {payError}
              </div>
            )}
            <form onSubmit={submitPayment} className="space-y-4">
              <div>
                <label htmlFor="pay-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Amount Received (₹) — Max due {formatINR(computeFeeDue(paymentTarget))}
                </label>
                <input
                  id="pay-amount"
                  type="number"
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="pay-mode" className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Channel
                </label>
                <select
                  id="pay-mode"
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="UPI">UPI</option>
                  <option value="Razorpay Link">Razorpay Link</option>
                  <option value="UPI AutoPay">UPI AutoPay</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                </select>
              </div>
              <div>
                <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  UTR / Bank / Receipt Reference
                </label>
                <input
                  id="pay-ref"
                  type="text"
                  maxLength={100}
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPaymentTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]">
                  Save Receipt (Pending Verification)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Promise-to-Pay Modal */}
      {promiseTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Promise to pay"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Log Promise-to-Pay — {promiseTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setPromiseTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {ptpError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {ptpError}
              </div>
            )}
            <form onSubmit={submitPromise} className="space-y-4">
              <div>
                <label htmlFor="ptp-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Promised Amount (₹)
                </label>
                <input
                  id="ptp-amount"
                  type="number"
                  step="0.01"
                  value={ptpAmount}
                  onChange={(e) => setPtpAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="ptp-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Promised Payment Date (manual follow-up)
                </label>
                <input
                  id="ptp-date"
                  type="date"
                  min={indiaDate()}
                  value={ptpDate}
                  onChange={(e) => setPtpDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPromiseTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]">
                  Confirm Promise
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Concession Approval Modal */}
      {concessionTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Approve fee concession"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Concession / Waiver — {concessionTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setConcessionTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {concError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {concError}
              </div>
            )}
            <form onSubmit={submitConcession} className="space-y-4">
              <div>
                <label htmlFor="conc-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Approved Concession (₹) — Max {formatINR(Math.max(0, concessionTarget.totalFee - concessionTarget.paidAmount))}
                </label>
                <input
                  id="conc-amount"
                  type="number"
                  step="0.01"
                  value={concAmount}
                  onChange={(e) => setConcAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="conc-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason (e.g. Merit Scholarship, Sibling Discount, Hardship)
                </label>
                <input
                  id="conc-reason"
                  type="text"
                  maxLength={160}
                  value={concReason}
                  onChange={(e) => setConcReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="conc-approver" className="block text-xs font-medium text-slate-700 mb-1">
                  Approved By (Principal / Trustee / Owner)
                </label>
                <input
                  id="conc-approver"
                  type="text"
                  maxLength={80}
                  value={concApprover}
                  onChange={(e) => setConcApprover(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setConcessionTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]">
                  Save Concession
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Reconciliation Status Modal */}
      {reconcileTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Manual reconciliation review"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Reconciliation Review — {reconcileTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setReconcileTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {reconError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {reconError}
              </div>
            )}
            <form onSubmit={submitReconcile} className="space-y-4">
              <div>
                <label htmlFor="recon-status" className="block text-xs font-medium text-slate-700 mb-1">
                  Manual Reconciliation Status
                </label>
                <select
                  id="recon-status"
                  value={reconStatus}
                  onChange={(e) => setReconStatus(e.target.value as ReconciliationStatus)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="Matched">Matched (verified against school bank statement)</option>
                  <option value="Pending">Pending (awaiting bank confirmation)</option>
                  <option value="Mismatch">Mismatch (UTR/amount discrepancy flagged)</option>
                </select>
              </div>
              <div>
                <label htmlFor="recon-note" className="block text-xs font-medium text-slate-700 mb-1">
                  Verification Note (logged to audit trail)
                </label>
                <input
                  id="recon-note"
                  type="text"
                  maxLength={240}
                  value={reconNote}
                  onChange={(e) => setReconNote(e.target.value)}
                  placeholder="e.g. Verified UTR against bank statement Dec 11"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReconcileTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]">
                  Update Status
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Principal Hold Reason Modal */}
      {holdTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enable principal hold"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Enable Principal Hold — {holdTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setHoldTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {holdError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {holdError}
              </div>
            )}
            <form onSubmit={submitHoldEnable} className="space-y-4">
              <p className="text-xs text-slate-600">
                All automated/operator reminder queues for this student will pause immediately until released by the Principal or Owner.
              </p>
              <div>
                <label htmlFor="hold-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason (e.g. Medical hardship, fee dispute under review)
                </label>
                <input
                  id="hold-reason"
                  type="text"
                  maxLength={240}
                  value={holdReasonInput}
                  onChange={(e) => setHoldReasonInput(e.target.value)}
                  placeholder="Enter reason for sensitive hold"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setHoldTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]">
                  Enable Hold
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Receipts Viewer Modal */}
      {showReceiptsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Manual payment receipts"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Recorded Manual Payment Receipts</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Append-only ledger entries. Manual entries are not proof of automated bank or gateway settlement.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {payments.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const csv = buildReceiptsCsv(payments, accounts);
                      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = `${instituteId}-receipts-export.csv`;
                      link.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Receipts CSV
                  </button>
                )}
                <button type="button" aria-label="Close" onClick={() => setShowReceiptsModal(false)} className="p-1 text-slate-500">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {payments.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No payment receipts recorded in this session/workspace yet.
              </p>
            ) : (
              <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                {payments.map((p) => {
                  const acc = accounts.find((a) => a.id === p.accountId);
                  return (
                    <div key={p.id} className="p-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-semibold text-slate-900">
                          {acc ? `${acc.studentName} (${acc.classBatch})` : p.accountId}
                        </div>
                        <div className="text-slate-500 font-mono-num mt-0.5">
                          Ref: {p.reference} · Mode: {p.mode} · Source: {p.source}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                        <div className="text-right">
                          <div className="font-mono-num font-semibold text-emerald-700">{formatINR(p.amount)}</div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(p.createdAt).toLocaleDateString('en-IN')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const text = formatReceiptText(p, acc, instituteName);
                            const blob = new Blob([text], { type: 'text/plain;charset=utf-8;' });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement('a');
                            link.href = url;
                            link.download = `receipt-${p.reference}.txt`;
                            link.click();
                            URL.revokeObjectURL(url);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-200 rounded hover:bg-slate-50"
                        >
                          <Download className="w-3 h-3" />
                          Voucher
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const safeText = formatReceiptText(p, acc, instituteName)
                              .replace(/&/g, '&amp;')
                              .replace(/</g, '&lt;')
                              .replace(/>/g, '&gt;');
                            const w = window.open('', '_blank', 'width=640,height=720');
                            if (w) {
                              w.document.write(`<pre style="font-family:monospace;padding:24px;line-height:1.5">${safeText}</pre>`);
                              w.document.close();
                              w.focus();
                              w.print();
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-200 rounded hover:bg-slate-50"
                        >
                          <Receipt className="w-3 h-3" />
                          Print
                        </button>
                        {onDownloadReceiptPdf && (
                          <button
                            type="button"
                            onClick={() => void onDownloadReceiptPdf(p.id, p.reference)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-[#c8fb73] text-[#1e2220] border border-[#1e2220] rounded"
                          >
                            PDF
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowReceiptsModal(false)}
                className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Refund Approval Modal */}
      {refundTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Record approved refund"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Approve Fee Refund / Reversal — {refundTarget.studentName}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setRefundTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {refundError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {refundError}
              </div>
            )}
            <form onSubmit={submitRefund} className="space-y-3">
              <div>
                <label htmlFor="ref-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Refund Amount (₹) — Paid {formatINR(refundTarget.paidAmount)}
                </label>
                <input
                  id="ref-amount"
                  type="number"
                  step="0.01"
                  required
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Approved Reason
                </label>
                <input
                  id="ref-reason"
                  type="text"
                  required
                  maxLength={200}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g. Admission withdrawn within refund window"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ref-utr" className="block text-xs font-medium text-slate-700 mb-1">
                    Reversal Reference
                  </label>
                  <input
                    id="ref-utr"
                    type="text"
                    required
                    maxLength={80}
                    value={refundRef}
                    onChange={(e) => setRefundRef(e.target.value)}
                    placeholder="e.g. REF-NEFT-4012"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ref-approver" className="block text-xs font-medium text-slate-700 mb-1">
                    Approver
                  </label>
                  <input
                    id="ref-approver"
                    type="text"
                    maxLength={80}
                    value={refundApprover}
                    onChange={(e) => setRefundApprover(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setRefundTarget(null)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg">
                  Record Refund
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payment integration status & UPI QR Modal */}
      {qrTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Payment integration status"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Payment integration status</h2>
              <button type="button" aria-label="Close" onClick={() => setQrTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">
                {qrTarget.studentName} · {qrTarget.classBatch}
              </div>
              <div className="font-mono-num text-slate-700">
                Due Amount: <strong>{formatINR(computeFeeDue(qrTarget))}</strong>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Installment Allocation Schedule</span>
                <select
                  aria-label="Number of installments"
                  value={installmentCount}
                  onChange={(e) => setInstallmentCount(Number(e.target.value))}
                  className="border border-slate-200 rounded px-2 py-1 bg-white"
                >
                  {[2, 3, 4, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} parts
                    </option>
                  ))}
                </select>
              </div>
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {allocatePaidToInstallments({
                  schedule: buildInstallmentSchedule({
                    totalFee: qrTarget.totalFee,
                    concessionAmount: qrTarget.concessionAmount,
                    count: installmentCount,
                    startDate: qrTarget.dueDate,
                  }),
                  paidAmount: qrTarget.paidAmount,
                }).map((inst) => (
                  <div key={inst.installmentNumber} className="py-1.5 flex items-center justify-between font-mono-num">
                    <span className="text-slate-600">
                      #{inst.installmentNumber} ({inst.dueDate})
                    </span>
                    <span className="text-slate-900">
                      {formatINR(inst.amountDue)} ·{' '}
                      <strong
                        className={
                          inst.status === 'Paid'
                            ? 'text-emerald-700'
                            : inst.status === 'Overdue'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }
                      >
                        {inst.status}
                      </strong>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Payment gateway is not connected. No payment link or QR is generated. Use only the institute’s independently verified payment channel.
            </p>
            {qrError && (
              <div role="alert" className="text-xs bg-red-50 border border-red-200 text-red-700 rounded-lg p-2.5">
                {qrError}
              </div>
            )}
            {initiatedIntentInfo && (
              <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-2.5">
                {initiatedIntentInfo}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {onInitiatePaymentIntent && computeFeeDue(qrTarget) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQrError(null);
                    void onInitiatePaymentIntent(qrTarget.id, computeFeeDue(qrTarget)).then((id) => {
                      if (id) {
                        setInitiatedIntentInfo(
                          `Tracked unverified intent ${id} created (status: initiated — awaits verified webhook).`,
                        );
                      } else {
                        setQrError(getLastError?.() || 'Unable to log payment intent.');
                      }
                    });
                  }}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50"
                >
                  Log Initiated Intent
                </button>
              )}
              {onSaveInstallmentPlan && (
                <button
                  type="button"
                  onClick={() => {
                    setQrError(null);
                    void onSaveInstallmentPlan(qrTarget.id, installmentCount, qrTarget.dueDate).then((ok) => {
                      if (ok) setQrTarget(null);
                      else setQrError(getLastError?.() || 'Could not save installment schedule.');
                    });
                  }}
                  className="px-4 py-2 text-sm font-medium border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50"
                >
                  Save {installmentCount}-Part Schedule
                </button>
              )}
              <button type="button" onClick={() => setQrTarget(null)} className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Fee Account Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add fee account"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Add Student Fee Account</h2>
              <button type="button" aria-label="Close" onClick={() => setShowAddModal(false)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {addError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {addError}
              </div>
            )}
            <form onSubmit={submitNewAccount} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs">
                  Due date
                  <input
                    required
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="mt-1 block w-full border border-slate-200 rounded-lg p-2"
                  />
                </label>
                <label className="block text-xs">
                  Preferred Language
                  <select
                    value={newLang}
                    onChange={(e) => setNewLang(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
                    className="mt-1 block w-full border border-slate-200 rounded-lg p-2 bg-white"
                  >
                    <option value="Hindi">Hindi</option>
                    <option value="English">English</option>
                    <option value="Hinglish">Hinglish</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fee-stu" className="block text-xs font-medium text-slate-700 mb-1">
                    Student Name
                  </label>
                  <input
                    id="fee-stu"
                    type="text"
                    value={newStudent}
                    onChange={(e) => setNewStudent(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="fee-guard" className="block text-xs font-medium text-slate-700 mb-1">
                    Guardian Name
                  </label>
                  <input
                    id="fee-guard"
                    type="text"
                    value={newGuardian}
                    onChange={(e) => setNewGuardian(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fee-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    Parent Phone
                  </label>
                  <input
                    id="fee-phone"
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+91 98290 12345"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="fee-batch" className="block text-xs font-medium text-slate-700 mb-1">
                    Class / Batch
                  </label>
                  <input
                    id="fee-batch"
                    type="text"
                    value={newBatch}
                    onChange={(e) => setNewBatch(e.target.value)}
                    placeholder="Class 8-A / NEET Target"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fee-total" className="block text-xs font-medium text-slate-700 mb-1">
                    Total Fee (₹)
                  </label>
                  <input
                    id="fee-total"
                    type="number"
                    step="0.01"
                    value={newTotalFee}
                    onChange={(e) => setNewTotalFee(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="fee-paid" className="block text-xs font-medium text-slate-700 mb-1">
                    Already Paid (₹)
                  </label>
                  <input
                    id="fee-paid"
                    type="number"
                    step="0.01"
                    value={newPaid}
                    onChange={(e) => setNewPaid(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              {branches.length > 0 && (
                <div>
                  <label htmlFor="fee-branch" className="block text-xs font-medium text-slate-700 mb-1">
                    Branch
                  </label>
                  <select
                    id="fee-branch"
                    value={newBranchId || branches[0]?.id || ''}
                    onChange={(e) => setNewBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)} className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg">
                  Add to Ledger
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
