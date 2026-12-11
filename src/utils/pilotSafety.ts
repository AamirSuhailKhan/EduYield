import type { FeeAccountRecord, LeadRecord, OperatorTask } from './revenueLogic.ts';

export function asPaise(n: number): number {
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000 || Math.abs(n*100 - Math.round(n*100)) > 0.00001) throw new Error('Invalid money amount. Use up to two decimal places.');
  return Math.round(n * 100);
}
export function computePaymentPatch(account: FeeAccountRecord, amount: number, mode: FeeAccountRecord['paymentMode']) {
  const outstanding = asPaise(account.totalFee) - asPaise(account.concessionAmount) - asPaise(account.paidAmount);
  const payment = asPaise(amount);
  if (payment <= 0 || payment > outstanding) throw new Error('Payment exceeds outstanding amount or is zero. Refresh and retry.');
  const settled = payment === outstanding;
  return {
    paidAmount: (asPaise(account.paidAmount) + payment) / 100,
    paymentMode: mode,
    reconciliationStatus: 'Pending' as const,
    daysOverdue: settled ? 0 : account.daysOverdue,
    cadenceStage: account.holdSensitive ? 'Hold' : settled ? 'Settled' : account.cadenceStage,
    // A partial promise cannot safely be inferred fulfilled without a dedicated ledger.
    promiseStatus: account.promiseStatus,
  };
}
export function indiaDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata', year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function indiaHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Kolkata', hour:'2-digit',hourCycle:'h23'}).format(now));
}
export function overdueDays(due: string, now = new Date()): number {
  const date = Date.parse(due + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(date) || new Date(date).toISOString().slice(0,10) !== due) throw new Error('Invalid due date.');
  return Math.max(0, Math.floor((Date.parse(indiaDate(now) + 'T00:00:00Z') - date) / 86400000));
}
export function firstCallTask(lead: LeadRecord): OperatorTask {
  return {id: `task-${lead.id}`, instituteId: lead.instituteId, desk: 'admissions', entityId: lead.id, contactName: lead.guardianName, studentName: lead.studentName, phone: lead.phone, channel: 'Call', title: `First call — ${lead.courseInterest}`.slice(0,200), assignee: lead.assignedTo || 'Owner', dueAt: new Date(Date.parse(lead.createdAt)+300000).toISOString(), slaMinutes: 5, elapsedMinutes: 0, status:'Pending', priority:'Urgent', outcome:null, notes:'Manual review required. Verify permission and contact hours before calling.', preferredLanguage:lead.preferredLanguage};
}
export function validateFee(account: FeeAccountRecord) {
  if (asPaise(account.paidAmount)+asPaise(account.concessionAmount)>asPaise(account.totalFee)) throw new Error('Paid amount plus concessions exceeds total fee.');
  overdueDays(account.dueDate);
  if (!/^\+?[\d\s-]{10,24}$/.test(account.phone)) throw new Error('Invalid phone number.');
}

export function feeReviewTask(account: FeeAccountRecord, now = new Date()): OperatorTask | null {
  if (asPaise(account.totalFee) - asPaise(account.concessionAmount) - asPaise(account.paidAmount) <= 0) return null;
  const today = indiaDate(now);
  const overdue = overdueDays(account.dueDate, now);
  const nextWeek = new Date(Date.parse(today+'T00:00:00Z') + 7*86400000).toISOString().slice(0,10);
  if (!account.holdSensitive && account.dueDate > nextWeek && !(account.promiseStatus==='Active' && account.promiseDate && account.promiseDate<=today)) return null;
  return {id:`review-${account.id}-${today}`,instituteId:account.instituteId,desk:'fees',entityId:account.id,contactName:account.guardianName,studentName:account.studentName,phone:account.phone,channel:'Principal Review',title:account.holdSensitive?'Sensitive case: authorized review only':`Fee ledger review (${overdue} days overdue)`,assignee:'Owner',dueAt:new Date(Date.parse(today+'T00:00:00+05:30')+21*3600000).toISOString(),slaMinutes:720,elapsedMinutes:0,status:'Pending',priority:account.holdSensitive?'Urgent':'Normal',outcome:null,notes:'Review ledger and permission. No message or payment request is sent by this task.',preferredLanguage:account.preferredLanguage};
}

/**
 * Computes a validated concession/scholarship update using integer paise math.
 * Prevents concessions that exceed (totalFee - paidAmount) and enforces approver metadata.
 */
export function computeConcessionPatch(
  account: Pick<FeeAccountRecord, 'totalFee' | 'paidAmount' | 'holdSensitive' | 'cadenceStage'>,
  concessionAmount: number,
  reason: string,
  approver: string,
) {
  const totalPaise = asPaise(account.totalFee);
  const paidPaise = asPaise(account.paidAmount);
  const concessionPaise = asPaise(concessionAmount);
  const cleanReason = reason.trim().slice(0, 160);
  const cleanApprover = approver.trim().slice(0, 80);

  if (concessionPaise > 0 && (!cleanReason || !cleanApprover)) {
    throw new Error('Concession reason and approver name are required.');
  }
  if (concessionPaise + paidPaise > totalPaise) {
    throw new Error('Concession plus already paid amount cannot exceed total fee.');
  }
  const remainingPaise = totalPaise - concessionPaise - paidPaise;
  return {
    concessionAmount: concessionPaise / 100,
    concessionReason: concessionPaise > 0 ? cleanReason : null,
    concessionApprover: concessionPaise > 0 ? cleanApprover : null,
    cadenceStage: account.holdSensitive ? 'Hold' : remainingPaise === 0 ? 'Settled' : account.cadenceStage,
  };
}
