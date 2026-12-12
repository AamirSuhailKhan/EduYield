import { FocusSections } from './FocusSections';
import { parseJsonSafe, requestAi } from '../lib/aiClient';
import React, { useEffect, useState } from 'react';
import { ShieldCheck, Sparkles, Copy, Check, AlertCircle, Play } from 'lucide-react';
import { OFFICIAL_TEMPLATES } from '../data/seedData';
import { evaluateOutboundDispatch, type DispatchChannel } from '../utils/commsEngine';
import {
  defaultWorkflowRulesForInstitute,
  evaluateWorkflowRules,
  type WorkflowExecutionRecord,
  type WorkflowRuleDefinition,
} from '../utils/workflowEngine';
import { indiaHour } from '../utils/pilotSafety';
import { tenantApi } from '../lib/tenantApiClient';
import type { FeeAccountRecord, LeadRecord } from '../utils/revenueLogic';

interface PlaybooksAiViewProps {
  instituteName: string;
  instituteId?: string;
  isServerRbac?: boolean;
  leads?: LeadRecord[];
  feeAccounts?: FeeAccountRecord[];
  onRefreshWorkspace?: () => Promise<void>;
}

interface ToneCheckResult {
  verdict: string;
  flags: string[];
  explanation: string;
  politeRewrite: string;
  hindiRewrite: string;
}

interface DraftReplyResult {
  replyDraft: string;
  detectedIntent: string;
  escalateToPrincipal: boolean;
  recommendedNextAction: string;
}

const FEE_CADENCE = [
  { when: 'T-7 days', channel: 'WhatsApp', tone: 'Friendly heads-up', content: 'Amount, due date, direct school pay link, receipt note' },
  { when: 'T-2 days', channel: 'WhatsApp', tone: 'Helpful', content: 'Reminder plus one-tap UPI QR' },
  { when: 'Due date', channel: 'WhatsApp', tone: 'Neutral', content: '"Due today" and direct school payment link' },
  { when: 'T+3 days', channel: 'WhatsApp + SMS', tone: 'Polite', content: 'Ask if any issue exists, offer instalment help' },
  { when: 'T+7 days', channel: 'Call', tone: 'Respectful, curious', content: 'Understand reason, log Promise-to-Pay or restructure' },
  { when: 'T+15 days', channel: 'Call + Letter', tone: 'Firm but courteous', content: 'Escalate to accounts or principal per policy' },
  { when: 'T+30 days', channel: 'Principal List', tone: 'Personal', content: 'Human conversation, restructure or concession decision' },
];

export const PlaybooksAiView: React.FC<PlaybooksAiViewProps> = ({
  instituteName,
  instituteId,
  isServerRbac = false,
  leads = [],
  feeAccounts = [],
  onRefreshWorkspace,
}) => {
  // Tone Checker State
  const [toneDraft, setToneDraft] = useState(
    'Your child fee is overdue by 10 days! Pay immediately by 5 PM today or hall ticket will be blocked.',
  );
  const [toneDesk, setToneDesk] = useState<'fees' | 'admissions'>('fees');
  const [toneResult, setToneResult] = useState<ToneCheckResult | null>(null);
  const [toneLoading, setToneLoading] = useState(false);
  const [toneError, setToneError] = useState<string | null>(null);
  const [toneDeidentified, setToneDeidentified] = useState(false);

  // Reply Drafter State
  const [parentMsg, setParentMsg] = useState(
    'Fees thoda zyada lag raha hai, aur mere husband ke salary aane mein 10 din hain. Kya do parts mein de sakte hain?',
  );
  const [replyDesk, setReplyDesk] = useState<'fees' | 'admissions'>('fees');
  const [replyLang, setReplyLang] = useState<'English' | 'Hindi' | 'Hinglish'>('Hinglish');
  const [replyResult, setReplyResult] = useState<DraftReplyResult | null>(null);
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyDeidentified, setReplyDeidentified] = useState(false);

  // Template Filter
  const [tplFilter, setTplFilter] = useState<'all' | 'fees' | 'admissions'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Pre-Dispatch Comms Policy Simulator State
  const [simTplId, setSimTplId] = useState<string>(OFFICIAL_TEMPLATES[0]?.id ?? '');
  const [simChannel, setSimChannel] = useState<DispatchChannel>('WhatsApp');
  const [simStudent, setSimStudent] = useState('Aarav Sharma');
  const [simGuardian, setSimGuardian] = useState('Rajesh Sharma');
  const [simAmount, setSimAmount] = useState('₹15,000');
  const [simDueDate, setSimDueDate] = useState('2026-12-20');
  const [simHold, setSimHold] = useState(false);
  const [simVerifiedMinor, setSimVerifiedMinor] = useState(true);
  const [simChannelOptIn, setSimChannelOptIn] = useState(true);
  const [simHour, setSimHour] = useState<number>(indiaHour());

  // Workflow Rules & Dry-Run Engine State
  const [wfRules, setWfRules] = useState<WorkflowRuleDefinition[]>(() =>
    defaultWorkflowRulesForInstitute(instituteId || 'demo-inst'),
  );
  const [wfExecutions, setWfExecutions] = useState<WorkflowExecutionRecord[]>([]);
  const [wfNewName, setWfNewName] = useState('');
  const [wfNewTrigger, setWfNewTrigger] = useState<WorkflowRuleDefinition['trigger']>('fee.promise_missed');
  const [wfError, setWfError] = useState<string | null>(null);

  useEffect(() => {
    if (!isServerRbac || !instituteId) {
      setWfRules(defaultWorkflowRulesForInstitute(instituteId || 'demo-inst'));
      setWfExecutions([]);
      return;
    }
    void Promise.all([
      tenantApi.listWorkflowRules(instituteId),
      tenantApi.listWorkflowExecutions(instituteId),
    ])
      .then(([rulesRes, execRes]) => {
        setWfRules(rulesRes.rules);
        setWfExecutions(execRes.executions);
      })
      .catch(() => {
        setWfRules(defaultWorkflowRulesForInstitute(instituteId));
        setWfExecutions([]);
      });
  }, [isServerRbac, instituteId]);

  async function handleToggleWorkflowRule(rule: WorkflowRuleDefinition) {
    setWfError(null);
    const nextEnabled = !rule.enabled;
    if (isServerRbac && instituteId) {
      try {
        const res = await tenantApi.saveWorkflowRule(instituteId, {
          ...rule,
          enabled: nextEnabled,
        });
        setWfRules((prev) => prev.map((r) => (r.id === rule.id ? res.rule : r)));
      } catch (err) {
        setWfError(err instanceof Error ? err.message : 'Unable to update workflow rule.');
      }
      return;
    }
    setWfRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: nextEnabled } : r)));
  }

  async function handleRunWorkflowEngine() {
    setWfError(null);
    if (isServerRbac && instituteId) {
      try {
        const res = await tenantApi.evaluateWorkflows(instituteId, OFFICIAL_TEMPLATES);
        setWfExecutions(res.executions);
        if (onRefreshWorkspace) await onRefreshWorkspace();
      } catch (err) {
        setWfError(err instanceof Error ? err.message : 'Unable to run workflow evaluation.');
      }
      return;
    }
    const execs = evaluateWorkflowRules({
      instituteId: instituteId || 'demo-inst',
      rules: wfRules,
      leads,
      feeAccounts,
      consentsByPhone: new Map(),
      templates: OFFICIAL_TEMPLATES,
      existingExecutionKeys: new Set(),
      dailyChannelCounts: new Map(),
      providerConfigured: false,
    });
    setWfExecutions(execs);
  }

  async function handleAddWorkflowRule(e: React.FormEvent) {
    e.preventDefault();
    if (!wfNewName.trim()) return;
    setWfError(null);
    if (isServerRbac && instituteId) {
      try {
        const res = await tenantApi.saveWorkflowRule(instituteId, {
          name: wfNewName.trim(),
          trigger: wfNewTrigger,
          channel: 'WhatsApp',
          actionType: 'create_task',
          enabled: true,
        });
        setWfRules((prev) => [...prev, res.rule]);
        setWfNewName('');
      } catch (err) {
        setWfError(err instanceof Error ? err.message : 'Unable to save workflow rule.');
      }
      return;
    }
    setWfRules((prev) => [
      ...prev,
      {
        id: `wf-local-${Date.now()}`,
        instituteId: instituteId || 'demo-inst',
        name: wfNewName.trim(),
        trigger: wfNewTrigger,
        channel: 'WhatsApp',
        actionType: 'create_task',
        enabled: true,
        dryRunOnly: true,
        cooldownHours: 24,
        maxRetries: 3,
      },
    ]);
    setWfNewName('');
  }

  async function handleRunToneCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!toneDraft.trim()) {
      setToneError('Enter a message to check against the Operator Code of Conduct.');
      return;
    }
    setToneLoading(true);
    setToneError(null);
    try {
      const res = await requestAi('/api/ai/tone-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: toneDraft,
          desk: toneDesk,
          instituteName,
        }),
      }, toneDeidentified);
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(String(data.error || 'Tone check failed.'));
      setToneResult(data as unknown as ToneCheckResult);
    } catch (err) {
      setToneError(err instanceof Error ? err.message : 'Unable to reach Tone Checker.');
    } finally {
      setToneLoading(false);
    }
  }

  async function handleDraftReply(e: React.FormEvent) {
    e.preventDefault();
    if (!parentMsg.trim()) {
      setReplyError('Paste the incoming parent or student message first.');
      return;
    }
    setReplyLoading(true);
    setReplyError(null);
    try {
      const res = await requestAi('/api/ai/draft-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentMessage: parentMsg,
          desk: replyDesk,
          language: replyLang,
          context: instituteName,
        }),
      }, replyDeidentified);
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(String(data.error || 'Reply drafting failed.'));
      setReplyResult(data as unknown as DraftReplyResult);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Unable to draft reply.');
    } finally {
      setReplyLoading(false);
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const msg = 'Clipboard unavailable in this browser context. Select and copy the text manually.';
      if (id.startsWith('rewrite-')) {
        setToneError(msg);
      } else {
        setReplyError(msg);
      }
      return;
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
  }

  const visibleTemplates = OFFICIAL_TEMPLATES.filter(
    (t) => tplFilter === 'all' || t.desk === tplFilter,
  );

  const [focusSection, setFocusSection] = useState('templates');
  const [templateQuery,setTemplateQuery]=useState('');
  const [selectedTemplateId,setSelectedTemplateId]=useState<string|null>(null);
  const matchingTemplates=visibleTemplates.filter(t=>`${t.name} ${t.language} ${t.cadenceStep}`.toLowerCase().includes(templateQuery.trim().toLowerCase()));
  const activeTemplate=matchingTemplates.find(t=>t.id===selectedTemplateId)??matchingTemplates[0];

  return (
    <div className="ey-view studio-playbooksai space-y-6">
      <div className="ey-page-heading">
        <p className="text-xs text-slate-500">
          Prepare respectful messages, review safety and manage templates · {instituteName}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
          Automation & messages
        </h1>
      </div>

      <FocusSections items={[{ id: 'assist', label: 'AI assistance' }, { id: 'policy', label: 'Message safety' }, { id: 'rules', label: 'Workflow rules' }, { id: 'templates', label: 'Templates' }, { id: 'schedule', label: 'Reminder schedule' }]} value={focusSection} onChange={setFocusSection} />
      {/* Two AI Operator Tools Side-by-Side */}
      <section hidden={focusSection !== 'all' && focusSection !== 'assist'} id="ey-panel-assist" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* AI Tone & Conduct Checker */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">AI Tone & Conduct Checker</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Flags harsh phrasing, threats, or board-restricted result withholding before any parent message goes out.
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-[#0F4C3A] shrink-0" />
          </div>

          <form onSubmit={handleRunToneCheck} className="space-y-3">
            <div className="flex items-center gap-2">
              <label htmlFor="tone-desk" className="text-xs font-medium text-slate-600">Desk:</label>
              <select
                id="tone-desk"
                value={toneDesk}
                onChange={(e) => setToneDesk(e.target.value as 'fees' | 'admissions')}
                className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
              >
                <option value="fees">Fee Collection</option>
                <option value="admissions">Admissions</option>
              </select>
            </div>

            <textarea
              aria-label="Draft message to check tone"
              rows={3}
              value={toneDraft}
              onChange={(e) => setToneDraft(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
            />

            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={toneDeidentified}
                onChange={(e) => setToneDeidentified(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              <span>Confirm draft text contains no personal identifiers (names, phones, emails).</span>
            </label>

            <button
              type="submit"
              disabled={toneLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] disabled:opacity-60 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              {toneLoading ? 'Auditing Message Tone...' : 'Check Tone & Rewrite'}
            </button>
          </form>

          {toneError && (
            <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{toneError}</span>
            </div>
          )}

          {toneResult && (
            <div className="border-t border-slate-100 pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  Verdict:{' '}
                  <span
                    className={
                      toneResult.verdict === 'Approved'
                        ? 'text-emerald-700'
                        : toneResult.verdict === 'Blocked'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }
                  >
                    {toneResult.verdict}
                  </span>
                </span>
              </div>
              <p className="text-slate-600">{toneResult.explanation}</p>
              {toneResult.flags.length > 0 && (
                <ul className="list-disc pl-5 text-red-700 space-y-0.5">
                  {toneResult.flags.map((f, idx) => (
                    <li key={idx}>{f}</li>
                  ))}
                </ul>
              )}
              <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Polite Rewrite (English)</span>
                  <button
                    type="button"
                    onClick={() => copyText('rewrite-en', toneResult.politeRewrite)}
                    className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                  >
                    {copiedId === 'rewrite-en' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
                <p className="text-slate-700 leading-relaxed">{toneResult.politeRewrite}</p>
              </div>
              <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Polite Rewrite (Hindi)</span>
                  <button
                    type="button"
                    onClick={() => copyText('rewrite-hi', toneResult.hindiRewrite)}
                    className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                  >
                    {copiedId === 'rewrite-hi' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
                <p className="text-slate-700 leading-relaxed">{toneResult.hindiRewrite}</p>
              </div>
            </div>
          )}
        </div>

        {/* AI Operator Reply Drafter */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Operator Reply Drafter (Human-in-Loop)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Paste an incoming parent WhatsApp message to draft a respectful, policy-safe reply in English, Hindi, or Hinglish.
            </p>
          </div>

          <form onSubmit={handleDraftReply} className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <label htmlFor="reply-desk" className="text-xs font-medium text-slate-600">Desk:</label>
                <select
                  id="reply-desk"
                  value={replyDesk}
                  onChange={(e) => setReplyDesk(e.target.value as 'fees' | 'admissions')}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                >
                  <option value="fees">Fee Desk</option>
                  <option value="admissions">Admissions Desk</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="reply-lang" className="text-xs font-medium text-slate-600">Reply Language:</label>
                <select
                  id="reply-lang"
                  value={replyLang}
                  onChange={(e) => setReplyLang(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                >
                  <option value="English">English</option>
                  <option value="Hindi">Hindi</option>
                  <option value="Hinglish">Hinglish</option>
                </select>
              </div>
            </div>

            <textarea
              aria-label="Incoming parent message"
              rows={3}
              value={parentMsg}
              onChange={(e) => setParentMsg(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]/20 focus:border-[#0F4C3A]"
            />

            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={replyDeidentified}
                onChange={(e) => setReplyDeidentified(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              <span>Confirm message text contains no personal identifiers (names, phones, emails).</span>
            </label>

            <button
              type="submit"
              disabled={replyLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] disabled:opacity-60 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              {replyLoading ? 'Drafting Reply...' : 'Draft Reply for Review'}
            </button>
          </form>

          {replyError && (
            <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{replyError}</span>
            </div>
          )}

          {replyResult && (
            <div className="border-t border-slate-100 pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>
                  Detected Intent: <strong className="text-slate-900">{replyResult.detectedIntent}</strong>
                </span>
                {replyResult.escalateToPrincipal && (
                  <span className="font-semibold text-amber-800">Recommend Principal Escalation</span>
                )}
              </div>
              <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Draft for Operator Approval</span>
                  <button
                    type="button"
                    onClick={() => copyText('draft-reply', replyResult.replyDraft)}
                    className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                  >
                    {copiedId === 'draft-reply' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
                <p className="text-slate-800 leading-relaxed">{replyResult.replyDraft}</p>
              </div>
              <div className="text-slate-600">
                Next Operator Action: <strong className="text-slate-900">{replyResult.recommendedNextAction}</strong>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Outbound Communication Compliance Gate Simulator */}
      <section hidden={focusSection !== 'all' && focusSection !== 'policy'} id="ey-panel-policy" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Pre-Dispatch Communication Policy & Template Gate</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tests template DLT/BSP approval, guardian opt-in, minor consent, Principal Hold, and IST quiet hours fail-closed (`dispatched: false`).
            </p>
          </div>
          <span className="text-[11px] font-mono px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-md self-start">
            Live BSP/DLT Disabled
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="block">
            Template
            <select
              value={simTplId}
              onChange={(e) => setSimTplId(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded-lg p-2 bg-white"
            >
              {OFFICIAL_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.approvalStatus})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Target Channel
            <select
              value={simChannel}
              onChange={(e) => setSimChannel(e.target.value as DispatchChannel)}
              className="mt-1 w-full border border-slate-200 rounded-lg p-2 bg-white"
            >
              <option value="WhatsApp">WhatsApp</option>
              <option value="SMS">SMS</option>
              <option value="Call">Call</option>
            </select>
          </label>
          <label className="block">
            IST Hour Check ({simHour}:00)
            <input
              type="number"
              min={0}
              max={23}
              value={simHour}
              onChange={(e) => setSimHour(Number(e.target.value))}
              className="mt-1 w-full border border-slate-200 rounded-lg p-2 font-mono-num"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <input
            value={simGuardian}
            onChange={(e) => setSimGuardian(e.target.value)}
            placeholder="Guardian"
            className="border border-slate-200 rounded-lg p-2"
          />
          <input
            value={simStudent}
            onChange={(e) => setSimStudent(e.target.value)}
            placeholder="Student"
            className="border border-slate-200 rounded-lg p-2"
          />
          <input
            value={simAmount}
            onChange={(e) => setSimAmount(e.target.value)}
            placeholder="Amount"
            className="border border-slate-200 rounded-lg p-2"
          />
          <input
            value={simDueDate}
            onChange={(e) => setSimDueDate(e.target.value)}
            placeholder="DueDate"
            className="border border-slate-200 rounded-lg p-2"
          />
        </div>

        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={simChannelOptIn} onChange={(e) => setSimChannelOptIn(e.target.checked)} />
            Channel Opt-In Recorded
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={simVerifiedMinor} onChange={(e) => setSimVerifiedMinor(e.target.checked)} />
            Guardian Verified for Minor
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={simHold} onChange={(e) => setSimHold(e.target.checked)} />
            Principal Hold Active
          </label>
        </div>

        {(() => {
          const tpl = OFFICIAL_TEMPLATES.find((t) => t.id === simTplId) ?? OFFICIAL_TEMPLATES[0];
          if (!tpl) return null;
          const res = evaluateOutboundDispatch({
            template: tpl,
            channel: simChannel,
            variables: {
              Guardian: simGuardian,
              Student: simStudent,
              Amount: simAmount,
              DueDate: simDueDate,
              Course: 'Target Batch',
              Institute: instituteName,
              Slot: '11:00 AM',
              Link: 'Verified institution pay page',
            },
            holdSensitive: simHold,
            consent: {
              whatsappOptIn: simChannelOptIn,
              smsOptIn: simChannelOptIn,
              voiceOptIn: simChannelOptIn,
              guardianVerifiedForMinor: simVerifiedMinor,
              optOutChannels: [],
            },
            localHour: simHour,
            outboundCountTodayOnChannel: 0,
            providerConfigured: false,
          });
          return (
            <div className="bg-[#F8F9FB] border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">
                Policy Passed: {res.policyPassed ? 'Yes' : 'Blocked'} · Dispatched: {String(res.dispatched)}
              </div>
              {res.renderedBody && <p className="text-slate-700 italic">&ldquo;{res.renderedBody}&rdquo;</p>}
              <ul className="list-disc pl-4 text-red-700 space-y-0.5">
                {res.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          );
        })()}
      </section>

      {/* Workflow Automation Rules & Dry-Run Evaluator */}
      <section hidden={focusSection !== 'all' && focusSection !== 'rules'} id="ey-panel-rules" className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Workflow Automation Engine (Idempotent Dry-Run)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configurable SLA, fee due, promise-missed, and dispute triggers with daily idempotency keys.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunWorkflowEngine()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] self-start"
          >
            <Play className="w-3.5 h-3.5" />
            Evaluate All Triggers
          </button>
        </div>

        {wfError && <p className="text-xs text-red-700">{wfError}</p>}

        <form onSubmit={(e) => void handleAddWorkflowRule(e)} className="flex flex-col sm:flex-row gap-2 text-xs">
          <input
            type="text"
            value={wfNewName}
            onChange={(e) => setWfNewName(e.target.value)}
            placeholder="New workflow rule name..."
            className="flex-1 border border-slate-200 rounded-lg px-3 py-2"
          />
          <select
            value={wfNewTrigger}
            onChange={(e) => setWfNewTrigger(e.target.value as WorkflowRuleDefinition['trigger'])}
            className="border border-slate-200 rounded-lg px-3 py-2 bg-white"
          >
            <option value="lead.created">lead.created</option>
            <option value="lead.sla_breached">lead.sla_breached</option>
            <option value="fee.due_approaching">fee.due_approaching</option>
            <option value="fee.overdue">fee.overdue</option>
            <option value="fee.promise_missed">fee.promise_missed</option>
            <option value="fee.dispute_opened">fee.dispute_opened</option>
          </select>
          <button
            type="submit"
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100"
          >
            Add Rule
          </button>
        </form>

        <div className="space-y-1.5 text-xs">
          {wfRules.map((rule) => (
            <div key={rule.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 border border-slate-200 rounded-lg">
              <div>
                <strong className="text-slate-900">{rule.name}</strong>
                <span className="text-slate-500 ml-2">
                  [{rule.trigger}] → {rule.actionType} ({rule.channel})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded border ${
                    rule.enabled
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                      : 'text-slate-600 bg-slate-100 border-slate-200'
                  }`}
                >
                  {rule.enabled ? 'Active (Dry-Run)' : 'Paused'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleToggleWorkflowRule(rule)}
                  className="px-2.5 py-1 text-[11px] font-medium border border-slate-200 rounded bg-white hover:bg-slate-50"
                >
                  {rule.enabled ? 'Pause Rule' : 'Resume Rule'}
                </button>
              </div>
            </div>
          ))}
        </div>

        {wfExecutions.length > 0 && (
          <div className="border-t border-slate-200 pt-3 space-y-1.5 max-h-56 overflow-y-auto text-xs">
            <div className="font-semibold text-slate-800">Evaluation Results ({wfExecutions.length})</div>
            {wfExecutions.map((ex) => (
              <div key={ex.idempotencyKey} className="p-2.5 rounded-lg bg-[#F8F9FB] border border-slate-200">
                <div className="flex justify-between font-medium">
                  <span>
                    {ex.studentName} · {ex.trigger}
                  </span>
                  <span className="font-mono text-[11px]">{ex.status}</span>
                </div>
                <div className="text-slate-600 mt-0.5">{ex.recommendedAction}</div>
                {ex.reasons.length > 0 && (
                  <div className="text-amber-800 mt-0.5">{ex.reasons.join(' | ')}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Pre-Approved Multilingual Templates */}
      <section hidden={focusSection !== 'all' && focusSection !== 'templates'} id="ey-panel-templates" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Draft WhatsApp templates — approval required</h2>
            <p className="text-xs text-slate-500">Sample English and Hindi drafts. Verify opt-in and provider approval before use.</p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            {(['all', 'fees', 'admissions'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setTplFilter(f)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  tplFilter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f === 'all' ? 'All Templates' : f === 'fees' ? 'Fee Desk' : 'Admissions Desk'}
              </button>
            ))}
          </div>
        </div>

        <label className="nx-template-search"><span>Find a message draft</span><input type="search" value={templateQuery} onChange={e=>setTemplateQuery(e.target.value)} placeholder="Search by name, language or cadence" /></label>
        <div className="nx-workbench"><section className="nx-record-list" aria-label="Message templates"><header><b>Draft library</b><small>{matchingTemplates.length} drafts</small></header><div>{matchingTemplates.length?matchingTemplates.map(t=><button key={t.id} type="button" aria-pressed={activeTemplate?.id===t.id} onClick={()=>setSelectedTemplateId(t.id)}><span className="nx-initial">{t.language.slice(0,1)}</span><span><b>{t.name}</b><small>{t.language} · {t.cadenceStep}</small><em>{t.approvalStatus}</em></span></button>):<p className="nx-empty">No matching drafts.</p>}</div></section><section className="nx-record-detail" aria-label="Draft preview">{activeTemplate?<><div className="nx-record-head"><span className="nx-kicker">DRAFT PREVIEW</span><h2>{activeTemplate.name}</h2><p>{activeTemplate.language} · {activeTemplate.tone}</p><span className="nx-record-badge">{activeTemplate.approvalStatus}</span></div><div className="nx-record-note"><p>{activeTemplate.body}</p></div><div className="nx-record-actions"><h3>Review before use</h3><p>Copy is a draft action only. Confirm consent, provider approval and policy before sending any message.</p><div><button type="button" className="nx-solid" onClick={()=>copyText(activeTemplate.id,activeTemplate.body)}>{copiedId===activeTemplate.id?'Copied':'Copy draft'}</button><button type="button" className="nx-outline" onClick={()=>setFocusSection('policy')}>Review message safety</button></div></div></>:<p className="nx-empty">Choose a draft to preview.</p>}</section></div>
      </section>

      {/* Default Fee Reminder Cadence SOP Table */}
      <section hidden={focusSection !== 'all' && focusSection !== 'schedule'} id="ey-panel-schedule" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Standard Fee Reminder Cadence SOP</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Escalating tone from friendly heads-up to Principal review; strictly blocks 9 PM – 8 AM sends and honors Principal Holds.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8F9FB] text-xs font-medium text-slate-500">
                <th className="py-2.5 px-5">Schedule</th>
                <th className="py-2.5 px-5">Channel</th>
                <th className="py-2.5 px-5">Approved Tone</th>
                <th className="py-2.5 px-5">Action & Content</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {FEE_CADENCE.map((row) => (
                <tr key={row.when}>
                  <td className="py-3 px-5 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{row.when}</td>
                  <td className="py-3 px-5 text-slate-700 whitespace-nowrap">{row.channel}</td>
                  <td className="py-3 px-5 text-slate-700 whitespace-nowrap">{row.tone}</td>
                  <td className="py-3 px-5 text-slate-600">{row.content}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
