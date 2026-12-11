import {
  computeAdmissionsMetrics,
  computeFeeMetrics,
  formatINR,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
} from './revenueLogic.ts';

export interface ImpactBaselineConfig {
  baselinePeriodLabel?: string;
  baselineConversionRatePct?: number;
  baselineCollectionRatePct?: number;
}

export interface MonthlyImpactReport {
  instituteId: string;
  instituteName: string;
  periodStart: string;
  periodEnd: string;
  causalityStatus: 'BASELINE_COMPARED_ASSOCIATED_ONLY' | 'BASELINE_MISSING_ASSOCIATED_ONLY';
  admissionsInView: number;
  admittedCount: number;
  currentConversionRatePct: number;
  fastSlaAdmittedCount: number;
  recoveredSlaBreachAdmissions: number;
  admittedRevenueEstimate: number;
  totalRecordedCollections: number;
  verifiedGatewayCollections: number;
  manualPendingCollections: number;
  totalOutstandingBalance: number;
  currentCollectionRatePct: number;
  baselineConversionRatePct: number | null;
  baselineCollectionRatePct: number | null;
  conversionDeltaPct: number | null;
  collectionDeltaPct: number | null;
  estimatedServiceFeeInr: number;
  limitations: string[];
}

export function buildMonthlyImpactReport(params: {
  institute: Institute;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  receipts: Array<{ instituteId: string; amount: number; verified?: boolean; source: 'manual' | 'gateway' | 'gateway_webhook' }>;
  baseline?: ImpactBaselineConfig;
  periodStart?: string;
  periodEnd?: string;
}): MonthlyImpactReport {
  const { institute, leads, feeAccounts, receipts, baseline } = params;
  const adm = computeAdmissionsMetrics(leads, institute.monthlyAdSpend);
  const fee = computeFeeMetrics(feeAccounts);

  const instReceipts = receipts.filter((r) => r.instituteId === institute.id);
  const verifiedGatewayCollections = instReceipts
    .filter((r) => r.verified === true || r.source === 'gateway' || r.source === 'gateway_webhook')
    .reduce((sum, r) => sum + r.amount, 0);
  const manualPendingCollections = instReceipts
    .filter((r) => r.verified !== true && r.source === 'manual')
    .reduce((sum, r) => sum + r.amount, 0);

  const admitted = leads.filter((l) => l.stage === 'Admitted');
  const fastSlaAdmittedCount = admitted.filter(
    (l) => l.responseMinutes !== null && l.responseMinutes <= 5,
  ).length;
  const recoveredSlaBreachAdmissions = admitted.filter(
    (l) => l.responseMinutes !== null && l.responseMinutes > 5,
  ).length;

  const hasBaseline =
    typeof baseline?.baselineConversionRatePct === 'number' ||
    typeof baseline?.baselineCollectionRatePct === 'number';

  const conversionDeltaPct =
    typeof baseline?.baselineConversionRatePct === 'number'
      ? Math.round((adm.conversionRate - baseline.baselineConversionRatePct) * 10) / 10
      : null;

  const collectionDeltaPct =
    typeof baseline?.baselineCollectionRatePct === 'number'
      ? Math.round((fee.collectionEfficiency - baseline.baselineCollectionRatePct) * 10) / 10
      : null;

  const estimatedServiceFeeInr =
    Math.round(institute.retainerFee) + Math.round(adm.admissionRevenue * institute.performanceRate);

  const today = new Date().toISOString().slice(0, 10);
  const limitations = [
    'Associated operational outcomes only; without randomized holdout groups, causality is not proven.',
    manualPendingCollections > 0
      ? 'Manual receipts require independent school bank statement verification before treated as settled.'
      : 'No unverified manual receipts recorded in current period.',
  ];
  if (!hasBaseline) {
    limitations.push('Pre-onboarding baseline period rates are missing; record baseline conversion & collection rates for historical comparison.');
  }

  return {
    instituteId: institute.id,
    instituteName: institute.name,
    periodStart: params.periodStart ?? today.slice(0, 8) + '01',
    periodEnd: params.periodEnd ?? today,
    causalityStatus: hasBaseline ? 'BASELINE_COMPARED_ASSOCIATED_ONLY' : 'BASELINE_MISSING_ASSOCIATED_ONLY',
    admissionsInView: adm.totalLeads,
    admittedCount: adm.admissionsCount,
    currentConversionRatePct: adm.conversionRate,
    fastSlaAdmittedCount,
    recoveredSlaBreachAdmissions,
    admittedRevenueEstimate: adm.admissionRevenue,
    totalRecordedCollections: fee.totalCollected,
    verifiedGatewayCollections,
    manualPendingCollections,
    totalOutstandingBalance: fee.totalOutstanding,
    currentCollectionRatePct: fee.collectionEfficiency,
    baselineConversionRatePct: baseline?.baselineConversionRatePct ?? null,
    baselineCollectionRatePct: baseline?.baselineCollectionRatePct ?? null,
    conversionDeltaPct,
    collectionDeltaPct,
    estimatedServiceFeeInr,
    limitations,
  };
}

/**
 * Formats an audit-ready Markdown attribution summary aligned with the
 * Monthly Performance & Attribution Report Template.
 */
export function formatMonthlyImpactReportMarkdown(report: MonthlyImpactReport): string {
  const convBase =
    report.baselineConversionRatePct === null
      ? 'Not provided'
      : `${report.baselineConversionRatePct}% (Delta: ${report.conversionDeltaPct !== null && report.conversionDeltaPct > 0 ? '+' : ''}${report.conversionDeltaPct ?? 0} pp)`;
  const collBase =
    report.baselineCollectionRatePct === null
      ? 'Not provided'
      : `${report.baselineCollectionRatePct}% (Delta: ${report.collectionDeltaPct !== null && report.collectionDeltaPct > 0 ? '+' : ''}${report.collectionDeltaPct ?? 0} pp)`;

  return [
    `# EduYield Monthly Performance & Attribution Report — ${report.instituteName}`,
    '',
    `- **Reporting Period:** ${report.periodStart} to ${report.periodEnd}`,
    `- **Attribution Classification:** ${report.causalityStatus}`,
    '',
    '## Admissions Funnel (Observed Cohort)',
    `- **Leads in Scope:** ${report.admissionsInView}`,
    `- **Enrolled / Admitted:** ${report.admittedCount} (${report.currentConversionRatePct}% conversion rate)`,
    `- **SLA Split:** ${report.fastSlaAdmittedCount} contacted within <=5m · ${report.recoveredSlaBreachAdmissions} recovered after >5m delay`,
    `- **Associated Admitted Fee Value:** ${formatINR(report.admittedRevenueEstimate)}`,
    `- **Baseline Conversion Comparison:** ${convBase}`,
    '',
    '## Fee Operations (Integer-Paise Reconciled)',
    `- **Gateway-Verified Collections:** ${formatINR(report.verifiedGatewayCollections)}`,
    `- **Manual Receipts Pending Bank Verification:** ${formatINR(report.manualPendingCollections)}`,
    `- **Total Recorded Collections:** ${formatINR(report.totalRecordedCollections)} (${report.currentCollectionRatePct}% collection ratio)`,
    `- **Current Outstanding Balance:** ${formatINR(report.totalOutstandingBalance)}`,
    `- **Baseline Collection Comparison:** ${collBase}`,
    '',
    '## Illustrative Service Scope Cost',
    `- **Estimated Service Fee (Retainer + Associated Rate):** ${formatINR(report.estimatedServiceFeeInr)} *(does not represent proven causal ROI)*`,
    '',
    '## Methodological Limitations & Governance Notes',
    ...report.limitations.map((limitation) => `- ${limitation}`),
    '',
  ].join('\n');
}
