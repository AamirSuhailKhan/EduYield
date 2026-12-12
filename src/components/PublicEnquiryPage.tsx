import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, GraduationCap, MapPin, Phone, Send, AlertCircle } from 'lucide-react';
import { Brand } from './Brand';
import { MotionBackdrop } from './MotionBackdrop';
import type { BranchRecord, CourseCatalogEntry } from '../utils/tenantEngine';

interface PublicInstituteMeta {
  id: string;
  name: string;
  city: string;
  segment: string;
  branches: Array<{ id: string; name: string; city: string }>;
  courses: Array<{ id: string; name: string; batchCode: string }>;
}

interface PublicEnquiryPageProps {
  instituteId: string;
  demoFallbackMeta?: PublicInstituteMeta | null;
  onDemoSubmit?: (payload: {
    instituteId: string;
    studentName: string;
    guardianName: string;
    phone: string;
    courseInterest: string;
    preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
    branchId?: string;
    notes?: string;
  }) => { ok: boolean; duplicate?: boolean; reference: string; message: string };
  onBackHome: () => void;
}

export const PublicEnquiryPage: React.FC<PublicEnquiryPageProps> = ({
  instituteId,
  demoFallbackMeta = null,
  onDemoSubmit,
  onBackHome,
}) => {
  const [meta, setMeta] = useState<PublicInstituteMeta | null>(demoFallbackMeta);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [studentName, setStudentName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [phone, setPhone] = useState('');
  const [courseInterest, setCourseInterest] = useState('');
  const [branchId, setBranchId] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<'English' | 'Hindi' | 'Hinglish'>('English');
  const [notes, setNotes] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState(''); // Honeypot

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    reference: string;
    duplicate?: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);
    fetch(`/api/public/enquire/${encodeURIComponent(instituteId)}`)
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          if (demoFallbackMeta) {
            setMeta(demoFallbackMeta);
            setBranchId(demoFallbackMeta.branches[0]?.id || '');
            setCourseInterest(demoFallbackMeta.courses[0]?.name || '');
          } else {
            setNotFound(true);
          }
          setLoading(false);
          return;
        }
        const data = (await res.json()) as {
          institute: { id: string; name: string; city: string; segment: string };
          branches: Array<Pick<BranchRecord, 'id' | 'name' | 'city'>>;
          courses: Array<Pick<CourseCatalogEntry, 'id' | 'name' | 'batchCode'>>;
        };
        const loadedMeta: PublicInstituteMeta = {
          id: data.institute.id,
          name: data.institute.name,
          city: data.institute.city,
          segment: data.institute.segment,
          branches: data.branches ?? [],
          courses: data.courses ?? [],
        };
        setMeta(loadedMeta);
        setBranchId(loadedMeta.branches[0]?.id || '');
        setCourseInterest(loadedMeta.courses[0]?.name || '');
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        if (demoFallbackMeta) {
          setMeta(demoFallbackMeta);
          setBranchId(demoFallbackMeta.branches[0]?.id || '');
          setCourseInterest(demoFallbackMeta.courses[0]?.name || '');
        } else {
          setNotFound(true);
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [instituteId, demoFallbackMeta]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!meta) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/enquire/${encodeURIComponent(meta.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: studentName.trim(),
          guardianName: guardianName.trim(),
          phone: phone.trim(),
          courseInterest: courseInterest.trim() || 'General Admission',
          branchId: branchId || undefined,
          preferredLanguage,
          notes: notes.trim(),
          websiteUrl,
        }),
      });
      if (res.status === 404 && onDemoSubmit && demoFallbackMeta) {
        const localRes = onDemoSubmit({
          instituteId: meta.id,
          studentName: studentName.trim(),
          guardianName: guardianName.trim(),
          phone: phone.trim(),
          courseInterest: courseInterest.trim() || 'General Admission',
          branchId: branchId || undefined,
          preferredLanguage,
          notes: notes.trim(),
        });
        setSubmitted({
          reference: localRes.reference,
          duplicate: localRes.duplicate,
          message: localRes.message,
        });
        setSubmitting(false);
        return;
      }
      const json = (await res.json()) as {
        ok?: boolean;
        reference?: string;
        duplicate?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Could not record admission enquiry.');
      }
      setSubmitted({
        reference: json.reference || 'ENQ-SAVED',
        duplicate: Boolean(json.duplicate),
        message:
          json.message ||
          `Thank you! Your admission enquiry has been assigned to ${meta.name}'s admissions team.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit admission enquiry.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="loop-site nx-site min-h-screen flex flex-col justify-between p-4 sm:p-8 bg-[#f6f7f1] text-[#1e2220] relative">
      <MotionBackdrop subtle />
      <div className="relative z-10 max-w-xl w-full mx-auto space-y-6 my-auto">
        <div className="flex items-center justify-between gap-3">
          <Brand />
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-[#1e2220] bg-white rounded-full hover:bg-slate-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            EduYield Home
          </button>
        </div>

        <section className="bg-white border-[1.5px] border-[#1e2220] rounded-2xl p-6 sm:p-8 shadow-[6px_8px_0_#d5dec7] space-y-5">
          {loading ? (
            <p className="text-sm text-slate-600">Loading institution admission form…</p>
          ) : notFound || !meta ? (
            <div className="space-y-3 text-center py-6">
              <AlertCircle className="w-8 h-8 mx-auto text-amber-600" />
              <h1 className="text-xl font-bold">Enquiry Form Unavailable</h1>
              <p className="text-xs text-slate-600">
                This admission enquiry link could not be matched to an active institute workspace.
              </p>
            </div>
          ) : submitted ? (
            <div role="status" className="space-y-4 py-4 text-center">
              <div className="w-12 h-12 rounded-full bg-[#c8fb73] border border-[#1e2220] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6 text-[#1e2220]" />
              </div>
              <h1 className="text-2xl font-bold text-[#1e2220]">
                {submitted.duplicate ? 'Enquiry Already On File' : 'Enquiry Submitted'}
              </h1>
              <p className="text-sm text-slate-700 leading-relaxed">{submitted.message}</p>
              <div className="inline-block px-3.5 py-1.5 rounded-lg bg-[#f6f7f1] border border-slate-300 font-mono-num text-xs font-semibold">
                Reference: {submitted.reference}
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(null);
                    setStudentName('');
                    setGuardianName('');
                    setPhone('');
                    setNotes('');
                  }}
                  className="px-4 py-2 text-xs font-semibold border border-[#1e2220] rounded-lg bg-white hover:bg-slate-50"
                >
                  Submit Another Enquiry
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1.5 border-b border-slate-200 pb-4">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#c8fb73] border border-[#1e2220] text-[11px] font-semibold">
                  <GraduationCap className="w-3.5 h-3.5" />
                  {meta.segment} Admissions Desk
                </div>
                <h1 className="text-2xl font-bold text-[#1e2220] tracking-tight">{meta.name}</h1>
                <p className="text-xs text-slate-600 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-500" />
                  {meta.city} · Submit your admission enquiry for counsellor callback.
                </p>
              </div>

              {error && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {error}
                </div>
              )}

              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 text-xs">
                <div className="sr-only" aria-hidden="true">
                  <label>
                    Leave empty
                    <input tabIndex={-1} autoComplete="off" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pub-stu-name" className="block font-semibold text-slate-700 mb-1">
                      Student Full Name *
                    </label>
                    <input
                      id="pub-stu-name"
                      required
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="e.g. Aarav Verma"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-guard-name" className="block font-semibold text-slate-700 mb-1">
                      Parent / Guardian Name *
                    </label>
                    <input
                      id="pub-guard-name"
                      required
                      value={guardianName}
                      onChange={(e) => setGuardianName(e.target.value)}
                      placeholder="e.g. Rajesh Verma"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pub-phone" className="block font-semibold text-slate-700 mb-1">
                      Guardian Indian Mobile *
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="pub-phone"
                        required
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98200 11223"
                        className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg font-mono-num bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="pub-lang" className="block font-semibold text-slate-700 mb-1">
                      Preferred Language
                    </label>
                    <select
                      id="pub-lang"
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="English">English</option>
                      <option value="Hindi">Hindi</option>
                      <option value="Hinglish">Hinglish</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pub-course" className="block font-semibold text-slate-700 mb-1">
                      Class / Course Interest *
                    </label>
                    {meta.courses.length > 0 ? (
                      <select
                        id="pub-course"
                        value={courseInterest}
                        onChange={(e) => setCourseInterest(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {meta.courses.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                        <option value="General Admission">Other / General Admission</option>
                      </select>
                    ) : (
                      <input
                        id="pub-course"
                        required
                        value={courseInterest}
                        onChange={(e) => setCourseInterest(e.target.value)}
                        placeholder="e.g. Class 9 CBSE / NEET Batch"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      />
                    )}
                  </div>
                  {meta.branches.length > 0 && (
                    <div>
                      <label htmlFor="pub-branch" className="block font-semibold text-slate-700 mb-1">
                        Preferred Campus
                      </label>
                      <select
                        id="pub-branch"
                        value={branchId}
                        onChange={(e) => setBranchId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {meta.branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.city})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="pub-notes" className="block font-semibold text-slate-700 mb-1">
                    Question or Preferred Callback Time (Optional)
                  </label>
                  <textarea
                    id="pub-notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Looking for hostel/transport details and morning batch timings."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-semibold rounded-xl border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] hover:bg-[#baf55d] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? 'Submitting Enquiry…' : 'Request Admission Call'}
                </button>
              </form>
            </>
          )}
        </section>
      </div>
      <footer className="relative z-10 text-center text-[11px] text-slate-500 pt-6">
        Powered by EduYield OS · Consent-first admission enquiry intake.
      </footer>
    </main>
  );
};
