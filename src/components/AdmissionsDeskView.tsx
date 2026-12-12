import React, { useMemo, useState } from 'react';
import { RecordWorkbench } from './RecordWorkbench';
import {
  Plus,
  Search,
  RefreshCw,
  PhoneCall,
  CalendarCheck,
  CheckCircle2,
  X,
  Download,
  UserCheck,
  XCircle,
  IndianRupee,
  LayoutGrid,
  List,
  Users,
  ExternalLink,
} from 'lucide-react';
import {
  buildLeadsCsv,
  evaluateLeadSla,
  findDuplicateLeadGroups,
  formatINR,
  normalizeIndianMobile,
  type DecisionMaker,
  type LeadRecord,
  type LeadSource,
  type LeadStage,
} from '../utils/revenueLogic';

interface AdmissionsDeskViewProps {
  instituteId: string;
  instituteName: string;
  defaultFeeValue: number;
  branches?: Array<{ id: string; name: string }>;
  leads: LeadRecord[];
  onOpenPublicEnquiry?: (instituteId: string) => void;
  onAddLead: (
    lead: Omit<LeadRecord, 'id' | 'createdAt'>,
    options?: { allowDuplicate?: boolean; duplicateReason?: string },
  ) => Promise<boolean>;
  onAdvanceLeadStage: (
    leadId: string,
    nextStage: LeadStage,
    note: string,
    demoSlot?: string,
    lostReason?: string,
  ) => Promise<boolean>;
  onSelectLead: (lead: LeadRecord) => void;
  onTriggerReactivation: (count: number) => void;
  onConvertToFeeAccount?: (lead: LeadRecord) => void;
  onEnrollLeadToStudent?: (lead: LeadRecord) => Promise<boolean>;
  onBulkAssign?: (leadIds: string[], assigneeName: string) => Promise<boolean>;
  getLastError?: () => string | null;
}

const STAGE_FILTERS: Array<'All' | LeadStage> = [
  'All',
  'New',
  'Contacted',
  'Demo Booked',
  'Visit Scheduled',
  'Demo Attended',
  'Application Started',
  'Fee Discussion',
  'Admitted',
  'Deferred -> Nurture',
  'Nurture',
  'Lost',
];

const SOURCES: LeadSource[] = [
  'Meta Ads',
  'Google Ads',
  'Walk-in QR',
  'Missed Call',
  'Referral',
  'Scholarship Test',
];

const LOST_REASONS = [
  'Fees / Budget mismatch',
  'Location / Distance',
  'Joined another institute',
  'Batch timing clash',
  'Unresponsive after attempts',
  'Deferred to next session',
];

export const AdmissionsDeskView: React.FC<AdmissionsDeskViewProps> = ({
  instituteId,
  instituteName,
  defaultFeeValue,
  branches = [],
  leads,
  onOpenPublicEnquiry,
  onAddLead,
  onAdvanceLeadStage,
  onSelectLead,
  onTriggerReactivation,
  onConvertToFeeAccount,
  onEnrollLeadToStudent,
  onBulkAssign,
  getLastError,
}) => {
  const [stageFilter, setStageFilter] = useState<'All' | LeadStage>('All');
  const [branchFilter, setBranchFilter] = useState<string>('All');
  const [sourceFilter, setSourceFilter] = useState<string>('All');
  const [breachedOnly, setBreachedOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'kanban' | 'workbench'>('workbench');
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState('');
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [reactivationBanner, setReactivationBanner] = useState<string | null>(null);

  // Demo Booking Modal state (replaces window.prompt)
  const [demoTarget, setDemoTarget] = useState<LeadRecord | null>(null);
  const [demoSlotInput, setDemoSlotInput] = useState('');
  const [demoNote, setDemoNote] = useState('');
  const [demoError, setDemoError] = useState<string | null>(null);

  // Lost / Nurture Modal state
  const [closeTarget, setCloseTarget] = useState<LeadRecord | null>(null);
  const [closeStage, setCloseStage] = useState<'Lost' | 'Nurture' | 'Deferred -> Nurture'>('Lost');
  const [lostReason, setLostReason] = useState(LOST_REASONS[0]);
  const [closeNote, setCloseNote] = useState('');
  const [closeError, setCloseError] = useState<string | null>(null);

  const [publicLinkNotice, setPublicLinkNotice] = useState<string | null>(null);

  // Add Lead form state
  const [studentName, setStudentName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [phone, setPhone] = useState('');
  const [courseInterest, setCourseInterest] = useState('');
  const [source, setSource] = useState<LeadSource>('Meta Ads');
  const [campaign, setCampaign] = useState('Admissions Campaign 2027');
  const [decisionMaker, setDecisionMaker] = useState<DecisionMaker>('Parent');
  const [preferredLanguage, setPreferredLanguage] = useState<'English' | 'Hindi' | 'Hinglish'>('Hindi');
  const [assignedTo, setAssignedTo] = useState('Owner');
  const [branchIdInput, setBranchIdInput] = useState<string>(branches[0]?.id ?? '');
  const [feeValue, setFeeValue] = useState(String(defaultFeeValue || 55000));
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateConflictLead, setDuplicateConflictLead] = useState<LeadRecord | null>(null);
  const [confirmOverrideMode, setConfirmOverrideMode] = useState(false);
  const [duplicateOverrideReason, setDuplicateOverrideReason] = useState('');
  const [showDuplicateReport, setShowDuplicateReport] = useState(false);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (stageFilter !== 'All' && l.stage !== stageFilter) return false;
      if (branchFilter !== 'All' && l.branchId !== branchFilter) return false;
      if (sourceFilter !== 'All' && l.source !== sourceFilter) return false;
      if (breachedOnly && evaluateLeadSla(l).status !== 'Breached') return false;
      if (!q) return true;
      return (
        l.studentName.toLowerCase().includes(q) ||
        l.guardianName.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.courseInterest.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q)
      );
    });
  }, [leads, stageFilter, branchFilter, sourceFilter, breachedOnly, search]);

  const nurtureCount = useMemo(
    () => leads.filter((l) => l.stage === 'Nurture' || l.stage === 'Lost').length,
    [leads],
  );

  const breachedCount = useMemo(
    () => leads.filter((l) => evaluateLeadSla(l).status === 'Breached' && l.stage === 'New').length,
    [leads],
  );

  const duplicateGroups = useMemo(() => findDuplicateLeadGroups(leads), [leads]);

  const sourceBreakdown = useMemo(() => {
    const map = new Map<string, { total: number; admitted: number }>();
    for (const lead of leads) {
      const prev = map.get(lead.source) ?? { total: 0, admitted: 0 };
      prev.total += 1;
      if (lead.stage === 'Admitted') prev.admitted += 1;
      map.set(lead.source, prev);
    }
    return Array.from(map.entries()).map(([name, stats]) => ({ name, ...stats }));
  }, [leads]);

  function toggleLeadSelect(leadId: string) {
    setSelectedLeadIds((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId],
    );
  }

  async function handleBulkAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onBulkAssign || selectedLeadIds.length === 0 || !bulkAssignee.trim()) return;
    const ok = await onBulkAssign(selectedLeadIds, bulkAssignee.trim());
    if (ok) {
      setSelectedLeadIds([]);
      setBulkAssignee('');
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanedStudent = studentName.trim();
    const cleanedGuardian = guardianName.trim();
    const cleanedPhone = phone.trim();
    const canonicalMobile = normalizeIndianMobile(cleanedPhone);
    const cleanedCourse = courseInterest.trim();
    const parsedFee = Number(feeValue);

    if (!cleanedStudent || !cleanedGuardian || !canonicalMobile || !cleanedCourse) {
      setFormError('Please enter student name, guardian name, a valid 10-digit Indian mobile (6–9 prefix), and target course.');
      return;
    }
    if (!Number.isFinite(parsedFee) || parsedFee <= 0) {
      setFormError('Estimated fee value must be greater than zero.');
      return;
    }

    const existingDup = leads.find((l) => normalizeIndianMobile(l.phone) === canonicalMobile) ?? null;
    if (existingDup && !confirmOverrideMode) {
      setDuplicateConflictLead(existingDup);
      setFormError(null);
      return;
    }
    if (existingDup && confirmOverrideMode && duplicateOverrideReason.trim().length < 3) {
      setFormError('Enter an override reason (at least 3 characters) to record a duplicate enquiry.');
      return;
    }

    const chosenBranch = branchIdInput || branches[0]?.id || '';
    const ok = await onAddLead(
      {
        instituteId,
        ...(chosenBranch ? { branchId: chosenBranch } : {}),
        studentName: cleanedStudent,
        guardianName: cleanedGuardian,
        phone: `+91 ${canonicalMobile}`,
        courseInterest: cleanedCourse,
        source,
        campaign: campaign.trim() || 'Direct Inbound',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker,
        assignedTo: assignedTo.trim().slice(0, 80) || 'Owner',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: parsedFee,
        lostReason: null,
        preferredLanguage,
        lastNote: `Manual follow-up requested in ${preferredLanguage}. No message sent.`,
      },
      existingDup && confirmOverrideMode
        ? { allowDuplicate: true, duplicateReason: duplicateOverrideReason.trim() }
        : undefined,
    );

    if (ok) {
      setStudentName('');
      setGuardianName('');
      setPhone('');
      setCourseInterest('');
      setFormError(null);
      setDuplicateConflictLead(null);
      setConfirmOverrideMode(false);
      setDuplicateOverrideReason('');
      setShowAddModal(false);
    } else {
      setFormError(getLastError?.() || 'Could not save admission lead. Check details and try again.');
    }
  }

  async function submitDemoBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!demoTarget) return;
    const slot = demoSlotInput.trim().slice(0, 80);
    if (!slot) {
      setDemoError('Enter the confirmed demo date and time (e.g. 2026-12-15 11:00 IST).');
      return;
    }
    const ok = await onAdvanceLeadStage(
      demoTarget.id,
      'Demo Booked',
      demoNote.trim() || 'Operator recorded a demo appointment; no automated reminder sent.',
      slot,
    );
    if (ok) {
      setDemoTarget(null);
      setDemoSlotInput('');
      setDemoNote('');
      setDemoError(null);
    } else {
      setDemoError(getLastError?.() || 'Could not update demo schedule. Check permissions and try again.');
    }
  }

  async function submitCloseLead(e: React.FormEvent) {
    e.preventDefault();
    if (!closeTarget) return;
    if (closeStage === 'Lost' && !lostReason.trim()) {
      setCloseError('Select or enter a lost-lead reason.');
      return;
    }
    const note =
      closeNote.trim() ||
      (closeStage === 'Lost'
        ? `Marked Lost (${lostReason}).`
        : 'Moved to Nurture follow-up pool.');
    const ok = await onAdvanceLeadStage(
      closeTarget.id,
      closeStage,
      note,
      undefined,
      closeStage === 'Lost' ? lostReason.trim().slice(0, 120) : undefined,
    );
    if (ok) {
      setCloseTarget(null);
      setCloseNote('');
      setCloseError(null);
    } else {
      setCloseError(getLastError?.() || 'Could not save outcome stage. Check permissions and try again.');
    }
  }

  function handleExportCsv() {
    const csv = buildLeadsCsv(filteredLeads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${instituteId}-leads-export.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleReactivate() {
    onTriggerReactivation(nurtureCount);
    setReactivationBanner(
      `Reviewed reactivation candidates: ${nurtureCount} cold/nurture lead${nurtureCount === 1 ? '' : 's'}.`,
    );
  }

  return (
    <div className="ey-view studio-admissionsdesk space-y-6">
      {/* Header Row */}
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            Track enquiries, contact families and move students towards admission · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            Admissions
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              const url = `${window.location.origin}/enquire/${encodeURIComponent(instituteId)}`;
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(url).catch(() => undefined);
              }
              setPublicLinkNotice(url);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-4 h-4" />
            Enquiry Link
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredLeads.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleReactivate}
            disabled={nurtureCount === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            Review Cold Leads ({nurtureCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setDuplicateConflictLead(null);
              setConfirmOverrideMode(false);
              setDuplicateOverrideReason('');
              setBranchIdInput(branches[0]?.id ?? '');
              setFeeValue(String(defaultFeeValue || 55000));
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Lead
          </button>
        </div>
      </div>

      <nav className="atlas-work-views" aria-label="Admissions quick views">
        {([{label:'All enquiries',stage:'All',urgent:false,count:leads.length},{label:'New enquiries',stage:'New',urgent:false,count:leads.filter(l=>l.stage==='New').length},{label:'Needs first contact',stage:'New',urgent:true,count:breachedCount},{label:'Demo booked',stage:'Demo Booked',urgent:false,count:leads.filter(l=>l.stage==='Demo Booked').length},{label:'Admitted',stage:'Admitted',urgent:false,count:leads.filter(l=>l.stage==='Admitted').length}] as const).map(v=><button type="button" key={v.label} aria-pressed={stageFilter===v.stage && breachedOnly===v.urgent && sourceFilter==='All' && branchFilter==='All' && !search} onClick={()=>{setStageFilter(v.stage);setBreachedOnly(v.urgent);setSourceFilter('All');setBranchFilter('All');setSearch('');}}><span>{v.label}</span><strong>{v.count}</strong></button>)}
      </nav>

      {publicLinkNotice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 bg-[#f6f7f1] border border-[#1e2220] rounded-lg px-4 py-2.5 text-xs text-[#1e2220]">
          <span>
            <strong>Public Admission Form Copied:</strong>{' '}
            <code className="font-mono-num underline">{publicLinkNotice}</code>
          </span>
          <div className="flex items-center gap-2">
            {onOpenPublicEnquiry && (
              <button
                type="button"
                onClick={() => onOpenPublicEnquiry(instituteId)}
                className="px-2.5 py-1 rounded border border-[#1e2220] bg-[#c8fb73] font-semibold"
              >
                Open Form
              </button>
            )}
            <button type="button" onClick={() => setPublicLinkNotice(null)} className="underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {breachedCount > 0 && (
        <div className="flex items-center justify-between gap-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-800">
          <span>
            <strong className="font-semibold">
              {breachedCount} uncontacted lead{breachedCount > 1 ? 's' : ''}
            </strong>{' '}
            exceeded the 5-minute SLA window. Log Call #1 immediately to prevent ad-spend leakage.
          </span>
          <button
            type="button"
            onClick={() => {setStageFilter('New');setBreachedOnly(true);setBranchFilter('All');setSourceFilter('All');setSearch('');}}
            className="text-xs font-semibold text-red-900 underline whitespace-nowrap"
          >
            Review overdue first contacts
          </button>
        </div>
      )}

      {reactivationBanner && (
        <div className="flex items-center justify-between gap-4 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-sm text-emerald-900">
          <span>{reactivationBanner}</span>
          <button
            type="button"
            aria-label="Dismiss reactivation confirmation"
            onClick={() => setReactivationBanner(null)}
            className="text-emerald-800 hover:text-emerald-950"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="ey-filter-toolbar flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <label className="studio-stage-select"><span>Pipeline stage</span><select aria-label="Filter leads by stage" value={stageFilter} onChange={e=>setStageFilter(e.target.value as 'All' | LeadStage)}>{STAGE_FILTERS.map(stage=><option key={stage} value={stage}>{stage === 'All' ? 'All stages' : stage}</option>)}</select></label>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student, parent, phone..."
            aria-label="Search leads"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
          />
        </div>
      </div>

      {/* View Toggle, Source Attribution & Bulk Assign */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <div className="inline-flex flex-wrap items-center p-0.5 bg-slate-100 rounded-lg mr-2"><button type="button" className="nx-view-toggle" aria-pressed={viewMode==='workbench'} onClick={()=>setViewMode('workbench')}>Work inbox</button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-pressed={viewMode === 'table'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              aria-pressed={viewMode === 'kanban'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium ${
                viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Kanban
            </button>
          </div>
          <button
            type="button"
            onClick={() => setBreachedOnly((v) => !v)}
            aria-pressed={breachedOnly}
            className={`px-2.5 py-1 rounded-md border font-medium ${
              breachedOnly
                ? 'bg-red-50 border-red-300 text-red-800'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Overdue first contact
          </button>
          <button
            type="button"
            onClick={() => setShowDuplicateReport((v) => !v)}
            aria-expanded={showDuplicateReport}
            className={`px-2.5 py-1 rounded-md border font-medium ${
              showDuplicateReport
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Duplicate records ({duplicateGroups.length})
          </button>
          {branches.length > 0 && (
            <select
              aria-label="Filter leads by branch"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-700"
            >
              <option value="All">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          <label className="studio-source-select"><span>Source</span><select aria-label="Filter leads by source" value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)}><option value="All">All sources</option>{sourceBreakdown.map(src=><option key={src.name} value={src.name}>{src.name} ({src.total} leads, {src.admitted} admitted)</option>)}</select></label>
        </div>

        {onBulkAssign && selectedLeadIds.length > 0 && (
          <form onSubmit={handleBulkAssignSubmit} className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0F4C3A]">
              <Users className="w-3.5 h-3.5" />
              {selectedLeadIds.length} selected
            </span>
            <input
              type="text"
              required
              maxLength={60}
              value={bulkAssignee}
              onChange={(e) => setBulkAssignee(e.target.value)}
              placeholder="Assign to counsellor..."
              aria-label="Bulk assign counsellor name"
              className="px-2.5 py-1 text-xs border border-slate-200 rounded-md"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-medium text-white bg-[#0F4C3A] rounded-md hover:bg-[#0B3B2D]"
            >
              Assign
            </button>
          </form>
        )}
      </div>

      {showDuplicateReport && (
        <section className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <strong className="text-amber-950">Read-Only Duplicate Guardian Mobile Report</strong>
              <p className="text-amber-900/80">
                Institute-scoped phone groups with multiple leads (records are never auto-merged or deleted).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDuplicateReport(false)}
              className="px-2 py-1 text-amber-900 underline"
            >
              Hide
            </button>
          </div>
          {duplicateGroups.length === 0 ? (
            <p className="text-amber-900">No duplicate guardian mobile numbers detected across this institute.</p>
          ) : (
            <div className="divide-y divide-amber-200/70 bg-white border border-amber-200 rounded-lg">
              {duplicateGroups.map((group) => (
                <div key={group.phoneKey} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">+91 {group.phoneKey}</span>
                    <span className="text-slate-600"> · {group.count} leads: </span>
                    <span className="text-slate-800">
                      {group.leads.map((l) => `${l.studentName} (${l.stage})`).join(', ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.leads.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => onSelectLead(l)}
                        className="px-2 py-0.5 border border-slate-200 rounded hover:bg-slate-50 text-[11px]"
                      >
                        Open {l.studentName.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="ey-results-bar" aria-live="polite"><span><strong>{filteredLeads.length}</strong> of {leads.length} enquiries</span><button type="button" onClick={() => { setStageFilter('All'); setBranchFilter('All'); setSourceFilter('All'); setBreachedOnly(false); setSearch(''); }}>Reset filters</button></div>
      {/* Kanban Board View */}
      {viewMode === 'workbench' ? <RecordWorkbench records={[...filteredLeads].sort((a,b)=>Number(evaluateLeadSla(b).status==='Breached')-Number(evaluateLeadSla(a).status==='Breached'))} caption="Enquiry inbox" summary={l=>({sub:l.courseInterest,status:evaluateLeadSla(l).status==='Breached'?'First contact overdue':l.stage})} detail={l=><><div className="nx-record-head"><span className="nx-kicker">ENQUIRY RECORD</span><h2>{l.studentName}</h2><p>{l.courseInterest} · {l.source}</p><span className="nx-record-badge">{l.stage}</span></div><div className="nx-record-facts"><div><small>Guardian</small><b>{l.guardianName}</b></div><div><small>Contact</small><b>{l.phone}</b></div><div><small>Assigned to</small><b>{l.assignedTo}</b></div><div><small>Expected tuition</small><b>{formatINR(l.feeValue)}</b></div><div><small>Language</small><b>{l.preferredLanguage}</b></div><div><small>Response target</small><b>{evaluateLeadSla(l).label}</b></div></div><div className="nx-record-note"><small>LATEST NOTE</small><p>{l.lastNote||'No note recorded.'}</p>{l.demoSlot&&<p>Scheduled: {l.demoSlot}</p>}</div><div className="nx-record-actions"><h3>Next step</h3><p>Record the outcome only after it actually happens.</p><div>{l.stage==='New'&&<button className="nx-solid" onClick={()=>void onAdvanceLeadStage(l.id,'Contacted','Operator reported first contact.')}>Log first contact</button>}{(l.stage==='Contacted'||l.stage==='Nurture')&&<button className="nx-solid" onClick={()=>{setDemoTarget(l);setDemoSlotInput(l.demoSlot||'');setDemoNote('');setDemoError(null);}}>Schedule visit</button>}{l.stage==='Demo Booked'&&<button className="nx-solid" onClick={()=>void onAdvanceLeadStage(l.id,'Demo Attended','Demo attendance confirmed.')}>Confirm attendance</button>}{l.stage==='Demo Attended'&&<button className="nx-solid" onClick={()=>void onAdvanceLeadStage(l.id,'Fee Discussion','Moved to fee discussion.')}>Start fee discussion</button>}{['Demo Booked','Demo Attended','Fee Discussion'].includes(l.stage)&&<button className="nx-outline" onClick={()=>void onAdvanceLeadStage(l.id,'Admitted','Admission confirmed.')}>Confirm admission</button>}{['Fee Discussion','Admitted'].includes(l.stage)&&onEnrollLeadToStudent&&<button className="nx-solid" onClick={()=>void onEnrollLeadToStudent(l)}>Enroll student</button>}{l.stage==='Admitted'&&onConvertToFeeAccount&&<button className="nx-outline" onClick={()=>onConvertToFeeAccount(l)}>Create fee account</button>}<button className="nx-outline" onClick={()=>onSelectLead(l)}>Open timeline</button>{!['Admitted','Lost'].includes(l.stage)&&<button className="nx-outline" onClick={()=>{setCloseTarget(l);setCloseStage('Lost');setLostReason(LOST_REASONS[0]);setCloseNote('');setCloseError(null);}}>Close or nurture</button>}</div></div></>}/> : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {STAGE_FILTERS.filter((s): s is LeadStage => s !== 'All').map((stageCol) => {
            const items = filteredLeads.filter((l) => l.stage === stageCol);
            return (
              <div key={stageCol} className="bg-white border border-slate-200 rounded-xl flex flex-col max-h-[520px]">
                <div className="px-3.5 py-2.5 border-b border-slate-200 bg-[#F8F9FB] flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>{stageCol}</span>
                  <span className="font-mono-num px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700">
                    {items.length}
                  </span>
                </div>
                <div className="p-2.5 space-y-2.5 overflow-y-auto">
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No leads in {stageCol}</p>
                  ) : (
                    items.map((lead) => (
                      <div
                        key={lead.id}
                        className="border border-slate-200 rounded-lg p-3 space-y-1.5 bg-white hover:border-[#0F4C3A]/40 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectLead(lead)}
                            className="text-xs font-semibold text-slate-900 hover:text-[#0F4C3A] text-left"
                          >
                            {lead.studentName}
                          </button>
                          <span className="text-[11px] font-mono-num text-slate-600">{formatINR(lead.feeValue)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {lead.courseInterest} · {lead.assignedTo}
                        </div>
                        <div className="flex flex-wrap gap-1 pt-1">
                          {lead.stage === 'New' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(lead.id, 'Contacted', 'First contact logged from Kanban.')
                              }
                              className="px-2 py-0.5 text-[11px] font-medium bg-[#0F4C3A] text-white rounded"
                            >
                              Log Call
                            </button>
                          )}
                          {(lead.stage === 'Contacted' || lead.stage === 'Nurture') && (
                            <button
                              type="button"
                              onClick={() => {
                                setDemoTarget(lead);
                                setDemoSlotInput(lead.demoSlot || '');
                                setDemoNote('');
                                setDemoError(null);
                              }}
                              className="px-2 py-0.5 text-[11px] font-medium border border-slate-200 rounded"
                            >
                              Book Demo
                            </button>
                          )}
                          {lead.stage === 'Demo Booked' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(lead.id, 'Demo Attended', 'Demo attended.')
                              }
                              className="px-2 py-0.5 text-[11px] font-medium border border-slate-200 rounded"
                            >
                              Attended
                            </button>
                          )}
                          {lead.stage === 'Demo Attended' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(lead.id, 'Fee Discussion', 'Moved to Fee Discussion.')
                              }
                              className="px-2 py-0.5 text-[11px] font-medium border border-slate-200 rounded"
                            >
                              Fee Discuss
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
      /* High-Density Leads Table */
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ey-data-table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8F9FB] text-xs font-medium text-slate-500">
                {onBulkAssign && <th className="py-3 px-3 w-8" aria-label="Select" />}
                <th className="py-3 px-4">Student & Guardian</th>
                <th className="py-3 px-4">Course & Attribution</th>
                <th className="py-3 px-4">5-Min SLA</th>
                <th className="py-3 px-4">Stage & Next Step</th>
                <th className="py-3 px-4 text-right">Fee Value</th>
                <th className="py-3 px-4 text-right">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredLeads.length === 0 ? (
                <tr>
                  <td colSpan={onBulkAssign ? 7 : 6} className="py-12 px-4 text-center text-slate-500">
                    <p className="font-medium text-slate-700">No leads match this filter.</p>
                    <p className="text-xs mt-1">Adjust your stage filter or add a new inbound enquiry.</p>
                  </td>
                </tr>
              ) : (
                filteredLeads.map((lead) => {
                  const sla = evaluateLeadSla(lead);
                  const slaTextClass =
                    sla.status === 'Breached'
                      ? 'text-red-700 font-semibold'
                      : sla.status === 'Warning'
                        ? 'text-amber-700 font-semibold'
                        : 'text-emerald-700 font-medium';
                  const isTerminal = lead.stage === 'Admitted' || lead.stage === 'Lost';
                  const isChecked = selectedLeadIds.includes(lead.id);

                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/80 transition-colors">
                      {onBulkAssign && (
                        <td className="py-3.5 px-3 align-top">
                          <input
                            type="checkbox"
                            disabled={isTerminal}
                            checked={isChecked}
                            onChange={() => toggleLeadSelect(lead.id)}
                            aria-label={`Select ${lead.studentName} for assignment`}
                            className="mt-1 rounded border-slate-300"
                          />
                        </td>
                      )}
                      <td className="py-3.5 px-4 align-top">
                        <button
                          type="button"
                          onClick={() => onSelectLead(lead)}
                          className="ey-person text-left group"
                        >
                          <span className="ey-avatar" aria-hidden="true">
                            {lead.studentName
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((n) => n[0])
                              .join('')
                              .toUpperCase()}
                          </span>
                          <div>
                            <div className="font-semibold text-slate-900 group-hover:text-[#0F4C3A] transition-colors">
                              {lead.studentName}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {lead.guardianName} · <span className="font-mono-num">{lead.phone}</span>
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-medium text-slate-800">{lead.courseInterest}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {lead.source} · {lead.decisionMaker} decision-maker · {lead.preferredLanguage}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className={`text-xs font-mono-num ${slaTextClass}`}>{sla.label}</div>
                        <div className="text-xs text-slate-500 mt-0.5">{lead.assignedTo}</div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div
                          className={`ey-stage-pill ${
                            lead.stage === 'Admitted'
                              ? 'is-good'
                              : lead.stage === 'Lost'
                                ? 'is-muted'
                                : lead.stage === 'New'
                                  ? 'is-new'
                                  : 'is-progress'
                          }`}
                        >
                          {lead.stage} · {lead.temperature}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 max-w-xs truncate">
                          {lead.lostReason
                            ? `Lost: ${lead.lostReason}`
                            : lead.demoSlot
                              ? `Demo: ${lead.demoSlot}`
                              : lead.lastNote}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono-num font-medium text-slate-900 whitespace-nowrap">
                        {formatINR(lead.feeValue)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {lead.stage === 'New' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(
                                  lead.id,
                                  'Contacted',
                                  'Operator reported first contact.',
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-md hover:bg-[#0B3B2D] transition-colors"
                            >
                              <PhoneCall className="w-3.5 h-3.5" />
                              Log Call
                            </button>
                          )}
                          {(lead.stage === 'Contacted' || lead.stage === 'Nurture') && (
                            <button
                              type="button"
                              onClick={() => {
                                setDemoTarget(lead);
                                setDemoSlotInput(lead.demoSlot || '');
                                setDemoNote('');
                                setDemoError(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                            >
                              <CalendarCheck className="w-3.5 h-3.5" />
                              Book Demo
                            </button>
                          )}
                          {lead.stage === 'Demo Booked' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(
                                  lead.id,
                                  'Demo Attended',
                                  'Demo / campus tour attendance confirmed.',
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Attended
                            </button>
                          )}
                          {lead.stage === 'Demo Attended' && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(
                                  lead.id,
                                  'Fee Discussion',
                                  'Moved to fee structure & instalment discussion.',
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                            >
                              <IndianRupee className="w-3.5 h-3.5" />
                              Fee Discuss
                            </button>
                          )}
                          {(lead.stage === 'Demo Booked' ||
                            lead.stage === 'Demo Attended' ||
                            lead.stage === 'Fee Discussion') && (
                            <button
                              type="button"
                              onClick={() =>
                                void onAdvanceLeadStage(
                                  lead.id,
                                  'Admitted',
                                  'Admission confirmed; create fee ledger record in Fee Desk if not already linked.',
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Admit
                            </button>
                          )}
                          {['Fee Discussion', 'Admitted'].includes(lead.stage) && onEnrollLeadToStudent && (
                            <button
                              type="button"
                              onClick={() => void onEnrollLeadToStudent(lead)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1e2220] bg-[#c8fb73] border border-[#1e2220] rounded-md transition-colors"
                            >
                              Enroll Student
                            </button>
                          )}
                          {lead.stage === 'Admitted' && onConvertToFeeAccount && (
                            <button
                              type="button"
                              onClick={() => onConvertToFeeAccount(lead)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors"
                            >
                              <IndianRupee className="w-3.5 h-3.5" />
                              Create Fee Ledger
                            </button>
                          )}
                          {!isTerminal && (
                            <button
                              type="button"
                              aria-label={`Mark lost or nurture for ${lead.studentName}`}
                              onClick={() => {
                                setCloseTarget(lead);
                                setCloseStage('Lost');
                                setLostReason(LOST_REASONS[0]);
                                setCloseNote('');
                                setCloseError(null);
                              }}
                              className="p-1.5 text-slate-500 hover:text-red-700 rounded-md hover:bg-red-50 transition-colors"
                              title="Close / Nurture lead"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectLead(lead)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
                          >
                            Timeline
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Book Demo Modal */}
      {demoTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-demo-title"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="book-demo-title" className="text-base font-semibold text-slate-900">
                Schedule Demo / Visit — {demoTarget.studentName}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setDemoTarget(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {demoError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {demoError}
              </div>
            )}
            <form onSubmit={submitDemoBooking} className="space-y-4">
              <div>
                <label htmlFor="demo-slot-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Confirmed Slot (IST)
                </label>
                <input
                  id="demo-slot-input"
                  type="text"
                  required
                  maxLength={80}
                  value={demoSlotInput}
                  onChange={(e) => setDemoSlotInput(e.target.value)}
                  placeholder="e.g. 2026-12-15 11:00 AM (Main Campus)"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="demo-note-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Booking Note (no automated reminder sent)
                </label>
                <input
                  id="demo-note-input"
                  type="text"
                  maxLength={240}
                  value={demoNote}
                  onChange={(e) => setDemoNote(e.target.value)}
                  placeholder="Optional counsellor note"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDemoTarget(null)}
                  className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
                >
                  Confirm Slot
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lost / Nurture Modal */}
      {closeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-lead-title"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="close-lead-title" className="text-base font-semibold text-slate-900">
                Update Lead Outcome — {closeTarget.studentName}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setCloseTarget(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {closeError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {closeError}
              </div>
            )}
            <form onSubmit={submitCloseLead} className="space-y-4">
              <div>
                <label htmlFor="close-stage-select" className="block text-xs font-medium text-slate-700 mb-1">
                  Outcome Stage
                </label>
                <select
                  id="close-stage-select"
                  value={closeStage}
                  onChange={(e) => setCloseStage(e.target.value as 'Lost' | 'Nurture' | 'Deferred -> Nurture')}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="Lost">Lost (closed — record reason)</option>
                  <option value="Deferred -> Nurture">Deferred -&gt; Nurture (next session follow-up)</option>
                  <option value="Nurture">Nurture (future batch reactivation)</option>
                </select>
              </div>
              {closeStage === 'Lost' && (
                <div>
                  <label htmlFor="lost-reason-select" className="block text-xs font-medium text-slate-700 mb-1">
                    Lost-Lead Reason
                  </label>
                  <select
                    id="lost-reason-select"
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {LOST_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="close-note-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Audit Note
                </label>
                <input
                  id="close-note-input"
                  type="text"
                  maxLength={240}
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder="Summary of parent/student conversation"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCloseTarget(null)}
                  className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
                >
                  Save Outcome
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Lead Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-lead-title"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="add-lead-title" className="text-lg font-semibold text-slate-900">
                Add Inbound Admission Lead
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                {formError}
              </div>
            )}

            {duplicateConflictLead && (
              <div role="alert" className="text-xs text-amber-950 bg-amber-50 border border-amber-300 rounded-lg p-3 space-y-2">
                <div>
                  <strong>Duplicate guardian mobile in this institute:</strong>{' '}
                  {duplicateConflictLead.studentName} ({duplicateConflictLead.stage}, {duplicateConflictLead.courseInterest})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = duplicateConflictLead;
                      setShowAddModal(false);
                      setDuplicateConflictLead(null);
                      setConfirmOverrideMode(false);
                      onSelectLead(target);
                    }}
                    className="px-2.5 py-1 bg-white border border-amber-300 rounded font-medium hover:bg-amber-100"
                  >
                    Open existing
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmOverrideMode(true)}
                    className="px-2.5 py-1 bg-amber-900 text-white rounded font-medium hover:bg-amber-950"
                  >
                    Create anyway
                  </button>
                </div>
                {confirmOverrideMode && (
                  <label className="block pt-1">
                    <span className="font-medium">Override Reason (saved to audit log)</span>
                    <input
                      type="text"
                      maxLength={240}
                      value={duplicateOverrideReason}
                      onChange={(e) => setDuplicateOverrideReason(e.target.value)}
                      placeholder="e.g. Sibling admission for younger brother"
                      className="mt-1 w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded"
                    />
                  </label>
                )}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="lead-student" className="block text-xs font-medium text-slate-700 mb-1">
                    Student Name
                  </label>
                  <input
                    id="lead-student"
                    type="text"
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                  />
                </div>
                <div>
                  <label htmlFor="lead-guardian" className="block text-xs font-medium text-slate-700 mb-1">
                    Parent / Guardian Name
                  </label>
                  <input
                    id="lead-guardian"
                    type="text"
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="e.g. Suresh Sharma"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="lead-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    WhatsApp / Phone Number
                  </label>
                  <input
                    id="lead-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98230 12345"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                  />
                </div>
                <div>
                  <label htmlFor="lead-course" className="block text-xs font-medium text-slate-700 mb-1">
                    Course / Class Interest
                  </label>
                  <input
                    id="lead-course"
                    type="text"
                    value={courseInterest}
                    onChange={(e) => setCourseInterest(e.target.value)}
                    placeholder="e.g. NEET 2027 Target Batch"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="lead-source" className="block text-xs font-medium text-slate-700 mb-1">
                    Lead Source
                  </label>
                  <select
                    id="lead-source"
                    value={source}
                    onChange={(e) => setSource(e.target.value as LeadSource)}
                    className="w-full px-2.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  >
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="lead-dm" className="block text-xs font-medium text-slate-700 mb-1">
                    Decision Maker
                  </label>
                  <select
                    id="lead-dm"
                    value={decisionMaker}
                    onChange={(e) => setDecisionMaker(e.target.value as DecisionMaker)}
                    className="w-full px-2.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  >
                    <option value="Parent">Parent</option>
                    <option value="Student">Student</option>
                    <option value="Both">Both</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="lead-lang" className="block text-xs font-medium text-slate-700 mb-1">
                    Language
                  </label>
                  <select
                    id="lead-lang"
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
                    className="w-full px-2.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  >
                    <option value="Hindi">Hindi</option>
                    <option value="English">English</option>
                    <option value="Hinglish">Hinglish</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="lead-campaign" className="block text-xs font-medium text-slate-700 mb-1">
                    Campaign Tag
                  </label>
                  <input
                    id="lead-campaign"
                    type="text"
                    value={campaign}
                    onChange={(e) => setCampaign(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  />
                </div>
                <div>
                  <label htmlFor="lead-assignee" className="block text-xs font-medium text-slate-700 mb-1">
                    Assignee
                  </label>
                  <input
                    id="lead-assignee"
                    type="text"
                    maxLength={80}
                    value={assignedTo}
                    onChange={(e) => setAssignedTo(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  />
                </div>
                <div>
                  <label htmlFor="lead-value" className="block text-xs font-medium text-slate-700 mb-1">
                    Course Fee Value (₹)
                  </label>
                  <input
                    id="lead-value"
                    type="number"
                    min={0}
                    value={feeValue}
                    onChange={(e) => setFeeValue(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  />
                </div>
              </div>
              {branches.length > 0 && (
                <div>
                  <label htmlFor="lead-branch" className="block text-xs font-medium text-slate-700 mb-1">
                    Branch
                  </label>
                  <select
                    id="lead-branch"
                    value={branchIdInput || branches[0]?.id || ''}
                    onChange={(e) => setBranchIdInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
                >
                  Save & Start 5m SLA
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
