import { requestAi } from '../lib/aiClient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhoneCall, Sparkles, CheckCircle2, AlertCircle, BookOpen } from 'lucide-react';
import {
  formatINR,
  type OperatorTask,
  type TaskStatus,
} from '../utils/revenueLogic';
import { COUNSELLOR_SCRIPT_SKELETON, TOP_OBJECTION_PLAYBOOK } from '../data/seedData';

interface TaskQueueViewProps {
  instituteName: string;
  onGenerateReviews: () => void;
  tasks: OperatorTask[];
  onCompleteTask: (params: {
    taskId: string;
    status: TaskStatus;
    outcome: string;
    notes: string;
    flagHold?: boolean;
  }) => void;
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
  onGenerateReviews,
  tasks,
  onCompleteTask,
}) => {
  const [statusFilter, setStatusFilter] = useState<'Pending' | 'Completed' | 'Escalated' | 'All'>('Pending');
  const [deskFilter, setDeskFilter] = useState<'all' | 'admissions' | 'fees'>('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(tasks[0]?.id ?? null);
  const [outcome, setOutcome] = useState(CALL_OUTCOMES[0]);
  const [callNotes, setCallNotes] = useState('');
  const [showScripts, setShowScripts] = useState(true);

  const [aiResult, setAiResult] = useState<AiCallSummaryResult | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (deskFilter !== 'all' && t.desk !== deskFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, deskFilter]);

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
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not analyze call notes.');
      if (version===requestVersion.current) setAiResult(data);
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
    <div className="ey-view space-y-6">
      <div className="ey-page-heading flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">
            Operator workbench · Manual contact, SLA timers & outcome logging · {instituteName}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
            Operator Task Queue
          </h1>
          <button type="button" className="ey-secondary-action" onClick={onGenerateReviews}>Generate today’s fee review tasks <span aria-hidden="true">↗</span></button>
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
        </div>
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
                      setAiResult(null);
                      setAiError(null);
                      setValidationError(null);
                    }}
                    className={`w-full text-left p-4 transition-colors block ${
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
        <div className="lg:col-span-7 space-y-5">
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] whitespace-nowrap shrink-0 self-start"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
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
                      placeholder="e.g. Spoke with Rajesh ji in Hindi. Confirmed Rohan is in Class 11 CBSE. Wants Saturday 11 AM demo at FC Road, asked about 3-instalment fee schedule..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
                    />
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
