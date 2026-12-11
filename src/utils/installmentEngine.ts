import { asPaise, indiaDate } from './pilotSafety.ts';

export type InstallmentStatus = 'Paid' | 'Partial' | 'Due' | 'Overdue';

export interface FeeInstallmentPlanItem {
  installmentNumber: number;
  dueDate: string;
  amountDue: number;
  paidAmount: number;
  remainingAmount: number;
  status: InstallmentStatus;
}

function addDaysIso(baseDateYmd: string, daysToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseDateYmd);
  if (!match) throw new Error('Installment start date must be YYYY-MM-DD.');
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(dt.getTime())) throw new Error('Invalid installment start date.');
  dt.setUTCDate(dt.getUTCDate() + daysToAdd);
  return dt.toISOString().slice(0, 10);
}

/**
 * Splits net fee obligation (totalFee - concessionAmount) into `count` exact integer-paise
 * installments, placing any remainder paise on the last installment so totals never drift.
 */
export function buildInstallmentSchedule(params: {
  totalFee: number;
  concessionAmount: number;
  count: number;
  startDate: string;
  intervalDays?: number;
}): Array<{ installmentNumber: number; dueDate: string; amountDue: number }> {
  const count = Math.trunc(params.count);
  if (!Number.isFinite(count) || count < 1 || count > 12) {
    throw new Error('Installment count must be between 1 and 12.');
  }
  const intervalDays = Math.trunc(params.intervalDays ?? 30);
  if (!Number.isFinite(intervalDays) || intervalDays < 7 || intervalDays > 365) {
    throw new Error('Installment interval must be between 7 and 365 days.');
  }

  const netPaise = asPaise(params.totalFee) - asPaise(params.concessionAmount);
  if (netPaise < 0) {
    throw new Error('Concession cannot exceed total fee.');
  }

  const basePaise = Math.floor(netPaise / count);
  const remainderPaise = netPaise - basePaise * count;

  const schedule: Array<{ installmentNumber: number; dueDate: string; amountDue: number }> = [];
  for (let i = 0; i < count; i++) {
    const itemPaise = i === count - 1 ? basePaise + remainderPaise : basePaise;
    schedule.push({
      installmentNumber: i + 1,
      dueDate: addDaysIso(params.startDate, i * intervalDays),
      amountDue: itemPaise / 100,
    });
  }
  return schedule;
}

/** Allocates cumulative paid amount chronologically across an installment schedule using exact paise. */
export function allocatePaidToInstallments(params: {
  schedule: Array<{ installmentNumber: number; dueDate: string; amountDue: number }>;
  paidAmount: number;
  asOfDate?: string;
}): FeeInstallmentPlanItem[] {
  let remainingPaidPaise = asPaise(params.paidAmount);
  const asOf = params.asOfDate ?? indiaDate();

  return params.schedule.map((inst) => {
    const duePaise = asPaise(inst.amountDue);
    const appliedPaise = Math.min(duePaise, Math.max(0, remainingPaidPaise));
    remainingPaidPaise -= appliedPaise;
    const remPaise = duePaise - appliedPaise;

    let status: InstallmentStatus;
    if (remPaise === 0) {
      status = 'Paid';
    } else if (appliedPaise > 0) {
      status = inst.dueDate < asOf ? 'Overdue' : 'Partial';
    } else {
      status = inst.dueDate < asOf ? 'Overdue' : 'Due';
    }

    return {
      installmentNumber: inst.installmentNumber,
      dueDate: inst.dueDate,
      amountDue: duePaise / 100,
      paidAmount: appliedPaise / 100,
      remainingAmount: remPaise / 100,
      status,
    };
  });
}
