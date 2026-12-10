import React, { useMemo, useState } from 'react';
import { Plus, Search, RefreshCw, PhoneCall, CalendarCheck, CheckCircle2, X } from 'lucide-react';
import {
  evaluateLeadSla,
  formatINR,
  type DecisionMaker,
  type LeadRecord,
  type LeadSource,
  type LeadStage,
} from '../utils/revenueLogic';

interface AdmissionsDeskViewProps {
  instituteId: string;
  instituteName: string;
  defaultFeeValue: number;
  leads: LeadRecord[];
  onAddLead: (lead: Omit<LeadRecord, 'id' | 'createdAt'>) => void;
  onAdvanceLeadStage: (leadId: string, nextStage: LeadStage, note: string, demoSlot?: string) => void;
  onSelectLead: (lead: LeadRecord) => void;
  onTriggerReactivation: (count: number) => void;
}

const STAGE_FILTERS: Array<'All' | LeadStage> = [
  'All',
  'New',
  'Contacted',
  'Demo Booked',
  'Fee Discussion',
  'Admitted',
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

export const AdmissionsDeskView: React.FC<AdmissionsDeskViewProps> = ({
  instituteId,
  instituteName,
  defaultFeeValue,
  leads,
  onAddLead,
  onAdvanceLeadStage,
  onSelectLead,
  onTriggerReactivation,
}) => {
  const [stageFilter, setStageFilter] = useState<'All' | LeadStage>('All');
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [reactivationBanner, setReactivationBanner] = useState<string | null>(null);

  // Add Lead form state
  const [studentName, setStudentName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [phone, setPhone] = useState('');
  const [courseInterest, setCourseInterest] = useState('');
  const [source, setSource] = useState<LeadSource>('Meta Ads');
  const [campaign, setCampaign] = useState('Admissions Campaign 2027');
  const [decisionMaker, setDecisionMaker] = useState<DecisionMaker>('Parent');
  const [preferredLanguage, setPreferredLanguage] = useState<'English' | 'Hindi' | 'Hinglish'>('Hindi');
  const [feeValue, setFeeValue] = useState(String(defaultFeeValue || 55000));
  const [formError, setFormError] = useState<string | null>(null);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (stageFilter !== 'All' && l.stage !== stageFilter) return false;
      if (!q) return true;
      return (
        l.studentName.toLowerCase().includes(q) ||
        l.guardianName.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.courseInterest.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q)
      );
    });
  }, [leads, stageFilter, search]);

  const nurtureCount = useMemo(
    () => leads.filter((l) => l.stage === 'Nurture' || l.stage === 'Lost').length,
    [leads],
  );

  const breachedCount = useMemo(
    () => leads.filter((l) => evaluateLeadSla(l).status === 'Breached' && l.stage === 'New').length,
    [leads],
  );

  function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanedStudent = studentName.trim();
    const cleanedGuardian = guardianName.trim();
    const cleanedPhone = phone.trim();
    const cleanedCourse = courseInterest.trim();
    const parsedFee = Number(feeValue);

    if (!cleanedStudent || !cleanedGuardian || cleanedPhone.replace(/\D/g, '').length < 10 || !cleanedCourse) {
      setFormError('Please enter student name, guardian name, a valid 10-digit phone number, and target course.');
      return;
    }
    if (!Number.isFinite(parsedFee) || parsedFee <= 0) {
      setFormError('Estimated fee value must be greater than zero.');
      return;
    }

    onAddLead({
      instituteId,
      studentName: cleanedStudent,
      guardianName: cleanedGuardian,
      phone: cleanedPhone,
      courseInterest: cleanedCourse,
      source,
      campaign: campaign.trim() || 'Direct Inbound',
      stage: 'New',
      temperature: 'Hot',
      decisionMaker,
      assignedTo: 'Priya Nair',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: parsedFee,
      lostReason: null,
      preferredLanguage,
      lastNote: `Manual follow-up requested in ${preferredLanguage}. No message sent.`,
    });

    setStudentName('');
    setGuardianName('');
    setPhone('');
    setCourseInterest('');
    setFormError(null);
    setShowAddModal(false);
  }

  function handleReactivate() {
    onTriggerReactivation(nurtureCount);
    setReactivationBanner(
      `Reviewed reactivation candidates: ${nurtureCount} cold/nurture lead${nurtureCount === 1 ? '' : 's'}.`,
    );
  }

  return (
    <div className="ey-view space-y-6">
      {/* Header Row */}
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            Desk A · 5-Minute Lead Response SLA · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            Admissions Recovery Desk
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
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

      <div className="ey-mini-stats">{[{label:'Total enquiries',value:leads.length},{label:'New leads',value:leads.filter(l=>l.stage==='New').length},{label:'Demo booked',value:leads.filter(l=>l.stage==='Demo Booked').length},{label:'Admitted',value:leads.filter(l=>l.stage==='Admitted').length}].map((m,i)=><div key={m.label}><span className={`ey-mini-dot dot-${i}`}/><span>{m.label}</span><strong>{m.value}</strong></div>)}</div>
      {breachedCount > 0 && (
        <div className="flex items-center justify-between gap-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-800">
          <span>
            <strong className="font-semibold">{breachedCount} uncontacted lead{breachedCount > 1 ? 's' : ''}</strong> exceeded the 5-minute SLA window. Log Call #1 immediately to prevent ad-spend leakage.
          </span>
          <button
            type="button"
            onClick={() => setStageFilter('New')}
            className="text-xs font-semibold text-red-900 underline whitespace-nowrap"
          >
            Show New Leads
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
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto" role="tablist" aria-label="Filter leads by stage">
          {STAGE_FILTERS.map((stage) => (
            <button
              key={stage}
              type="button"
              role="tab"
              aria-selected={stageFilter === stage}
              onClick={() => setStageFilter(stage)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                stageFilter === stage
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {stage}
            </button>
          ))}
        </div>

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

      {/* High-Density Leads Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ey-data-table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8F9FB] text-xs font-medium text-slate-500">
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
                  <td colSpan={6} className="py-12 px-4 text-center text-slate-500">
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

                  return (
                    <tr
                      key={lead.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <button
                          type="button"
                          onClick={() => onSelectLead(lead)}
                          className="ey-person text-left group"
                        >
                          <span className="ey-avatar" aria-hidden="true">{lead.studentName.split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase()}</span><div><div className="font-semibold text-slate-900 group-hover:text-[#0F4C3A] transition-colors">
                            {lead.studentName}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {lead.guardianName} · <span className="font-mono-num">{lead.phone}</span>
                          </div></div>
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
                        <div className={`ey-stage-pill ${lead.stage==='Admitted'?'is-good':lead.stage==='Lost'?'is-muted':lead.stage==='New'?'is-new':'is-progress'}`}>
                          {lead.stage} · {lead.temperature}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 max-w-xs truncate">
                          {lead.demoSlot ? `Demo: ${lead.demoSlot}` : lead.lastNote}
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
                                onAdvanceLeadStage(
                                  lead.id,
                                  'Contacted',
                                  'Owner reported first contact.',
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
                              onClick={() => {const slot=window.prompt('Enter the confirmed demo date and time (IST, e.g. 2026-12-15 11:00).'); if(slot?.trim()) onAdvanceLeadStage(lead.id,'Demo Booked','Owner recorded a demo appointment; no reminder sent.',slot.trim().slice(0,80));}}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                            >
                              <CalendarCheck className="w-3.5 h-3.5" />
                              Book Demo
                            </button>
                          )}
                          {(lead.stage === 'Demo Booked' || lead.stage === 'Demo Attended' || lead.stage === 'Fee Discussion') && (
                            <button
                              type="button"
                              onClick={() =>
                                onAdvanceLeadStage(
                                  lead.id,
                                  'Admitted',
                                  'Owner marked admission; create a fee ledger record separately if required.',
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Admit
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
