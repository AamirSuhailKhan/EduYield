import { randomUUID } from 'node:crypto';
import { escapeCsvCell } from './revenueLogic.ts';

export type TdsSectionCode = 'NONE' | '194J' | '194C';

export interface B2bInvoiceDraftInput {
  instituteId: string;
  instituteName: string;
  billingPeriod: string; // e.g. '2026-12'
  retainerPaise: number;
  outcomeFeePaise: number;
  outcomeNotes?: string;
  sacCode?: string;
  gstRatePercent?: number;
  interStateIgst: boolean;
  issuerGstin?: string;
  recipientGstin?: string;
  tdsSection?: TdsSectionCode;
  tdsRatePercent?: number;
}

export interface B2bTaxBreakdown {
  designOnly: boolean;
  gstRatePercent: number;
  baseAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  totalAmountPaise: number;
  disclaimer: string;
}

export interface B2bInvoiceDraft {
  id: string;
  draftNumber: string;
  instituteId: string;
  instituteName: string;
  billingPeriod: string;
  retainerPaise: number;
  outcomeFeePaise: number;
  outcomeNotes: string;
  sacCode: string;
  issuerGstin: string;
  recipientGstin: string;
  gstBreakdown: B2bTaxBreakdown;
  tdsSection: TdsSectionCode;
  tdsRatePercent: number;
  tdsAmountPaise: number;
  netPayableAfterTdsPaise: number;
  status: 'DRAFT_REQUIRES_CA_APPROVAL' | 'OFFICIAL_ISSUED';
  ledgerSeparationTag: 'EDUYIELD_B2B_REVENUE_ONLY';
  disclaimer: string;
  createdAtIso: string;
  createdBy: string;
}

export interface B2bCreditNote {
  id: string;
  creditNoteNumber: string;
  instituteId: string;
  invoiceDraftId: string;
  reason: string;
  creditBasePaise: number;
  creditGstPaise: number;
  totalCreditPaise: number;
  status: 'DRAFT_REQUIRES_CA_APPROVAL' | 'OFFICIAL_ISSUED';
  createdAtIso: string;
  createdBy: string;
}

function defaultTdsRateForSection(section: TdsSectionCode): number {
  if (section === '194J') return 10;
  if (section === '194C') return 2;
  return 0;
}

/**
 * Generates an integer-paise B2B subscription + outcome invoice draft.
 * Strictly separated from school tuition receivables (`EDUYIELD_B2B_REVENUE_ONLY`).
 * Never marks status as `OFFICIAL_ISSUED` unless LB-04 Chartered Accountant sign-off
 * is verified AND `ENABLE_B2B_BILLING=true`.
 */
export function buildB2bInvoiceDraftDesignOnly(
  input: B2bInvoiceDraftInput,
  options: {
    actorUserId: string;
    billingFlagEnabled?: boolean;
    caTaxApprovalVerified?: boolean;
  },
): B2bInvoiceDraft {
  const retainerPaise = Math.max(0, Math.round(input.retainerPaise));
  const outcomeFeePaise = Math.max(0, Math.round(input.outcomeFeePaise));
  const baseAmountPaise = retainerPaise + outcomeFeePaise;
  if (baseAmountPaise <= 0) {
    throw new Error('B2B invoice draft must have a positive retainer or verified outcome fee in paise.');
  }

  const sacCode = (input.sacCode || '998314').replace(/[^0-9A-Za-z]/g, '').slice(0, 12) || '998314';
  const gstRatePercent =
    typeof input.gstRatePercent === 'number' && Number.isFinite(input.gstRatePercent) && input.gstRatePercent >= 0
      ? Math.min(28, input.gstRatePercent)
      : 18;

  const totalTaxPaise = Math.round((baseAmountPaise * gstRatePercent) / 100);
  const igstPaise = input.interStateIgst ? totalTaxPaise : 0;
  const cgstPaise = input.interStateIgst ? 0 : Math.floor(totalTaxPaise / 2);
  const sgstPaise = input.interStateIgst ? 0 : totalTaxPaise - cgstPaise;
  const totalAmountPaise = baseAmountPaise + totalTaxPaise;

  const tdsSection: TdsSectionCode = input.tdsSection ?? 'NONE';
  const tdsRatePercent =
    typeof input.tdsRatePercent === 'number' && Number.isFinite(input.tdsRatePercent) && input.tdsRatePercent >= 0
      ? Math.min(30, input.tdsRatePercent)
      : defaultTdsRateForSection(tdsSection);
  const tdsAmountPaise =
    tdsSection === 'NONE' || tdsRatePercent <= 0 ? 0 : Math.round((baseAmountPaise * tdsRatePercent) / 100);
  const netPayableAfterTdsPaise = Math.max(0, totalAmountPaise - tdsAmountPaise);

  const officialAllowed = Boolean(options.billingFlagEnabled && options.caTaxApprovalVerified);
  const nowIso = new Date().toISOString();
  const shortId = randomUUID().slice(0, 8).toUpperCase();

  return {
    id: `b2b-inv-${randomUUID()}`,
    draftNumber: officialAllowed ? `EY-TAX-${shortId}` : `EY-DRAFT-${shortId}`,
    instituteId: input.instituteId,
    instituteName: input.instituteName.trim().slice(0, 140),
    billingPeriod: input.billingPeriod.trim().slice(0, 24),
    retainerPaise,
    outcomeFeePaise,
    outcomeNotes: (input.outcomeNotes || '').trim().slice(0, 240),
    sacCode,
    issuerGstin: (input.issuerGstin || 'UNREGISTERED_PENDING_CA').trim().toUpperCase().slice(0, 20),
    recipientGstin: (input.recipientGstin || 'UNREGISTERED').trim().toUpperCase().slice(0, 20),
    gstBreakdown: {
      designOnly: !officialAllowed,
      gstRatePercent,
      baseAmountPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalTaxPaise,
      totalAmountPaise,
      disclaimer: officialAllowed
        ? `Official CA-validated GST invoice calculation (SAC ${sacCode}).`
        : 'PROVISIONAL DRAFT ONLY: Requires LB-04 Chartered Accountant sign-off before issuing official GST tax invoices.',
    },
    tdsSection,
    tdsRatePercent,
    tdsAmountPaise,
    netPayableAfterTdsPaise,
    status: officialAllowed ? 'OFFICIAL_ISSUED' : 'DRAFT_REQUIRES_CA_APPROVAL',
    ledgerSeparationTag: 'EDUYIELD_B2B_REVENUE_ONLY',
    disclaimer: officialAllowed
      ? 'Approved for official B2B invoicing.'
      : 'PROVISIONAL QUOTE / DRAFT — NOT A GST TAX INVOICE. Pending Chartered Accountant sign-off (LB-04).',
    createdAtIso: nowIso,
    createdBy: options.actorUserId,
  };
}

export function buildB2bCreditNoteDesignOnly(params: {
  invoice: B2bInvoiceDraft;
  creditBasePaise: number;
  reason: string;
  actorUserId: string;
  billingFlagEnabled?: boolean;
  caTaxApprovalVerified?: boolean;
}): B2bCreditNote {
  const creditBasePaise = Math.max(0, Math.round(params.creditBasePaise));
  const originalBase = params.invoice.gstBreakdown.baseAmountPaise;
  if (creditBasePaise <= 0 || creditBasePaise > originalBase) {
    throw new Error('Credit note base amount must be positive and cannot exceed the invoice base amount.');
  }
  const cleanReason = params.reason.trim().slice(0, 240);
  if (cleanReason.length < 4) {
    throw new Error('Credit note reason must be at least 4 characters.');
  }
  const gstRate = params.invoice.gstBreakdown.gstRatePercent;
  const creditGstPaise = Math.round((creditBasePaise * gstRate) / 100);
  const officialAllowed = Boolean(params.billingFlagEnabled && params.caTaxApprovalVerified);

  return {
    id: `b2b-cn-${randomUUID()}`,
    creditNoteNumber: officialAllowed
      ? `EY-CN-${randomUUID().slice(0, 8).toUpperCase()}`
      : `EY-CNDRAFT-${randomUUID().slice(0, 8).toUpperCase()}`,
    instituteId: params.invoice.instituteId,
    invoiceDraftId: params.invoice.id,
    reason: cleanReason,
    creditBasePaise,
    creditGstPaise,
    totalCreditPaise: creditBasePaise + creditGstPaise,
    status: officialAllowed ? 'OFFICIAL_ISSUED' : 'DRAFT_REQUIRES_CA_APPROVAL',
    createdAtIso: new Date().toISOString(),
    createdBy: params.actorUserId,
  };
}

/** Exports B2B invoice drafts & credit notes using formula-injection-safe CSV escaping. */
export function exportB2bAccountingCsv(params: {
  drafts: B2bInvoiceDraft[];
  creditNotes: B2bCreditNote[];
}): string {
  const header = [
    'record_type',
    'document_number',
    'billing_period',
    'status',
    'sac_code',
    'issuer_gstin',
    'recipient_gstin',
    'retainer_inr',
    'outcome_fee_inr',
    'taxable_base_inr',
    'cgst_inr',
    'sgst_inr',
    'igst_inr',
    'gross_total_inr',
    'tds_section',
    'tds_inr',
    'net_payable_inr',
    'ledger_scope',
    'notes',
    'created_at',
  ];

  const rows: Array<Array<string | number>> = [];
  for (const d of params.drafts) {
    rows.push([
      'INVOICE_DRAFT',
      d.draftNumber,
      d.billingPeriod,
      d.status,
      d.sacCode,
      d.issuerGstin,
      d.recipientGstin,
      (d.retainerPaise / 100).toFixed(2),
      (d.outcomeFeePaise / 100).toFixed(2),
      (d.gstBreakdown.baseAmountPaise / 100).toFixed(2),
      (d.gstBreakdown.cgstPaise / 100).toFixed(2),
      (d.gstBreakdown.sgstPaise / 100).toFixed(2),
      (d.gstBreakdown.igstPaise / 100).toFixed(2),
      (d.gstBreakdown.totalAmountPaise / 100).toFixed(2),
      d.tdsSection,
      (d.tdsAmountPaise / 100).toFixed(2),
      (d.netPayableAfterTdsPaise / 100).toFixed(2),
      d.ledgerSeparationTag,
      d.outcomeNotes || d.disclaimer,
      d.createdAtIso,
    ]);
  }
  for (const c of params.creditNotes) {
    rows.push([
      'CREDIT_NOTE',
      c.creditNoteNumber,
      '-',
      c.status,
      '-',
      '-',
      '-',
      '0.00',
      '0.00',
      (-c.creditBasePaise / 100).toFixed(2),
      '0.00',
      '0.00',
      '0.00',
      (-c.totalCreditPaise / 100).toFixed(2),
      'NONE',
      '0.00',
      (-c.totalCreditPaise / 100).toFixed(2),
      'EDUYIELD_B2B_REVENUE_ONLY',
      `Against ${c.invoiceDraftId}: ${c.reason}`,
      c.createdAtIso,
    ]);
  }

  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
