import React, { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  FileSpreadsheet,
  GraduationCap,
  IndianRupee,
  ListChecks,
  Users,
} from 'lucide-react';
import {
  computeAdmissionsMetrics,
  computeFeeMetrics,
  formatINR,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
  type OperatorTask,
} from '../utils/revenueLogic';
import type {
  ErpAttendanceSessionRecord,
  ErpClassBatchRecord,
  ErpExamTermRecord,
  ErpStaffLeaveRecord,
  ErpStudentRecord,
  ErpTimetableSlotRecord,
} from '../utils/erpEngine';
import type { ErpAcademicEventRecord } from '../utils/accountingPayrollEngine';

export type HomeDestination =
  | 'admissions'
  | 'fees'
  | 'tasks'
  | 'reports'
  | 'audit'
  | 'students'
  | 'academics'
  | 'operations';

export function OperationsHome({
  institute,
  leads,
  fees,
  tasks,
  allowed,
  onNavigate,
  onTask,
  activeSessionLabel = '2026-27',
  students = [],
  classesBatches = [],
  attendanceSessions = [],
  timetableSlots = [],
  examTerms = [],
  staffLeaves = [],
  academicEvents = [],
  onboardingProgress,
}: {
  institute: Institute;
  leads: LeadRecord[];
  fees: FeeAccountRecord[];
  tasks: OperatorTask[];
  allowed: string[];
  onNavigate: (tab: HomeDestination) => void;
  onTask: (id: string) => void;
  activeSessionLabel?: string;
  students?: ErpStudentRecord[];
  classesBatches?: ErpClassBatchRecord[];
  attendanceSessions?: ErpAttendanceSessionRecord[];
  timetableSlots?: ErpTimetableSlotRecord[];
  examTerms?: ErpExamTermRecord[];
  staffLeaves?: ErpStaffLeaveRecord[];
  academicEvents?: ErpAcademicEventRecord[];
  onboardingProgress?: { completed: number; total: number };
}) {
  const [scope, setScope] = useState<'all' | 'admissions' | 'fees'>('all');
  const pending = tasks.filter((t) => t.status === 'Pending');
  const queue = pending
    .filter((t) => allowed.includes('tasks') && (scope === 'all' || t.desk === scope))
    .sort(
      (a, b) =>
        Number(b.elapsedMinutes > b.slaMinutes) - Number(a.elapsedMinutes > a.slaMinutes) ||
        { Urgent: 0, High: 1, Normal: 2 }[a.priority] - { Urgent: 0, High: 1, Normal: 2 }[b.priority] ||
        a.dueAt.localeCompare(b.dueAt),
    );
  const fm = computeFeeMetrics(fees);
  const am = computeAdmissionsMetrics(leads, institute.monthlyAdSpend);
  const date = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
  const overdue = pending.filter((t) => t.elapsedMinutes > t.slaMinutes).length;

  // Academic & faculty telemetry for Teacher / Principal / Owner
  const todayIso = new Date().toISOString().slice(0, 10);
  const istWeekdayShort = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(
    new Date(),
  );
  const todaySlots = timetableSlots.filter((s) => s.dayOfWeek === istWeekdayShort);
  const activeStudentsCount = students.filter((s) => s.status === 'active' || s.status === 'promoted').length;
  const markedClassIdsToday = new Set(
    attendanceSessions.filter((s) => s.schoolDate === todayIso).map((s) => s.classBatchId),
  );
  const pendingAttendanceCount = classesBatches.filter((c) => !markedClassIdsToday.has(c.id)).length;
  const draftExamsCount = examTerms.filter((t) => t.status === 'draft').length;
  const pendingLeavesCount = staffLeaves.filter((l) => l.status === 'pending').length;
  const upcomingEventsCount = academicEvents.filter((e) => e.endDate >= todayIso).length;

  const destinationCards = (
    [
      {
        tab: 'admissions',
        Icon: Users,
        title: 'Manage enquiries',
        text: 'Review families, update stages and schedule visits.',
      },
      {
        tab: 'fees',
        Icon: IndianRupee,
        title: 'Review accounts',
        text: 'Record payments and investigate discrepancies.',
      },
      {
        tab: 'students',
        Icon: GraduationCap,
        title: 'Student directory',
        text: 'Inspect student profiles, cohorts and session promotions.',
      },
      {
        tab: 'academics',
        Icon: ClipboardCheck,
        title: 'Academics & attendance',
        text: 'Mark rosters, check schedules, homework and report cards.',
      },
      {
        tab: 'operations',
        Icon: BookOpen,
        title: 'Campus & finance desk',
        text: 'Handle leaves, library, transport and accounting ledger.',
      },
      {
        tab: 'audit',
        Icon: FileSpreadsheet,
        title: 'Bring in records',
        text: 'Map and validate your existing spreadsheet.',
      },
    ] as const
  )
    .filter((v) => allowed.includes(v.tab))
    .slice(0, 4);

  const allowedDeskFilters: Array<'all' | 'admissions' | 'fees'> = ['all'];
  if (allowed.includes('admissions')) allowedDeskFilters.push('admissions');
  if (allowed.includes('fees')) allowedDeskFilters.push('fees');

  return (
    <div className="nx-home">
      <header className="nx-home-title">
        <div>
          <div className="nx-kicker">
            <CalendarCheck size={15} />
            {date} · {institute.city} · Session {activeSessionLabel}
          </div>
          <h1>Let's get to work.</h1>
          <p>
            {institute.name} <span>·</span> Your daily operations
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onboardingProgress && onboardingProgress.total > 0 && onboardingProgress.completed < onboardingProgress.total && allowed.includes('audit') && (
            <button className="nx-outline" onClick={() => onNavigate('audit')}>
              <CheckCircle2 size={16} /> Setup {onboardingProgress.completed}/{onboardingProgress.total}
            </button>
          )}
          {allowed.includes('reports') && (
            <button className="nx-outline" onClick={() => onNavigate('reports')}>
              <BarChart3 size={17} /> View reports
            </button>
          )}
        </div>
      </header>

      <div className="nx-home-grid">
        <section className="nx-inbox">
          <header>
            <div>
              <span className="nx-kicker">WORK INBOX</span>
              <h2>
                {allowed.includes('tasks')
                  ? `${pending.length} open ${pending.length === 1 ? 'task' : 'tasks'}`
                  : 'Your workspace'}
              </h2>
              <p>
                {allowed.includes('tasks')
                  ? overdue
                    ? `${overdue} past their response target. Start with those.`
                    : 'Your queue is up to date.'
                  : 'Choose a desk to continue.'}
              </p>
            </div>
            {allowed.includes('tasks') && (
              <button className="nx-outline" onClick={() => onNavigate('tasks')}>
                All tasks <ArrowRight size={16} />
              </button>
            )}
          </header>
          {allowed.includes('tasks') && (
            <>
              {allowedDeskFilters.length > 1 && (
                <nav className="nx-switch" aria-label="Inbox desk">
                  {allowedDeskFilters.map((v) => (
                    <button key={v} aria-pressed={scope === v} onClick={() => setScope(v)}>
                      {v === 'all' ? 'Everything' : v === 'admissions' ? 'Admissions' : 'Fees'}
                    </button>
                  ))}
                </nav>
              )}
              <div className="nx-queue">
                {queue.length ? (
                  queue.slice(0, 6).map((t) => (
                    <button className="nx-queue-row" key={t.id} onClick={() => onTask(t.id)}>
                      <span className={'nx-task-symbol ' + (t.elapsedMinutes > t.slaMinutes ? 'is-late' : '')}>
                        {t.elapsedMinutes > t.slaMinutes ? <Clock3 size={18} /> : <ListChecks size={18} />}
                      </span>
                      <span className="nx-row-copy">
                        <b>{t.title}</b>
                        <small>
                          {t.studentName} · {t.channel} · {t.assignee}
                        </small>
                      </span>
                      <span className="nx-task-status">
                        {t.elapsedMinutes > t.slaMinutes ? 'Overdue' : t.priority}
                      </span>
                      <ArrowRight size={17} />
                    </button>
                  ))
                ) : (
                  <div className="nx-empty">
                    <CheckCircle2 size={30} />
                    <b>Nothing waiting here.</b>
                    <span>Choose another desk or return later.</span>
                  </div>
                )}
              </div>
            </>
          )}
          <footer>Follow-ups are reviewed and logged by your team. No automatic messages are sent.</footer>
        </section>

        <section className="nx-snapshot">
          <span className="nx-kicker">INSTITUTE SNAPSHOT</span>
          <h2>Where things stand.</h2>
          {allowed.includes('fees') && (
            <button className="nx-snapshot-item" onClick={() => onNavigate('fees')}>
              <span>
                <IndianRupee size={19} /> Outstanding fees
              </span>
              <strong>{formatINR(fm.totalOutstanding)}</strong>
              <small>
                {fm.overdueAccounts} overdue accounts <ArrowRight size={15} />
              </small>
            </button>
          )}
          {allowed.includes('admissions') && (
            <button className="nx-snapshot-item" onClick={() => onNavigate('admissions')}>
              <span>
                <Users size={19} /> Total enquiries
              </span>
              <strong>{am.totalLeads}</strong>
              <small>
                {am.admissionsCount} admitted <ArrowRight size={15} />
              </small>
            </button>
          )}
          {allowed.includes('academics') && (
            <button className="nx-snapshot-item" onClick={() => onNavigate('academics')}>
              <span>
                <ClipboardCheck size={19} /> Today's academics
              </span>
              <strong>
                {todaySlots.length} {todaySlots.length === 1 ? 'period' : 'periods'}
              </strong>
              <small>
                {pendingAttendanceCount} pending attendance · {draftExamsCount} draft exams · {upcomingEventsCount} events{' '}
                <ArrowRight size={15} />
              </small>
            </button>
          )}
          {allowed.includes('students') && (
            <button className="nx-snapshot-item" onClick={() => onNavigate('students')}>
              <span>
                <GraduationCap size={19} /> Active students
              </span>
              <strong>{activeStudentsCount}</strong>
              <small>
                {classesBatches.length} active cohorts{pendingLeavesCount ? ` · ${pendingLeavesCount} leave req` : ''}{' '}
                <ArrowRight size={15} />
              </small>
            </button>
          )}
          {allowed.includes('fees') && (
            <div className="nx-collection">
              <div>
                <span>Recorded collection</span>
                <b>{fm.collectionEfficiency}%</b>
              </div>
              <div className="nx-meter">
                <i style={{ width: `${Math.max(0, Math.min(100, fm.collectionEfficiency))}%` }} />
              </div>
              <small>{formatINR(fm.totalCollected)} recorded in ledger, not gateway verified.</small>
            </div>
          )}
        </section>
      </div>

      <section className="nx-start">
        <div>
          <span className="nx-kicker">GO STRAIGHT TO</span>
          <h2>Pick up where you need to.</h2>
        </div>
        <div>
          {destinationCards.map((v) => (
            <button key={v.tab} onClick={() => onNavigate(v.tab)}>
              <v.Icon size={23} />
              <span>
                <b>{v.title}</b>
                <small>{v.text}</small>
              </span>
              <ArrowRight size={18} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
