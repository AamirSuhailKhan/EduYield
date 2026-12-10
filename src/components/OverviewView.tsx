import { requestAi } from '../lib/aiClient';
import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Copy, Check, Sparkles, ArrowRight, AlertCircle, TrendingUp, Clock3, Wallet, CircleDollarSign, CalendarCheck, Target } from 'lucide-react';
import {
  buildDailyFounderDigest,
  computeAdmissionsMetrics,
  computeFeeMetrics,
  formatINR,
  type AgeingBucket,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
  type UserRole,
} from '../utils/revenueLogic';

interface OverviewViewProps {
  institute: Institute;
  role: UserRole;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  onNavigate: (tab: 'admissions' | 'fees' | 'tasks' | 'playbooks' | 'audit') => void;
}

interface AiWeeklyBrief {
  executiveSummary: string;
  whatsappDigest: string;
  recommendedActions: string[];
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  institute,
  role,
  leads,
  feeAccounts,
  onNavigate,
}) => {
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [aiBrief, setAiBrief] = useState<AiWeeklyBrief | null>(null);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const admMetrics = useMemo(
    () => computeAdmissionsMetrics(leads, institute.monthlyAdSpend),
    [leads, institute.monthlyAdSpend],
  );

  const feeMetrics = useMemo(() => computeFeeMetrics(feeAccounts), [feeAccounts]);

  const dailyDigestText = useMemo(
    () => buildDailyFounderDigest(institute, admMetrics, feeMetrics),
    [institute, admMetrics, feeMetrics],
  );

  const sourceBreakdown = useMemo(() => {
    const map = new Map<string, { source: string; leads: number; admitted: number; revenue: number }>();
    for (const lead of leads) {
      const curr = map.get(lead.source) ?? { source: lead.source, leads: 0, admitted: 0, revenue: 0 };
      curr.leads += 1;
      if (lead.stage === 'Admitted') {
        curr.admitted += 1;
        curr.revenue += lead.feeValue;
      }
      map.set(lead.source, curr);
    }
    return Array.from(map.values()).sort((a, b) => b.leads - a.leads);
  }, [leads]);

  const ageingChartData = useMemo(() => {
    const order: AgeingBucket[] = ['Current', '1-15 Days', '16-30 Days', '31-60 Days', '60+ Days'];
    return order.map((bucket) => ({
      bucket,
      amount: feeMetrics.ageingBuckets[bucket].amount,
      count: feeMetrics.ageingBuckets[bucket].count,
    }));
  }, [feeMetrics]);

  const estimatedDeskFee =
    institute.retainerFee + Math.round(admMetrics.admissionRevenue * institute.performanceRate);
  const totalRecoveredValue = feeMetrics.totalCollected;

  async function handleGenerateAiBrief() {
    setLoadingBrief(true);
    setBriefError(null);
    try {
      const summaryPayload = [
        `Segment: ${institute.segment}, City: ${institute.city}, Desk Mode: ${institute.deskMode}`,
        `Active Leads: ${admMetrics.totalLeads}, Admitted: ${admMetrics.admissionsCount} (${admMetrics.conversionRate}% conversion), Avg Response Time: ${admMetrics.avgResponseMinutes} min, SLA Compliance: ${admMetrics.slaComplianceRate}%`,
        `Estimated admission value: ${formatINR(admMetrics.admissionRevenue)}, Monthly Ad Spend: ${formatINR(institute.monthlyAdSpend)}, Cost Per Admission: ${formatINR(admMetrics.costPerAdmission)}`,
        `Fee Net Collectible: ${formatINR(feeMetrics.netCollectible)}, Collected: ${formatINR(feeMetrics.totalCollected)} (${feeMetrics.collectionEfficiency}%), Outstanding: ${formatINR(feeMetrics.totalOutstanding)} across ${feeMetrics.overdueAccounts} overdue accounts`,
        `Sensitive Principal Holds: ${feeMetrics.sensitiveHoldCount}, Mismatched Reconciliations: ${feeMetrics.mismatchedPayments}, Promise-to-Pay Kept Rate: ${feeMetrics.promiseKeptRate}%, UPI AutoPay Rate: ${feeMetrics.autoPayRate}%`,
      ].join('\n');

      const res = await requestAi('/api/ai/weekly-digest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: institute.name,
          metricsSummary: summaryPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate weekly executive brief.');
      }
      setAiBrief(data);
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Unable to reach AI copilot.');
    } finally {
      setLoadingBrief(false);
    }
  }

  async function handleCopyDigest() {
    const text = aiBrief?.whatsappDigest || dailyDigestText;
    try {await navigator.clipboard.writeText(text);} catch {setBriefError('Clipboard unavailable. Select and copy the text manually.');return;}
    setCopiedDigest(true);
    setTimeout(() => setCopiedDigest(false), 1800);
  }

  return (
    <div className="ey-view space-y-6">
      {/* Contextual Institute Summary Header */}
      <div className="ey-overview-hero flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-2"><span className="ey-overview-kicker"><TrendingUp className="w-4 h-4"/> REVENUE OVERVIEW</span>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span className="whitespace-nowrap">{institute.segment}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{institute.city}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{institute.activeStudents.toLocaleString('en-IN')} enrolled students</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Viewing as {role}</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{institute.name}</h1><p className="ey-overview-desc">Your admissions, fee ledger and next actions in one place.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('admissions')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Open Admissions Desk
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('fees')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap shrink-0"
          >
            Open Fee Ledger
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Primary KPI Strip (Single-Elevation Grid, Tabular Numerals) */}
      <section aria-label="Key revenue metrics" className="ey-kpis grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon green"><TrendingUp className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Estimated admission value</p>
          <p className="text-xl font-semibold text-slate-900 font-mono-num">
            {formatINR(admMetrics.admissionRevenue, true)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {admMetrics.admissionsCount} of {admMetrics.totalLeads} leads ({admMetrics.conversionRate}%)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon gold"><Clock3 className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Speed to First Contact</p>
          <p
            className={`text-xl font-semibold font-mono-num ${
              admMetrics.avgResponseMinutes <= 5 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {admMetrics.avgResponseMinutes} min
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {admMetrics.slaComplianceRate}% within 5m SLA
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon green"><Wallet className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Ledger collection ratio</p>
          <p
            className={`text-xl font-semibold font-mono-num ${
              feeMetrics.collectionEfficiency >= 75 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {feeMetrics.collectionEfficiency}%
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {formatINR(feeMetrics.totalCollected, true)} of {formatINR(feeMetrics.netCollectible, true)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon rose"><CircleDollarSign className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Working Capital Stuck</p>
          <p
            className={`text-xl font-semibold font-mono-num ${
              feeMetrics.totalOutstanding > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {formatINR(feeMetrics.totalOutstanding, true)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {feeMetrics.overdueAccounts} overdue · {feeMetrics.sensitiveHoldCount} on hold
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon blue"><CalendarCheck className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Promise-to-Pay Kept</p>
          <p className="text-xl font-semibold text-slate-900 font-mono-num">
            {feeMetrics.promiseKeptRate}%
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {feeMetrics.autoPayRate}% on UPI AutoPay
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="ey-kpi-top"><span className="ey-kpi-icon blue"><Target className="w-4 h-4"/></span></div><p className="ey-kpi-label text-xs font-medium text-slate-500">Cost per Admission</p>
          <p className="text-xl font-semibold text-slate-900 font-mono-num">
            {admMetrics.costPerAdmission > 0 ? formatINR(admMetrics.costPerAdmission, true) : '—'}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            Ad spend {formatINR(institute.monthlyAdSpend, true)}/mo
          </p>
        </div>
      </section>

      {/* Two Analytical Panels: Admissions Attribution + Fee Ageing Buckets */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Admissions Attribution */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Lead Source Attribution</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare recorded leads and admissions by source.
              </p>
            </div>
            <span className="text-xs font-mono-num text-slate-600 whitespace-nowrap">
              {admMetrics.demoAttendanceRate}% demo show-up
            </span>
          </div>

          <div className="ey-chart-legend"><span><i className="ey-legend-light"/> Leads</span><span><i className="ey-legend-dark"/> Admitted</span></div>
          <div className="h-56 w-full min-w-0">
            {sourceBreakdown.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No admissions leads logged for this institute yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sourceBreakdown} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="source"
                    interval={0}
                    tickFormatter={(label: string) =>
                      label === 'Scholarship Test' ? 'Scholarship' : label === 'Walk-in QR' ? 'Walk-in' : label
                    }
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="leads" name="Total Leads" fill="#c4d8be" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="admitted" name="Admitted" fill="#397654" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs text-slate-600">
            <span>Demo funnel: {admMetrics.demosBooked} booked · {admMetrics.demosAttended} attended</span>
            <button
              type="button"
              onClick={() => onNavigate('admissions')}
              className="font-medium text-[#0F4C3A] hover:underline"
            >
              Inspect pipeline
            </button>
          </div>
        </div>

        {/* Fee Ageing Buckets */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Outstanding by Ageing Bucket</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Outstanding ledger balances grouped by age.
              </p>
            </div>
            <span className="text-xs font-mono-num text-amber-700 whitespace-nowrap">
              {feeMetrics.mismatchedPayments} UTR {feeMetrics.mismatchedPayments === 1 ? 'mismatch' : 'mismatches'}
            </span>
          </div>

          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ageingChartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`)}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(value) => formatINR(Number(value))}
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="amount" name="Outstanding Fee" fill="#c59155" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs text-slate-600">
            <span>Concessions Logged: {formatINR(feeMetrics.totalConcessions)}</span>
            <button
              type="button"
              onClick={() => onNavigate('fees')}
              className="font-medium text-[#0F4C3A] hover:underline"
            >
              Review overdue accounts & holds
            </button>
          </div>
        </div>
      </section>

      {/* Daily 3-Line Founder/Principal WhatsApp Digest + AI Executive Brief */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Founder & Principal Daily WhatsApp Digest
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manually generated 3-line cash-in summary with optional AI weekly insight narrative.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyDigest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                {copiedDigest ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedDigest ? 'Copied' : 'Copy Digest'}
              </button>
              <button
                type="button"
                onClick={handleGenerateAiBrief}
                disabled={loadingBrief}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {loadingBrief ? 'Generating Brief...' : 'Generate Weekly AI Insight'}
              </button>
            </div>
          </div>

          <pre className="whitespace-pre-wrap font-mono-num text-xs leading-relaxed text-slate-800 bg-[#F8F9FB] border border-slate-200 rounded-lg p-4">
            {aiBrief?.whatsappDigest || dailyDigestText}
          </pre>

          {briefError && (
            <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{briefError}</span>
            </div>
          )}

          {aiBrief && (
            <div className="pt-2 space-y-3 border-t border-slate-100">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">Executive Weekly Narrative</h3>
                <p className="text-sm text-slate-700 mt-1 leading-relaxed">{aiBrief.executiveSummary}</p>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900">Priority Actions for Next Week</h3>
                <ul className="mt-1.5 space-y-1.5 text-sm text-slate-700 list-disc pl-5">
                  {aiBrief.recommendedActions.map((act, idx) => (
                    <li key={idx}>{act}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Desk Unit Economics & Engagement Terms */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Revenue Desk Unit Economics</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Outcome-aligned retainer + performance fee model.
            </p>
          </div>
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Monthly Retainer</dt>
              <dd className="font-mono-num font-medium text-slate-900">{formatINR(institute.retainerFee)}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Performance Share</dt>
              <dd className="font-mono-num font-medium text-slate-900">
                {institute.performanceRate > 0 ? `${Math.round(institute.performanceRate * 100)}% of admitted rev` : 'Flat Retainer'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Estimated Desk Fee</dt>
              <dd className="font-mono-num font-semibold text-slate-900">{formatINR(estimatedDeskFee)}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <dt className="text-slate-600">Ledger payments (unverified)</dt>
              <dd className="font-mono-num font-semibold text-emerald-700">{formatINR(totalRecoveredValue, true)}</dd>
            </div>
          </dl>
          <p className="text-xs text-slate-500 leading-relaxed pt-1">
            This is an illustrative calculation, not an invoice or incremental recovery measurement. Gateway settlement is not connected.
          </p>
        </div>
      </section>
    </div>
  );
};
