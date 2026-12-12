export type DeskType = 'admissions' | 'fees' | 'both';
export type UserRole = 'Owner' | 'Principal' | 'Counsellor' | 'Caller' | 'Accountant' | 'Teacher';

export type LeadStage =
  | 'New'
  | 'Contacted'
  | 'Demo Booked'
  | 'Visit Scheduled'
  | 'Demo Attended'
  | 'Application Started'
  | 'Fee Discussion'
  | 'Admitted'
  | 'Deferred -> Nurture'
  | 'Lost'
  | 'Nurture';

export type LeadSource =
  | 'Meta Ads'
  | 'Google Ads'
  | 'Walk-in QR'
  | 'Missed Call'
  | 'Referral'
  | 'Scholarship Test';

export type LeadTemperature = 'Hot' | 'Warm' | 'Cold';

export type DecisionMaker = 'Parent' | 'Student' | 'Both';

export type AgeingBucket = 'Current' | '1-15 Days' | '16-30 Days' | '31-60 Days' | '60+ Days';

export type PaymentMode = 'UPI' | 'Razorpay Link' | 'UPI AutoPay' | 'Bank Transfer' | 'Cheque' | 'Cash';

export type ReconciliationStatus = 'Matched' | 'Pending' | 'Mismatch';

export type PromiseStatus = 'None' | 'Active' | 'Kept' | 'Missed';

export type TaskStatus = 'Pending' | 'Completed' | 'Escalated';

export type TaskChannel = 'Call' | 'WhatsApp' | 'SMS' | 'Principal Review';

export interface Institute {
  id: string;
  name: string;
  city: string;
  segment: 'Coaching' | 'School' | 'Preschool' | 'Skill Institute';
  deskMode: DeskType;
  monthlyAdSpend: number;
  avgAdmissionValue: number;
  activeStudents: number;
  retainerFee: number;
  performanceRate: number; // e.g., 0.04 for 4%
}

export interface LeadRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  studentName: string;
  guardianName: string;
  phone: string;
  courseInterest: string;
  source: LeadSource;
  campaign: string;
  stage: LeadStage;
  temperature: LeadTemperature;
  decisionMaker: DecisionMaker;
  assignedTo: string;
  createdAt: string; // ISO string
  firstContactedAt: string | null; // ISO string
  responseMinutes: number | null;
  demoSlot: string | null;
  feeValue: number;
  lostReason: string | null;
  preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
  lastNote: string;
}

export interface FeeAccountRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  studentName: string;
  guardianName: string;
  phone: string;
  classBatch: string;
  termLabel: string;
  totalFee: number;
  concessionAmount: number;
  concessionReason: string | null;
  concessionApprover: string | null;
  paidAmount: number;
  dueDate: string; // YYYY-MM-DD
  daysOverdue: number;
  paymentMode: PaymentMode;
  reconciliationStatus: ReconciliationStatus;
  autoPayEnrolled: boolean;
  holdSensitive: boolean;
  holdReason: string | null;
  promiseStatus: PromiseStatus;
  promiseDate: string | null;
  promiseAmount: number | null;
  preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
  cadenceStage: string; // e.g. 'T-7', 'T-2', 'Due', 'T+3', 'T+7', 'T+15', 'T+30', 'Settled'
  lastOutboundAt: string | null;
}

export interface OperatorTask {
  id: string;
  instituteId: string;
  desk: 'admissions' | 'fees';
  entityId: string;
  contactName: string;
  studentName: string;
  phone: string;
  channel: TaskChannel;
  title: string;
  assignee: string;
  dueAt: string; // ISO string
  slaMinutes: number;
  elapsedMinutes: number;
  status: TaskStatus;
  priority: 'Urgent' | 'High' | 'Normal';
  outcome: string | null;
  notes: string;
  preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
}

export interface TimelineInteraction {
  id: string;
  instituteId: string;
  entityId: string;
  entityType: 'lead' | 'fee';
  channel: 'Call' | 'WhatsApp' | 'SMS' | 'Payment' | 'Audit' | 'Escalation';
  actor: string;
  outcome: string;
  summary: string;
  timestamp: string;
}

export interface MessageTemplate {
  id: string;
  desk: 'admissions' | 'fees';
  name: string;
  cadenceStep: string;
  channel: 'WhatsApp' | 'SMS' | 'Call Script';
  language: 'English' | 'Hindi';
  tone: string;
  approvalStatus: 'Approved' | 'Pending Review';
  body: string;
}

export interface SlaEvaluation {
  status: 'Met' | 'Within SLA' | 'Warning' | 'Breached';
  label: string;
  minutes: number;
}

export interface ComplianceCheckResult {
  allowed: boolean;
  reasons: string[];
}

export interface AdmissionsMetrics {
  totalLeads: number;
  contactedWithinSla: number;
  slaComplianceRate: number;
  avgResponseMinutes: number;
  demosBooked: number;
  demosAttended: number;
  demoAttendanceRate: number;
  admissionsCount: number;
  conversionRate: number;
  admissionRevenue: number;
  costPerLead: number;
  costPerAdmission: number;
}

export interface FeeMetrics {
  totalBilled: number;
  totalConcessions: number;
  netCollectible: number;
  totalCollected: number;
  totalOutstanding: number;
  collectionEfficiency: number;
  overdueAccounts: number;
  sensitiveHoldCount: number;
  autoPayRate: number;
  promiseKeptRate: number;
  mismatchedPayments: number;
  ageingBuckets: Record<AgeingBucket, { count: number; amount: number }>;
}

export interface CsvImportAuditResult {
  importedCount: number;
  duplicateCount: number;
  estimatedLeakageValue: number;
  rows: Record<string, string>[];
}

/**
 * Formats Indian Rupee amounts cleanly with Lakhs / Crores or Indian comma grouping.
 */
export function formatINR(amount: number, compact = false): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const sign = safeAmount < 0 ? '-' : '';
  const abs = Math.abs(safeAmount);

  if (compact) {
    if (abs >= 10000000) {
      return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
    }
    if (abs >= 100000) {
      return `${sign}₹${(abs / 100000).toFixed(2)}L`;
    }
    if (abs >= 1000) {
      return `${sign}₹${(abs / 1000).toFixed(1)}k`;
    }
  }

  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

/**
 * Evaluates 5-minute Lead Response SLA status.
 */
export function evaluateLeadSla(
  lead: Pick<LeadRecord, 'firstContactedAt' | 'responseMinutes' | 'createdAt'>,
  now: Date = new Date(),
  slaTargetMinutes = 5,
): SlaEvaluation {
  if (lead.firstContactedAt !== null && lead.responseMinutes !== null) {
    const mins = Math.max(0, Math.ceil(lead.responseMinutes));
    if (mins <= slaTargetMinutes) {
      return { status: 'Met', label: `Met (${mins}m)`, minutes: mins };
    }
    return { status: 'Breached', label: `Late (${mins}m)`, minutes: mins };
  }

  const created = new Date(lead.createdAt).getTime();
  const elapsed = Math.max(0, Math.ceil((now.getTime() - created) / 60000));
  if (elapsed > slaTargetMinutes) {
    return { status: 'Breached', label: `Breached (${elapsed}m)`, minutes: elapsed };
  }
  if (elapsed >= Math.max(1, slaTargetMinutes - 2)) {
    return { status: 'Warning', label: `${slaTargetMinutes - elapsed}m left`, minutes: elapsed };
  }
  return { status: 'Within SLA', label: `${slaTargetMinutes - elapsed}m left`, minutes: elapsed };
}

/**
 * Classifies a fee account into the standard school ageing buckets.
 */
export function classifyAgeingBucket(daysOverdue: number, outstandingAmount: number): AgeingBucket {
  if (outstandingAmount <= 0 || daysOverdue <= 0) return 'Current';
  if (daysOverdue <= 15) return '1-15 Days';
  if (daysOverdue <= 30) return '16-30 Days';
  if (daysOverdue <= 60) return '31-60 Days';
  return '60+ Days';
}

/**
 * Computes net due amount for a fee account.
 */
export function computeFeeDue(account: Pick<FeeAccountRecord, 'totalFee' | 'concessionAmount' | 'paidAmount'>): number {
  const net = (Math.round(account.totalFee * 100) - Math.round(account.concessionAmount * 100) - Math.round(account.paidAmount * 100)) / 100;
  return Math.max(0, net);
}

/**
 * Enforces Section 7.1 & 7.5 Operating Playbook Rules:
 * - Never message between 9 PM (21:00) and 8 AM (08:00)
 * - Stop immediately if parent is on Hold / Sensitive Case list
 * - Max 1 outbound attempt per channel per calendar day
 */
export function canContactParent(params: {
  holdSensitive: boolean;
  localHour: number; // 0-23
  outboundCountTodayOnChannel: number;
}): ComplianceCheckResult {
  const reasons: string[] = [];

  if (params.holdSensitive) {
    reasons.push('Account is flagged Hold (Sensitive Case) — Principal-only contact required.');
  }
  if (!Number.isInteger(params.localHour) || params.localHour >= 21 || params.localHour < 8) {
    reasons.push('Quiet hours active (9:00 PM – 8:00 AM) — Outbound reminders blocked.');
  }
  if (!Number.isInteger(params.outboundCountTodayOnChannel) || params.outboundCountTodayOnChannel < 0 || params.outboundCountTodayOnChannel >= 1) {
    reasons.push('Daily frequency cap reached (max 1 outbound attempt per channel per day).');
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

/**
 * Computes Admissions Desk KPIs for an institute.
 */
export function computeAdmissionsMetrics(
  leads: LeadRecord[],
  monthlyAdSpend: number,
  slaTargetMinutes = 5,
): AdmissionsMetrics {
  const totalLeads = leads.length;
  const contacted = leads.filter((l) => l.responseMinutes !== null);
  const contactedWithinSla = contacted.filter((l) => (l.responseMinutes ?? Infinity) <= slaTargetMinutes).length;
  const avgResponseMinutes =
    contacted.length > 0
      ? Number((contacted.reduce((sum, l) => sum + (l.responseMinutes ?? 0), 0) / contacted.length).toFixed(1))
      : 0;

  const demosBooked = leads.filter((l) =>
    ['Demo Booked', 'Visit Scheduled', 'Demo Attended', 'Application Started', 'Fee Discussion', 'Admitted'].includes(
      l.stage,
    ),
  ).length;
  const demosAttended = leads.filter((l) =>
    ['Demo Attended', 'Application Started', 'Fee Discussion', 'Admitted'].includes(l.stage),
  ).length;
  const admittedLeads = leads.filter((l) => l.stage === 'Admitted');
  const admissionsCount = admittedLeads.length;
  const admissionRevenue = admittedLeads.reduce((sum, l) => sum + l.feeValue, 0);

  return {
    totalLeads,
    contactedWithinSla,
    slaComplianceRate: contacted.length > 0 ? Math.round((contactedWithinSla / contacted.length) * 100) : 0,
    avgResponseMinutes,
    demosBooked,
    demosAttended,
    demoAttendanceRate: demosBooked > 0 ? Math.round((demosAttended / demosBooked) * 100) : 0,
    admissionsCount,
    conversionRate: totalLeads > 0 ? Number(((admissionsCount / totalLeads) * 100).toFixed(1)) : 0,
    admissionRevenue,
    costPerLead: totalLeads > 0 ? Math.round(monthlyAdSpend / totalLeads) : 0,
    costPerAdmission: admissionsCount > 0 ? Math.round(monthlyAdSpend / admissionsCount) : 0,
  };
}

/**
 * Computes Fee Desk KPIs and Ageing Buckets for an institute.
 */
export function computeFeeMetrics(accounts: FeeAccountRecord[]): FeeMetrics {
  const buckets: Record<AgeingBucket, { count: number; amount: number }> = {
    Current: { count: 0, amount: 0 },
    '1-15 Days': { count: 0, amount: 0 },
    '16-30 Days': { count: 0, amount: 0 },
    '31-60 Days': { count: 0, amount: 0 },
    '60+ Days': { count: 0, amount: 0 },
  };

  let totalBilled = 0;
  let totalConcessions = 0;
  let totalCollected = 0;
  let totalOutstanding = 0;
  let overdueAccounts = 0;
  let sensitiveHoldCount = 0;
  let autoPayCount = 0;
  let promisesResolved = 0;
  let promisesKept = 0;
  let mismatchedPayments = 0;

  for (const acc of accounts) {
    const due = computeFeeDue(acc);
    totalBilled += acc.totalFee;
    totalConcessions += acc.concessionAmount;
    totalCollected += acc.paidAmount;
    totalOutstanding += due;

    if (due > 0 && acc.daysOverdue > 0) {
      overdueAccounts += 1;
    }
    if (acc.holdSensitive) {
      sensitiveHoldCount += 1;
    }
    if (acc.autoPayEnrolled) {
      autoPayCount += 1;
    }
    if (acc.reconciliationStatus === 'Mismatch') {
      mismatchedPayments += 1;
    }
    if (acc.promiseStatus === 'Kept' || acc.promiseStatus === 'Missed') {
      promisesResolved += 1;
      if (acc.promiseStatus === 'Kept') promisesKept += 1;
    }

    const bucket = classifyAgeingBucket(acc.daysOverdue, due);
    buckets[bucket].count += 1;
    buckets[bucket].amount += due;
  }

  const netCollectible = Math.max(0, totalBilled - totalConcessions);
  const collectionEfficiency =
    netCollectible > 0 ? Number(((totalCollected / netCollectible) * 100).toFixed(1)) : 0;

  return {
    totalBilled,
    totalConcessions,
    netCollectible,
    totalCollected,
    totalOutstanding,
    collectionEfficiency,
    overdueAccounts,
    sensitiveHoldCount,
    autoPayRate: accounts.length > 0 ? Math.round((autoPayCount / accounts.length) * 100) : 0,
    promiseKeptRate: promisesResolved > 0 ? Math.round((promisesKept / promisesResolved) * 100) : 100,
    mismatchedPayments,
    ageingBuckets: buckets,
  };
}

/**
 * Generates the daily 3-line Founder / Principal WhatsApp Digest described in Section 3 (Shared Layer).
 */
export function buildDailyFounderDigest(
  institute: Institute,
  admissions: AdmissionsMetrics,
  fees: FeeMetrics,
): string {
  const line1 = `Admissions: ${admissions.totalLeads} active leads · ${admissions.admissionsCount} admitted (${admissions.conversionRate}% conv, avg response ${admissions.avgResponseMinutes}m).`;
  const line2 = `Fees: ${formatINR(fees.totalCollected, true)} collected (${fees.collectionEfficiency}% efficiency) · ${fees.promiseKeptRate}% promise-to-pay kept.`;
  const holdLabel = fees.sensitiveHoldCount === 1 ? 'principal-hold case' : 'principal-hold cases';
  const line3 = `Attention: ${formatINR(fees.totalOutstanding, true)} outstanding across ${fees.overdueAccounts} overdue accounts (${fees.sensitiveHoldCount} ${holdLabel}).`;
  return `${institute.name} — Daily Revenue Desk Digest\n1) ${line1}\n2) ${line2}\n3) ${line3}`;
}

export const MAX_CSV_IMPORT_BYTES = 1_000_000;
export const MAX_CSV_IMPORT_ROWS = 500;

/** Returns true if a text cell starts with spreadsheet formula trigger characters (=, +, -, @, tab, CR). */
export function hasFormulaInjectionPrefix(value: unknown): boolean {
  const raw = value === null || value === undefined ? '' : String(value);
  return /^[=+\-@\t\r]/.test(raw);
}

function parseRawCsvRows(csvText: string): string[][] {
  const byteSize = typeof Buffer !== 'undefined' ? Buffer.byteLength(csvText, 'utf8') : csvText.length;
  if (byteSize > MAX_CSV_IMPORT_BYTES) {
    throw new Error('CSV exceeds 1 MB maximum import limit. Split into smaller files.');
  }
  const parsed: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const input = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const pushField = () => {
    row.push(field.trim());
    field = '';
    closed = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some(Boolean)) parsed.push(row);
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else {
        field += c;
      }
    } else if (c === ',') {
      pushField();
    } else if (c === '\n' || c === '\r') {
      pushRow();
    } else if (c === '"' && !field && !closed) {
      quoted = true;
    } else if (closed && /\s/.test(c)) {
      continue;
    } else if (c === '"' || closed) {
      throw new Error('Malformed CSV quote.');
    } else {
      field += c;
    }
  }
  if (quoted) throw new Error('Unclosed CSV quote.');
  if (field || row.length || closed) pushRow();
  if (parsed.length - 1 > MAX_CSV_IMPORT_ROWS) {
    throw new Error(`CSV exceeds ${MAX_CSV_IMPORT_ROWS} row limit per upload. Split into smaller batches.`);
  }
  return parsed;
}

function serializeCsvCellRaw(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Applies interactive column mappings to arbitrary CRM/ERP CSV headers, skipping
 * unmapped/ignored columns and preserving quoted commas/newlines.
 */
export function remapCsvColumns(csvText: string, mapping: Record<string, string>): string {
  const parsed = parseRawCsvRows(csvText);
  if (parsed.length === 0) return csvText;
  const rawHeaders = parsed[0];
  const keptIndices: number[] = [];
  const nextHeaders: string[] = [];
  for (let i = 0; i < rawHeaders.length; i++) {
    const raw = rawHeaders[i];
    const target = (mapping[raw] ?? raw).trim().toLowerCase().replace(/\s+/g, '_');
    if (!target || target === '__ignore__') continue;
    keptIndices.push(i);
    nextHeaders.push(target);
  }
  if (nextHeaders.length === 0) {
    throw new Error('At least one CSV column must be mapped before analyzing.');
  }
  if (new Set(nextHeaders).size !== nextHeaders.length) {
    throw new Error('Two CSV columns cannot map to the same EduYield field.');
  }
  const lines = [nextHeaders.map(serializeCsvCellRaw).join(',')];
  for (let r = 1; r < parsed.length; r++) {
    const row = parsed[r];
    if (row.length !== rawHeaders.length) {
      throw new Error(`CSV row ${r + 1} has the wrong number of columns.`);
    }
    lines.push(keptIndices.map((idx) => serializeCsvCellRaw(row[idx] ?? '')).join(','));
  }
  return lines.join('\n');
}

/**
 * Canonicalizes Indian mobile numbers across formats (+91, 91, leading 0, spaces, dashes).
 * Strips non-digits, removes leading 91 (when 12 digits) or 0 (when 11 digits),
 * and validates /^[6-9]\d{9}$/. Returns canonical 10-digit string or null.
 */
export function normalizeIndianMobile(phone: string): string | null {
  const trimmed = String(phone || '').trim();
  if (!trimmed || !/^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/**
 * Returns read-only duplicate guardian mobile groups within an institute's leads
 * (never merges or deletes existing records).
 */
export function findDuplicateLeadGroups(
  leads: LeadRecord[],
): Array<{ phoneKey: string; count: number; leads: LeadRecord[] }> {
  const map = new Map<string, LeadRecord[]>();
  for (const lead of leads) {
    const key = normalizeIndianMobile(lead.phone) ?? lead.phone.replace(/\D/g, '').slice(-10);
    if (!key) continue;
    const list = map.get(key) ?? [];
    list.push(lead);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .filter(([, group]) => group.length > 1)
    .map(([phoneKey, group]) => ({ phoneKey, count: group.length, leads: group }));
}

/**
 * Parses CSV text for Leads or Fee Ledgers, deduplicating by normalized phone number.
 */
export function parseAndDedupeCsv(
  csvText: string,
  existingPhones: string[],
  avgValuePerRecord: number,
  mode: 'leads' | 'fees' = 'leads',
): CsvImportAuditResult {
  const parsed = parseRawCsvRows(csvText);
  if (parsed.length < 2) return { importedCount: 0, duplicateCount: 0, estimatedLeakageValue: 0, rows: [] };
  const headers=parsed[0].map(h=>h.toLowerCase());
  if(headers.some(h=>!h || ['__proto__','constructor','prototype'].includes(h)) || new Set(headers).size!==headers.length) throw new Error('Invalid or duplicate CSV column names.');
  if(!headers.includes('phone')) throw new Error('CSV requires a phone column.');
  const seen = new Set(
    mode === 'fees'
      ? existingPhones
      : existingPhones.map((p) => normalizeIndianMobile(p) ?? p.replace(/\D/g, '').slice(-10)),
  );
  const rows: Record<string,string>[]=[];
  let duplicateCount=0;
  for(let i=1;i<parsed.length;i++){
    if(parsed[i].length!==headers.length) throw new Error(`CSV row ${i+1} has the wrong number of columns.`);
    const entry=Object.fromEntries(headers.map((h,j)=>[h,parsed[i][j]]));
    const canonical = normalizeIndianMobile(entry.phone);
    if(!canonical) throw new Error(`CSV row ${i+1}: invalid Indian phone.`);
    const key = mode === 'fees' ? feeImportKey(canonical, entry.student, entry['class'], entry.due_date) : canonical;
    if(seen.has(key)){duplicateCount++;continue;}
    seen.add(key);rows.push(entry);
  }
  const hasDue=headers.includes('due')||headers.includes('outstanding');
  const explicitDueSum=rows.reduce((sum,r)=>{
    if(!hasDue)return sum;
    const rawDue = String(r.due ?? r.outstanding ?? '');
    if (hasFormulaInjectionPrefix(rawDue)) throw new Error('Invalid due amount in CSV.');
    const due=Number(rawDue);
    if(!Number.isFinite(due)||due<0) throw new Error('Invalid due amount in CSV.');
    return sum+due;
  },0);
  const estimatedLeakageValue=hasDue?explicitDueSum:Math.round(rows.length*0.02*Math.max(0,avgValuePerRecord));
  return {importedCount:rows.length,duplicateCount,estimatedLeakageValue,rows};
}

export interface CsvRowEditTarget {
  dataRowIndex: number; // 0-based index into data rows (rowNumber - 2)
  rowNumber: number; // 1-based line number (header = 1, first data row = 2)
  cells: Record<string, string>;
  errors: Record<string, string>;
}

export interface CsvImportInspectionResult {
  headers: string[];
  totalRows: number;
  validRows: Record<string, string>[];
  invalidRows: CsvRowEditTarget[];
  duplicateCount: number;
  estimatedLeakageValue: number;
  formulaInjectionCells: number;
}

/**
 * Inspects CSV rows without throwing on the first cell error so the UI can render an
 * inline failed-row editor and count formula-prefixed text cells before import.
 */
export function inspectCsvImportTable(
  csvText: string,
  existingPhones: string[],
  avgValuePerRecord: number,
  mode: 'leads' | 'fees' = 'leads',
): CsvImportInspectionResult {
  const parsed = parseRawCsvRows(csvText);
  if (parsed.length < 2) {
    return {
      headers: parsed[0] ?? [],
      totalRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      estimatedLeakageValue: 0,
      formulaInjectionCells: 0,
    };
  }
  const headers = parsed[0].map((h) => h.toLowerCase());
  if (
    headers.some((h) => !h || ['__proto__', 'constructor', 'prototype'].includes(h)) ||
    new Set(headers).size !== headers.length
  ) {
    throw new Error('Invalid or duplicate CSV column names.');
  }
  if (!headers.includes('phone')) throw new Error('CSV requires a phone column.');

  const seen = new Set(
    mode === 'fees'
      ? existingPhones
      : existingPhones.map((p) => normalizeIndianMobile(p) ?? p.replace(/\D/g, '').slice(-10)),
  );
  const validRows: Record<string, string>[] = [];
  const invalidRows: CsvRowEditTarget[] = [];
  let duplicateCount = 0;
  let formulaInjectionCells = 0;

  for (let i = 1; i < parsed.length; i++) {
    const rawRow = parsed[i];
    if (rawRow.length !== headers.length) {
      throw new Error(`CSV row ${i + 1} has the wrong number of columns.`);
    }
    const entry = Object.fromEntries(headers.map((h, j) => [h, rawRow[j] ?? '']));
    for (const [col, val] of Object.entries(entry)) {
      if (col !== 'phone' && hasFormulaInjectionPrefix(val)) {
        formulaInjectionCells += 1;
      }
    }

    const errors: Record<string, string> = {};
    if (!entry.student?.trim()) errors.student = 'Student name is required.';
    if (!entry.guardian?.trim()) errors.guardian = 'Guardian name is required.';
    const canonicalPhone = normalizeIndianMobile(entry.phone);
    if (!canonicalPhone) errors.phone = 'Valid 10-digit Indian mobile (6–9) required.';

    if (mode === 'fees') {
      if (!entry['class']?.trim()) errors['class'] = 'Class/Batch required.';
      const rawDueDate = entry.due_date?.trim() || '';
      const parsedDueMs = /^\d{4}-\d{2}-\d{2}$/.test(rawDueDate) ? Date.parse(`${rawDueDate}T00:00:00Z`) : Number.NaN;
      if (!Number.isFinite(parsedDueMs) || new Date(parsedDueMs).toISOString().slice(0, 10) !== rawDueDate) {
        errors.due_date = 'Valid calendar date YYYY-MM-DD required.';
      }
      const rawTotal = entry.total?.trim() || '';
      const rawPaid = (entry.paid ?? '0').trim();
      const total = hasFormulaInjectionPrefix(rawTotal) ? Number.NaN : Number(rawTotal);
      const paid = hasFormulaInjectionPrefix(rawPaid) ? Number.NaN : Number(rawPaid || '0');
      if (!Number.isFinite(total) || total <= 0) errors.total = 'Total fee > 0 required.';
      if (!Number.isFinite(paid) || paid < 0 || (Number.isFinite(total) && paid > total)) {
        errors.paid = 'Paid amount must be between 0 and total.';
      }
      if (headers.includes('due') || headers.includes('outstanding')) {
        const rawDue = String(entry.due ?? entry.outstanding ?? '').trim();
        const dueNum = !rawDue || hasFormulaInjectionPrefix(rawDue) ? Number.NaN : Number(rawDue);
        if (!Number.isFinite(dueNum) || dueNum < 0) {
          errors[headers.includes('due') ? 'due' : 'outstanding'] = 'Due amount must be a non-negative number.';
        }
      }
    } else if (entry.value?.trim()) {
      const feeVal = hasFormulaInjectionPrefix(entry.value) ? Number.NaN : Number(entry.value.trim());
      if (!Number.isFinite(feeVal) || feeVal < 0) {
        errors.value = 'Fee value must be a non-negative number.';
      }
    }

    if (Object.keys(errors).length > 0) {
      invalidRows.push({ dataRowIndex: i - 1, rowNumber: i + 1, cells: entry, errors });
      continue;
    }

    const key =
      mode === 'fees'
        ? feeImportKey(canonicalPhone!, entry.student, entry['class'], entry.due_date)
        : canonicalPhone!;
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    validRows.push(entry);
  }

  const hasDue = headers.includes('due') || headers.includes('outstanding');
  const explicitDueSum = validRows.reduce((sum, r) => {
    if (!hasDue) return sum;
    const due = Number(r.due ?? r.outstanding);
    return Number.isFinite(due) && due >= 0 ? sum + due : sum;
  }, 0);
  const estimatedLeakageValue = hasDue
    ? explicitDueSum
    : Math.round(validRows.length * 0.02 * Math.max(0, avgValuePerRecord));

  return {
    headers,
    totalRows: parsed.length - 1,
    validRows,
    invalidRows,
    duplicateCount,
    estimatedLeakageValue,
    formulaInjectionCells,
  };
}

/**
 * Applies structured inline cell edits by 0-based data row index and returns updated CSV
 * without mutating raw CSV outside the edited cells.
 */
export function applyCsvRowCellEdits(
  csvText: string,
  editsByDataRowIndex: Record<number, Record<string, string>>,
): string {
  const parsed = parseRawCsvRows(csvText);
  if (parsed.length === 0) return csvText;
  const headers = parsed[0].map((h) => h.toLowerCase());
  const lines = [parsed[0].map(serializeCsvCellRaw).join(',')];

  for (let i = 1; i < parsed.length; i++) {
    const dataIdx = i - 1;
    const rowEdits = editsByDataRowIndex[dataIdx];
    const row = [...parsed[i]];
    if (rowEdits) {
      headers.forEach((header, colIdx) => {
        if (Object.prototype.hasOwnProperty.call(rowEdits, header)) {
          row[colIdx] = rowEdits[header];
        }
      });
    }
    lines.push(row.map((cell) => serializeCsvCellRaw(cell ?? '')).join(','));
  }
  return lines.join('\n');
}

// Same guardian can have multiple students and multiple fee demands.
export function feeImportKey(phone: string, student: string, classBatch: string, dueDate: string): string {
  const normalized = normalizeIndianMobile(phone) ?? phone.replace(/\D/g,'').slice(-10);
  return JSON.stringify([normalized, (student||'').trim().toLowerCase(), (classBatch||'').trim().toLowerCase(), dueDate||'']);
}

/**
 * Neutralizes CSV/spreadsheet formula injection (=, +, -, @, tab, CR) and quotes safely.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildLeadsCsv(leads: LeadRecord[]): string {
  const header = ['id', 'student', 'guardian', 'phone', 'course', 'source', 'stage', 'temperature', 'value', 'assigned_to', 'demo_slot', 'lost_reason', 'created_at'];
  const rows = leads.map((l) => [
    l.id,
    l.studentName,
    l.guardianName,
    l.phone,
    l.courseInterest,
    l.source,
    l.stage,
    l.temperature,
    l.feeValue,
    l.assignedTo,
    l.demoSlot ?? '',
    l.lostReason ?? '',
    l.createdAt,
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function buildFeesCsv(accounts: FeeAccountRecord[]): string {
  const header = ['id', 'student', 'guardian', 'phone', 'class', 'term', 'total', 'concession', 'paid', 'due', 'due_date', 'days_overdue', 'reconciliation_status', 'hold_sensitive', 'promise_status', 'promise_date'];
  const rows = accounts.map((a) => [
    a.id,
    a.studentName,
    a.guardianName,
    a.phone,
    a.classBatch,
    a.termLabel,
    a.totalFee,
    a.concessionAmount,
    a.paidAmount,
    computeFeeDue(a),
    a.dueDate,
    a.daysOverdue,
    a.reconciliationStatus,
    a.holdSensitive ? 'Yes' : 'No',
    a.promiseStatus,
    a.promiseDate ?? '',
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export interface PrintableReceiptInput {
  id: string;
  accountId: string;
  amount: number;
  mode: string;
  reference: string;
  source?: string;
  createdAt: string;
}

/** Formats an immutable text payment receipt shared between Accountant & Parent portals. */
export function formatReceiptText(
  receipt: PrintableReceiptInput,
  account: Pick<FeeAccountRecord, 'studentName' | 'classBatch' | 'guardianName'> | undefined,
  instituteName: string,
): string {
  const isManual = !receipt.source || receipt.source === 'manual';
  return [
    'EDUYIELD FEE RECEIPT RECORD',
    `Institute: ${instituteName}`,
    `Student: ${account ? `${account.studentName} (${account.classBatch})` : receipt.accountId}`,
    `Guardian: ${account ? account.guardianName : 'Authorized Guardian'}`,
    `Receipt ID: ${receipt.id}`,
    `Reference: ${receipt.reference}`,
    `Mode: ${receipt.mode}`,
    `Amount Recorded: ${formatINR(receipt.amount)}`,
    `Verification Status: ${isManual ? 'Manual entry (pending school bank verification)' : 'Gateway webhook verified'}`,
    `Date: ${new Date(receipt.createdAt).toLocaleString('en-IN')}`,
  ].join('\n');
}

/** Builds a formula-injection-safe CSV reconciliation sheet for fee receipts. */
export function buildReceiptsCsv(
  receipts: PrintableReceiptInput[],
  accounts: FeeAccountRecord[],
): string {
  const header = ['receipt_id', 'student', 'class', 'guardian', 'reference', 'mode', 'source', 'amount_inr', 'created_at'];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const rows = receipts.map((r) => {
    const acc = byId.get(r.accountId);
    return [
      r.id,
      acc?.studentName ?? r.accountId,
      acc?.classBatch ?? '',
      acc?.guardianName ?? '',
      r.reference,
      r.mode,
      r.source ?? 'manual',
      r.amount,
      r.createdAt,
    ];
  });
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
