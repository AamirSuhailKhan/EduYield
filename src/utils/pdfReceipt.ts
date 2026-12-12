import { createHash } from 'node:crypto';
import type { ReceiptPdfRenderer, ReceiptPdfRenderInput } from '../integrations/contracts.ts';
import { asPaise } from './pilotSafety.ts';

function sanitizePdfAscii(text: string): string {
  return String(text || '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatPaiseRsAscii(paise: number): string {
  const inr = (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `Rs. ${inr}`;
}

function renderPdf14FromLines(
  lines: Array<{ size: number; y: number; bold?: boolean; text: string }>,
): Buffer {
  const streamOps = ['BT'];
  for (const row of lines) {
    const fontKey = row.bold ? '/F2' : '/F1';
    streamOps.push(`${fontKey} ${row.size} Tf`);
    streamOps.push(`1 0 0 1 54 ${row.y} Tm`);
    streamOps.push(`(${sanitizePdfAscii(row.text)}) Tj`);
  }
  streamOps.push('ET');
  const streamBody = `${streamOps.join('\n')}\n`;

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}endstream\nendobj\n`,
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'utf8');
}

/**
 * Generates a compact (< 4 KB), valid PDF 1.4 fee receipt with exact xref byte offsets
 * and zero third-party native/binary dependencies for budget Indian mobile connections.
 */
export function buildOfficialReceiptPdfBuffer(input: ReceiptPdfRenderInput): Buffer {
  const checksum = createHash('sha256')
    .update(`${input.instituteName}|${input.receiptId}|${input.amountPaise}|${input.reference}|${input.issuedAtIso}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  return renderPdf14FromLines([
    { size: 16, y: 760, bold: true, text: 'EDUYIELD OFFICIAL FEE RECEIPT RECORD' },
    { size: 10, y: 740, text: `Institution: ${input.instituteName}` },
    {
      size: 10,
      y: 722,
      bold: true,
      text: input.verifiedGateway
        ? 'Verification Status: VERIFIED GATEWAY SETTLEMENT RECEIPT'
        : 'Verification Status: MANUAL SCHOOL ENTRY (PENDING BANK VERIFICATION)',
    },
    { size: 10, y: 695, text: `Receipt ID: ${input.receiptId}` },
    { size: 10, y: 677, text: `Payment Reference / UTR: ${input.reference}` },
    { size: 10, y: 659, text: `Student Name: ${input.studentName}` },
    { size: 10, y: 641, text: `Authorized Guardian: ${input.guardianName}` },
    { size: 13, y: 612, bold: true, text: `Amount Recorded: ${formatPaiseRsAscii(input.amountPaise)}` },
    { size: 10, y: 586, text: `Recorded Timestamp (UTC): ${input.issuedAtIso}` },
    { size: 9, y: 556, text: `Ledger Integrity Tag (SHA-256 Prefix): ${checksum}` },
    {
      size: 8,
      y: 536,
      text: input.verifiedGateway
        ? 'Note: Verified via server HMAC webhook against authorized merchant gateway.'
        : 'Note: Manual entry is not proof of bank clearing or gateway settlement.',
    },
  ]);
}

export interface ReportCardPdfInput {
  instituteName: string;
  sessionLabel: string;
  studentName: string;
  admissionNo: string;
  classBatchName: string;
  examTitle: string;
  subjectName: string;
  examDate: string;
  marksObtained: number | null;
  maxMarks: number;
  passMarks: number;
  isAbsent: boolean;
  grade: string;
  remarks: string;
  publishedBy: string;
  publishedAtIso: string;
}

/**
 * Generates a provisional student academic report statement PDF (never claims board certification).
 */
export function buildProvisionalReportCardPdfBuffer(input: ReportCardPdfInput): Buffer {
  const checksum = createHash('sha256')
    .update(`${input.instituteName}|${input.admissionNo}|${input.examTitle}|${input.marksObtained}|${input.publishedAtIso}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  const scoreLine = input.isAbsent
    ? `Score Recorded: ABSENT (Max Marks: ${input.maxMarks})`
    : `Score Recorded: ${input.marksObtained ?? 0} / ${input.maxMarks} (Pass Marks: ${input.passMarks}) — Grade: ${input.grade}`;

  return renderPdf14FromLines([
    { size: 15, y: 760, bold: true, text: 'PROVISIONAL ACADEMIC ASSESSMENT STATEMENT' },
    { size: 10, y: 740, text: `Institution: ${input.instituteName} (${input.sessionLabel})` },
    { size: 10, y: 722, text: `Student: ${input.studentName} | Admission No: ${input.admissionNo}` },
    { size: 10, y: 704, text: `Class / Batch: ${input.classBatchName}` },
    { size: 11, y: 676, bold: true, text: `Assessment: ${input.examTitle} — ${input.subjectName}` },
    { size: 10, y: 658, text: `Assessment Date: ${input.examDate}` },
    { size: 12, y: 628, bold: true, text: scoreLine },
    { size: 10, y: 602, text: `Teacher Remarks: ${input.remarks || 'No additional remarks recorded.'}` },
    { size: 9, y: 572, text: `Published By: ${input.publishedBy} | Published (UTC): ${input.publishedAtIso}` },
    { size: 9, y: 554, text: `Verification Checksum (SHA-256 Prefix): ${checksum}` },
    {
      size: 8,
      y: 534,
      text: 'Notice: Institutional provisional report card generated by EduYield OS. Board formats require school template review.',
    },
  ]);
}

/**
 * Epic 06 — Server-Side Parent Receipt PDF Renderer gated behind ENABLE_PDF_RECEIPTS=true.
 */
export class OfficialReceiptPdfRenderer implements ReceiptPdfRenderer {
  private readonly enabledOverride?: boolean;

  constructor(options?: { enabled?: boolean }) {
    this.enabledOverride = options?.enabled;
  }

  async renderOfficialReceiptPdf(input: ReceiptPdfRenderInput): Promise<Buffer> {
    const enabled =
      typeof this.enabledOverride === 'boolean'
        ? this.enabledOverride
        : process.env.ENABLE_PDF_RECEIPTS === 'true';
    if (!enabled) {
      throw new Error('Server-side PDF receipt renderer is disabled (ENABLE_PDF_RECEIPTS=false).');
    }
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new Error('PDF receipt requires a positive integer paise amount.');
    }
    return buildOfficialReceiptPdfBuffer(input);
  }
}

export interface B2bGstQuoteRequest {
  monthlyRetainerInr: number;
  daysUsed: number;
  daysInPeriod: number;
  sameStateSupply: boolean;
  includeTdsSection194JEstimate?: boolean;
}

export interface B2bGstQuoteBreakdown {
  provisionalOnlyNotice: string;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalGstPaise: number;
  grossInvoicePaise: number;
  estimatedTdsCreditPaise: number;
}

/**
 * Epic 07 — Deterministic integer-paise prorated SaaS quote & GST breakdown calculator.
 * Blocked unless ENABLE_B2B_BILLING=true; strictly marked illustrative until CA sign-off (LB-04).
 */
export function computeB2bGstQuoteDesignOnly(
  input: B2bGstQuoteRequest,
  options?: { enabled?: boolean },
): B2bGstQuoteBreakdown {
  const enabled =
    typeof options?.enabled === 'boolean'
      ? options.enabled
      : process.env.ENABLE_B2B_BILLING === 'true';
  if (!enabled) {
    throw new Error('B2B invoice/billing computation is disabled until CA validates GST/TDS treatment (LB-04).');
  }
  const retainerPaise = asPaise(input.monthlyRetainerInr);
  const daysUsed = Math.trunc(input.daysUsed);
  const daysInPeriod = Math.trunc(input.daysInPeriod);
  if (!Number.isFinite(daysUsed) || daysUsed < 0 || !Number.isFinite(daysInPeriod) || daysInPeriod <= 0 || daysUsed > daysInPeriod) {
    throw new Error('Invalid billing period day counts.');
  }

  const subtotalPaise = Math.round((retainerPaise * daysUsed) / daysInPeriod);
  const totalGstPaise = Math.round(subtotalPaise * 0.18);
  const cgstPaise = input.sameStateSupply ? Math.floor(totalGstPaise / 2) : 0;
  const sgstPaise = input.sameStateSupply ? totalGstPaise - cgstPaise : 0;
  const igstPaise = input.sameStateSupply ? 0 : totalGstPaise;
  const grossInvoicePaise = subtotalPaise + totalGstPaise;
  const estimatedTdsCreditPaise = input.includeTdsSection194JEstimate ? Math.round(subtotalPaise * 0.1) : 0;

  return {
    provisionalOnlyNotice:
      'ILLUSTRATIVE B2B QUOTE ONLY — NOT A LEGAL GST TAX INVOICE UNTIL CA VALIDATION (LB-04).',
    subtotalPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalGstPaise,
    grossInvoicePaise,
    estimatedTdsCreditPaise,
  };
}
