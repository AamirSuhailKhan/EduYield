import React, { useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BookMarked,
  Bus,
  CalendarClock,
  CheckCircle2,
  Download,
  Landmark,
  Lock,
} from 'lucide-react';
import { formatINR } from '../utils/revenueLogic';
import {
  exportExpensesCsv,
  exportPayrollRunCsv,
  exportTrialBalanceCsv,
  formatPaiseINR,
  type ErpAccountingPeriodLockRecord,
  type ErpExpenseRecord,
  type ErpPayrollProfileRecord,
  type ErpPayrollRunRecord,
  type ExpenseCategory,
  type ExpensePaymentMode,
  type TrialBalanceReport,
} from '../utils/accountingPayrollEngine';
import type {
  ErpLibraryBookRecord,
  ErpLibraryLoanRecord,
  ErpStaffLeaveRecord,
  ErpStudentRecord,
  ErpTransportAllocationRecord,
  ErpTransportRouteRecord,
} from '../utils/erpEngine';

function downloadCsvFile(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface OperationsViewProps {
  students: ErpStudentRecord[];
  staffLeaves: ErpStaffLeaveRecord[];
  libraryBooks: ErpLibraryBookRecord[];
  libraryLoans: ErpLibraryLoanRecord[];
  transportRoutes: ErpTransportRouteRecord[];
  transportAllocations: ErpTransportAllocationRecord[];
  activeSessionLabel?: string;
  expenses?: ErpExpenseRecord[];
  periodLocks?: ErpAccountingPeriodLockRecord[];
  trialBalance?: TrialBalanceReport | null;
  payrollProfiles?: ErpPayrollProfileRecord[];
  payrollRuns?: ErpPayrollRunRecord[];
  canWrite: boolean;
  canApproveLeaves: boolean;
  canViewAccounting?: boolean;
  canWriteAccounting?: boolean;
  canLockAccounting?: boolean;
  canViewPayroll?: boolean;
  canManagePayroll?: boolean;
  onCreateLeave: (payload: {
    staffName: string;
    leaveType: ErpStaffLeaveRecord['leaveType'];
    startDate: string;
    endDate: string;
    reason: string;
  }) => Promise<boolean>;
  onDecideLeave: (leaveId: string, status: 'approved' | 'rejected') => Promise<boolean>;
  onCreateBook: (payload: {
    isbn: string;
    title: string;
    author: string;
    category: string;
    totalCopies: number;
  }) => Promise<boolean>;
  onIssueBook: (payload: { bookId: string; studentId: string; dueDate: string }) => Promise<boolean>;
  onReturnBook: (loanId: string) => Promise<boolean>;
  onCreateRoute: (payload: {
    routeCode: string;
    routeName: string;
    vehicleNo: string;
    driverName: string;
    driverPhone: string;
    capacity: number;
    monthlyFeeInr: number;
  }) => Promise<boolean>;
  onAllocateTransport: (payload: { routeId: string; studentId: string; stopName: string }) => Promise<boolean>;
  onEndTransport: (allocationId: string) => Promise<boolean>;
  onCreateExpense?: (payload: {
    sessionLabel: string;
    expenseDate: string;
    category: ExpenseCategory;
    vendorName: string;
    description?: string;
    amountInr: number;
    paymentMode: ExpensePaymentMode;
    autoPost?: boolean;
  }) => Promise<boolean>;
  onDecideExpense?: (expenseId: string, status: 'approved' | 'posted' | 'rejected') => Promise<boolean>;
  onLockAccountingPeriod?: (payload: { periodKey: string; note?: string }) => Promise<boolean>;
  onUpsertPayrollProfile?: (payload: {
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
  }) => Promise<boolean>;
  onGeneratePayrollRun?: (payload: { monthKey: string; sessionLabel: string; note?: string }) => Promise<boolean>;
  onTransitionPayrollRun?: (runId: string, nextStatus: 'locked' | 'paid_recorded') => Promise<boolean>;
  getLastError?: () => string | null;
}

export const OperationsView: React.FC<OperationsViewProps> = ({
  students,
  staffLeaves,
  libraryBooks,
  libraryLoans,
  transportRoutes,
  transportAllocations,
  activeSessionLabel = '2026-27',
  expenses = [],
  periodLocks = [],
  trialBalance = null,
  payrollProfiles = [],
  payrollRuns = [],
  canWrite,
  canApproveLeaves,
  canViewAccounting = false,
  canWriteAccounting = false,
  canLockAccounting = false,
  canViewPayroll = false,
  canManagePayroll = false,
  onCreateLeave,
  onDecideLeave,
  onCreateBook,
  onIssueBook,
  onReturnBook,
  onCreateRoute,
  onAllocateTransport,
  onEndTransport,
  onCreateExpense,
  onDecideExpense,
  onLockAccountingPeriod,
  onUpsertPayrollProfile,
  onGeneratePayrollRun,
  onTransitionPayrollRun,
  getLastError,
}) => {
  const [section, setSection] = useState<'leaves' | 'library' | 'transport' | 'finance' | 'payroll'>('leaves');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Finance forms
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('Utilities & Rent');
  const [expVendor, setExpVendor] = useState('');
  const [expMode, setExpMode] = useState<ExpensePaymentMode>('Bank Transfer');
  const [expAmount, setExpAmount] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expAutoPost, setExpAutoPost] = useState(true);
  const [lockMonth, setLockMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [lockNote, setLockNote] = useState('Monthly ledger reconciled and frozen');

  // Payroll forms
  const [payStaffName, setPayStaffName] = useState('');
  const [payStaffEmail, setPayStaffEmail] = useState('');
  const [payDesignation, setPayDesignation] = useState('');
  const [payBasic, setPayBasic] = useState('35000');
  const [payHra, setPayHra] = useState('14000');
  const [payAllowances, setPayAllowances] = useState('6000');
  const [payPf, setPayPf] = useState('1800');
  const [payPt, setPayPt] = useState('200');
  const [payTds, setPayTds] = useState('1000');
  const [runMonth, setRunMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [selectedRunId, setSelectedRunId] = useState<string>(payrollRuns[0]?.id ?? '');

  // Leave form
  const [staffName, setStaffName] = useState('');
  const [leaveType, setLeaveType] = useState<ErpStaffLeaveRecord['leaveType']>('Casual');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');

  // Library forms
  const [bkTitle, setBkTitle] = useState('');
  const [bkAuthor, setBkAuthor] = useState('');
  const [bkIsbn, setBkIsbn] = useState('');
  const [bkCopies, setBkCopies] = useState('4');
  const [issueBookId, setIssueBookId] = useState(libraryBooks[0]?.id ?? '');
  const [issueStuId, setIssueStuId] = useState(students[0]?.id ?? '');
  const [issueDue, setIssueDue] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));

  // Transport forms
  const [rtCode, setRtCode] = useState('');
  const [rtName, setRtName] = useState('');
  const [rtVeh, setRtVeh] = useState('');
  const [rtDriver, setRtDriver] = useState('');
  const [rtCap, setRtCap] = useState('30');
  const [rtFee, setRtFee] = useState('1800');
  const [allocRouteId, setAllocRouteId] = useState(transportRoutes[0]?.id ?? '');
  const [allocStuId, setAllocStuId] = useState(students[0]?.id ?? '');
  const [allocStop, setAllocStop] = useState('');

  const runAction = async (fn: Promise<boolean>, okMsg: string) => {
    setFeedback(null);
    const ok = await fn;
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Action blocked by validation or capacity check.' });
      return false;
    }
    setFeedback({ ok: true, text: okMsg });
    return true;
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="nx-kicker">INSTITUTIONAL OPERATIONS & FINANCE DESK</span>
          <h1 className="text-xl font-bold text-slate-900 mt-1">
            {canViewAccounting || canViewPayroll
              ? 'Operations, Finance & Staff Payroll'
              : 'Staff Leave, Library & Transport'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Focused campus operations, integer-paise double-entry accounting subledger, and confidential payroll controls.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {([
            ['leaves', 'Staff Leaves', true],
            ['library', 'Library Loans', true],
            ['transport', 'Transport Routes', true],
            ['finance', 'Finance & Accounting', canViewAccounting],
            ['payroll', 'HR & Payroll', canViewPayroll],
          ] as const)
            .filter(([, , visible]) => visible)
            .map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setSection(key); setFeedback(null); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                section === key
                  ? 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div role="status" className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${feedback.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'}`}>
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {section === 'leaves' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarClock className="w-4 h-4" /> Leave Requests & Substitution Queue
            </h2>
            <div className="space-y-2.5 text-xs">
              {staffLeaves.map((lv) => (
                <div key={lv.id} className="p-3 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{lv.staffName} · {lv.leaveType} Leave</div>
                    <div className="font-mono-num text-slate-500">{lv.startDate} to {lv.endDate}</div>
                    <div className="text-slate-600 mt-0.5">{lv.reason}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2 py-0.5 rounded-full uppercase text-[10px] font-bold border border-slate-300 bg-slate-50">
                      {lv.status}
                    </span>
                    {canApproveLeaves && lv.status === 'pending' && (
                      <>
                        <button type="button" onClick={() => void runAction(onDecideLeave(lv.id, 'approved'), 'Leave approved. Schedule teacher substitutions if needed.')} className="px-2.5 py-1 rounded bg-[#c8fb73] text-[#1e2220] border border-[#1e2220] font-semibold">Approve</button>
                        <button type="button" onClick={() => void runAction(onDecideLeave(lv.id, 'rejected'), 'Leave request rejected.')} className="px-2.5 py-1 rounded border border-slate-300 bg-white">Reject</button>
                      </>
                    )}
                  </div>
                </div>
              ))}
              {staffLeaves.length === 0 && <p className="text-slate-500">No leave applications recorded yet.</p>}
            </div>
          </div>
          {canWrite && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  onCreateLeave({ staffName: staffName.trim(), leaveType, startDate, endDate, reason: leaveReason.trim() }),
                  'Leave request submitted for approval.',
                ).then((ok) => {
                  if (ok) { setStaffName(''); setLeaveReason(''); }
                });
              }}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs h-fit"
            >
              <h3 className="text-sm font-bold text-slate-900">Apply for Staff Leave</h3>
              <input required placeholder="Faculty / staff name" value={staffName} onChange={(e) => setStaffName(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as ErpStaffLeaveRecord['leaveType'])} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                <option value="Casual">Casual</option>
                <option value="Medical">Medical</option>
                <option value="Academic Duty">Academic Duty</option>
                <option value="Earned">Earned</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <input required placeholder="Reason / class handoff note" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Submit Leave Request</button>
            </form>
          )}
        </div>
      )}

      {section === 'library' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><BookMarked className="w-4 h-4" /> Book Catalogue</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr><th className="py-2 px-3">Title / Author</th><th className="py-2 px-3">ISBN</th><th className="py-2 px-3">Available</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {libraryBooks.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2 px-3"><strong>{b.title}</strong><div className="text-slate-500">{b.author} · {b.category}</div></td>
                        <td className="py-2 px-3 font-mono-num">{b.isbn}</td>
                        <td className="py-2 px-3 font-mono-num font-bold">{b.availableCopies} / {b.totalCopies}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900">Active & Returned Loans</h3>
              {libraryLoans.map((l) => (
                <div key={l.id} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <strong>{l.bookTitle}</strong> → {l.borrowerName}
                    <div className="font-mono-num text-slate-500">Issued {l.issuedDate} · Due {l.dueDate}</div>
                  </div>
                  {l.status !== 'returned' && canWrite ? (
                    <button type="button" onClick={() => void runAction(onReturnBook(l.id), 'Book copy returned to shelf stock.')} className="px-2.5 py-1 rounded bg-[#c8fb73] text-[#1e2220] border border-[#1e2220] font-semibold">
                      Mark Returned
                    </button>
                  ) : (
                    <span className="uppercase text-[10px] font-bold">{l.status}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {canWrite && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    onIssueBook({ bookId: issueBookId || libraryBooks[0]?.id, studentId: issueStuId || students[0]?.id, dueDate: issueDue }),
                    'Library book copy issued to student.',
                  );
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Issue Book Copy</h3>
                <select value={issueBookId} onChange={(e) => setIssueBookId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                  {libraryBooks.map((b) => <option key={b.id} value={b.id}>{b.title} ({b.availableCopies} avail.)</option>)}
                </select>
                <select value={issueStuId} onChange={(e) => setIssueStuId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                  {students.map((s) => <option key={s.id} value={s.id}>{s.studentName} ({s.admissionNo})</option>)}
                </select>
                <input type="date" required value={issueDue} onChange={(e) => setIssueDue(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Issue Copy</button>
              </form>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    onCreateBook({ isbn: bkIsbn.trim(), title: bkTitle.trim(), author: bkAuthor.trim(), category: 'Academic', totalCopies: Number(bkCopies) || 1 }),
                    'Book added to catalogue.',
                  ).then((ok) => {
                    if (ok) { setBkTitle(''); setBkAuthor(''); setBkIsbn(''); }
                  });
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Add Book Title</h3>
                <input required placeholder="Book title" value={bkTitle} onChange={(e) => setBkTitle(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <input required placeholder="Author" value={bkAuthor} onChange={(e) => setBkAuthor(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <div className="grid grid-cols-2 gap-2">
                  <input required placeholder="ISBN" value={bkIsbn} onChange={(e) => setBkIsbn(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                  <input type="number" min={1} max={500} required placeholder="Copies" value={bkCopies} onChange={(e) => setBkCopies(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                </div>
                <button type="submit" className="w-full py-2 font-semibold border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] rounded-lg">Add Title</button>
              </form>
            </div>
          )}
        </div>
      )}

      {section === 'transport' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Bus className="w-4 h-4" /> Bus Routes & Seat Capacity</h2>
                <span className="text-[11px] text-slate-500">Privacy note: real-time GPS child tracking excluded by policy.</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {transportRoutes.map((r) => {
                  const occ = transportAllocations.filter((a) => a.routeId === r.id && a.status === 'active').length;
                  return (
                    <div key={r.id} className="p-3.5 rounded-lg border border-slate-200 space-y-1">
                      <div className="font-mono-num text-[11px] text-slate-500">{r.routeCode} · {r.vehicleNo}</div>
                      <div className="font-bold text-slate-900">{r.routeName}</div>
                      <div>Driver: {r.driverName} ({r.driverPhone})</div>
                      <div className="flex justify-between pt-1 font-mono-num">
                        <span>Seats: <strong>{occ} / {r.capacity}</strong></span>
                        <span>Fee: <strong>{formatINR(r.monthlyFeeInr)}/mo</strong></span>
                      </div>
                    </div>
                  );
                })}
                {transportRoutes.length === 0 && <p className="text-xs text-slate-500">No transport routes configured.</p>}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900">Student Transport Allocations</h3>
              {transportAllocations.map((a) => (
                <div key={a.id} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2">
                  <span><strong>{a.studentName}</strong> · {a.routeCode} ({a.stopName})</span>
                  {a.status === 'active' && canWrite ? (
                    <button type="button" onClick={() => void runAction(onEndTransport(a.id), 'Transport allocation ended cleanly.')} className="px-2.5 py-1 rounded border border-slate-300 bg-white font-medium">
                      End Pass
                    </button>
                  ) : (
                    <span className="uppercase text-[10px] font-bold">{a.status}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {canWrite && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    onAllocateTransport({ routeId: allocRouteId || transportRoutes[0]?.id, studentId: allocStuId || students[0]?.id, stopName: allocStop.trim() }),
                    'Student allocated to transport route.',
                  ).then((ok) => { if (ok) setAllocStop(''); });
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Allocate Student Pass</h3>
                <select value={allocRouteId} onChange={(e) => setAllocRouteId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                  {transportRoutes.map((r) => <option key={r.id} value={r.id}>{r.routeCode} — {r.routeName}</option>)}
                </select>
                <select value={allocStuId} onChange={(e) => setAllocStuId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                  {students.map((s) => <option key={s.id} value={s.id}>{s.studentName} ({s.admissionNo})</option>)}
                </select>
                <input required placeholder="Boarding stop name" value={allocStop} onChange={(e) => setAllocStop(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Assign Route</button>
              </form>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(
                    onCreateRoute({
                      routeCode: rtCode.trim(),
                      routeName: rtName.trim(),
                      vehicleNo: rtVeh.trim(),
                      driverName: rtDriver.trim(),
                      driverPhone: '+91 90000 00090',
                      capacity: Number(rtCap) || 30,
                      monthlyFeeInr: Number(rtFee) || 0,
                    }),
                    'Transport route added.',
                  ).then((ok) => { if (ok) { setRtCode(''); setRtName(''); setRtVeh(''); setRtDriver(''); } });
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Add Bus Route</h3>
                <div className="grid grid-cols-2 gap-2">
                  <input required placeholder="Code (RT-02)" value={rtCode} onChange={(e) => setRtCode(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                  <input required placeholder="Vehicle no" value={rtVeh} onChange={(e) => setRtVeh(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                </div>
                <input required placeholder="Route description" value={rtName} onChange={(e) => setRtName(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <input required placeholder="Driver name" value={rtDriver} onChange={(e) => setRtDriver(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={1} max={200} required placeholder="Seats" value={rtCap} onChange={(e) => setRtCap(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                  <input type="number" min={0} required placeholder="Monthly fee ₹" value={rtFee} onChange={(e) => setRtFee(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                </div>
                <button type="submit" className="w-full py-2 font-semibold border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] rounded-lg">Save Route</button>
              </form>
            </div>
          )}
        </div>
      )}

      {section === 'finance' && canViewAccounting && (
        <div className="space-y-6">
          {trialBalance && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-slate-500">Fee Collections Recorded</div>
                  <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPaiseINR(trialBalance.feeCollectedPaise)}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    Receivable: {formatPaiseINR(trialBalance.feeReceivablePaise)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-slate-500">Posted Operating Expenses</div>
                  <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPaiseINR(trialBalance.postedExpensesPaise)}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    {expenses.filter((e) => e.status === 'posted').length} posted voucher(s)
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-slate-500">Payroll Recorded Outflow</div>
                  <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPaiseINR(trialBalance.payrollNetPaidPaise)}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    Gross Run Total: {formatPaiseINR(trialBalance.payrollAccruedOrPaidGrossPaise)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-slate-500">Net Cash & Bank Control</div>
                  <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPaiseINR(trialBalance.cashAndBankNetPaise)}
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-700">
                    {trialBalance.balanced ? 'Balanced Double-Entry (Dr = Cr)' : 'Unbalanced'}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Landmark className="w-4 h-4" /> Double-Entry Trial Balance (Draft Subledger)
                    </h2>
                    <p className="text-[11px] text-amber-800 mt-0.5">{trialBalance.disclaimer}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => downloadCsvFile(`eduyield-trial-balance-${activeSessionLabel}.csv`, exportTrialBalanceCsv(trialBalance))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Export Trial Balance CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadCsvFile(`eduyield-expenses-${activeSessionLabel}.csv`, exportExpensesCsv(expenses))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Export Expense Book
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Code</th>
                        <th className="py-2 px-3">Ledger Account</th>
                        <th className="py-2 px-3">Class</th>
                        <th className="py-2 px-3 text-right">Debit</th>
                        <th className="py-2 px-3 text-right">Credit</th>
                        <th className="py-2 px-3 text-right">Net Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono-num">
                      {trialBalance.lines.map((line) => (
                        <tr key={line.accountCode}>
                          <td className="py-2 px-3 font-semibold">{line.accountCode}</td>
                          <td className="py-2 px-3 font-sans font-medium text-slate-900">{line.accountName}</td>
                          <td className="py-2 px-3 font-sans text-slate-600">{line.accountType}</td>
                          <td className="py-2 px-3 text-right">{formatPaiseINR(line.debitPaise)}</td>
                          <td className="py-2 px-3 text-right">{formatPaiseINR(line.creditPaise)}</td>
                          <td className="py-2 px-3 text-right font-semibold">{formatPaiseINR(line.netPaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-mono-num font-bold">
                      <tr>
                        <td colSpan={3} className="py-2 px-3 font-sans">Total Debits vs Credits ({trialBalance.balanced ? 'Reconciled' : 'Check'})</td>
                        <td className="py-2 px-3 text-right">{formatPaiseINR(trialBalance.totalDebitsPaise)}</td>
                        <td className="py-2 px-3 text-right">{formatPaiseINR(trialBalance.totalCreditsPaise)}</td>
                        <td className="py-2 px-3 text-right">{formatPaiseINR(trialBalance.totalDebitsPaise - trialBalance.totalCreditsPaise)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Cash & Expense Vouchers ({expenses.length})</h3>
              <div className="space-y-2 text-xs">
                {expenses.map((exp) => (
                  <div key={exp.id} className="p-3 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">
                        <span className="font-mono-num mr-1.5">{exp.voucherNo}</span> · {exp.vendorName}
                      </div>
                      <div className="text-slate-600">
                        {exp.category} · {exp.expenseDate} · {exp.paymentMode}
                        {exp.description ? ` — ${exp.description}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num font-bold text-slate-900">{formatPaiseINR(exp.amountPaise)}</span>
                      <span className="px-2 py-0.5 rounded-full uppercase text-[10px] font-bold border border-slate-300 bg-slate-50">
                        {exp.status}
                      </span>
                      {canWriteAccounting && onDecideExpense && exp.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void runAction(onDecideExpense(exp.id, 'posted'), `Voucher ${exp.voucherNo} posted to subledger.`)}
                            className="px-2 py-1 rounded bg-[#c8fb73] text-[#1e2220] border border-[#1e2220] font-semibold"
                          >
                            Approve & Post
                          </button>
                          <button
                            type="button"
                            onClick={() => void runAction(onDecideExpense(exp.id, 'rejected'), `Voucher ${exp.voucherNo} rejected.`)}
                            className="px-2 py-1 rounded border border-slate-300 bg-white"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {expenses.length === 0 && <p className="text-slate-500">No expense vouchers logged yet.</p>}
              </div>
            </div>

            <div className="space-y-4">
              {canWriteAccounting && onCreateExpense && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(
                      onCreateExpense({
                        sessionLabel: activeSessionLabel,
                        expenseDate: expDate,
                        category: expCategory,
                        vendorName: expVendor.trim(),
                        description: expDesc.trim() || undefined,
                        amountInr: Number(expAmount) || 0,
                        paymentMode: expMode,
                        autoPost: expAutoPost,
                      }),
                      'Expense voucher recorded cleanly.',
                    ).then((ok) => {
                      if (ok) { setExpVendor(''); setExpAmount(''); setExpDesc(''); }
                    });
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
                >
                  <h3 className="text-sm font-bold text-slate-900">Record Expense Voucher</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" aria-label="Expense voucher date" required value={expDate} onChange={(e) => setExpDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                    <input type="number" min={1} required placeholder="Amount INR" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                  </div>
                  <select aria-label="Expense category" value={expCategory} onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                    <option value="Utilities & Rent">Utilities & Rent</option>
                    <option value="Salaries & Stipends">Salaries & Stipends</option>
                    <option value="Transport Fuel & Maintenance">Transport Fuel & Maintenance</option>
                    <option value="Academic & Library">Academic & Library</option>
                    <option value="Marketing & Admissions">Marketing & Admissions</option>
                    <option value="General Admin">General Admin</option>
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input required placeholder="Vendor / Payee" value={expVendor} onChange={(e) => setExpVendor(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                    <select aria-label="Expense payment mode" value={expMode} onChange={(e) => setExpMode(e.target.value as ExpensePaymentMode)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="UPI">UPI</option>
                      <option value="Cash">Cash</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                  <input placeholder="Narration / Bill reference" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                  <label className="flex items-center gap-2 text-slate-700">
                    <input type="checkbox" checked={expAutoPost} onChange={(e) => setExpAutoPost(e.target.checked)} />
                    Post directly to Cash & Expense Book
                  </label>
                  <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Save Expense Voucher</button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Lock className="w-4 h-4" /> Locked Accounting Months ({periodLocks.length})
                </h3>
                {periodLocks.map((lk) => (
                  <div key={lk.id} className="p-2 rounded border border-slate-200 bg-slate-50 font-mono-num">
                    <strong>{lk.periodKey}</strong> · {lk.note}
                  </div>
                ))}
                {canLockAccounting && onLockAccountingPeriod && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runAction(
                        onLockAccountingPeriod({ periodKey: lockMonth, note: lockNote.trim() }),
                        `Accounting period ${lockMonth} frozen against retroactive edits.`,
                      );
                    }}
                    className="space-y-2 pt-1"
                  >
                    <input type="month" aria-label="Accounting month to lock" required value={lockMonth} onChange={(e) => setLockMonth(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                    <input value={lockNote} onChange={(e) => setLockNote(e.target.value)} placeholder="Period close note" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                    <button type="submit" className="w-full py-2 font-semibold border border-[#1e2220] bg-[#dcd6ff] text-[#1e2220] rounded-lg">
                      Freeze Period
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'payroll' && canViewPayroll && (
        <div className="space-y-6">
          <div className="p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-700 flex items-center justify-between gap-2">
            <span>
              <strong>Payroll Confidentiality Guard:</strong> Staff salary profiles and payslip runs are strictly blocked (HTTP 403) from Teacher, Counsellor, and Guardian accounts.
            </span>
            <span className="font-mono-num font-semibold text-slate-900">{payrollProfiles.length} active profile(s)</span>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Banknote className="w-4 h-4" /> Monthly Payroll Runs ({payrollRuns.length})
                </h2>
                {payrollRuns.length > 0 && (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        aria-label="Select payroll month run"
                        value={selectedRunId || payrollRuns[0]?.id}
                        onChange={(e) => setSelectedRunId(e.target.value)}
                        className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white font-mono-num font-semibold"
                      >
                        {payrollRuns.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.monthKey} · {r.staffCount} staff · Net {formatPaiseINR(r.totalNetPaise)} [{r.status}]
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const activeRun = payrollRuns.find((r) => r.id === selectedRunId) || payrollRuns[0];
                        if (!activeRun) return null;
                        return (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => downloadCsvFile(`eduyield-payroll-${activeRun.monthKey}.csv`, exportPayrollRunCsv(activeRun))}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-semibold"
                            >
                              <Download className="w-3.5 h-3.5" /> Export Payroll CSV
                            </button>
                            {canManagePayroll && onTransitionPayrollRun && activeRun.status === 'draft' && (
                              <button
                                type="button"
                                onClick={() => void runAction(onTransitionPayrollRun(activeRun.id, 'locked'), `Locked ${activeRun.monthKey} payroll run.`)}
                                className="px-3 py-1.5 rounded-lg bg-[#c8fb73] text-[#1e2220] border border-[#1e2220] font-semibold"
                              >
                                Lock Payroll
                              </button>
                            )}
                            {canManagePayroll && onTransitionPayrollRun && activeRun.status === 'locked' && (
                              <button
                                type="button"
                                onClick={() => void runAction(onTransitionPayrollRun(activeRun.id, 'paid_recorded'), `Recorded payout for ${activeRun.monthKey} payroll.`)}
                                className="px-3 py-1.5 rounded-lg text-white bg-[#0F4C3A] font-semibold"
                              >
                                Record Payout
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    {(() => {
                      const activeRun = payrollRuns.find((r) => r.id === selectedRunId) || payrollRuns[0];
                      if (!activeRun) return null;
                      return (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-3">Staff</th>
                                <th className="py-2 px-3 text-right">Gross</th>
                                <th className="py-2 px-3 text-right">PF+PT+TDS</th>
                                <th className="py-2 px-3 text-right">Net Pay</th>
                                <th className="py-2 px-3">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono-num">
                              {activeRun.items.map((it) => (
                                <tr key={it.id}>
                                  <td className="py-2 px-3 font-sans">
                                    <strong>{it.staffName}</strong>
                                    <div className="text-[11px] text-slate-500">{it.designation}</div>
                                  </td>
                                  <td className="py-2 px-3 text-right">{formatPaiseINR(it.grossPaise)}</td>
                                  <td className="py-2 px-3 text-right">
                                    {formatPaiseINR(it.pfDeductionPaise + it.ptDeductionPaise + it.tdsDeductionPaise + it.leaveDeductionPaise)}
                                  </td>
                                  <td className="py-2 px-3 text-right font-bold">{formatPaiseINR(it.netPayPaise)}</td>
                                  <td className="py-2 px-3 font-sans uppercase text-[10px] font-bold">{it.payoutStatus}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs">
                <h3 className="text-sm font-bold text-slate-900">Staff Compensation Profiles</h3>
                <div className="divide-y divide-slate-100">
                  {payrollProfiles.map((p) => (
                    <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong>{p.staffName}</strong> · {p.designation} ({p.department})
                        <div className="font-mono-num text-[11px] text-slate-500">
                          {p.staffEmail} {p.bankAccountMasked ? `· ${p.bankAccountMasked}` : ''}
                        </div>
                      </div>
                      <div className="font-mono-num text-right">
                        <strong>Gross {formatPaiseINR(p.basicPaise + p.hraPaise + p.allowancesPaise)}</strong>
                        <div className="text-[11px] text-slate-500">
                          Deductions {formatPaiseINR(p.pfDeductionPaise + p.ptDeductionPaise + p.tdsDeductionPaise)}
                        </div>
                      </div>
                    </div>
                  ))}
                  {payrollProfiles.length === 0 && <p className="text-slate-500">No staff payroll profiles saved yet.</p>}
                </div>
              </div>
            </div>

            {canManagePayroll && (
              <div className="space-y-4">
                {onGeneratePayrollRun && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runAction(
                        onGeneratePayrollRun({ monthKey: runMonth, sessionLabel: activeSessionLabel }),
                        `Generated draft payroll run for ${runMonth}.`,
                      );
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
                  >
                    <h3 className="text-sm font-bold text-slate-900">Generate Monthly Payroll Run</h3>
                    <input type="month" aria-label="Payroll run month" required value={runMonth} onChange={(e) => setRunMonth(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                    <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Generate Draft Run</button>
                  </form>
                )}

                {onUpsertPayrollProfile && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runAction(
                        onUpsertPayrollProfile({
                          staffName: payStaffName.trim(),
                          staffEmail: payStaffEmail.trim(),
                          designation: payDesignation.trim(),
                          basicInr: Number(payBasic) || 0,
                          hraInr: Number(payHra) || 0,
                          allowancesInr: Number(payAllowances) || 0,
                          pfDeductionInr: Number(payPf) || 0,
                          ptDeductionInr: Number(payPt) || 0,
                          tdsDeductionInr: Number(payTds) || 0,
                        }),
                        'Staff salary profile saved cleanly.',
                      ).then((ok) => {
                        if (ok) { setPayStaffName(''); setPayStaffEmail(''); setPayDesignation(''); }
                      });
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
                  >
                    <h3 className="text-sm font-bold text-slate-900">Add / Update Salary Profile</h3>
                    <input required placeholder="Staff full name" value={payStaffName} onChange={(e) => setPayStaffName(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                    <input required type="email" placeholder="Staff institutional email" value={payStaffEmail} onChange={(e) => setPayStaffEmail(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                    <input required placeholder="Designation (e.g. TGT Science)" value={payDesignation} onChange={(e) => setPayDesignation(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                    <div className="grid grid-cols-3 gap-2">
                      <input type="number" min={0} required placeholder="Basic" value={payBasic} onChange={(e) => setPayBasic(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                      <input type="number" min={0} placeholder="HRA" value={payHra} onChange={(e) => setPayHra(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                      <input type="number" min={0} placeholder="Allow." value={payAllowances} onChange={(e) => setPayAllowances(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input type="number" min={0} placeholder="PF" value={payPf} onChange={(e) => setPayPf(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                      <input type="number" min={0} placeholder="PT" value={payPt} onChange={(e) => setPayPt(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                      <input type="number" min={0} placeholder="TDS" value={payTds} onChange={(e) => setPayTds(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                    </div>
                    <button type="submit" className="w-full py-2 font-semibold border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] rounded-lg">Save Salary Profile</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
