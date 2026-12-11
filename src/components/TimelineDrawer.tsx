import React, { useEffect, useState } from 'react';
import { X, Send } from 'lucide-react';
import {
  computeFeeDue,
  formatINR,
  type FeeAccountRecord,
  type LeadRecord,
  type TimelineInteraction,
} from '../utils/revenueLogic';
import { resolveUnifiedLifecycle } from '../utils/lifecycleEngine';

interface TimelineDrawerProps {
  lead: LeadRecord | null;
  feeAccount: FeeAccountRecord | null;
  interactions: TimelineInteraction[];
  allLeads?: LeadRecord[];
  allFeeAccounts?: FeeAccountRecord[];
  onClose: () => void;
  onAddNote: (entityId: string, entityType: 'lead' | 'fee', summary: string) => void;
}

export const TimelineDrawer: React.FC<TimelineDrawerProps> = ({
  lead,
  feeAccount,
  interactions,
  allLeads = [],
  allFeeAccounts = [],
  onClose,
  onAddNote,
}) => {
  const [noteInput, setNoteInput] = useState('');

  useEffect(() => {
    if (!lead && !feeAccount) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lead, feeAccount, onClose]);

  if (!lead && !feeAccount) return null;

  const entityId = lead ? lead.id : feeAccount!.id;
  const entityType: 'lead' | 'fee' = lead ? 'lead' : 'fee';
  const title = lead ? lead.studentName : feeAccount!.studentName;
  const subtitle = lead
    ? `${lead.guardianName} · ${lead.phone} · ${lead.courseInterest}`
    : `${feeAccount!.guardianName} · ${feeAccount!.phone} · ${feeAccount!.classBatch}`;

  const phone = lead ? lead.phone : feeAccount!.phone;
  const instituteId = lead ? lead.instituteId : feeAccount!.instituteId;
  const unified = resolveUnifiedLifecycle({
    phone,
    instituteId,
    leads: allLeads.length ? allLeads : lead ? [lead] : [],
    feeAccounts: allFeeAccounts.length ? allFeeAccounts : feeAccount ? [feeAccount] : [],
    interactions,
  });

  const entityEvents = unified.combinedTimeline.length
    ? unified.combinedTimeline
    : interactions
        .filter((i) => i.entityId === entityId)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  function handleSubmitNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteInput.trim()) return;
    onAddNote(entityId, entityType, noteInput.trim());
    setNoteInput('');
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="timeline-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/35 flex justify-end"
    >
      <div className="bg-white w-full max-w-md h-full border-l border-slate-200 flex flex-col shadow-2xl">
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">
              Unified Student Timeline · {entityType === 'lead' ? 'Admissions Record' : 'Fee Ledger'}
            </p>
            <h2 id="timeline-drawer-title" className="text-lg font-semibold text-slate-900 mt-0.5">
              {title}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            aria-label="Close timeline"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Key Snapshot Strip */}
        <div className="px-6 py-3.5 bg-[#F8F9FB] border-b border-slate-200 grid grid-cols-2 gap-3 text-xs">
          {lead ? (
            <>
              <div>
                <span className="text-slate-500">Stage & Temp</span>
                <div className="font-semibold text-slate-900 mt-0.5">{lead.stage} · {lead.temperature}</div>
              </div>
              <div>
                <span className="text-slate-500">Attribution & Value</span>
                <div className="font-semibold font-mono-num text-slate-900 mt-0.5">
                  {lead.source} · {formatINR(lead.feeValue)}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <span className="text-slate-500">Outstanding Due</span>
                <div className="font-semibold font-mono-num text-red-700 mt-0.5">
                  {formatINR(computeFeeDue(feeAccount!))}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Cadence & Hold</span>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {feeAccount!.holdSensitive ? 'Principal Hold Active' : feeAccount!.cadenceStage}
                </div>
              </div>
            </>
          )}
          <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between text-[11px]">
            <span className="text-slate-600">
              Lifecycle: <strong className="text-slate-900">{unified.currentLifecycleStage}</strong>
            </span>
            <span className="text-slate-500 font-mono-num">
              Linked: {unified.linkedLeads.length} lead(s) · {unified.linkedFeeAccounts.length} fee account(s)
            </span>
          </div>
          {unified.duplicateLeadCount > 0 && (
            <div className="col-span-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
              Notice: {unified.duplicateLeadCount} additional lead record(s) share phone suffix {unified.phoneKey}.
            </div>
          )}
        </div>

        {/* Chronological Audit Trail */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <h3 className="text-xs font-semibold text-slate-500">Audit Trail & Interactions ({entityEvents.length})</h3>
          {entityEvents.length === 0 ? (
            <p className="text-xs text-slate-500">No interactions logged yet. Add a note below.</p>
          ) : (
            <div className="space-y-4">
              {entityEvents.map((ev) => (
                <div key={ev.id} className="pb-4 border-b border-slate-100 last:border-b-0 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      {ev.channel} · {ev.outcome}
                    </span>
                    <span className="font-mono-num text-slate-400">
                      {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{ev.summary}</p>
                  <div className="text-[11px] text-slate-500">Logged by {ev.actor}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Append Immutable Note */}
        <form onSubmit={handleSubmitNote} className="p-4 border-t border-slate-200 bg-white flex items-center gap-2">
          <input
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Append audit note or parent remark..."
            aria-label="Append audit note"
            className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
          />
          <button
            type="submit"
            aria-label="Save audit note"
            className="inline-flex items-center justify-center p-2.5 text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
