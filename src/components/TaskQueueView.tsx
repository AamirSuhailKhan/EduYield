import { parseJsonSafe, requestAi } from '../lib/aiClient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhoneCall, Sparkles, CheckCircle2, AlertCircle, BookOpen } from 'lucide-react';
import {
  formatINR,
  type OperatorTask,
  type TaskStatus,
  type TimelineInteraction,
} from '../utils/revenueLogic';
import { COUNSELLOR_SCRIPT_SKELETON, TOP_OBJECTION_PLAYBOOK } from '../data/seedData';

interface TaskQueueViewProps {
  initialTaskId?: string;
  instituteName: string;
  onGenerateReviews: () => void;
  tasks: OperatorTask[];
  shiftHandovers?: TimelineInteraction[];
  onCompleteTask: (params: {
    taskId: string;
    status: TaskStatus;
    outcome: string;
    notes: string;
    flagHold?: boolean;
  }) => void;
  onCreateTask?: (params: {
    desk: 'admissions' | 'fees';
    studentName: string;
    contactName: string;
    phone: string;
    title: string;
    channel: OperatorTask['channel'];
    priority: OperatorTask['priority'];
    notes?: string;
  }) => Promise<boolean>;
  onLogShiftHandover?: (summary: string) => Promise<boolean>;
}

interface AiCallSummaryResult {
  cleanSummary: string;
  nextStep: string;
  leadTemperature: string;
  hasPromiseToPay: boolean;
  promisedAmount: number;
  promisedDate: string;
  flagPrincipalHold: boolean;
}

const CALL_OUTCOMES = [
  'Connected — Demo Booked',
  'Connected — Promise to Pay Logged',
  'Connected — Requested Brochure / Fee Plan',
  'No Answer — Manual retry review',
  'Callback Requested (Evening)',
  'Hardship Shared — Escalate to Principal Hold',
  'Not Interested / Wrong Number',
];

export const TaskQueueView: React.FC<TaskQueueViewProps> = ({
  instituteName,
  initialTaskId,
  onGenerateReviews,
  tasks,
  shiftHandovers = [],
  onCompleteTask,
  onCreateTask,
  onLogShiftHandover,
}) => {
  const [statusFilter, setStatusFilter] = useState<'Pending' | 'Completed' | 'Escalated' | 'All'>('Pending');
  const [deskFilter, setDeskFilter] = useState<'all' | 'admissions' | 'fees'>('all');
  const [breachedOnly, setBreachedOnly] = useState(false);
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverSaved, setHandoverSaved] = useState<{ ok: boolean; text: string } | null>(null);
  const [showNewCallback, setShowNewCallback] = useState(false);
  const [cbDesk, setCbDesk] = useState<'admissions' | 'fees'>('admissions');
  const [cbStudent, setCbStudent] = useState('');
  const [cbContact, setCbContact] = useState('');
  const [cbPhone, setCbPhone] = useState('');
  const [cbTitle, setCbTitle] = useState('');
  const [cbPriority, setCbPriority] = useState<OperatorTask['priority']>('High');
  const [cbError, setCbError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId ?? null);
  const [outcome, setOutcome] = useState(CALL_OUTCOMES[0]);
  const [callNotes, setCallNotes] = useState('');
  const [showScripts, setShowScripts] = useState(false);

  const [aiResult, setAiResult] = useState<AiCallSummaryResult | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDeidentified, setConfirmDeidentified] = useState(false);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (deskFilter !== 'all' && t.desk !== deskFilter) return false;
      if (breachedOnly && !(t.status === 'Pending' && t.elapsedMinutes > t.slaMinutes)) return false;
      return true;
    }).sort((a,b)=>Number(b.status==='Pending' && b.elapsedMinutes>b.slaMinutes)-Number(a.status==='Pending' && a.elapsedMinutes>a.slaMinutes)||({Urgent:0,High:1,Normal:2}[a.priority]-{Urgent:0,High:1,Normal:2}[b.priority])||a.dueAt.localeCompare(b.dueAt));
  }, [tasks, statusFilter, deskFilter, breachedOnly]);

  const shiftStats = useMemo(() => {
    const pending = tasks.filter((t) => t.status === 'Pending').length;
    const completed = tasks.filter((t) => t.status === 'Completed').length;
    const escalated = tasks.filter((t) => t.status === 'Escalated').length;
    const slaBreached = tasks.filter((t) => t.status === 'Pending' && t.elapsedMinutes > t.slaMinutes).length;
    return { pending, completed, escalated, slaBreached };
  }, [tasks]);

  const activeTask = useMemo(() => {
    if (selectedTaskId) {
      const found = filteredTasks.find((t) => t.id === selectedTaskId);
      if (found) return found;
    }
    return filteredTasks[0] ?? null;
  }, [filteredTasks, selectedTaskId]);

  const requestVersion=useRef(0);
  useEffect(()=>{requestVersion.current++;setCallNotes('');setOutcome(CALL_OUTCOMES[0]);setAiResult(null);setAiError(null);setValidationError(null);setLoadingAi(false);},[activeTask?.id]);
  async function handleAiSummarize() {
    if (!activeTask || !callNotes.trim()) {
      setValidationError('Enter brief operator call notes first before running AI extraction.');
      return;
    }
    setValidationError(null);
    setAiError(null);
    setLoadingAi(true);
    const version=++requestVersion.current;
    try {
      const res = await requestAi('/api/ai/call-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          desk: activeTask.desk,
          notes: callNotes,
        }),
      }, confirmDeidentified);
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(String(data.error || 'Could not analyze call notes.'));
      if (version===requestVersion.current) setAiResult(data as unknown as AiCallSummaryResult);
    } catch (err) {
      if (version===requestVersion.current) setAiError(err instanceof Error ? err.message : 'Unable to reach AI copilot.');
    } finally {
      if (version===requestVersion.current) setLoadingAi(false);
    }
  }

  function handleSubmitOutcome(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTask) return;
    if (!callNotes.trim()) {
      setValidationError('Log at least a 1-line note of what was discussed or promised for the audit trail.');
      return;
    }
    setValidationError(null);
    const isEscalation =
      outcome.includes('Hardship') || Boolean(aiResult?.flagPrincipalHold);
    onCompleteTask({
      taskId: activeTask.id,
      status: isEscalation ? 'Escalated' : 'Completed',
      outcome,
      notes: callNotes.trim(),
      flagHold: isEscalation,
    });
    setCallNotes('');
    setAiResult(null);
  }

  return (
    <div className="ey-view studio-taskqueue space-y-6">
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            See what needs attention next and record each follow-up · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            My tasks
          </h1>
          <div className="flex flex-wrap items-center gap-3 mt-1">
            <button type="button" className="ey-secondary-action" onClick={onGenerateReviews}>Generate today’s fee review tasks <span aria-hidden="true">↗</span></button>
            {onCreateTask && (
              <button
                type="button"
                onClick={() => setShowNewCallback((v) => !v)}
                className="text-xs font-medium text-[#0F4C3A] underline"
              >
                {showNewCallback ? 'Hide Callback Form' : '+ Schedule Callback Task'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto" role="tablist" aria-label="Task status filter">
            {(['Pending', 'Completed', 'Escalated', 'All'] as const).map((st) => (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={statusFilter === st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto" role="tablist" aria-label="Desk filter">
            {(['all', 'admissions', 'fees'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={deskFilter === d}
                onClick={() => setDeskFilter(d)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  deskFilter === d ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d === 'all' ? 'Both Desks' : d === 'admissions' ? 'Admissions' : 'Fees'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setBreachedOnly((v) => !v)}
            aria-pressed={breachedOnly}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              breachedOnly
                ? 'bg-red-50 border-red-300 text-red-800'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            SLA Breached ({shiftStats.slaBreached})
          </button>
        </div>
      </div>

      {showNewCallback && onCreateTask && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setCbError(null);
            if (!cbStudent.trim() || !cbTitle.trim() || cbPhone.replace(/\D/g, '').length < 10) {
              setCbError('Enter task title, student name, and valid 10-digit phone.');
              return;
            }
            const ok = await onCreateTask({
              desk: cbDesk,
              studentName: cbStudent.trim(),
              contactName: cbContact.trim() || 'Parent / Guardian',
              phone: cbPhone.trim(),
              title: cbTitle.trim(),
              channel: 'Call',
              priority: cbPriority,
            });
            if (ok) {
              setCbStudent('');
              setCbContact('');
              setCbPhone('');
              setCbTitle('');
              setShowNewCallback(false);
            }
          }}
          className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
        >
          <div className="font-semibold text-slate-900">Schedule Operator Callback / Follow-Up Task</div>
          {cbError && <p role="alert" className="text-red-700">{cbError}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
            <select
              value={cbDesk}
              onChange={(e) => setCbDesk(e.target.value as 'admissions' | 'fees')}
              aria-label="Callback desk"
              className="border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value="admissions">Admissions</option>
              <option value="fees">Fees</option>
            </select>
            <input
              type="text"
              required
              value={cbStudent}
              onChange={(e) => setCbStudent(e.target.value)}
              placeholder="Student name"
              className="border border-slate-200 rounded-lg px-2.5 py-1.5"
            />
            <input
              type="text"
              value={cbContact}
              onChange={(e) => setCbContact(e.target.value)}
              placeholder="Guardian name"
              className="border border-slate-200 rounded-lg px-2.5 py-1.5"
            />
            <input
              type="tel"
              required
              value={cbPhone}
              onChange={(e) => setCbPhone(e.target.value)}
              placeholder="10-digit phone"
              className="border border-slate-200 rounded-lg px-2.5 py-1.5"
            />
            <input
              type="text"
              required
              value={cbTitle}
              onChange={(e) => setCbTitle(e.target.value)}
              placeholder="Callback objective..."
              className="sm:col-span-2 border border-slate-200 rounded-lg px-2.5 py-1.5"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>Priority</span>
              <select
                value={cbPriority}
                onChange={(e) => setCbPriority(e.target.value as OperatorTask['priority'])}
                className="border border-slate-200 rounded px-2 py-1 bg-white"
              >
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Normal">Normal</option>
              </select>
            </label>
            <button type="submit" className="px-3.5 py-1.5 font-medium text-white bg-[#0F4C3A] rounded-lg">
              Add to Queue
            </button>
          </div>
        </form>
      )}

      {/* Managed Service Daily Shift & Handover Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-white border border-slate-200 rounded-xl p-4 items-center">
        <div className="lg:col-span-6 atlas-task-stats">
          {([{label:'Pending',count:shiftStats.pending,status:'Pending',late:false},{label:'Completed',count:shiftStats.completed,status:'Completed',late:false},{label:'Escalated',count:shiftStats.escalated,status:'Escalated',late:false},{label:'Overdue',count:shiftStats.slaBreached,status:'Pending',late:true}] as const).map(v=><button type="button" key={v.label} aria-pressed={statusFilter===v.status && breachedOnly===v.late && deskFilter==='all'} onClick={()=>{setStatusFilter(v.status);setBreachedOnly(v.late);setDeskFilter('all');}}><span>{v.label}</span><strong>{v.count}</strong></button>)}
        </div>
        {onLogShiftHandover && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!handoverNote.trim()) return;
              const ok = await onLogShiftHandover(
                `[Shift Handover · Pending:${shiftStats.pending}, Completed:${shiftStats.completed}, Escalated:${shiftStats.escalated}] ${handoverNote.trim()}`,
              );
              if (ok) {
                setHandoverSaved({ ok: true, text: `Handover logged at ${new Date().toLocaleTimeString()}.` });
                setHandoverNote('');
              } else {
                setHandoverSaved({ ok: false, text: 'Unable to save shift handover. Check permissions or account status.' });
              }
            }}
            className="lg:col-span-6 flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              maxLength={240}
              value={handoverNote}
              onChange={(e) => setHandoverNote(e.target.value)}
              placeholder="Shift handover note for incoming operator..."
              aria-label="Shift handover summary"
              className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] whitespace-nowrap"
            >
              Log Handover
            </button>
          </form>
        )}
        {handoverSaved && (
          <p role={handoverSaved.ok ? undefined : 'alert'} className={`lg:col-span-12 text-xs ${handoverSaved.ok ? 'text-emerald-700' : 'text-red-700'}`}>
            {handoverSaved.text}
          </p>
        )}
        {shiftHandovers.length > 0 && (
          <div className="lg:col-span-12 border-t border-slate-100 pt-2.5 space-y-1.5 text-xs">
            <div className="font-semibold text-slate-700">Recent Shift Handovers ({shiftHandovers.length})</div>
            <div className="space-y-1">
              {shiftHandovers.slice(0, 3).map((item) => (
                <div key={item.id} className="bg-[#F8F9FB] border border-slate-200 rounded px-2.5 py-1.5 text-slate-700 flex flex-wrap justify-between gap-2">
                  <span>{item.summary}</span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {item.actor} · {new Date(item.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Split Workspace: Queue Left, Active Call Logger Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Prioritized Queue */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-[#F8F9FB] flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-900">Queue ({filteredTasks.length})</span>
            <span>Sorted by SLA urgency</span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {filteredTasks.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No tasks in this queue view. All clear.
              </div>
            ) : (
              filteredTasks.map((task) => {
                const isSelected = activeTask?.id === task.id;
                const isBreached = task.status === 'Pending' && task.elapsedMinutes > task.slaMinutes;
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      setSelectedTaskId(task.id);
                      if (window.matchMedia('(max-width: 1023px)').matches) {
                        requestAnimationFrame(() => document.getElementById('ey-task-workbench')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }));
                      }
                      setAiResult(null);
                      setAiError(null);
                      setValidationError(null);
                    }}
                    aria-pressed={isSelected}
                    className={`ey-task-item w-full text-left p-4 transition-colors block ${
                      isSelected ? 'bg-[#F0F7F4]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">{task.title}</span>
                      <span
                        className={`text-xs font-mono-num whitespace-nowrap shrink-0 ${
                          task.status === 'Completed'
                            ? 'text-emerald-700'
                            : isBreached
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-700 font-medium'
                        }`}
                      >
                        {task.status === 'Pending'
                          ? `${task.elapsedMinutes}m / ${task.slaMinutes}m SLA`
                          : task.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      {task.contactName} ({task.studentName}) · {task.channel} · {task.preferredLanguage}
                    </div>
                    <div className="text-xs text-slate-600 mt-1.5 line-clamp-2">{task.notes}</div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Active Call Workbench + Script Skeleton */}
        <div id="ey-task-workbench" className="lg:col-span-7 space-y-5">
          {!activeTask ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Select a task from the queue to log an operator outcome.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <div className="text-xs text-slate-500">
                    {activeTask.desk === 'admissions' ? 'Admissions Desk' : 'Fee Desk'} · {activeTask.channel} · Preferred: {activeTask.preferredLanguage}
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 mt-0.5">{activeTask.title}</h2>
                  <div className="text-sm text-slate-700 mt-1">
                    Contact: <strong>{activeTask.contactName}</strong> (Student: {activeTask.studentName}) ·{' '}
                    <span className="font-mono-num">{activeTask.phone}</span>
                  </div>
                </div>
                <span
                  aria-label="No telephony integration"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0 self-start"
                >
                  <PhoneCall className="w-3.5 h-3.5 text-slate-500" />
                  Manual contact only
                </span>
              </div>

              <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Context Brief: </span>
                {activeTask.notes}
              </div>

              {activeTask.status === 'Completed' ? (
                <div className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-4">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Task completed with outcome: <strong>{activeTask.outcome || 'Logged'}</strong>.
                  </span>
                </div>
              ) : (
                <form onSubmit={handleSubmitOutcome} className="space-y-4">
                  {validationError && (
                    <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                      {validationError}
                    </div>
                  )}

                  <div>
                    <label htmlFor="task-outcome" className="block text-xs font-medium text-slate-700 mb-1">
                      Call / Message Outcome
                    </label>
                    <select
                      id="task-outcome"
                      value={outcome}
                      onChange={(e) => setOutcome(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
                    >
                      {CALL_OUTCOMES.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="task-notes" className="block text-xs font-medium text-slate-700">
                        Operator Call Notes (logged to permanent audit trail)
                      </label>
                      <button
                        type="button"
                        onClick={handleAiSummarize}
                        disabled={loadingAi}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0F4C3A] hover:underline disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {loadingAi ? 'Extracting...' : 'AI Summarize & Detect Promise'}
                      </button>
                    </div>
                    <textarea
                      id="task-notes"
                      rows={4}
                      value={callNotes}
                      onChange={(e) => setCallNotes(e.target.value)}
                      placeholder="e.g. Spoke with guardian in Hindi. Confirmed Class 11 CBSE. Wants Saturday 11 AM demo, asked about 3-instalment fee schedule..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                    />
                    <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={confirmDeidentified}
                        onChange={(e) => setConfirmDeidentified(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300"
                      />
                      <span>Confirm call notes contain no personal identifiers (names, phones, emails) before AI extraction.</span>
                    </label>
                  </div>

                  {aiError && (
                    <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{aiError}</span>
                    </div>
                  )}

                  {aiResult && (
                    <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
                      <div className="font-semibold text-slate-900">AI Structured Extraction</div>
                      <p className="text-slate-700">{aiResult.cleanSummary}</p>
                      <div className="text-slate-600">
                        Next Step: <strong className="text-slate-900">{aiResult.nextStep}</strong> · Temp: <strong>{aiResult.leadTemperature}</strong>
                      </div>
                      {aiResult.hasPromiseToPay && (
                        <div className="text-emerald-800 font-medium">
                          Promise-to-Pay Detected: {formatINR(aiResult.promisedAmount)} by {aiResult.promisedDate || 'agreed date'}
                        </div>
                      )}
                      {aiResult.flagPrincipalHold && (
                        <div className="text-amber-800 font-semibold">
                          Hardship Signal Detected — Task will escalate to Principal Hold on submit.
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-slate-500">
                      Operator Code of Conduct: No pressure, no threats, respect hardship.
                    </span>
                    <button
                      type="submit"
                      className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap"
                    >
                      Complete & Log Outcome
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Embedded Counsellor Script Skeleton & Objection Playbook */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#0F4C3A]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Call Script Skeleton & Objection Guide
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowScripts((prev) => !prev)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                {showScripts ? 'Collapse' : 'Expand'}
              </button>
            </div>

            {showScripts && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100 text-xs">
                <div className="space-y-2">
                  <div className="font-semibold text-slate-900">6-Step Counsellor Flow</div>
                  <ol className="space-y-1.5 text-slate-600 leading-relaxed">
                    {COUNSELLOR_SCRIPT_SKELETON.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
                <div className="space-y-2.5">
                  <div className="font-semibold text-slate-900">Top Objection Playbook</div>
                  {TOP_OBJECTION_PLAYBOOK.map((item, i) => (
                    <div key={i} className="space-y-0.5">
                      <div className="font-medium text-slate-900">{item.objection}</div>
                      <p className="text-slate-600 leading-relaxed">{item.response}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
