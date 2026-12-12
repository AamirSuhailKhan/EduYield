import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ClipboardCheck, FileText, Download, AlertTriangle, Plus } from 'lucide-react';
import type {
  AttendanceStatus,
  DayOfWeek,
  ErpAttendanceSessionRecord,
  ErpClassBatchRecord,
  ErpExamMarkRecord,
  ErpExamTermRecord,
  ErpHomeworkRecord,
  ErpStudentRecord,
  ErpSubstitutionRecord,
  ErpTimetableSlotRecord,
} from '../utils/erpEngine';
import {
  findHolidayOnDate,
  type AcademicEventType,
  type ErpAcademicEventRecord,
} from '../utils/accountingPayrollEngine';

interface AcademicsViewProps {
  instituteSegment: string;
  activeSessionLabel?: string;
  classesBatches: ErpClassBatchRecord[];
  students: ErpStudentRecord[];
  attendanceSessions: ErpAttendanceSessionRecord[];
  timetableSlots: ErpTimetableSlotRecord[];
  substitutions: ErpSubstitutionRecord[];
  homework: ErpHomeworkRecord[];
  examTerms: ErpExamTermRecord[];
  examMarks: ErpExamMarkRecord[];
  academicEvents?: ErpAcademicEventRecord[];
  canMarkAttendance: boolean;
  canWriteAcademics: boolean;
  canEnterMarks: boolean;
  canPublishExams: boolean;
  onSaveAttendance: (payload: {
    classBatchId: string;
    schoolDate: string;
    status: 'draft' | 'submitted';
    entries: Array<{ studentId: string; status: AttendanceStatus; note: string }>;
    correctionReason?: string;
  }) => Promise<boolean>;
  onCreateTimetableSlot: (payload: {
    classBatchId: string;
    dayOfWeek: DayOfWeek;
    periodNo: number;
    startTime: string;
    endTime: string;
    subjectName: string;
    teacherName: string;
    room: string;
  }) => Promise<boolean>;
  onAssignSubstitution: (payload: {
    slotId: string;
    substituteDate: string;
    substituteTeacher: string;
    reason: string;
  }) => Promise<boolean>;
  onCreateHomework: (payload: {
    classBatchId: string;
    subjectName: string;
    title: string;
    description: string;
    dueDate: string;
  }) => Promise<boolean>;
  onCreateExamTerm: (payload: {
    classBatchId: string;
    title: string;
    subjectName: string;
    examDate: string;
    maxMarks: number;
    passMarks: number;
  }) => Promise<boolean>;
  onSaveExamMarks: (
    examTermId: string,
    entries: Array<{ studentId: string; marksObtained: number | null; isAbsent: boolean; remarks: string }>,
  ) => Promise<boolean>;
  onPublishExam: (examTermId: string) => Promise<boolean>;
  onCreateAcademicEvent?: (payload: {
    sessionLabel: string;
    title: string;
    eventType: AcademicEventType;
    eventDate: string;
    endDate?: string;
    affectsAttendance?: boolean;
    description?: string;
  }) => Promise<boolean>;
  onDownloadReportCardPdf?: (studentId: string, examTermId: string) => Promise<void>;
  getLastError?: () => string | null;
}

const DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const AcademicsView: React.FC<AcademicsViewProps> = ({
  instituteSegment,
  activeSessionLabel = '2026-27',
  classesBatches,
  students,
  attendanceSessions,
  timetableSlots,
  substitutions,
  homework,
  examTerms,
  examMarks,
  academicEvents = [],
  canMarkAttendance,
  canWriteAcademics,
  canEnterMarks,
  canPublishExams,
  onSaveAttendance,
  onCreateTimetableSlot,
  onAssignSubstitution,
  onCreateHomework,
  onCreateExamTerm,
  onSaveExamMarks,
  onPublishExam,
  onCreateAcademicEvent,
  onDownloadReportCardPdf,
  getLastError,
}) => {
  const unitLabel = instituteSegment === 'Coaching' || instituteSegment === 'Skill Institute' ? 'Batch' : 'Class';
  const [section, setSection] = useState<'attendance' | 'timetable' | 'homework' | 'exams' | 'calendar'>('attendance');
  const [selectedClassId, setSelectedClassId] = useState(classesBatches[0]?.id ?? '');
  const [schoolDate, setSchoolDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState<AcademicEventType>('Holiday');
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evEndDate, setEvEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evDesc, setEvDesc] = useState('');
  const activeHoliday = useMemo(
    () => findHolidayOnDate(academicEvents, schoolDate, activeSessionLabel),
    [academicEvents, schoolDate, activeSessionLabel],
  );

  // Attendance draft state
  const activeClassStudents = useMemo(
    () => students.filter((s) => s.status === 'active' && (!selectedClassId || s.classBatchId === selectedClassId)),
    [students, selectedClassId],
  );
  const existingAtt = useMemo(
    () => attendanceSessions.find((s) => s.classBatchId === selectedClassId && s.schoolDate === schoolDate) ?? null,
    [attendanceSessions, selectedClassId, schoolDate],
  );
  const [attDraft, setAttDraft] = useState<Record<string, { status: AttendanceStatus; note: string }>>({});
  const [correctionReason, setCorrectionReason] = useState('');

  useEffect(() => {
    const map: Record<string, { status: AttendanceStatus; note: string }> = {};
    for (const s of activeClassStudents) {
      const match = existingAtt?.entries.find((e) => e.studentId === s.id);
      map[s.id] = match ? { status: match.status, note: match.note } : { status: 'present', note: '' };
    }
    setAttDraft(map);
  }, [activeClassStudents, existingAtt]);

  // Timetable state
  const [ttDay, setTtDay] = useState<DayOfWeek>('Mon');
  const [ttPeriod, setTtPeriod] = useState('2');
  const [ttStart, setTtStart] = useState('09:15');
  const [ttEnd, setTtEnd] = useState('10:00');
  const [ttSubject, setTtSubject] = useState('');
  const [ttTeacher, setTtTeacher] = useState('');
  const [ttRoom, setTtRoom] = useState('');
  const [subSlotId, setSubSlotId] = useState('');
  const [subTeacher, setSubTeacher] = useState('');
  const [subReason, setSubReason] = useState('Faculty on approved leave');

  // Homework state
  const [hwSubject, setHwSubject] = useState('');
  const [hwTitle, setHwTitle] = useState('');
  const [hwDesc, setHwDesc] = useState('');
  const [hwDue, setHwDue] = useState(() => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));

  // Exams state
  const [selectedExamId, setSelectedExamId] = useState(examTerms[0]?.id ?? '');
  const activeExam = useMemo(
    () => examTerms.find((e) => e.id === selectedExamId) ?? examTerms[0] ?? null,
    [examTerms, selectedExamId],
  );
  const [exTitle, setExTitle] = useState('');
  const [exSubject, setExSubject] = useState('');
  const [exMax, setExMax] = useState('100');
  const [exPass, setExPass] = useState('35');
  const [marksDraft, setMarksDraft] = useState<Record<string, { val: string; absent: boolean; remarks: string }>>({});

  const examRoster = useMemo(
    () =>
      activeExam
        ? students.filter((s) => s.status === 'active' && s.classBatchId === activeExam.classBatchId)
        : [],
    [students, activeExam],
  );

  useEffect(() => {
    if (!activeExam) return;
    const map: Record<string, { val: string; absent: boolean; remarks: string }> = {};
    for (const s of examRoster) {
      const m = examMarks.find((mk) => mk.examTermId === activeExam.id && mk.studentId === s.id);
      map[s.id] = m
        ? { val: m.marksObtained !== null ? String(m.marksObtained) : '', absent: m.isAbsent, remarks: m.remarks }
        : { val: '', absent: false, remarks: '' };
    }
    setMarksDraft(map);
  }, [activeExam, examRoster, examMarks]);

  async function submitAttendance(mode: 'draft' | 'submitted') {
    setFeedback(null);
    if (!selectedClassId) {
      setFeedback({ ok: false, text: `Select a ${unitLabel.toLowerCase()} first.` });
      return;
    }
    const ok = await onSaveAttendance({
      classBatchId: selectedClassId,
      schoolDate,
      status: mode,
      entries: activeClassStudents.map((s) => ({
        studentId: s.id,
        status: attDraft[s.id]?.status ?? 'present',
        note: attDraft[s.id]?.note ?? '',
      })),
      correctionReason: existingAtt?.status === 'submitted' ? correctionReason.trim() : undefined,
    });
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Unable to save attendance.' });
      return;
    }
    setCorrectionReason('');
    setFeedback({
      ok: true,
      text: `Attendance ${mode === 'submitted' ? 'submitted cleanly' : 'saved as draft'} for ${schoolDate}.`,
    });
  }

  async function handleAddSlot(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const ok = await onCreateTimetableSlot({
      classBatchId: selectedClassId,
      dayOfWeek: ttDay,
      periodNo: Number(ttPeriod) || 1,
      startTime: ttStart,
      endTime: ttEnd,
      subjectName: ttSubject.trim(),
      teacherName: ttTeacher.trim(),
      room: ttRoom.trim(),
    });
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Could not schedule period (check teacher conflicts).' });
      return;
    }
    setTtSubject('');
    setTtRoom('');
    setFeedback({ ok: true, text: `Added ${ttDay} Period ${ttPeriod} (${ttSubject}).` });
  }

  async function handleAddHomework(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const ok = await onCreateHomework({
      classBatchId: selectedClassId,
      subjectName: hwSubject.trim(),
      title: hwTitle.trim(),
      description: hwDesc.trim(),
      dueDate: hwDue,
    });
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Unable to post homework.' });
      return;
    }
    setHwTitle('');
    setHwDesc('');
    setFeedback({ ok: true, text: 'Homework posted for class & Family portal.' });
  }

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const ok = await onCreateExamTerm({
      classBatchId: selectedClassId,
      title: exTitle.trim(),
      subjectName: exSubject.trim(),
      examDate: schoolDate,
      maxMarks: Number(exMax) || 100,
      passMarks: Number(exPass) || 35,
    });
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Unable to create assessment.' });
      return;
    }
    setExTitle('');
    setExSubject('');
    setFeedback({ ok: true, text: 'Draft exam created. Record marks before publishing.' });
  }

  async function handleSaveMarks() {
    if (!activeExam) return;
    setFeedback(null);
    const entries = examRoster.map((s) => {
      const draft = marksDraft[s.id] ?? { val: '', absent: false, remarks: '' };
      return {
        studentId: s.id,
        marksObtained: draft.absent || draft.val.trim() === '' ? null : Number(draft.val),
        isAbsent: draft.absent,
        remarks: draft.remarks,
      };
    });
    const ok = await onSaveExamMarks(activeExam.id, entries);
    if (!ok) {
      setFeedback({ ok: false, text: getLastError?.() || 'Check mark range bounds before saving.' });
      return;
    }
    setFeedback({ ok: true, text: 'Marks saved with automated grade computation.' });
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="nx-kicker">DAILY ACADEMICS OPERATING SYSTEM</span>
          <h1 className="text-xl font-bold text-slate-900 mt-1">Attendance, Timetable, Homework & Exams</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Fast roster marking, conflict-checked periods, assignments, and moderated report card publication.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <select
            aria-label={`Active ${unitLabel}`}
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-medium"
          >
            {classesBatches.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          {(['attendance', 'timetable', 'homework', 'exams', 'calendar'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => { setSection(tab); setFeedback(null); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border capitalize ${
                section === tab
                  ? 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab === 'exams' ? 'Exams & Reports' : tab === 'calendar' ? 'Calendar' : tab}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div role="status" className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${feedback.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'}`}>
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {section === 'attendance' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {activeHoliday && (
            <div role="status" className="p-3 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>Academic Holiday ({activeHoliday.eventDate}):</strong> {activeHoliday.title} — classroom attendance marking is optional on this date.
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ClipboardCheck className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">Class Attendance Roster</h2>
                <p className="text-xs text-slate-500">
                  Status: <strong className="uppercase">{existingAtt?.status ?? 'Not marked yet'}</strong>
                  {existingAtt?.lastCorrectionReason ? ` · Correction: ${existingAtt.lastCorrectionReason}` : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="date"
                aria-label="Attendance school date"
                value={schoolDate}
                onChange={(e) => setSchoolDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
              {canMarkAttendance && (
                <button
                  type="button"
                  onClick={() => {
                    const next: typeof attDraft = {};
                    for (const s of activeClassStudents) next[s.id] = { status: 'present', note: attDraft[s.id]?.note || '' };
                    setAttDraft(next);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Mark All Present
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3">Adm No</th>
                  <th className="py-2 px-3">Student</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeClassStudents.map((s) => {
                  const cur = attDraft[s.id] ?? { status: 'present' as AttendanceStatus, note: '' };
                  return (
                    <tr key={s.id}>
                      <td className="py-2.5 px-3 font-mono-num">{s.admissionNo}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{s.studentName}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {(['present', 'absent', 'late', 'excused'] as AttendanceStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={!canMarkAttendance}
                              onClick={() => setAttDraft((prev) => ({ ...prev, [s.id]: { ...cur, status: st } }))}
                              className={`px-2 py-1 rounded text-[11px] font-semibold capitalize border ${
                                cur.status === st
                                  ? st === 'absent'
                                    ? 'bg-[#ffb8a8] text-[#1e2220] border-[#1e2220]'
                                    : 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          disabled={!canMarkAttendance}
                          value={cur.note}
                          onChange={(e) => setAttDraft((prev) => ({ ...prev, [s.id]: { ...cur, note: e.target.value } }))}
                          placeholder="Optional note"
                          className="w-full px-2 py-1 border border-slate-200 rounded text-xs"
                        />
                      </td>
                    </tr>
                  );
                })}
                {activeClassStudents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-slate-500">No active students in this {unitLabel.toLowerCase()}.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {canMarkAttendance && activeClassStudents.length > 0 && (
            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              {existingAtt?.status === 'submitted' ? (
                <input
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Required correction reason (min 5 chars) to modify submitted attendance…"
                  className="flex-1 px-3 py-2 text-xs border border-amber-300 bg-amber-50 rounded-lg"
                />
              ) : (
                <span className="text-xs text-slate-500">Once submitted, post-submit corrections require an audited reason.</span>
              )}
              <div className="flex gap-2 shrink-0">
                <button type="button" onClick={() => void submitAttendance('draft')} className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
                  Save Draft
                </button>
                <button type="button" onClick={() => void submitAttendance('submitted')} className="px-4 py-2 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg">
                  Submit Attendance
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {section === 'timetable' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-4 h-4" /> Weekly Schedule (Conflict-Checked)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Day / Period</th>
                    <th className="py-2 px-3">{unitLabel}</th>
                    <th className="py-2 px-3">Subject</th>
                    <th className="py-2 px-3">Teacher</th>
                    <th className="py-2 px-3">Room</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {timetableSlots.filter((s) => !selectedClassId || s.classBatchId === selectedClassId).map((slot) => (
                    <tr key={slot.id}>
                      <td className="py-2 px-3 font-mono-num font-semibold">{slot.dayOfWeek} · P{slot.periodNo} ({slot.startTime}-{slot.endTime})</td>
                      <td className="py-2 px-3">{slot.classBatchName}</td>
                      <td className="py-2 px-3 font-semibold">{slot.subjectName}</td>
                      <td className="py-2 px-3">{slot.teacherName}</td>
                      <td className="py-2 px-3">{slot.room || '—'}</td>
                    </tr>
                  ))}
                  {timetableSlots.filter((s) => !selectedClassId || s.classBatchId === selectedClassId).length === 0 && (
                    <tr><td colSpan={5} className="p-6 text-center text-slate-500">No periods scheduled yet for this {unitLabel.toLowerCase()}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {substitutions.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                <div className="font-semibold text-slate-800">Active Substitutions</div>
                {substitutions.map((sub) => (
                  <div key={sub.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 flex justify-between">
                    <span><strong>{sub.substituteDate}</strong> · {sub.classBatchName} P{sub.periodNo} ({sub.subjectName})</span>
                    <span>{sub.originalTeacher} → <strong>{sub.substituteTeacher}</strong></span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canWriteAcademics && (
            <div className="space-y-4">
              <form onSubmit={(e) => void handleAddSlot(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs">
                <h3 className="text-sm font-bold text-slate-900">Add Period Slot</h3>
                <div className="grid grid-cols-2 gap-2">
                  <select value={ttDay} onChange={(e) => setTtDay(e.target.value as DayOfWeek)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                    {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <input type="number" min={1} max={12} required value={ttPeriod} onChange={(e) => setTtPeriod(e.target.value)} placeholder="Period #" className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input required value={ttStart} onChange={(e) => setTtStart(e.target.value)} placeholder="Start (09:00)" className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                  <input required value={ttEnd} onChange={(e) => setTtEnd(e.target.value)} placeholder="End (09:45)" className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                </div>
                <input required value={ttSubject} onChange={(e) => setTtSubject(e.target.value)} placeholder="Subject name" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <input required value={ttTeacher} onChange={(e) => setTtTeacher(e.target.value)} placeholder="Assigned teacher (double-booking checked)" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <input value={ttRoom} onChange={(e) => setTtRoom(e.target.value)} placeholder="Room / Hall" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Save Period Slot</button>
              </form>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void onAssignSubstitution({
                    slotId: subSlotId,
                    substituteDate: schoolDate,
                    substituteTeacher: subTeacher.trim(),
                    reason: subReason.trim(),
                  }).then((ok) => {
                    if (!ok) setFeedback({ ok: false, text: getLastError?.() || 'Unable to assign substitution.' });
                    else { setSubTeacher(''); setFeedback({ ok: true, text: 'Substitution recorded cleanly.' }); }
                  });
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-slate-900">Assign Teacher Substitution</h3>
                <select required value={subSlotId} onChange={(e) => setSubSlotId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">Choose scheduled period…</option>
                  {timetableSlots.map((s) => (
                    <option key={s.id} value={s.id}>{s.classBatchName} · {s.dayOfWeek} P{s.periodNo} ({s.teacherName})</option>
                  ))}
                </select>
                <input required value={subTeacher} onChange={(e) => setSubTeacher(e.target.value)} placeholder="Substitute teacher name" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <input required value={subReason} onChange={(e) => setSubReason(e.target.value)} placeholder="Substitution reason" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 font-semibold border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] rounded-lg">Assign Substitute</button>
              </form>
            </div>
          )}
        </div>
      )}

      {section === 'homework' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {homework.filter((h) => !selectedClassId || h.classBatchId === selectedClassId).map((hw) => (
              <div key={hw.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                <div className="flex justify-between text-xs font-mono-num text-slate-500">
                  <span>{hw.classBatchName} · {hw.subjectName}</span>
                  <strong>Due {hw.dueDate}</strong>
                </div>
                <h3 className="text-sm font-bold text-slate-900">{hw.title}</h3>
                <p className="text-xs text-slate-600">{hw.description}</p>
              </div>
            ))}
            {homework.filter((h) => !selectedClassId || h.classBatchId === selectedClassId).length === 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">No homework posted for this cohort yet.</div>
            )}
          </div>
          {canWriteAcademics && (
            <form onSubmit={(e) => void handleAddHomework(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs h-fit">
              <h3 className="text-sm font-bold text-slate-900">Assign Class Homework</h3>
              <input required placeholder="Subject" value={hwSubject} onChange={(e) => setHwSubject(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <input required placeholder="Assignment title" value={hwTitle} onChange={(e) => setHwTitle(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <textarea required rows={3} placeholder="Instructions & textbook page numbers…" value={hwDesc} onChange={(e) => setHwDesc(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <input type="date" required value={hwDue} onChange={(e) => setHwDue(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
              <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Publish Homework</button>
            </form>
          )}
        </div>
      )}

      {section === 'exams' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-slate-700" />
                <select
                  aria-label="Select exam term"
                  value={activeExam?.id ?? ''}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold"
                >
                  {examTerms.map((t) => (
                    <option key={t.id} value={t.id}>{t.title} — {t.subjectName} ({t.classBatchName}) [{t.status}]</option>
                  ))}
                </select>
              </div>
              {activeExam && (
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase border border-slate-300 bg-slate-50">
                    {activeExam.status}
                  </span>
                  {activeExam.status !== 'published' && canPublishExams && (
                    <button
                      type="button"
                      onClick={() => void onPublishExam(activeExam.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#c8fb73] text-[#1e2220] border border-[#1e2220]"
                    >
                      Publish to Parents
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeExam ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 font-mono-num">
                  Max Marks: {activeExam.maxMarks} · Pass Marks: {activeExam.passMarks} · Date: {activeExam.examDate}
                  {activeExam.status !== 'published' && ' · Hidden from Parents until Principal/Owner publishes.'}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Marks</th>
                        <th className="py-2 px-3">Absent</th>
                        <th className="py-2 px-3">Remarks</th>
                        <th className="py-2 px-3">Provisional PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {examRoster.map((s) => {
                        const row = marksDraft[s.id] ?? { val: '', absent: false, remarks: '' };
                        const existingMark = examMarks.find((m) => m.examTermId === activeExam.id && m.studentId === s.id);
                        return (
                          <tr key={s.id}>
                            <td className="py-2 px-3 font-semibold">{s.studentName} <span className="font-mono-num text-[10px] text-slate-500">({s.admissionNo})</span></td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={0}
                                max={activeExam.maxMarks}
                                disabled={!canEnterMarks || activeExam.status === 'published' || row.absent}
                                value={row.absent ? '' : row.val}
                                onChange={(e) => setMarksDraft((p) => ({ ...p, [s.id]: { ...row, val: e.target.value } }))}
                                className="w-20 px-2 py-1 border border-slate-200 rounded font-mono-num"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="checkbox"
                                aria-label={`Absent toggle for ${s.studentName}`}
                                disabled={!canEnterMarks || activeExam.status === 'published'}
                                checked={row.absent}
                                onChange={(e) => setMarksDraft((p) => ({ ...p, [s.id]: { ...row, absent: e.target.checked } }))}
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                disabled={!canEnterMarks || activeExam.status === 'published'}
                                value={row.remarks}
                                onChange={(e) => setMarksDraft((p) => ({ ...p, [s.id]: { ...row, remarks: e.target.value } }))}
                                placeholder="Teacher comment"
                                className="w-full px-2 py-1 border border-slate-200 rounded"
                              />
                            </td>
                            <td className="py-2 px-3">
                              {existingMark && onDownloadReportCardPdf ? (
                                <button
                                  type="button"
                                  onClick={() => void onDownloadReportCardPdf(s.id, activeExam.id)}
                                  className="inline-flex items-center gap-1 text-slate-800 underline font-semibold"
                                >
                                  <Download className="w-3 h-3" /> {existingMark.grade}
                                </button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {canEnterMarks && activeExam.status !== 'published' && examRoster.length > 0 && (
                  <div className="flex justify-end">
                    <button type="button" onClick={() => void handleSaveMarks()} className="px-4 py-2 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg">
                      Save Draft Marks
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Create an exam term to start recording student marks.</p>
            )}
          </div>

          {canWriteAcademics && (
            <form onSubmit={(e) => void handleCreateExam(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs h-fit">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-4 h-4" /> Create Assessment Term
              </h3>
              <input required placeholder="e.g. Pre-Board Exam 1" value={exTitle} onChange={(e) => setExTitle(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <input required placeholder="Subject" value={exSubject} onChange={(e) => setExSubject(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" min={1} max={1000} required placeholder="Max marks" value={exMax} onChange={(e) => setExMax(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
                <input type="number" min={0} max={1000} required placeholder="Pass marks" value={exPass} onChange={(e) => setExPass(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">Create Draft Exam</button>
            </form>
          )}
        </div>
      )}

      {section === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CalendarDays className="w-4 h-4" /> Academic Calendar & Holidays ({activeSessionLabel})
              </h2>
              <span className="text-xs font-mono-num text-slate-500">{academicEvents.length} scheduled</span>
            </div>
            <div className="space-y-2.5 text-xs">
              {academicEvents.map((ev) => (
                <div key={ev.id} className="p-3 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                          ev.eventType === 'Holiday'
                            ? 'bg-[#ffb8a8] text-[#1e2220] border-[#1e2220]'
                            : ev.eventType === 'Exam'
                              ? 'bg-[#dcd6ff] text-[#1e2220] border-[#1e2220]'
                              : 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                        }`}
                      >
                        {ev.eventType}
                      </span>
                      <strong className="text-slate-900">{ev.title}</strong>
                    </div>
                    {ev.description && <p className="text-slate-600 mt-1">{ev.description}</p>}
                  </div>
                  <div className="font-mono-num text-slate-600 shrink-0">
                    {ev.eventDate}
                    {ev.endDate !== ev.eventDate ? ` → ${ev.endDate}` : ''}
                    {ev.affectsAttendance ? ' · Holiday lock notice' : ''}
                  </div>
                </div>
              ))}
              {academicEvents.length === 0 && (
                <div className="p-6 text-center text-slate-500">No academic calendar events recorded for this session yet.</div>
              )}
            </div>
          </div>

          {canWriteAcademics && onCreateAcademicEvent && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFeedback(null);
                void onCreateAcademicEvent({
                  sessionLabel: activeSessionLabel,
                  title: evTitle.trim(),
                  eventType: evType,
                  eventDate: evDate,
                  endDate: evEndDate || evDate,
                  affectsAttendance: evType === 'Holiday',
                  description: evDesc.trim() || undefined,
                }).then((ok) => {
                  if (!ok) {
                    setFeedback({ ok: false, text: getLastError?.() || 'Unable to add calendar event.' });
                  } else {
                    setEvTitle('');
                    setEvDesc('');
                    setFeedback({ ok: true, text: 'Calendar event added & visible on Family portal.' });
                  }
                });
              }}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5 text-xs h-fit"
            >
              <h3 className="text-sm font-bold text-slate-900">Schedule Calendar Event</h3>
              <input
                required
                placeholder="Event or Holiday title"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
              />
              <select
                aria-label="Event category"
                value={evType}
                onChange={(e) => setEvType(e.target.value as AcademicEventType)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="Holiday">Holiday (attendance optional notice)</option>
                <option value="Exam">Exam</option>
                <option value="PTM">PTM</option>
                <option value="Workshop">Workshop</option>
                <option value="Event">Event</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  required
                  aria-label="Event start date"
                  value={evDate}
                  onChange={(e) => {
                    setEvDate(e.target.value);
                    if (evEndDate < e.target.value) setEvEndDate(e.target.value);
                  }}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num"
                />
                <input
                  type="date"
                  required
                  aria-label="Event end date"
                  value={evEndDate}
                  onChange={(e) => setEvEndDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Notes for parents & teachers…"
                value={evDesc}
                onChange={(e) => setEvDesc(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
              />
              <button type="submit" className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg">
                Save Calendar Event
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
