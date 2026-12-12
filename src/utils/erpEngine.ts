export interface InstituteModuleEntitlements {
  admissions: boolean;
  fees: boolean;
  students: boolean;
  academics: boolean;
  operations: boolean;
  parent: boolean;
}

export function defaultModuleEntitlements(): InstituteModuleEntitlements {
  return {
    admissions: true,
    fees: true,
    students: true,
    academics: true,
    operations: true,
    parent: true,
  };
}

export type ErpClassMode = 'School' | 'Coaching';

export interface ErpClassBatchRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  mode: ErpClassMode;
  name: string;
  code: string;
  capacity: number;
  annualFeeInr: number;
  homeroomTeacher?: string;
  createdAt: string;
}

export type ErpStudentStatus = 'active' | 'promoted' | 'transferred' | 'withdrawn' | 'graduated';

export interface ErpStudentRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  classBatchId?: string;
  originLeadId?: string;
  admissionNo: string;
  studentName: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail?: string;
  sessionLabel: string;
  classBatchName: string;
  rollNo?: string;
  status: ErpStudentStatus;
  enrolledAt: string;
  updatedAt: string;
}

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';

export interface ErpAttendanceEntry {
  studentId: string;
  studentName: string;
  admissionNo: string;
  status: AttendanceStatus;
  note: string;
}

export interface ErpAttendanceSessionRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  classBatchId: string;
  classBatchName: string;
  schoolDate: string;
  sessionLabel: string;
  status: 'draft' | 'submitted';
  markedBy: string;
  lastCorrectionReason?: string;
  updatedAt: string;
  entries: ErpAttendanceEntry[];
}

export type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export interface ErpTimetableSlotRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  classBatchId: string;
  classBatchName: string;
  dayOfWeek: DayOfWeek;
  periodNo: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  teacherName: string;
  room: string;
}

export interface ErpSubstitutionRecord {
  id: string;
  instituteId: string;
  slotId: string;
  classBatchId: string;
  classBatchName: string;
  dayOfWeek: DayOfWeek;
  periodNo: number;
  subjectName: string;
  substituteDate: string;
  originalTeacher: string;
  substituteTeacher: string;
  reason: string;
  createdAt: string;
}

export interface ErpHomeworkRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  classBatchId: string;
  classBatchName: string;
  subjectName: string;
  title: string;
  description: string;
  dueDate: string;
  assignedBy: string;
  createdAt: string;
}

export type ExamPublishStatus = 'draft' | 'moderated' | 'published';

export interface ErpExamTermRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  sessionLabel: string;
  classBatchId: string;
  classBatchName: string;
  title: string;
  subjectName: string;
  examDate: string;
  maxMarks: number;
  passMarks: number;
  status: ExamPublishStatus;
  publishedBy?: string;
  publishedAt?: string;
}

export interface ErpExamMarkRecord {
  id: string;
  instituteId: string;
  examTermId: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  marksObtained: number | null;
  isAbsent: boolean;
  grade: string;
  remarks: string;
  updatedAt: string;
}

export interface ErpStaffLeaveRecord {
  id: string;
  instituteId: string;
  branchId?: string;
  staffName: string;
  staffEmail: string;
  leaveType: 'Casual' | 'Medical' | 'Academic Duty' | 'Earned';
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface ErpLibraryBookRecord {
  id: string;
  instituteId: string;
  isbn: string;
  title: string;
  author: string;
  category: string;
  totalCopies: number;
  availableCopies: number;
}

export interface ErpLibraryLoanRecord {
  id: string;
  instituteId: string;
  bookId: string;
  bookTitle: string;
  borrowerStudentId: string;
  borrowerName: string;
  issuedDate: string;
  dueDate: string;
  returnedDate?: string;
  status: 'issued' | 'returned' | 'overdue';
}

export interface ErpTransportRouteRecord {
  id: string;
  instituteId: string;
  routeCode: string;
  routeName: string;
  vehicleNo: string;
  driverName: string;
  driverPhone: string;
  capacity: number;
  monthlyFeeInr: number;
}

export interface ErpTransportAllocationRecord {
  id: string;
  instituteId: string;
  routeId: string;
  routeCode: string;
  routeName: string;
  studentId: string;
  studentName: string;
  stopName: string;
  status: 'active' | 'ended';
  assignedAt: string;
}

export function normalizeAdmissionNo(sequence: number, sessionLabel: string): string {
  const digits = (sessionLabel || '2026-27').replace(/\D/g, '').slice(0, 4) || '2627';
  const shortYear = digits.length >= 4 ? `${digits.slice(2, 4)}${digits.slice(4, 6) || '27'}` : digits;
  return `EY-${shortYear.slice(0, 4)}-${String(Math.max(1, Math.trunc(sequence))).padStart(3, '0')}`;
}

export function computeIndianGrade(
  marksObtained: number | null,
  maxMarks: number,
  passMarks: number,
  isAbsent: boolean,
): string {
  if (isAbsent || marksObtained === null) return 'ABS';
  if (!Number.isFinite(marksObtained) || !Number.isFinite(maxMarks) || maxMarks <= 0) return 'NA';
  if (marksObtained < passMarks) return 'E';
  const pct = (marksObtained / maxMarks) * 100;
  if (pct >= 91) return 'A1';
  if (pct >= 81) return 'A2';
  if (pct >= 71) return 'B1';
  if (pct >= 61) return 'B2';
  if (pct >= 51) return 'C1';
  if (pct >= 41) return 'C2';
  return 'D';
}

export function validateExamMarkInput(
  marksObtained: number | null,
  isAbsent: boolean,
  maxMarks: number,
): number | null {
  if (isAbsent) return null;
  if (marksObtained === null || !Number.isFinite(marksObtained)) {
    throw new Error('Marks must be a finite number when student is not marked absent.');
  }
  const rounded = Math.round(marksObtained * 100) / 100;
  if (rounded < 0 || rounded > maxMarks) {
    throw new Error(`Marks (${rounded}) must be between 0 and max marks (${maxMarks}).`);
  }
  return rounded;
}

export function detectTimetableConflict(
  existingSlots: ErpTimetableSlotRecord[],
  candidate: {
    id?: string;
    instituteId: string;
    sessionLabel: string;
    classBatchId: string;
    dayOfWeek: DayOfWeek;
    periodNo: number;
    teacherName: string;
  },
): { kind: 'class_slot_taken' | 'teacher_busy'; conflictingSlot: ErpTimetableSlotRecord } | null {
  const normalizedTeacher = candidate.teacherName.trim().toLowerCase();
  for (const slot of existingSlots) {
    if (candidate.id && slot.id === candidate.id) continue;
    if (
      slot.instituteId !== candidate.instituteId ||
      slot.sessionLabel !== candidate.sessionLabel ||
      slot.dayOfWeek !== candidate.dayOfWeek ||
      slot.periodNo !== candidate.periodNo
    ) {
      continue;
    }
    if (slot.classBatchId === candidate.classBatchId) {
      return { kind: 'class_slot_taken', conflictingSlot: slot };
    }
    if (normalizedTeacher && slot.teacherName.trim().toLowerCase() === normalizedTeacher) {
      return { kind: 'teacher_busy', conflictingSlot: slot };
    }
  }
  return null;
}

export interface StudentAttendanceSummary {
  totalDays: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  ratePct: number;
  recent: Array<{ schoolDate: string; status: AttendanceStatus; classBatchName: string; note: string }>;
}

export function summarizeAttendanceForStudent(
  studentId: string,
  sessions: ErpAttendanceSessionRecord[],
): StudentAttendanceSummary {
  const recent: StudentAttendanceSummary['recent'] = [];
  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;

  const sorted = [...sessions].sort((a, b) => b.schoolDate.localeCompare(a.schoolDate));
  for (const sess of sorted) {
    const match = sess.entries.find((e) => e.studentId === studentId);
    if (!match) continue;
    if (match.status === 'present') present += 1;
    else if (match.status === 'absent') absent += 1;
    else if (match.status === 'late') late += 1;
    else if (match.status === 'excused') excused += 1;

    if (recent.length < 15) {
      recent.push({
        schoolDate: sess.schoolDate,
        status: match.status,
        classBatchName: sess.classBatchName,
        note: match.note,
      });
    }
  }

  const totalDays = present + absent + late + excused;
  const attended = present + late;
  const ratePct = totalDays > 0 ? Math.round((attended / totalDays) * 100) : 0;
  return { totalDays, present, absent, late, excused, ratePct, recent };
}

export function filterPublishedReportCardsForStudent(
  terms: ErpExamTermRecord[],
  marks: ErpExamMarkRecord[],
  studentId: string,
): Array<{ term: ErpExamTermRecord; mark: ErpExamMarkRecord }> {
  const markByTerm = new Map(
    marks.filter((m) => m.studentId === studentId).map((m) => [m.examTermId, m]),
  );
  return terms
    .filter((t) => t.status === 'published' && markByTerm.has(t.id))
    .map((t) => ({ term: t, mark: markByTerm.get(t.id)! }));
}
