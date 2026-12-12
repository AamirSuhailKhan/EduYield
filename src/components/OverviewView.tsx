import { FocusSections } from './FocusSections';
import { parseJsonSafe, requestAi } from '../lib/aiClient';
import React, { useMemo, useState } from 'react';

import { Copy, Check, Sparkles, ArrowRight, AlertCircle, TrendingUp, Clock3, Wallet, CircleDollarSign, CalendarCheck, Target, Download, Printer } from 'lucide-react';
import {
  buildDailyFounderDigest,
  computeAdmissionsMetrics,
  computeFeeMetrics,
  escapeCsvCell,
  formatINR,
  type AgeingBucket,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
  type UserRole,
} from '../utils/revenueLogic';
import { buildMonthlyImpactReport, formatMonthlyImpactReportMarkdown } from '../utils/impactEngine';
import type { PaymentReceipt } from '../lib/firestoreStore';

interface OverviewViewProps {
  reportsOnly?: boolean;
  institute: Institute;
  role: UserRole;
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  payments?: PaymentReceipt[];
  branches?: Array<{ id: string; name: string; city: string }>;
  sessions?: Array<{ id: string; label: string; active: boolean }>;
  allowedDestinations?: readonly string[];
  onNavigate: (tab: 'admissions' | 'fees' | 'tasks' | 'playbooks' | 'audit') => void;
}

interface AiWeeklyBrief {
  executiveSummary: string;
  whatsappDigest: string;
  recommendedActions: string[];
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  institute,
  reportsOnly = false,
  role,
  leads,
  feeAccounts,
  payments = [],
  branches = [],
  sessions = [],
  onNavigate,
  allowedDestinations,
}) => {
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [aiBrief, setAiBrief] = useState<AiWeeklyBrief | null>(null);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [confirmDeidentified, setConfirmDeidentified] = useState(false);
  const [baselineConvInput, setBaselineConvInput] = useState('');
  const [baselineCollInput, setBaselineCollInput] = useState('');
  const [dateWindow, setDateWindow] = useState<'all' | '7d' | '30d' | '90d'>('all');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [courseFilter, setCourseFilter] = useState<string>('ALL');

  const sourceOptions = useMemo(
    () => Array.from(new Set(leads.map((l) => l.source).filter(Boolean))).sort(),
    [leads],
  );
  const courseOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...leads.map((l) => l.courseInterest).filter(Boolean),
          ...feeAccounts.map((f) => f.classBatch).filter(Boolean),
        ]),
      ).sort(),
    [leads, feeAccounts],
  );

  const filteredLeads = useMemo(() => {
    const days = dateWindow === '7d' ? 7 : dateWindow === '30d' ? 30 : dateWindow === '90d' ? 90 : null;
    const cutoff = days ? Date.now() - days * 86400000 : null;
    return leads.filter((l) => {
      if (branchFilter !== 'ALL' && l.branchId !== branchFilter) return false;
      if (sourceFilter !== 'ALL' && l.source !== sourceFilter) return false;
      if (courseFilter !== 'ALL' && l.courseInterest !== courseFilter) return false;
      if (cutoff !== null) {
        const ts = Date.parse(l.createdAt);
        if (Number.isFinite(ts) && ts < cutoff) return false;
      }
      return true;
    });
  }, [leads, dateWindow, branchFilter, sourceFilter, courseFilter]);

  const filteredFeeAccounts = useMemo(() => {
    return feeAccounts.filter((f) => {
      if (branchFilter !== 'ALL' && f.branchId !== branchFilter) return false;
      if (courseFilter !== 'ALL' && f.classBatch !== courseFilter) return false;
      return true;
    });
  }, [feeAccounts, branchFilter, courseFilter]);

  const filteredFeeIds = useMemo(
    () => new Set(filteredFeeAccounts.map((f) => f.id)),
    [filteredFeeAccounts],
  );
  const filteredPayments = useMemo(
    () => payments.filter((p) => filteredFeeIds.has(p.accountId)),
    [payments, filteredFeeIds],
  );

  const admMetrics = useMemo(
    () => computeAdmissionsMetrics(filteredLeads, institute.monthlyAdSpend),
    [filteredLeads, institute.monthlyAdSpend],
  );

  const feeMetrics = useMemo(() => computeFeeMetrics(filteredFeeAccounts), [filteredFeeAccounts]);

  const dailyDigestText = useMemo(
    () => buildDailyFounderDigest(institute, admMetrics, feeMetrics),
    [institute, admMetrics, feeMetrics],
  );

  const monthlyImpact = useMemo(() => {
    const baselineConv = baselineConvInput.trim() === '' ? undefined : Number(baselineConvInput);
    const baselineColl = baselineCollInput.trim() === '' ? undefined : Number(baselineCollInput);
    return buildMonthlyImpactReport({
      institute,
      leads: filteredLeads,
      feeAccounts: filteredFeeAccounts,
      receipts: filteredPayments,
      baseline: {
        baselineConversionRatePct: Number.isFinite(baselineConv) ? baselineConv : undefined,
        baselineCollectionRatePct: Number.isFinite(baselineColl) ? baselineColl : undefined,
      },
    });
  }, [institute, filteredLeads, filteredFeeAccounts, filteredPayments, baselineConvInput, baselineCollInput]);

  const sourceBreakdown = useMemo(() => {
    const map = new Map<string, { source: string; leads: number; admitted: number; revenue: number }>();
    for (const lead of filteredLeads) {
      const curr = map.get(lead.source) ?? { source: lead.source, leads: 0, admitted: 0, revenue: 0 };
      curr.leads += 1;
      if (lead.stage === 'Admitted') {
        curr.admitted += 1;
        curr.revenue += lead.feeValue;
      }
      map.set(lead.source, curr);
    }
    return Array.from(map.values()).sort((a, b) => b.leads - a.leads);
  }, [filteredLeads]);

  const counsellorPerformance = useMemo(() => {
    const map = new Map<
      string,
      { owner: string; assigned: number; contacted: number; slaMet: number; admitted: number; revenue: number }
    >();
    for (const lead of filteredLeads) {
      const owner = lead.assignedTo || 'Unassigned';
      const entry = map.get(owner) ?? { owner, assigned: 0, contacted: 0, slaMet: 0, admitted: 0, revenue: 0 };
      entry.assigned += 1;
      if (lead.responseMinutes !== null) {
        entry.contacted += 1;
        if (lead.responseMinutes <= 5) entry.slaMet += 1;
      }
      if (lead.stage === 'Admitted') {
        entry.admitted += 1;
        entry.revenue += lead.feeValue;
      }
      map.set(owner, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.assigned - a.assigned);
  }, [filteredLeads]);

  const activeSessionLabel = sessions.find((s) => s.active)?.label;
  const primaryBranchLabel = branches.length > 0 ? `${branches[0].name}${branches.length > 1 ? ` +${branches.length - 1}` : ''}` : null;
  const filtersActive = dateWindow !== 'all' || branchFilter !== 'ALL' || sourceFilter !== 'ALL' || courseFilter !== 'ALL';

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
      }, confirmDeidentified);
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(String(data.error || 'Could not generate weekly executive brief.'));
      }
      setAiBrief(data as unknown as AiWeeklyBrief);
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

  const [focusSection, setFocusSection] = useState(reportsOnly?'metrics':'home');
  const canVisit = (id: string) => !allowedDestinations || allowedDestinations.includes(id);
  const newEnquiries = filteredLeads.filter(l => l.stage === 'New').length;
  const attention = [
    {title:'New enquiries', detail:'Families awaiting the next admissions step', count:newEnquiries, tab:'admissions' as const, Icon:Target},
    {title:'Overdue fee accounts', detail:'Review balances and agree on next steps', count:feeMetrics.overdueAccounts, tab:'fees' as const, Icon:Wallet},
    {title:'Payment mismatches', detail:'Review ledger reconciliation', count:feeMetrics.mismatchedPayments, tab:'fees' as const, Icon:AlertCircle},
  ].filter(item => canVisit(item.tab));

  return (
    <div className="ey-view ey-home-view space-y-6">
      <header className="studio-home-heading"><div><div className="studio-kicker">YOUR WORKSPACE <span> / </span> {institute.city}</div><h1>{reportsOnly?'Revenue reports':'Your revenue workspace.'}</h1><p>Here’s what’s happening at {institute.name}.</p></div><div className="studio-home-date"><CalendarCheck size={18}/>{new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Kolkata'}).format(new Date())}</div></header>
      {!reportsOnly && <nav aria-label="Home and reporting" className="studio-mode-tabs"><button type="button" aria-pressed={focusSection==='home'} onClick={()=>setFocusSection('home')}>Today</button><button type="button" aria-pressed={focusSection!=='home'} onClick={()=>setFocusSection('metrics')}>Reports &amp; analytics</button></nav>}
      {focusSection !== 'home' && <FocusSections items={[{ id: 'metrics', label: 'Key metrics' }, { id: 'charts', label: 'Revenue insights' }, { id: 'team', label: 'Team performance' }, { id: 'digest', label: 'Daily report' }, { id: 'impact', label: 'Monthly impact' }]} value={focusSection} onChange={setFocusSection} />}
      <details className="studio-filters"><summary>Data filters {filtersActive ? '· Active' : '· All records'}</summary>
      {/* Revenue Intelligence Filter Bar */}
      <section aria-label="Revenue filters" className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>Lead Window</span>
            <select
              aria-label="Filter by lead date window"
              value={dateWindow}
              onChange={(e) => setDateWindow(e.target.value as 'all' | '7d' | '30d' | '90d')}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
            >
              <option value="all">All Time</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>Source</span>
            <select
              aria-label="Filter by lead source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
            >
              <option value="ALL">All Sources</option>
              {sourceOptions.map((src) => (
                <option key={src} value={src}>{src}</option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>Course / Class</span>
            <select
              aria-label="Filter by course or class"
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
            >
              <option value="ALL">All Courses / Batches</option>
              {courseOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          {branches.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>Branch</span>
              <select
                aria-label="Filter by branch"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
              >
                <option value="ALL">All Branches ({branches.length})</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          )}
          {filtersActive && (
            <button
              type="button"
              onClick={() => {
                setDateWindow('all');
                setBranchFilter('ALL');
                setSourceFilter('ALL');
                setCourseFilter('ALL');
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-[#0F4C3A] bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
            >
              Reset Filters
            </button>
          )}
        </div>
        <div className="text-slate-500 font-mono-num">
          Showing {filteredLeads.length} of {leads.length} leads · {filteredFeeAccounts.length} of {feeAccounts.length} fee accounts
        </div>
      </section>

      </details>
      <section hidden={focusSection !== 'home'} id="ey-panel-home" className="studio-home-content">
        <div className="studio-metrics">
          {[{label:'Total enquiries',value:String(admMetrics.totalLeads),note:`${newEnquiries} new enquiries`,Icon:Target},{label:'Admissions',value:String(admMetrics.admissionsCount),note:`${admMetrics.conversionRate}% conversion`,Icon:TrendingUp},{label:'Fees recorded',value:formatINR(feeMetrics.totalCollected,true),note:`${feeMetrics.collectionEfficiency}% collection ratio`,Icon:Wallet},{label:'Outstanding fees',value:formatINR(feeMetrics.totalOutstanding,true),note:`${feeMetrics.overdueAccounts} overdue accounts`,Icon:CircleDollarSign}].map((item,i)=><article key={item.label} className="studio-metric"><div><span>{item.label}</span><i className={`studio-metric-icon tone-${i}`}><item.Icon size={19}/></i></div><strong>{item.value}</strong><small>{item.note}</small></article>)}
        </div>
        <div className="studio-home-grid"><article className="studio-cash-card"><div className="studio-card-heading"><div><small>FEE PERFORMANCE</small><h2>Collection overview</h2></div>{canVisit('fees') && <button onClick={()=>onNavigate('fees')} type="button">View fees <ArrowRight size={15}/></button>}</div><div className="studio-cash-body"><div className="studio-ring" role="img" aria-label={`${feeMetrics.collectionEfficiency}% collection ratio`} style={{background:`conic-gradient(#5260d9 ${Math.max(0,Math.min(100,feeMetrics.collectionEfficiency))}%, #e7ebe9 0)`}}><div><strong>{feeMetrics.collectionEfficiency}%</strong><span>recorded</span></div></div><div className="studio-cash-legend"><div><i/><span>Recorded collections<strong>{formatINR(feeMetrics.totalCollected)}</strong></span></div><div><i/><span>Outstanding balance<strong>{formatINR(feeMetrics.totalOutstanding)}</strong></span></div><small>Ledger values, not independently verified settlement.</small></div></div><div className="studio-card-footer">Net collectible <strong>{formatINR(feeMetrics.netCollectible)}</strong></div></article>
        <article className="studio-attention"><div className="studio-card-heading"><div><small>YOUR NEXT STEPS</small><h2>Needs attention</h2></div><span className="studio-count">{attention.filter(item=>item.count>0).length} categories</span></div><div>{attention.length===0 ? <p className="studio-no-actions">No available action categories for your role.</p> : attention.map(item=><button type="button" key={item.title} onClick={()=>onNavigate(item.tab)} className="studio-attention-row"><i><item.Icon size={18}/></i><span><strong>{item.title}</strong><small>{item.detail}</small></span><b>{item.count}</b><ArrowRight size={16}/></button>)}</div>{canVisit('tasks') && <button className="studio-task-cta" type="button" onClick={()=>onNavigate('tasks')}>Open my tasks <ArrowRight size={17}/></button>}</article></div>
        <article className="studio-pipeline"><div className="studio-card-heading"><div><small>ADMISSIONS</small><h2>Enquiry pipeline</h2></div>{canVisit('admissions') && <button type="button" onClick={()=>onNavigate('admissions')}>Open admissions <ArrowRight size={15}/></button>}</div><div className="studio-stage-grid">{[{label:'Enquiries',count:admMetrics.totalLeads},{label:'Demos booked',count:admMetrics.demosBooked},{label:'Demos attended',count:admMetrics.demosAttended},{label:'Admitted',count:admMetrics.admissionsCount}].map((item,i)=><div key={item.label}><span>{String(i+1).padStart(2,'0')}</span><strong>{item.count}</strong><small>{item.label}</small><div className="studio-stage-track"><i style={{width:`${Math.min(100,item.count/Math.max(1,admMetrics.totalLeads)*100)}%`}}/></div></div>)}</div><p>Recorded activity counts; stages are not necessarily sequential.</p></article>
      </section>
      {/* Contextual Institute Summary Header */}
      <div hidden={focusSection === 'home'} className="ey-overview-hero flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-2"><span className="ey-overview-kicker"><TrendingUp className="w-4 h-4"/> REVENUE OVERVIEW</span>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span className="whitespace-nowrap">{institute.segment}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{institute.city}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{institute.activeStudents.toLocaleString('en-IN')} enrolled students</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Viewing as {role}</span>
            {primaryBranchLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">Branch: {primaryBranchLabel}</span>
              </>
            )}
            {activeSessionLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">Session: {activeSessionLabel}</span>
              </>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{institute.name}</h1><p className="ey-overview-desc">Your admissions, fee ledger and next actions in one place.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              const rows = [
                ['Metric', 'Value', 'Definition / Boundary'].map(escapeCsvCell).join(','),
                ['Institute', institute.name, `${institute.segment} · ${institute.city}`].map(escapeCsvCell).join(','),
                ['Active Filters', `Window=${dateWindow}; Branch=${branchFilter}; Source=${sourceFilter}; Course=${courseFilter}`, 'Scope applied to all metrics below'].map(escapeCsvCell).join(','),
                ['Total Leads', String(admMetrics.totalLeads), 'Active & closed leads in selected workspace'].map(escapeCsvCell).join(','),
                ['Admitted Count', String(admMetrics.admissionsCount), `Conversion rate: ${admMetrics.conversionRate}% (${monthlyImpact.fastSlaAdmittedCount} <=5m SLA, ${monthlyImpact.recoveredSlaBreachAdmissions} >5m recovered)`].map(escapeCsvCell).join(','),
                ['Avg Response Minutes', String(admMetrics.avgResponseMinutes), `${admMetrics.slaComplianceRate}% contacted within 5m SLA`].map(escapeCsvCell).join(','),
                ['Net Fee Collectible (INR)', String(feeMetrics.netCollectible), 'Total fee minus approved concessions'].map(escapeCsvCell).join(','),
                ['Gateway Verified Collections (INR)', String(monthlyImpact.verifiedGatewayCollections), 'Verified by signed webhook/gateway record'].map(escapeCsvCell).join(','),
                ['Manual Receipts Pending Verification (INR)', String(monthlyImpact.manualPendingCollections), 'Requires independent bank statement reconciliation'].map(escapeCsvCell).join(','),
                ['Recorded Collected Total (INR)', String(feeMetrics.totalCollected), `Associated ledger entries (${feeMetrics.collectionEfficiency}%), causality: ${monthlyImpact.causalityStatus}`].map(escapeCsvCell).join(','),
                ['Outstanding Balance (INR)', String(feeMetrics.totalOutstanding), `${feeMetrics.overdueAccounts} overdue; ${feeMetrics.sensitiveHoldCount} on hold`].map(escapeCsvCell).join(','),
              ].join('\n');
              const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `${institute.id}-executive-summary.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export Report
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button type="button" onClick={() => onNavigate('tasks')} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg">Today's tasks <ArrowRight className="w-3.5 h-3.5"/></button>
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
      <section hidden={focusSection !== 'all' && focusSection !== 'metrics'} id="ey-panel-metrics" aria-label="Key revenue metrics" className="ey-kpis grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3">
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
      <section hidden={focusSection !== 'all' && focusSection !== 'charts'} id="ey-panel-charts" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
          <div className="ey-chart-list" aria-label="Lead sources, recorded enquiries and admitted students">
            {sourceBreakdown.length === 0 ? <p className="ey-chart-empty">No admissions leads logged for this institute yet.</p> : sourceBreakdown.map(row => {
              const max = Math.max(1, ...sourceBreakdown.map(item => item.leads));
              return <div className="ey-chart-row" key={row.source}>
                <div className="ey-chart-row-label"><strong>{row.source}</strong><span>{row.admitted} admitted / {row.leads} leads</span></div>
                <div className="ey-chart-track"><span className="ey-chart-leads" style={{width: `${row.leads / max * 100}%`}}/><span className="ey-chart-admitted" style={{width: `${row.admitted / max * 100}%`}}/></div>
              </div>;
            })}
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

          <div className="ey-chart-list" aria-label="Outstanding fee by ageing bucket">
            {ageingChartData.map(row => {
              const max = Math.max(1, ...ageingChartData.map(item => item.amount));
              return <div className="ey-chart-row" key={row.bucket}>
                <div className="ey-chart-row-label"><strong>{row.bucket}</strong><span>{formatINR(row.amount)}</span></div>
                <div className="ey-chart-track"><span className="ey-chart-fee" style={{width: `${row.amount / max * 100}%`}}/></div>
              </div>;
            })}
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

      {/* Counsellor & Operator Performance Breakdown */}
      <section hidden={focusSection !== 'all' && focusSection !== 'team'} id="ey-panel-team" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Counsellor &amp; Operator Performance</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Grouped from filtered admissions records. Conversion numerator = Admitted leads; denominator = Total assigned leads.
            </p>
          </div>
          <span className="text-xs font-mono-num text-slate-500">{counsellorPerformance.length} assignee(s)</span>
        </div>
        {counsellorPerformance.length === 0 ? (
          <p className="text-xs text-slate-500">No matching admissions leads in current filter selection.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-medium">Owner / Counsellor</th>
                  <th className="py-2 pr-4 font-medium">Assigned Leads</th>
                  <th className="py-2 pr-4 font-medium">Contacted</th>
                  <th className="py-2 pr-4 font-medium">&le;5m SLA Met</th>
                  <th className="py-2 pr-4 font-medium">Admitted</th>
                  <th className="py-2 pr-4 font-medium">Conversion</th>
                  <th className="py-2 font-medium text-right">Estimated Admitted Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {counsellorPerformance.map((row) => {
                  const convPct = row.assigned > 0 ? Math.round((row.admitted / row.assigned) * 100) : 0;
                  return (
                    <tr key={row.owner}>
                      <td className="py-2.5 pr-4 font-medium text-slate-900">{row.owner}</td>
                      <td className="py-2.5 pr-4 font-mono-num text-slate-700">{row.assigned}</td>
                      <td className="py-2.5 pr-4 font-mono-num text-slate-700">{row.contacted}</td>
                      <td className="py-2.5 pr-4 font-mono-num text-emerald-700">{row.slaMet}</td>
                      <td className="py-2.5 pr-4 font-mono-num font-semibold text-slate-900">{row.admitted}</td>
                      <td className="py-2.5 pr-4 font-mono-num text-slate-700">{convPct}%</td>
                      <td className="py-2.5 font-mono-num font-semibold text-slate-900 text-right">
                        {formatINR(row.revenue)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Daily 3-Line Founder/Principal WhatsApp Digest + AI Executive Brief */}
      <section hidden={focusSection !== 'all' && focusSection !== 'digest'} id="ey-panel-digest" className="grid grid-cols-1 lg:grid-cols-3 gap-6">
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

          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={confirmDeidentified}
              onChange={(e) => setConfirmDeidentified(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            <span>Confirm aggregate metrics summary contains no student/guardian personal data before generating AI brief.</span>
          </label>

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

      {/* Metric Definitions, Attribution & Monthly Impact Report */}
      <section hidden={focusSection !== 'all' && focusSection !== 'impact'} id="ey-panel-impact" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Monthly Impact &amp; Attribution Summary</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Status: <span className="font-mono text-slate-700">{monthlyImpact.causalityStatus}</span> · Computed from active ledger ({filteredLeads.length} leads, {filteredFeeAccounts.length} accounts)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-600">Baseline Conv %</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={baselineConvInput}
                onChange={(e) => setBaselineConvInput(e.target.value)}
                placeholder="e.g. 15"
                className="w-20 border border-slate-200 rounded px-2 py-1 font-mono-num"
              />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-600">Baseline Coll %</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={baselineCollInput}
                onChange={(e) => setBaselineCollInput(e.target.value)}
                placeholder="e.g. 60"
                className="w-20 border border-slate-200 rounded px-2 py-1 font-mono-num"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const md = formatMonthlyImpactReportMarkdown(monthlyImpact);
                const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `${institute.id}-monthly-impact-report.md`;
                link.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded bg-white text-slate-700 hover:bg-slate-50 font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Export Impact (.md)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
            <div className="text-slate-500">Gateway Verified</div>
            <div className="text-sm font-mono-num font-semibold text-emerald-700 mt-0.5">
              {formatINR(monthlyImpact.verifiedGatewayCollections)}
            </div>
          </div>
          <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
            <div className="text-slate-500">Manual Receipts Pending</div>
            <div className="text-sm font-mono-num font-semibold text-amber-800 mt-0.5">
              {formatINR(monthlyImpact.manualPendingCollections)}
            </div>
          </div>
          <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
            <div className="text-slate-500">SLA-Recovered Admissions</div>
            <div className="text-sm font-mono-num font-semibold text-slate-900 mt-0.5">
              {monthlyImpact.recoveredSlaBreachAdmissions} ({monthlyImpact.fastSlaAdmittedCount} &le;5m)
            </div>
          </div>
          <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3">
            <div className="text-slate-500">Baseline Delta</div>
            <div className="text-sm font-mono-num font-semibold text-slate-900 mt-0.5">
              {monthlyImpact.conversionDeltaPct !== null ? `Conv ${monthlyImpact.conversionDeltaPct > 0 ? '+' : ''}${monthlyImpact.conversionDeltaPct}%` : 'No conv baseline'}
              {' · '}
              {monthlyImpact.collectionDeltaPct !== null ? `Coll ${monthlyImpact.collectionDeltaPct > 0 ? '+' : ''}${monthlyImpact.collectionDeltaPct}%` : 'No coll baseline'}
            </div>
          </div>
        </div>

        <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
          {monthlyImpact.limitations.map((lim) => (
            <li key={lim}>{lim}</li>
          ))}
        </ul>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
          <div>
            <strong className="text-slate-800">Conversion Rate Definition:</strong> Admitted leads divided by total leads in current filter scope.
          </div>
          <div>
            <strong className="text-slate-800">Collection Ratio Definition:</strong> Recorded paid amount divided by (total fee minus approved concessions).
          </div>
          <div>
            <strong className="text-slate-800">SLA Definition:</strong> First recorded contact within &le;5 minutes of lead creation timestamp.
          </div>
        </div>
      </section>
    </div>
  );
};
