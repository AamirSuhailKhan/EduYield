import type { FeeAccountRecord } from './revenueLogic.ts';

export type AcademicEventType = 'Holiday' | 'Exam' | 'PTM' | 'Workshop' | 'Event';

export interface ErpAcademicEventRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  title: string;
  eventType: AcademicEventType;
  eventDate: string;
  endDate: string;
  affectsAttendance: boolean;
  description: string;
  createdBy: string;
  createdAt: string;
}

export type ExpenseCategory =
  | 'Salaries & Stipends'
  | 'Utilities & Rent'
  | 'Transport Fuel & Maintenance'
  | 'Academic & Library'
  | 'Marketing & Admissions'
  | 'General Admin';

export type ExpensePaymentMode = 'Bank Transfer' | 'UPI' | 'Cash' | 'Cheque';
export type ExpenseStatus = 'pending' | 'approved' | 'posted' | 'rejected';

export interface ErpExpenseRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  voucherNo: string;
  expenseDate: string;
  category: ExpenseCategory;
  vendorName: string;
  description: string;
  amountPaise: number;
  paymentMode: ExpensePaymentMode;
  accountCode: string;
  status: ExpenseStatus;
  recordedBy: string;
  approvedBy?: string;
  createdAt: string;
  approvedAt?: string;
}

export interface ErpAccountingPeriodLockRecord {
  id: string;
  instituteId: string;
  periodKey: string; // YYYY-MM
  lockedBy: string;
  lockedAt: string;
  note: string;
}

export interface ErpPayrollProfileRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  staffName: string;
  staffEmail: string;
  designation: string;
  department: string;
  bankAccountMasked: string;
  panMasked: string;
  basicPaise: number;
  hraPaise: number;
  allowancesPaise: number;
  pfDeductionPaise: number;
  ptDeductionPaise: number;
  tdsDeductionPaise: number;
  active: boolean;
  updatedAt: string;
}

export type PayrollRunStatus = 'draft' | 'locked' | 'paid_recorded';

export interface ErpPayrollItemRecord {
  id: string;
  instituteId: string;
  runId: string;
  profileId: string;
  staffName: string;
  designation: string;
  basicPaise: number;
  hraPaise: number;
  allowancesPaise: number;
  grossPaise: number;
  pfDeductionPaise: number;
  ptDeductionPaise: number;
  tdsDeductionPaise: number;
  leaveDeductionPaise: number;
  netPayPaise: number;
  payoutStatus: 'pending' | 'paid_recorded';
}

export interface ErpPayrollRunRecord {
  id: string;
  instituteId: string;
  monthKey: string; // YYYY-MM
  sessionLabel: string;
  status: PayrollRunStatus;
  staffCount: number;
  totalGrossPaise: number;
  totalDeductionsPaise: number;
  totalNetPaise: number;
  generatedBy: string;
  lockedBy?: string;
  createdAt: string;
  lockedAt?: string;
  note: string;
  items: ErpPayrollItemRecord[];
}

export interface TrialBalanceLine {
  accountCode: string;
  accountName: string;
  accountType: 'Asset' | 'Liability' | 'Income' | 'Contra-Income' | 'Expense';
  debitPaise: number;
  creditPaise: number;
  netPaise: number; // Debit - Credit
}

export interface TrialBalanceReport {
  sessionLabel: string | 'All';
  totalDebitsPaise: number;
  totalCreditsPaise: number;
  balanced: boolean;
  feeBilledGrossPaise: number;
  concessionsPaise: number;
  feeCollectedPaise: number;
  feeReceivablePaise: number;
  postedExpensesPaise: number;
  payrollAccruedOrPaidGrossPaise: number;
  payrollNetPaidPaise: number;
  cashAndBankNetPaise: number;
  caSignOffRequired: true;
  disclaimer: string;
  lines: TrialBalanceLine[];
}

export function inrToPaise(inr: number): number {
  if (!Number.isFinite(inr)) return 0;
  return Math.max(0, Math.round(inr * 100));
}

export function paiseToInr(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function formatPaiseINR(paise: number): string {
  const inr = Math.round(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(inr);
}

export function extractPeriodKey(isoDate: string): string {
  const m = /^(\d{4}-\d{2})/.exec(String(isoDate || '').trim());
  if (!m) {
    const err = new Error('Invalid date format; expected YYYY-MM-DD or YYYY-MM.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'INVALID_PERIOD_DATE';
    throw err;
  }
  return m[1];
}

export function findHolidayOnDate(
  events: ErpAcademicEventRecord[],
  schoolDate: string,
  sessionLabel?: string,
): ErpAcademicEventRecord | null {
  const cleanDate = String(schoolDate || '').slice(0, 10);
  if (!cleanDate) return null;
  return (
    events.find(
      (ev) =>
        ev.eventType === 'Holiday' &&
        ev.affectsAttendance &&
        (!sessionLabel || ev.sessionLabel === sessionLabel) &&
        cleanDate >= ev.eventDate &&
        cleanDate <= ev.endDate,
    ) || null
  );
}

export function computePayrollItemAmounts(params: {
  profile: ErpPayrollProfileRecord;
  unpaidLeaveDays?: number;
  workingDaysInMonth?: number;
}) {
  const basicPaise = Math.max(0, Math.round(params.profile.basicPaise));
  const hraPaise = Math.max(0, Math.round(params.profile.hraPaise));
  const allowancesPaise = Math.max(0, Math.round(params.profile.allowancesPaise));
  const grossPaise = basicPaise + hraPaise + allowancesPaise;

  const workingDays = Math.max(1, Math.round(params.workingDaysInMonth ?? 26));
  const unpaidDays = Math.max(0, Math.min(workingDays, params.unpaidLeaveDays ?? 0));
  const leaveDeductionPaise = unpaidDays > 0 ? Math.round((grossPaise * unpaidDays) / workingDays) : 0;

  const pfDeductionPaise = Math.max(0, Math.round(params.profile.pfDeductionPaise));
  const ptDeductionPaise = Math.max(0, Math.round(params.profile.ptDeductionPaise));
  const tdsDeductionPaise = Math.max(0, Math.round(params.profile.tdsDeductionPaise));
  const rawDeductions = pfDeductionPaise + ptDeductionPaise + tdsDeductionPaise + leaveDeductionPaise;
  const boundedLeave = rawDeductions > grossPaise
    ? Math.max(0, grossPaise - (pfDeductionPaise + ptDeductionPaise + tdsDeductionPaise))
    : leaveDeductionPaise;
  const totalDeductions = Math.min(
    grossPaise,
    pfDeductionPaise + ptDeductionPaise + tdsDeductionPaise + boundedLeave,
  );
  const netPayPaise = grossPaise - totalDeductions;

  return {
    basicPaise,
    hraPaise,
    allowancesPaise,
    grossPaise,
    pfDeductionPaise,
    ptDeductionPaise,
    tdsDeductionPaise,
    leaveDeductionPaise: boundedLeave,
    netPayPaise,
  };
}

export function buildDoubleEntryTrialBalance(params: {
  feeAccounts: FeeAccountRecord[];
  expenses: ErpExpenseRecord[];
  payrollRuns: ErpPayrollRunRecord[];
  sessionLabel?: string;
}): TrialBalanceReport {
  const sessionFilter = params.sessionLabel && params.sessionLabel !== 'All' ? params.sessionLabel : 'All';

  let feeBilledGrossPaise = 0;
  let concessionsPaise = 0;
  let feeCollectedPaise = 0;

  for (const acc of params.feeAccounts) {
    const gross = inrToPaise(acc.totalFee || 0);
    const concession = Math.min(gross, inrToPaise(acc.concessionAmount || 0));
    const maxCollectible = Math.max(0, gross - concession);
    const paid = Math.min(maxCollectible, inrToPaise(acc.paidAmount || 0));
    feeBilledGrossPaise += gross;
    concessionsPaise += concession;
    feeCollectedPaise += paid;
  }

  const postedExpenses = params.expenses.filter(
    (exp) => exp.status === 'posted' && (sessionFilter === 'All' || exp.sessionLabel === sessionFilter),
  );
  const postedExpensesPaise = postedExpenses.reduce((sum, exp) => sum + Math.max(0, Math.round(exp.amountPaise)), 0);

  const committedPayrollRuns = params.payrollRuns.filter(
    (run) => run.status !== 'draft' && (sessionFilter === 'All' || run.sessionLabel === sessionFilter),
  );
  const payrollAccruedOrPaidGrossPaise = committedPayrollRuns.reduce(
    (sum, run) => sum + Math.max(0, Math.round(run.totalGrossPaise)),
    0,
  );
  const payrollStatutoryPayablePaise = committedPayrollRuns.reduce(
    (sum, run) => sum + Math.max(0, Math.round(run.totalDeductionsPaise)),
    0,
  );
  const payrollNetPaidPaise = committedPayrollRuns
    .filter((run) => run.status === 'paid_recorded')
    .reduce((sum, run) => sum + Math.max(0, Math.round(run.totalNetPaise)), 0);
  const payrollNetPayablePaise = committedPayrollRuns
    .filter((run) => run.status === 'locked')
    .reduce((sum, run) => sum + Math.max(0, Math.round(run.totalNetPaise)), 0);

  // Build exact balanced double-entry accounts:
  // 1) Billing: Dr 1200 Receivables, Cr 4010 Tuition Income
  // 2) Concessions: Dr 4090 Concessions (Contra), Cr 1200 Receivables
  // 3) Collections: Dr 1010 Cash & Bank, Cr 1200 Receivables
  // 4) Expenses (posted): Dr 5020 Institutional Expenses, Cr 1010 Cash & Bank
  // 5) Payroll (locked/paid): Dr 5010 Staff Salaries, Cr 2110 Statutory Payable + Cr 2120/1010 Net Pay
  const lines: TrialBalanceLine[] = [
    {
      accountCode: '1010',
      accountName: 'Cash & Institutional Bank Control',
      accountType: 'Asset',
      debitPaise: feeCollectedPaise,
      creditPaise: postedExpensesPaise + payrollNetPaidPaise,
      netPaise: feeCollectedPaise - (postedExpensesPaise + payrollNetPaidPaise),
    },
    {
      accountCode: '1200',
      accountName: 'Student Fee Receivables',
      accountType: 'Asset',
      debitPaise: feeBilledGrossPaise,
      creditPaise: concessionsPaise + feeCollectedPaise,
      netPaise: feeBilledGrossPaise - (concessionsPaise + feeCollectedPaise),
    },
    {
      accountCode: '2110',
      accountName: 'Statutory Payroll Deductions Payable (PF/PT/TDS)',
      accountType: 'Liability',
      debitPaise: 0,
      creditPaise: payrollStatutoryPayablePaise,
      netPaise: -payrollStatutoryPayablePaise,
    },
    {
      accountCode: '2120',
      accountName: 'Accrued Staff Salaries Payable (Locked Unpaid)',
      accountType: 'Liability',
      debitPaise: 0,
      creditPaise: payrollNetPayablePaise,
      netPaise: -payrollNetPayablePaise,
    },
    {
      accountCode: '4010',
      accountName: 'Tuition & Coaching Fee Income',
      accountType: 'Income',
      debitPaise: 0,
      creditPaise: feeBilledGrossPaise,
      netPaise: -feeBilledGrossPaise,
    },
    {
      accountCode: '4090',
      accountName: 'Approved Concessions & Scholarships (Contra)',
      accountType: 'Contra-Income',
      debitPaise: concessionsPaise,
      creditPaise: 0,
      netPaise: concessionsPaise,
    },
    {
      accountCode: '5010',
      accountName: 'Staff Salaries & Academic Payroll Expense',
      accountType: 'Expense',
      debitPaise: payrollAccruedOrPaidGrossPaise,
      creditPaise: 0,
      netPaise: payrollAccruedOrPaidGrossPaise,
    },
    {
      accountCode: '5020',
      accountName: 'Institutional Operating Expenses',
      accountType: 'Expense',
      debitPaise: postedExpensesPaise,
      creditPaise: 0,
      netPaise: postedExpensesPaise,
    },
  ];

  const totalDebitsPaise = lines.reduce((sum, l) => sum + l.debitPaise, 0);
  const totalCreditsPaise = lines.reduce((sum, l) => sum + l.creditPaise, 0);
  const feeReceivablePaise = Math.max(0, feeBilledGrossPaise - concessionsPaise - feeCollectedPaise);
  const cashAndBankNetPaise = feeCollectedPaise - postedExpensesPaise - payrollNetPaidPaise;

  return {
    sessionLabel: sessionFilter,
    totalDebitsPaise,
    totalCreditsPaise,
    balanced: totalDebitsPaise === totalCreditsPaise,
    feeBilledGrossPaise,
    concessionsPaise,
    feeCollectedPaise,
    feeReceivablePaise,
    postedExpensesPaise,
    payrollAccruedOrPaidGrossPaise,
    payrollNetPaidPaise,
    cashAndBankNetPaise,
    caSignOffRequired: true,
    disclaimer:
      'Internal accounting subledger draft only — requires Chartered Accountant sign-off before statutory GST/ITR/TDS filing (LB-04).',
    lines,
  };
}

export function neutralizeSpreadsheetFormula(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportTrialBalanceCsv(report: TrialBalanceReport): string {
  const headers = ['Account Code', 'Account Name', 'Type', 'Debit (INR)', 'Credit (INR)', 'Net Balance (INR)'];
  const rows = report.lines.map((l) => [
    neutralizeSpreadsheetFormula(l.accountCode),
    neutralizeSpreadsheetFormula(l.accountName),
    neutralizeSpreadsheetFormula(l.accountType),
    paiseToInr(l.debitPaise).toFixed(2),
    paiseToInr(l.creditPaise).toFixed(2),
    paiseToInr(l.netPaise).toFixed(2),
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportExpensesCsv(expenses: ErpExpenseRecord[]): string {
  const headers = ['Voucher No', 'Date', 'Category', 'Vendor', 'Description', 'Amount (INR)', 'Mode', 'Status'];
  const rows = expenses.map((e) => [
    neutralizeSpreadsheetFormula(e.voucherNo),
    neutralizeSpreadsheetFormula(e.expenseDate),
    neutralizeSpreadsheetFormula(e.category),
    neutralizeSpreadsheetFormula(e.vendorName),
    neutralizeSpreadsheetFormula(e.description),
    paiseToInr(e.amountPaise).toFixed(2),
    neutralizeSpreadsheetFormula(e.paymentMode),
    neutralizeSpreadsheetFormula(e.status),
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportPayrollRunCsv(run: ErpPayrollRunRecord): string {
  const headers = [
    'Month',
    'Staff Name',
    'Designation',
    'Basic (INR)',
    'HRA (INR)',
    'Allowances (INR)',
    'Gross (INR)',
    'PF (INR)',
    'PT (INR)',
    'TDS (INR)',
    'Leave Deduction (INR)',
    'Net Pay (INR)',
    'Status',
  ];
  const rows = run.items.map((it) => [
    neutralizeSpreadsheetFormula(run.monthKey),
    neutralizeSpreadsheetFormula(it.staffName),
    neutralizeSpreadsheetFormula(it.designation),
    paiseToInr(it.basicPaise).toFixed(2),
    paiseToInr(it.hraPaise).toFixed(2),
    paiseToInr(it.allowancesPaise).toFixed(2),
    paiseToInr(it.grossPaise).toFixed(2),
    paiseToInr(it.pfDeductionPaise).toFixed(2),
    paiseToInr(it.ptDeductionPaise).toFixed(2),
    paiseToInr(it.tdsDeductionPaise).toFixed(2),
    paiseToInr(it.leaveDeductionPaise).toFixed(2),
    paiseToInr(it.netPayPaise).toFixed(2),
    neutralizeSpreadsheetFormula(it.payoutStatus),
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
