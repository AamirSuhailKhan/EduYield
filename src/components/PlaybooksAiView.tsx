import { requestAi } from '../lib/aiClient';
import React, { useState } from 'react';
import { ShieldCheck, Sparkles, Copy, Check, AlertCircle } from 'lucide-react';
import { OFFICIAL_TEMPLATES } from '../data/seedData';

interface PlaybooksAiViewProps {
  instituteName: string;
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

export const PlaybooksAiView: React.FC<PlaybooksAiViewProps> = ({ instituteName }) => {
  // Tone Checker State
  const [toneDraft, setToneDraft] = useState(
    'Your child fee is overdue by 10 days! Pay immediately by 5 PM today or hall ticket will be blocked.',
  );
  const [toneDesk, setToneDesk] = useState<'fees' | 'admissions'>('fees');
  const [toneResult, setToneResult] = useState<ToneCheckResult | null>(null);
  const [toneLoading, setToneLoading] = useState(false);
  const [toneError, setToneError] = useState<string | null>(null);

  // Reply Drafter State
  const [parentMsg, setParentMsg] = useState(
    'Fees thoda zyada lag raha hai, aur mere husband ke salary aane mein 10 din hain. Kya do parts mein de sakte hain?',
  );
  const [replyDesk, setReplyDesk] = useState<'fees' | 'admissions'>('fees');
  const [replyLang, setReplyLang] = useState<'English' | 'Hindi' | 'Hinglish'>('Hinglish');
  const [replyResult, setReplyResult] = useState<DraftReplyResult | null>(null);
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  // Template Filter
  const [tplFilter, setTplFilter] = useState<'all' | 'fees' | 'admissions'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Tone check failed.');
      setToneResult(data);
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
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reply drafting failed.');
      setReplyResult(data);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Unable to draft reply.');
    } finally {
      setReplyLoading(false);
    }
  }

  async function copyText(id: string, text: string) {
    try {await navigator.clipboard.writeText(text);} catch {setReplyError('Clipboard unavailable. Select and copy manually.');return;}
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  const visibleTemplates = OFFICIAL_TEMPLATES.filter(
    (t) => tplFilter === 'all' || t.desk === tplFilter,
  );

  return (
    <div className="ey-view space-y-6">
      <div className="ey-page-heading">
        <p className="text-xs text-slate-500">
          Trust & Tone Protection · Multilingual English & Hindi Playbooks · {instituteName}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
          Playbooks, Templates & AI Copilot
        </h1>
      </div>

      {/* Two AI Operator Tools Side-by-Side */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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

      {/* Pre-Approved Multilingual Templates */}
      <section className="space-y-4">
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleTemplates.map((tpl) => (
            <div key={tpl.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{tpl.name}</h3>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {tpl.cadenceStep} · {tpl.language} · {tpl.tone} · {tpl.approvalStatus}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(tpl.id, tpl.body)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:bg-slate-50 shrink-0"
                >
                  {copiedId === tpl.id ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === tpl.id ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed bg-[#F8F9FB] border border-slate-100 rounded-lg p-3">
                {tpl.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Default Fee Reminder Cadence SOP Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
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
