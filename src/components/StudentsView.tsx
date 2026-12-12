import React, { useMemo, useState } from 'react';
import { Download, GraduationCap, Plus, Search, Users, ArrowRightLeft, BookOpen, ShieldCheck } from 'lucide-react';
import { computeFeeDue, formatINR, normalizeIndianMobile, type FeeAccountRecord } from '../utils/revenueLogic';
import { neutralizeSpreadsheetFormula } from '../utils/accountingPayrollEngine';
import {
  filterPublishedReportCardsForStudent,
  summarizeAttendanceForStudent,
  type ErpAttendanceSessionRecord,
  type ErpClassBatchRecord,
  type ErpExamMarkRecord,
  type ErpExamTermRecord,
  type ErpStudentRecord,
  type ErpStudentStatus,
} from '../utils/erpEngine';

interface StudentsViewProps {
  instituteId: string;
  instituteSegment: string;
  activeSessionLabel?: string;
  sessions?: Array<{ id: string; label: string; active: boolean }>;
  classesBatches: ErpClassBatchRecord[];
  students: ErpStudentRecord[];
  feeAccounts: FeeAccountRecord[];
  attendanceSessions: ErpAttendanceSessionRecord[];
  examTerms: ErpExamTermRecord[];
  examMarks: ErpExamMarkRecord[];
  canWrite: boolean;
  canPromote: boolean;
  onCreateClassBatch: (payload: {
    name: string;
    capacity: number;
    annualFeeInr: number;
    homeroomTeacher: string;
    sessionLabel: string;
  }) => Promise<boolean>;
  onCreateStudent: (payload: {
    studentName: string;
    guardianName: string;
    guardianPhone: string;
    classBatchId?: string;
    sessionLabel: string;
  }) => Promise<boolean>;
  onUpdateStudentStatus: (
    studentId: string,
    payload: { status: ErpStudentStatus; classBatchId?: string; sessionLabel?: string; reason?: string },
  ) => Promise<boolean>;
  onBulkPromoteStudents?: (payload: {
    studentIds: string[];
    targetClassBatchId: string;
    targetSessionLabel: string;
    reason?: string;
  }) => Promise<{ promotedCount: number; skippedCount: number } | null>;
  getLastError?: () => string | null;
}

export const StudentsView: React.FC<StudentsViewProps> = ({
  instituteSegment,
  activeSessionLabel = '2026-27',
  sessions = [],
  classesBatches,
  students,
  feeAccounts,
  attendanceSessions,
  examTerms,
  examMarks,
  canWrite,
  canPromote,
  onCreateClassBatch,
  onCreateStudent,
  onUpdateStudentStatus,
  onBulkPromoteStudents,
  getLastError,
}) => {
  const isCoaching = instituteSegment === 'Coaching' || instituteSegment === 'Skill Institute';
  const unitLabel = isCoaching ? 'Batch' : 'Class / Section';
  const unitsLabel = isCoaching ? 'Courses & Batches' : 'Classes & Sections';

  const [subTab, setSubTab] = useState<'directory' | 'classes'>('directory');
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ErpStudentStatus>('all');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(students[0]?.id ?? null);
  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [showClassModal, setShowClassModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkTargetClassId, setBulkTargetClassId] = useState(classesBatches[0]?.id ?? '');
  const [bulkTargetSession, setBulkTargetSession] = useState(sessions.find((s) => !s.active)?.label || '2027-28');
  const [bulkReason, setBulkReason] = useState('Annual session promotion');
  const [bulkBanner, setBulkBanner] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [promoteClassId, setPromoteClassId] = useState('');
  const [promoteReason, setPromoteReason] = useState('');

  // New Student Form
  const [stuName, setStuName] = useState('');
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [stuClassId, setStuClassId] = useState(classesBatches[0]?.id ?? '');

  // New Class/Batch Form
  const [clsName, setClsName] = useState('');
  const [clsCap, setClsCap] = useState('40');
  const [clsFee, setClsFee] = useState('48000');
  const [clsTeacher, setClsTeacher] = useState('');

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (classFilter !== 'all' && s.classBatchId !== classFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.studentName.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q) ||
        s.guardianName.toLowerCase().includes(q) ||
        s.guardianPhone.toLowerCase().includes(q)
      );
    });
  }, [students, classFilter, statusFilter, search]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? filteredStudents[0] ?? null,
    [students, selectedStudentId, filteredStudents],
  );

  const selectedStudentContext = useMemo(() => {
    if (!selectedStudent) return null;
    const stuDigits = normalizeIndianMobile(selectedStudent.guardianPhone);
    const linkedFees = feeAccounts.filter(
      (f) =>
        normalizeIndianMobile(f.phone) === stuDigits &&
        f.studentName.trim().toLowerCase() === selectedStudent.studentName.trim().toLowerCase(),
    );
    const totalOutstanding = linkedFees.reduce((sum, f) => sum + computeFeeDue(f), 0);
    const attendance = summarizeAttendanceForStudent(selectedStudent.id, attendanceSessions);
    const reports = filterPublishedReportCardsForStudent(examTerms, examMarks, selectedStudent.id);
    return { linkedFees, totalOutstanding, attendance, reports };
  }, [selectedStudent, feeAccounts, attendanceSessions, examTerms, examMarks]);

  const activeCountByClass = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of students) {
      if (s.classBatchId && s.status === 'active') {
        map.set(s.classBatchId, (map.get(s.classBatchId) ?? 0) + 1);
      }
    }
    return map;
  }, [students]);

  async function submitNewStudent(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const ok = await onCreateStudent({
      studentName: stuName.trim(),
      guardianName: gName.trim(),
      guardianPhone: gPhone.trim(),
      classBatchId: stuClassId || undefined,
      sessionLabel: '2026-27',
    });
    if (!ok) {
      setFormError(getLastError?.() || 'Unable to enroll student. Check guardian mobile format and capacity.');
      return;
    }
    setStuName('');
    setGName('');
    setGPhone('');
    setShowEnrollModal(false);
  }

  async function submitNewClass(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const ok = await onCreateClassBatch({
      name: clsName.trim(),
      capacity: Math.max(1, Number(clsCap) || 40),
      annualFeeInr: Math.max(0, Number(clsFee) || 0),
      homeroomTeacher: clsTeacher.trim(),
      sessionLabel: activeSessionLabel,
    });
    if (!ok) {
      setFormError(getLastError?.() || 'Unable to save cohort.');
      return;
    }
    setClsName('');
    setClsTeacher('');
    setShowClassModal(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <span className="nx-kicker">CANONICAL STUDENT INFORMATION SYSTEM · {instituteSegment.toUpperCase()} MODE</span>
          <h1 className="text-xl font-bold text-slate-900 mt-1">Students & {unitsLabel}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            One canonical student record connecting admissions, attendance, report cards, and fee ledger without duplicating student profiles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('directory')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
              subTab === 'directory'
                ? 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Student Directory ({students.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('classes')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
              subTab === 'classes'
                ? 'bg-[#c8fb73] text-[#1e2220] border-[#1e2220]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {unitsLabel} ({classesBatches.length})
          </button>
          {canPromote && onBulkPromoteStudents && selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setShowBulkModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#1e2220] bg-[#c8fb73] text-[#1e2220] rounded-lg"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              Promote Selected ({selectedIds.length})
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                if (subTab === 'classes') setShowClassModal(true);
                else setShowEnrollModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D]"
            >
              <Plus className="w-3.5 h-3.5" />
              {subTab === 'classes' ? `Add ${unitLabel}` : 'Enroll Student'}
            </button>
          )}
        </div>
      </div>

      {bulkBanner && (
        <div role="status" className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900">
          {bulkBanner}
        </div>
      )}

      {subTab === 'classes' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {classesBatches.map((cls) => {
            const occupied = activeCountByClass.get(cls.id) ?? 0;
            const pct = Math.min(100, Math.round((occupied / Math.max(1, cls.capacity)) * 100));
            return (
              <div key={cls.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono-num text-slate-500">
                      {cls.code} · {cls.sessionLabel}
                    </div>
                    <h2 className="text-sm font-bold text-slate-900">{cls.name}</h2>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-300 bg-slate-50">
                    {cls.mode}
                  </span>
                </div>
                <div className="text-xs text-slate-600 space-y-1">
                  <div>Lead / Class Teacher: <strong>{cls.homeroomTeacher || 'Unassigned'}</strong></div>
                  <div className="font-mono-num">Annual Fee Benchmark: <strong>{formatINR(cls.annualFeeInr)}</strong></div>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-mono-num">
                    <span>Active Seats</span>
                    <strong>{occupied} / {cls.capacity}</strong>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                    <div className="h-full bg-[#c8fb73]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setClassFilter(cls.id);
                    setSubTab('directory');
                  }}
                  className="text-xs font-semibold text-slate-800 underline"
                >
                  View roster ({occupied})
                </button>
              </div>
            );
          })}
          {classesBatches.length === 0 && (
            <div className="col-span-full bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No {unitsLabel.toLowerCase()} configured yet for this institute.
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap gap-2 items-center justify-between">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search student, admission no, guardian…"
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <select
                aria-label={`Filter by ${unitLabel}`}
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">All {unitsLabel}</option>
                {classesBatches.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by student lifecycle status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | ErpStudentStatus)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="promoted">Promoted</option>
                <option value="transferred">Transferred</option>
                <option value="withdrawn">Withdrawn</option>
                <option value="graduated">Graduated</option>
              </select>
              <button
                type="button"
                disabled={filteredStudents.length === 0}
                onClick={() => {
                  const headers = ['Admission No', 'Student', 'Class/Batch', 'Session', 'Guardian', 'Phone', 'Status'];
                  const rows = filteredStudents.map((s) =>
                    [
                      neutralizeSpreadsheetFormula(s.admissionNo),
                      neutralizeSpreadsheetFormula(s.studentName),
                      neutralizeSpreadsheetFormula(s.classBatchName),
                      neutralizeSpreadsheetFormula(s.sessionLabel),
                      neutralizeSpreadsheetFormula(s.guardianName),
                      neutralizeSpreadsheetFormula(s.guardianPhone),
                      neutralizeSpreadsheetFormula(s.status),
                    ].join(','),
                  );
                  const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'eduyield-students-roster.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>

            <div className="sm:hidden divide-y divide-slate-100">
              {filteredStudents.map((stu) => {
                const isSelected = selectedStudent?.id === stu.id;
                const isChecked = selectedIds.includes(stu.id);
                return (
                  <div
                    key={stu.id}
                    onClick={() => setSelectedStudentId(stu.id)}
                    className={`w-full text-left p-3.5 space-y-1 transition-colors cursor-pointer ${isSelected ? 'bg-[#f6f7f1]' : 'bg-white'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-mono-num text-[11px] font-semibold text-slate-500">
                        {canPromote && onBulkPromoteStudents && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${stu.studentName}`}
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, stu.id] : prev.filter((x) => x !== stu.id),
                              )
                            }
                          />
                        )}
                        {stu.admissionNo} · {stu.sessionLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border border-slate-300 bg-white">
                        {stu.status}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900">{stu.studentName}</div>
                    <div className="text-xs text-slate-700">{stu.classBatchName}</div>
                    <div className="text-xs text-slate-500 font-mono-num">{stu.guardianName} · {stu.guardianPhone}</div>
                  </div>
                );
              })}
              {filteredStudents.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">No students match your current filter.</div>
              )}
            </div>

            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    {canPromote && onBulkPromoteStudents && (
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          aria-label="Select all visible students"
                          checked={
                            filteredStudents.length > 0 && filteredStudents.every((s) => selectedIds.includes(s.id))
                          }
                          onChange={(e) =>
                            setSelectedIds(e.target.checked ? filteredStudents.map((s) => s.id) : [])
                          }
                        />
                      </th>
                    )}
                    <th className="py-2.5 px-3 font-semibold">Adm No.</th>
                    <th className="py-2.5 px-3 font-semibold">Student</th>
                    <th className="py-2.5 px-3 font-semibold">{unitLabel}</th>
                    <th className="py-2.5 px-3 font-semibold">Guardian</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((stu) => {
                    const isSelected = selectedStudent?.id === stu.id;
                    const isChecked = selectedIds.includes(stu.id);
                    return (
                      <tr
                        key={stu.id}
                        onClick={() => setSelectedStudentId(stu.id)}
                        className={`cursor-pointer transition-colors ${isSelected ? 'bg-[#f6f7f1]' : 'hover:bg-slate-50'}`}
                      >
                        {canPromote && onBulkPromoteStudents && (
                          <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${stu.studentName} for promotion`}
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, stu.id] : prev.filter((x) => x !== stu.id),
                                )
                              }
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-3 font-mono-num font-semibold text-slate-900">
                          <div>{stu.admissionNo}</div>
                          <div className="text-[10px] text-slate-400">{stu.sessionLabel}</div>
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{stu.studentName}</td>
                        <td className="py-2.5 px-3 text-slate-700">{stu.classBatchName}</td>
                        <td className="py-2.5 px-3 text-slate-600">
                          <div>{stu.guardianName}</div>
                          <div className="font-mono-num text-[11px] text-slate-500">{stu.guardianPhone}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border border-slate-300 bg-white">
                            {stu.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredStudents.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500">
                        No students match your current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <aside className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            {selectedStudent && selectedStudentContext ? (
              <>
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="font-mono-num text-[11px] text-slate-500">
                      {selectedStudent.admissionNo} · Roll #{selectedStudent.rollNo || '—'}
                    </div>
                    <h2 className="text-base font-bold text-slate-900">{selectedStudent.studentName}</h2>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {selectedStudent.classBatchName} · Session {selectedStudent.sessionLabel}
                    </div>
                  </div>
                  <GraduationCap className="w-5 h-5 text-slate-700 shrink-0" />
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="text-slate-500">Attendance Rate</div>
                    <div className="text-base font-bold font-mono-num text-slate-900">
                      {selectedStudentContext.attendance.ratePct}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {selectedStudentContext.attendance.totalDays} session(s)
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="text-slate-500">Fee Outstanding</div>
                    <div className="text-base font-bold font-mono-num text-slate-900">
                      {formatINR(selectedStudentContext.totalOutstanding)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {selectedStudentContext.linkedFees.length} account(s)
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> Guardian Contact & Privacy Scope
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-200 text-slate-700 space-y-0.5">
                    <div>Guardian: <strong>{selectedStudent.guardianName}</strong></div>
                    <div className="font-mono-num">Mobile: {selectedStudent.guardianPhone}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1 pt-1">
                      <ShieldCheck className="w-3 h-3" /> Aadhaar & biometrics excluded by policy.
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" /> Published Exam Results ({selectedStudentContext.reports.length})
                  </div>
                  {selectedStudentContext.reports.length === 0 ? (
                    <p className="text-slate-500">No published assessments yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedStudentContext.reports.map(({ term, mark }) => (
                        <div key={term.id} className="p-2 rounded border border-slate-200 flex justify-between font-mono-num">
                          <span>{term.title} ({term.subjectName})</span>
                          <strong>{mark.isAbsent ? 'ABS' : `${mark.marksObtained}/${term.maxMarks}`} ({mark.grade})</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {canPromote && (
                  <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                    <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5" /> Promote / Transfer / Exit Lifecycle
                    </div>
                    <select
                      aria-label={`Target ${unitLabel} for promotion`}
                      value={promoteClassId}
                      onChange={(e) => setPromoteClassId(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Keep current {unitLabel}</option>
                      {classesBatches.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <input
                      value={promoteReason}
                      onChange={(e) => setPromoteReason(e.target.value)}
                      placeholder="Audit note (e.g. Promoted 2027-28 or TC issued)"
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateStudentStatus(selectedStudent.id, {
                            status: 'promoted',
                            classBatchId: promoteClassId || undefined,
                            sessionLabel: promoteClassId ? '2027-28' : undefined,
                            reason: promoteReason || 'Annual academic promotion',
                          })
                        }
                        className="px-2.5 py-1.5 rounded bg-[#c8fb73] text-[#1e2220] font-semibold border border-[#1e2220]"
                      >
                        Promote
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateStudentStatus(selectedStudent.id, {
                            status: 'transferred',
                            reason: promoteReason || 'Transfer certificate issued',
                          })
                        }
                        className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-medium"
                      >
                        Transfer
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateStudentStatus(selectedStudent.id, {
                            status: 'withdrawn',
                            reason: promoteReason || 'Parent requested withdrawal',
                          })
                        }
                        className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-medium"
                      >
                        Withdraw
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-500">Select a student row to inspect connected SIS, attendance, and fee records.</p>
            )}
          </aside>
        </div>
      )}

      {showBulkModal && onBulkPromoteStudents && (
        <div role="dialog" aria-modal="true" aria-label="Bulk Promote Cohort" className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              void onBulkPromoteStudents({
                studentIds: selectedIds,
                targetClassBatchId: bulkTargetClassId || classesBatches[0]?.id || '',
                targetSessionLabel: bulkTargetSession.trim() || '2027-28',
                reason: bulkReason.trim() || undefined,
              }).then((res) => {
                if (!res) {
                  setFormError(getLastError?.() || 'Unable to promote selected students.');
                  return;
                }
                setBulkBanner(
                  `Promoted ${res.promotedCount} student(s) cleanly (skipped ${res.skippedCount}); fee ledgers & history preserved.`,
                );
                setSelectedIds([]);
                setShowBulkModal(false);
              });
            }}
            className="bg-white border border-slate-300 rounded-xl max-w-md w-full p-6 space-y-3"
          >
            <h2 className="text-base font-bold text-slate-900">Bulk Promote Cohort ({selectedIds.length} selected)</h2>
            <p className="text-xs text-slate-600">
              Historical fee accounts, receipts, and past exam marks remain attached without duplicating student IDs.
            </p>
            {formError && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{formError}</p>}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Target {unitLabel}</label>
              <select
                aria-label={`Target ${unitLabel}`}
                required
                value={bulkTargetClassId}
                onChange={(e) => setBulkTargetClassId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Choose destination {unitLabel.toLowerCase()}…</option>
                {classesBatches.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.sessionLabel})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Target Academic Session</label>
              <input
                aria-label="Target academic session"
                required
                value={bulkTargetSession}
                onChange={(e) => setBulkTargetSession(e.target.value)}
                placeholder="e.g. 2027-28"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <input
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Audit reason (optional)"
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowBulkModal(false)} className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg">Confirm Promotion</button>
            </div>
          </form>
        </div>
      )}

      {showEnrollModal && (
        <div role="dialog" aria-modal="true" aria-label="Enroll Student" className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitNewStudent(e)} className="bg-white border border-slate-300 rounded-xl max-w-md w-full p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Direct Canonical Student Enrollment</h2>
            {formError && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{formError}</p>}
            <input required placeholder="Student full name" value={stuName} onChange={(e) => setStuName(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            <input required placeholder="Parent / Guardian name" value={gName} onChange={(e) => setGName(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            <input required placeholder="10-digit Indian mobile (e.g. 9820012345)" value={gPhone} onChange={(e) => setGPhone(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num" />
            <select value={stuClassId} onChange={(e) => setStuClassId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
              <option value="">Assign {unitLabel}…</option>
              {classesBatches.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowEnrollModal(false)} className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg">Create Student Record</button>
            </div>
          </form>
        </div>
      )}

      {showClassModal && (
        <div role="dialog" aria-modal="true" aria-label={`Add ${unitLabel}`} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitNewClass(e)} className="bg-white border border-slate-300 rounded-xl max-w-md w-full p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Create {unitLabel}</h2>
            {formError && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{formError}</p>}
            <input required placeholder={isCoaching ? 'e.g. JEE Dropper Batch B' : 'e.g. Class 9 - Section A'} value={clsName} onChange={(e) => setClsName(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" min={1} max={1000} required placeholder="Seat capacity" value={clsCap} onChange={(e) => setClsCap(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num" />
              <input type="number" min={0} required placeholder="Annual fee INR" value={clsFee} onChange={(e) => setClsFee(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num" />
            </div>
            <input placeholder="Class teacher / batch coordinator" value={clsTeacher} onChange={(e) => setClsTeacher(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowClassModal(false)} className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0F4C3A] rounded-lg">Save {unitLabel}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
