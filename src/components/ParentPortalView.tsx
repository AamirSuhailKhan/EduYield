import React, { useEffect, useMemo, useState } from 'react';
import { Receipt, CalendarClock, ShieldAlert, MessageSquareHeart, CheckCircle2, QrCode, Download } from 'lucide-react';
import { computeFeeDue, formatINR, formatReceiptText, type FeeAccountRecord } from '../utils/revenueLogic';
import type { PaymentReceipt } from '../lib/firestoreStore';
import type { ParentSupportRequest } from '../utils/tenantEngine';
import {
  allocatePaidToInstallments,
  buildInstallmentSchedule,
  type FeeInstallmentPlanItem,
} from '../utils/installmentEngine';
import { tenantApi } from '../lib/tenantApiClient';

interface ParentPortalViewProps {
  instituteId?: string;
  instituteName: string;
  isDemo: boolean;
  isServerRbac?: boolean;
  accounts: FeeAccountRecord[];
  payments: PaymentReceipt[];
  persistedRequests?: ParentSupportRequest[];
  demoInstallmentPlans?: Record<string, { count: number; startDate: string }>;
  onSubmitParentRequest: (
    account: FeeAccountRecord,
    type: 'callback' | 'payment_plan' | 'dispute' | 'assistance',
    message: string,
  ) => void;
}

interface LocalParentReq {
  id: string;
  studentAccountId: string;
  studentName: string;
  type: 'callback' | 'payment_plan' | 'dispute' | 'assistance';
  message: string;
  createdAt: string;
}

export const ParentPortalView: React.FC<ParentPortalViewProps> = ({
  instituteId,
  instituteName,
  isDemo,
  isServerRbac = false,
  accounts,
  payments,
  persistedRequests = [],
  demoInstallmentPlans,
  onSubmitParentRequest,
}) => {
  const [selectedAccountId, setSelectedAccountId] = useState<string>(accounts[0]?.id ?? '');
  const [reqType, setReqType] = useState<'callback' | 'payment_plan' | 'dispute' | 'assistance'>('payment_plan');
  const [reqMessage, setReqMessage] = useState('');
  const [reqError, setReqError] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [submittedReqs, setSubmittedReqs] = useState<LocalParentReq[]>([]);
  const [prefWa, setPrefWa] = useState(true);
  const [prefSms, setPrefSms] = useState(false);
  const [prefVoice, setPrefVoice] = useState(true);
  const [prefNotice, setPrefNotice] = useState<string | null>(null);
  const [installmentItems, setInstallmentItems] = useState<FeeInstallmentPlanItem[]>([]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null,
    [accounts, selectedAccountId],
  );

  useEffect(() => {
    if (!activeAccount) {
      setInstallmentItems([]);
      return;
    }
    if (!isServerRbac || !instituteId) {
      const plan = demoInstallmentPlans?.[activeAccount.id];
      if (!plan) {
        setInstallmentItems([]);
        return;
      }
      try {
        const schedule = buildInstallmentSchedule({
          totalFee: activeAccount.totalFee,
          concessionAmount: activeAccount.concessionAmount,
          count: plan.count,
          startDate: plan.startDate,
        });
        setInstallmentItems(
          allocatePaidToInstallments({
            schedule,
            paidAmount: activeAccount.paidAmount,
          }),
        );
      } catch {
        setInstallmentItems([]);
      }
      return;
    }
    let active = true;
    void tenantApi
      .getParentSummary(instituteId, activeAccount.id)
      .then((res) => {
        if (!active) return;
        if (res.preferences) {
          setPrefWa(res.preferences.whatsappOptIn);
          setPrefSms(res.preferences.smsOptIn);
          setPrefVoice(res.preferences.voiceOptIn);
        }
        setInstallmentItems(res.installments?.items ?? []);
      })
      .catch(() => {
        if (active) setInstallmentItems([]);
      });
    return () => {
      active = false;
    };
  }, [isServerRbac, instituteId, activeAccount, demoInstallmentPlans]);

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAccount) return;
    if (isServerRbac && instituteId) {
      try {
        await tenantApi.updateParentPreferences(instituteId, {
          studentAccountId: activeAccount.id,
          whatsappOptIn: prefWa,
          smsOptIn: prefSms,
          voiceOptIn: prefVoice,
        });
        setPrefNotice('Communication preferences saved to consent log.');
      } catch (err) {
        setPrefNotice(err instanceof Error ? err.message : 'Unable to save preferences.');
      }
    } else {
      setPrefNotice('Preview updated (sign in with guardian account to persist preferences).');
    }
  }

  const accountReceipts = useMemo(
    () => (activeAccount ? payments.filter((p) => p.accountId === activeAccount.id) : []),
    [payments, activeAccount],
  );

  const visibleRequests = useMemo(() => {
    if (!activeAccount) return [];
    const serverItems = persistedRequests
      .filter((r) => r.studentAccountId === activeAccount.id)
      .map((r) => ({
        id: r.id,
        studentName: activeAccount.studentName,
        type: r.type,
        message: r.message,
        status: r.status,
        resolutionNote: r.resolutionNote,
        createdAt: r.createdAt,
      }));
    const localItems = submittedReqs
      .filter(
        (r) =>
          r.studentAccountId === activeAccount.id &&
          !serverItems.some((s) => s.message === r.message && s.type === r.type),
      )
      .map((r) => ({
        id: r.id,
        studentName: r.studentName,
        type: r.type,
        message: r.message,
        status: 'open' as const,
        resolutionNote: undefined,
        createdAt: r.createdAt,
      }));
    return [...serverItems, ...localItems];
  }, [activeAccount, persistedRequests, submittedReqs]);

  function downloadReceipt(r: PaymentReceipt) {
    if (!activeAccount) return;
    const text = formatReceiptText(r, activeAccount, instituteName);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-${r.reference}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function downloadOfficialPdf(r: PaymentReceipt) {
    if (!activeAccount || !instituteId || !isServerRbac || isDemo) return;
    setPdfError(null);
    try {
      const pdfBlob = await tenantApi.downloadReceiptPdf(instituteId, r.id);
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `eduyield-receipt-${r.reference}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Official PDF receipt is unavailable.');
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAccount) return;
    const clean = reqMessage.trim();
    if (!clean) {
      setReqError('Please enter details for your callback, payment plan, or fee dispute.');
      return;
    }
    setReqError(null);
    onSubmitParentRequest(activeAccount, reqType, clean);
    setSubmittedReqs((prev) => [
      {
        id: `preq-${Date.now()}`,
        studentAccountId: activeAccount.id,
        studentName: activeAccount.studentName,
        type: reqType,
        message: clean,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setReqMessage('');
  }

  return (
    <div className="ey-view studio-parentportal space-y-6">
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            View your fee statement, receipts and support options ({isDemo ? 'Sample family records' : 'Guardian view'}) · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            Parent & Guardian Fee Portal
          </h1>
        </div>
        {accounts.length > 0 && (
          <div className="w-full md:w-72">
            <label htmlFor="parent-student-select" className="block text-xs font-medium text-slate-600 mb-1">
              {isDemo ? 'Preview Student Record' : 'Select student'}
            </label>
            <select
              id="parent-student-select"
              value={activeAccount?.id ?? ''}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.studentName} ({a.classBatch}) — {a.guardianName}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {!activeAccount ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          No fee account available to preview. Add a student account in Fee Desk first.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Student Fee Statement & Receipts */}
          <div className="lg:col-span-7 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500">
                    {activeAccount.classBatch} · {activeAccount.termLabel}
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 mt-0.5">{activeAccount.studentName}</h2>
                  <p className="text-xs text-slate-600">Guardian: {activeAccount.guardianName}</p>
                </div>
                <span
                  className={`ey-stage-pill ${
                    computeFeeDue(activeAccount) === 0
                      ? 'is-good'
                      : activeAccount.holdSensitive
                        ? 'is-progress'
                        : 'is-new'
                  }`}
                >
                  {computeFeeDue(activeAccount) === 0
                    ? 'Settled'
                    : activeAccount.holdSensitive
                      ? 'Support Review Active'
                      : `Due ${activeAccount.dueDate}`}
                </span>
              </div>

              <div className="ey-family-balances grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Total Fee</div>
                  <div className="font-mono-num font-semibold text-slate-900 mt-1">
                    {formatINR(activeAccount.totalFee)}
                  </div>
                </div>
                <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Concession</div>
                  <div className="font-mono-num font-semibold text-emerald-700 mt-1">
                    {formatINR(activeAccount.concessionAmount)}
                  </div>
                </div>
                <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Recorded Paid</div>
                  <div className="font-mono-num font-semibold text-slate-900 mt-1">
                    {formatINR(activeAccount.paidAmount)}
                  </div>
                </div>
                <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Balance Due</div>
                  <div className="font-mono-num font-semibold text-red-700 mt-1">
                    {formatINR(computeFeeDue(activeAccount))}
                  </div>
                </div>
              </div>

              {computeFeeDue(activeAccount) > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-slate-700">
                  <QrCode className="w-4 h-4 text-[#0F4C3A] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900">Direct-to-School Payment Links Pending Gateway Activation:</strong>{' '}
                    Please pay only via {instituteName}’s official verified school bank/UPI counter and share your UTR reference.
                  </div>
                </div>
              )}

              {activeAccount.holdSensitive && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    Automated reminders are paused for this account while the Principal/accounts team reviews your request.
                  </div>
                </div>
              )}
            </section>

            {/* Receipts */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Receipt className="w-4 h-4 text-[#0F4C3A]" />
                Payment History & Receipts ({accountReceipts.length})
              </div>
              {pdfError && (
                <div role="alert" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  {pdfError}
                </div>
              )}
              {accountReceipts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {activeAccount.paidAmount > 0
                    ? `Opening / prior paid balance of ${formatINR(activeAccount.paidAmount)} recorded on ledger (${activeAccount.reconciliationStatus}).`
                    : 'No receipts recorded yet.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                  {accountReceipts.map((r) => (
                    <div key={r.id} className="p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-slate-900 font-mono-num">Ref: {r.reference}</div>
                        <div className="text-slate-500">
                          {r.mode} · {r.source === 'manual' ? 'Manual entry (pending verification)' : 'Gateway verified'}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="font-mono-num font-semibold text-emerald-700">{formatINR(r.amount)}</div>
                        <button
                          type="button"
                          onClick={() => downloadReceipt(r)}
                          aria-label={`Download receipt ${r.reference}`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50"
                        >
                          <Download className="w-3 h-3" />
                          Receipt
                        </button>
                        {!isDemo && isServerRbac && instituteId && (
                          <button
                            type="button"
                            onClick={() => void downloadOfficialPdf(r)}
                            aria-label={`Download official PDF receipt ${r.reference}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F4C3A] border border-[#0F4C3A]/30 rounded hover:bg-emerald-50"
                          >
                            <Download className="w-3 h-3" />
                            PDF
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right: Callback, Dispute & Payment Plan Request */}
          <div className="lg:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <MessageSquareHeart className="w-4 h-4 text-[#0F4C3A]" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Request Support or Dispute</h2>
                  <p className="text-xs text-slate-500">
                    Raise a fee dispute (automatically pauses reminders), ask for an instalment plan, or request a callback.
                  </p>
                </div>
              </div>

              {reqError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                  {reqError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="parent-req-type" className="block font-medium text-slate-700 mb-1">
                    Request Type
                  </label>
                  <select
                    id="parent-req-type"
                    value={reqType}
                    onChange={(e) => setReqType(e.target.value as LocalParentReq['type'])}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="payment_plan">Request 2/3-Part Payment Plan</option>
                    <option value="dispute">Raise Payment / Balance Dispute (Pauses Reminders)</option>
                    <option value="callback">Request Polite Callback (Preferred Time)</option>
                    <option value="assistance">General Fee / Receipt Assistance</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="parent-req-msg" className="block font-medium text-slate-700 mb-1">
                    Details for Accounts / Principal Desk
                  </label>
                  <textarea
                    id="parent-req-msg"
                    rows={3}
                    maxLength={600}
                    value={reqMessage}
                    onChange={(e) => setReqMessage(e.target.value)}
                    placeholder="e.g. Paid ₹10,000 via UPI on Dec 10, UTR #... or requesting 2 instalments due to salary date."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
                >
                  <CalendarClock className="w-4 h-4" />
                  Submit Guardian Request
                </button>
              </form>

              {visibleRequests.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                  <div className="font-semibold text-slate-700">Guardian Requests & Status</div>
                  {visibleRequests.map((r) => (
                    <div key={r.id} className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 space-y-1">
                      <div className="flex items-center justify-between font-semibold text-emerald-900">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {r.studentName} · {r.type}
                        </span>
                        <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-white border border-emerald-200">
                          {r.status}
                        </span>
                      </div>
                      <p className="text-emerald-800">{r.message}</p>
                      {r.resolutionNote && (
                        <p className="text-[11px] text-slate-700 bg-white/80 rounded px-2 py-1">
                          Resolution: {r.resolutionNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {installmentItems.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">Approved Installment Schedule</h2>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                  {installmentItems.map((it) => (
                    <div key={it.installmentNumber} className="p-2.5 flex items-center justify-between font-mono-num">
                      <span>
                        Installment #{it.installmentNumber} · Due {it.dueDate}
                      </span>
                      <span>
                        {formatINR(it.amountDue)} · <strong>{it.status}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Communication Preferences (DPDP Opt-Out)</h2>
                <p className="text-xs text-slate-500">Control which official channels may be used for fee updates.</p>
              </div>
              <form onSubmit={(e) => void handleSavePreferences(e)} className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-4">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={prefWa} onChange={(e) => setPrefWa(e.target.checked)} />
                    WhatsApp Updates
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={prefSms} onChange={(e) => setPrefSms(e.target.checked)} />
                    SMS Reminders
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={prefVoice} onChange={(e) => setPrefVoice(e.target.checked)} />
                    Voice Callbacks
                  </label>
                </div>
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Save Communication Preferences
                </button>
                {prefNotice && <p className="text-emerald-800">{prefNotice}</p>}
              </form>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
