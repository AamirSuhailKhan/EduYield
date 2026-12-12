import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Users,
  Wallet,
  ListChecks,
  FileSpreadsheet,
  ShieldCheck,
  Clock3,
  CalendarDays,
  MessageCircle,
  GraduationCap,
  Building2,
  IndianRupee,
  PhoneCall,
  BookOpen,
  Receipt,
  Target,
  RotateCcw,
  ChevronRight,
  Pause,
  Play,
} from 'lucide-react';

type TourDesk = 'admissions' | 'fees' | 'students' | 'academics' | 'operations' | 'tasks';

const stories = [
  {
    name: 'Admissions',
    Icon: Users,
    desk: 'admissions' as TourDesk,
    title: 'From hello to enrolled.',
    person: 'Ananya S.',
    meta: 'NEET foundation · Public /enquire + 5m SLA',
    states: [
      'Awaiting first contact',
      'First contact recorded',
      'Visit scheduled',
      'Sample admission recorded',
    ],
    logs: [
      '09:14 · Captured via public /enquire link (+91 dedupe passed, 5m SLA started)',
      '09:17 · First call logged inside SLA — parent requested campus tour',
      '09:21 · Saturday 11:00 AM campus visit confirmed & assigned',
      '14:30 · Admission recorded — 1-click ready for SIS cohort & Fee Ledger',
    ],
    actions: ['Log first contact', 'Schedule sample visit', 'Mark sample admission'],
    steps: ['Enquiry', 'Contact', 'Visit', 'Admission'],
    initial: 0,
  },
  {
    name: 'Fees',
    Icon: Wallet,
    desk: 'fees' as TourDesk,
    title: 'Every rupee has a record.',
    person: 'Kabir M.',
    meta: 'Class XI · Paise-exact ledger & Family Portal',
    states: [
      '₹12,000 outstanding',
      '₹10,000 outstanding',
      'Sample entry reconciled',
      'Sample receipt ready',
    ],
    logs: [
      '10:02 · Term 2 balance ₹12,000 (instalments & concessions verified)',
      '10:08 · ₹2,000 UPI reference logged — balance updated to ₹10,000',
      '10:15 · UTR reconciled against double-entry cash book ledger',
      '10:16 · Receipt synced to role-isolated Family Portal view',
    ],
    actions: ['Record sample ₹2,000', 'Review sample entry', 'Prepare sample receipt'],
    steps: ['Balance', 'Payment', 'Review', 'Receipt'],
    initial: 0,
  },
  {
    name: 'Daily work',
    Icon: ListChecks,
    desk: 'academics' as TourDesk,
    title: 'Less searching. More doing.',
    person: 'Faculty & counsellor queue',
    meta: 'Admissions, Academics & Operations · RBAC-scoped',
    states: [
      'Response target overdue',
      'Contact reviewed',
      'Outcome logged',
      'Sample task completed',
    ],
    logs: [
      '11:00 · Priority SLA callback & attendance roster surfaced in role inbox',
      '11:02 · Counsellor reviewed guardian notes, language pref & holiday guard',
      '11:05 · Outcome logged cleanly — no unapproved auto-messages dispatched',
      '11:06 · Synced across immutable Audit Log and PostgreSQL tenant ledger',
    ],
    actions: ['Review sample task', 'Log sample outcome', 'Complete sample task'],
    steps: ['Review', 'Contact', 'Outcome', 'Complete'],
    initial: 0,
  },
];

const HERO_TILE_MOTIFS = [
  { Icon: Building2, label: 'K-12 OS', shape: 'form-violet-circle' },
  { Icon: GraduationCap, label: 'COACHING', shape: 'form-lime-pill' },
  { Icon: Users, label: 'ENQUIRY', shape: 'form-peach-arch' },
  { Icon: IndianRupee, label: 'FEES ₹', shape: 'form-forest-badge' },
  { Icon: PhoneCall, label: '5m SLA', shape: 'form-lime-card' },
  { Icon: CalendarDays, label: 'ATTEND', shape: 'form-ivory-card' },
  { Icon: MessageCircle, label: 'PORTAL', shape: 'form-peach-pill' },
  { Icon: BookOpen, label: 'EXAMS', shape: 'form-violet-card' },
  { Icon: Receipt, label: 'LEDGER', shape: 'form-sage-arch' },
  { Icon: Target, label: 'ADMIT', shape: 'form-lime-circle' },
] as const;

const tiles = Array.from({ length: 36 }, (_, idx) => idx);
const orbit = [
  Users,
  MessageCircle,
  CalendarDays,
  GraduationCap,
  Wallet,
  FileSpreadsheet,
  ListChecks,
  ShieldCheck,
];
const featureRows = [
  {
    n: '01',
    title: 'Public /enquire intake, dedupe and 1-click enrol.',
    text: 'Capture enquiries via shareable /enquire links or CSV/Excel inline repair, enforce canonical +91 duplicate guards, hit 5m SLA follow-ups, and convert leads into enrolled SIS students without double entry.',
    Icon: Users,
    tone: 'violet',
    desk: 'admissions' as TourDesk,
    cta: 'Explore Admissions',
    labels: ['Public /enquire + dedupe', '5m SLA callback queue', 'Idempotent Student enrol'],
  },
  {
    n: '02',
    title: 'Paise-exact fee ledgers, concessions and Family Portal.',
    text: 'Manage instalment schedules, approved concessions, refunds, and Principal Holds without rounding errors. Guardians view fee statements, receipts and holiday notices in a child-isolated Family Portal.',
    Icon: Wallet,
    tone: 'lime',
    desk: 'fees' as TourDesk,
    cta: 'Explore Fee Desk',
    labels: ['Concessions & instalments', 'Principal Hold protection', 'Guardian Family Portal'],
  },
  {
    n: '03',
    title: 'Canonical Student SIS, attendance, timetables & exams.',
    text: 'Track batch seat limits, multi-session promotions, holiday-guarded daily attendance, conflict-free teacher timetables, homework, and Draft -> Publish exam report cards for parents.',
    Icon: GraduationCap,
    tone: 'peach',
    desk: 'academics' as TourDesk,
    cta: 'Explore Academics',
    labels: ['Batch capacity & SIS', 'Conflict-free timetable', 'Draft to Published exams'],
  },
  {
    n: '04',
    title: 'Balanced accounts, period locks and isolated payroll.',
    text: 'Run staff leaves, library loans and transport routes alongside balanced Dr = Cr Trial Balance cash books, locked periods, and confidential payroll hidden strictly from faculty and parent roles.',
    Icon: ShieldCheck,
    tone: 'violet',
    desk: 'operations' as TourDesk,
    cta: 'Explore Operations',
    labels: ['Dr = Cr trial balance', 'Accounting period locks', 'Confidential staff payroll'],
  },
];

export function RevenueShowcase({
  onDemo,
  onBook,
  error,
  paused: pausedProp,
  onTogglePause,
}: {
  onDemo: (desk?: TourDesk) => void;
  onBook: () => void;
  error: string | null;
  paused?: boolean;
  onTogglePause?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const tour = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState(0);
  const [progress, setProgress] = useState([0, 0, 0]);
  const [tourAutoPlay, setTourAutoPlay] = useState(true);
  const [tourInView, setTourInView] = useState(false);
  const [localPaused, setLocalPaused] = useState(false);
  const paused = pausedProp ?? localPaused;
  const togglePause = onTogglePause ?? (() => setLocalPaused((v) => !v));
  const [word, setWord] = useState(0);
  const [poppedTile, setPoppedTile] = useState<number | null>(null);
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const story = stories[selected];
  const step = progress[selected];
  const progressPct = Math.round(((step + 1) / 4) * 100);

  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const f = () => setReduced(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);

  useEffect(() => {
    if (paused || reduced) return;
    const id = window.setInterval(() => setWord((n) => (n + 1) % 4), 2600);
    return () => window.clearInterval(id);
  }, [paused, reduced]);

  useEffect(() => {
    if (reduced || paused) {
      document.documentElement.style.removeProperty('--scroll-progress');
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const scrollRatio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      doc.style.setProperty('--scroll-progress', scrollRatio.toFixed(4));

      const h = hero.current;
      const t = tour.current;
      if (h) {
        const r = h.getBoundingClientRect();
        h.style.setProperty(
          '--exit',
          String(Math.max(0, Math.min(1, -r.top / Math.max(r.height, 1)))),
        );
      }
      if (t) {
        const r = t.getBoundingClientRect();
        t.style.setProperty(
          '--tour-in',
          String(
            Math.max(0, Math.min(1, (window.innerHeight - r.top) / (window.innerHeight * 0.72))),
          ),
        );
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
      document.documentElement.style.removeProperty('--scroll-progress');
    };
  }, [paused, reduced]);

  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (reduced || paused || !('IntersectionObserver' in window)) {
      nodes.forEach((n) => n.classList.add('motion-seen'));
      return;
    }

    const revealInView = () => {
      const cutoff = window.innerHeight * 0.96;
      for (const el of nodes) {
        if (!el.classList.contains('motion-seen') && el.getBoundingClientRect().top <= cutoff) {
          el.classList.add('motion-seen');
        }
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('motion-seen');
            observer.unobserve(e.target);
          }
        }
      },
      { threshold: 0.04, rootMargin: '0px 0px -4% 0px' },
    );

    nodes.forEach((e) => observer.observe(e));
    revealInView();
    window.addEventListener('scroll', revealInView, { passive: true });
    window.addEventListener('resize', revealInView);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', revealInView);
      window.removeEventListener('resize', revealInView);
    };
  }, [reduced, paused]);

  useEffect(() => {
    const el = tour.current;
    if (!el || !('IntersectionObserver' in window)) {
      setTourInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setTourInView(entry.isIntersecting);
        }
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!tourAutoPlay || !tourInView || paused || reduced) return;
    const timer = window.setTimeout(() => {
      const currentStep = progress[selected];
      if (currentStep < 3) {
        setProgress((prev) =>
          prev.map((val, idx) => (idx === selected ? Math.min(3, val + 1) : val)),
        );
      } else {
        const nextDesk = (selected + 1) % stories.length;
        if (nextDesk === 0) {
          setProgress([0, 0, 0]);
        }
        setSelected(nextDesk);
      }
    }, 1750);
    return () => window.clearTimeout(timer);
  }, [tourAutoPlay, tourInView, paused, reduced, selected, progress]);

  const isTourAutoRunning = tourAutoPlay && !paused && !reduced;

  const advance = () => {
    setTourAutoPlay(false);
    setProgress((p) => p.map((v, i) => (i === selected ? Math.min(3, v + 1) : v)));
  };
  const reset = () => {
    setTourAutoPlay(false);
    setProgress((p) => p.map((v, i) => (i === selected ? 0 : v)));
  };

  return (
    <div className={`ey-motion-story ${paused || reduced ? 'motion-paused' : ''}`} ref={root}>
      <div className="motion-scroll-bar" aria-hidden="true" />
      <section className="motion-hero" ref={hero}>
        <span className="motion-crosshair tl" aria-hidden="true">
          +
        </span>
        <span className="motion-crosshair tr" aria-hidden="true">
          +
        </span>
        <div className="motion-hero-inner">
          <h1>
            Make room for
            <br />
            <span className="motion-word" key={word}>
              {['more admissions.', 'timely fees.', 'daily academics.', 'cleaner accounts.'][word]}
            </span>
          </h1>
          <div className="motion-hero-caption">
            <p>
              Admissions, fee ledgers, student records, attendance, double-entry accounts, payroll
              and a family portal in one connected OS for Indian schools and coaching institutes.
            </p>
            <div>
              <button className="motion-primary" type="button" onClick={() => onDemo()}>
                Explore workspace <ArrowUpRight size={20} />
              </button>
              <button className="motion-link" type="button" onClick={onBook}>
                Plan a pilot <ArrowRight size={17} />
              </button>
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>

        <div className="motion-tile-field" aria-hidden="true">
          {tiles.map((i) => {
            const isSlideGap = i % 12 === 5 || i % 12 === 10;
            const motif =
              HERO_TILE_MOTIFS[
              (Math.floor(i / 12) * 3 + (i % 12)) % HERO_TILE_MOTIFS.length
              ];
            const TileIcon = motif.Icon;
            return (
              <div
                key={i}
                onClick={() => setPoppedTile((cur) => (cur === i ? null : i))}
                className={`motion-cell cell-${i % 12} ${poppedTile === i ? 'is-popped' : ''}`}
                style={{ '--i': i, '--delay': `${-(i % 9) * 0.37}s` } as React.CSSProperties}
              >
                {isSlideGap ? null : (
                  <span className={`tile-form ${motif.shape}`}>
                    <TileIcon strokeWidth={2.1} />
                    <span className="tile-tag">{motif.label}</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="motion-hero-foot">
          <button
            type="button"
            onClick={togglePause}
            aria-pressed={paused}
            disabled={reduced}
          >
            {paused || reduced ? <Play size={14} /> : <Pause size={14} />}{' '}
            {reduced ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion'}
          </button>
        </div>
      </section>

      <section className="motion-intro motion-wrap" id="product" data-reveal>
        <div className="m-reveal-head">
          <h2>
            Nothing gets done
            <br />
            in isolation.
          </h2>
        </div>
        <p className="m-reveal-copy">
          From online enquiries and CSV/Excel import to batch attendance, published report cards,
          fee instalments and balanced books — each desk shares the same live source of truth.
        </p>
        <div className="motion-orbit m-reveal-card" aria-hidden="true">
          <div className="orbit-ring" />
          <div
            className="orbit-hub"
            onPointerMove={(e) => {
              if (reduced) return;
              const r = e.currentTarget.getBoundingClientRect();
              const hx = ((e.clientX - (r.left + r.width / 2)) / Math.max(1, r.width / 2)) * 8;
              const hy = ((e.clientY - (r.top + r.height / 2)) / Math.max(1, r.height / 2)) * 8;
              e.currentTarget.style.setProperty('--hub-x', `${hx.toFixed(1)}px`);
              e.currentTarget.style.setProperty('--hub-y', `${hy.toFixed(1)}px`);
            }}
            onPointerLeave={(e) => {
              e.currentTarget.style.removeProperty('--hub-x');
              e.currentTarget.style.removeProperty('--hub-y');
            }}
          >
            <GraduationCap size={62} />
            <span>
              edu<span>yield.</span>
            </span>
          </div>
          {orbit.map((Icon, i) => (
            <div
              key={i}
              className="orbit-item"
              style={
                {
                  '--angle': `${i * 45}deg`,
                  '--counter': `${-i * 45}deg`,
                  '--tone': i % 2 ? '#dcd3ff' : '#d7fa79',
                } as React.CSSProperties
              }
            >
              <Icon size={26} />
            </div>
          ))}
        </div>
      </section>

      <section className="motion-pain" data-reveal>
        <div className="motion-wrap">
          <div className="m-reveal-head">
            <h2>
              Education is the work.
              <br />
              Admin shouldn't take over.
            </h2>
          </div>
          <div className="motion-pills" aria-label="Common administrative challenges">
            {[
              'Which enquiry is uncalled?',
              'Are batch seats full?',
              'Where is the fee balance?',
              'Were exam marks published?',
              'Does payroll match cash book?',
              'Can parents verify receipts?',
            ].map((p, i) => (
              <span
                key={p}
                style={
                  {
                    '--tilt': `${[-5, 4, -3, 5, -4, 2][i]}deg`,
                    '--delay': `${i * 0.06}s`,
                  } as React.CSSProperties
                }
              >
                {p}
              </span>
            ))}
          </div>
          <p className="m-reveal-copy">
            Bring admissions, student SIS, academics, accounting and family updates into one
            role-isolated workspace.
          </p>
        </div>
      </section>

      <section className="motion-tour" ref={tour} data-reveal>
        <div className="motion-tour-inner motion-wrap">
          <div className="m-reveal-head">
            <h2 className="motion-tour-title">
              Don't just look.
              <br />
              Do the work.
            </h2>
          </div>
          <div className="motion-demo m-reveal-card">
            <header>
              <div className="motion-demo-brand">
                <span>✳</span> eduyield <small>/ interactive tour</small>
              </div>
              <div className="motion-demo-head-actions">
                <button
                  type="button"
                  className="motion-demo-autoplay"
                  aria-pressed={isTourAutoRunning}
                  disabled={paused || reduced}
                  onClick={() => setTourAutoPlay((v) => !v)}
                >
                  {isTourAutoRunning ? (
                    <>
                      <span className="motion-live-dot" aria-hidden="true" />
                      Auto-playing · Pause
                    </>
                  ) : (
                    <>
                      <Play size={12} />
                      Play workflow
                    </>
                  )}
                </button>
              </div>
            </header>
            <div className="motion-demo-grid">
              <aside>
                {stories.map((s, i) => (
                  <button
                    type="button"
                    key={s.name}
                    aria-pressed={i === selected}
                    onClick={() => {
                      setTourAutoPlay(false);
                      setSelected(i);
                    }}
                  >
                    <s.Icon size={19} />
                    <span>{s.name}</span>
                    <ChevronRight className="motion-demo-chevron" size={15} />
                  </button>
                ))}
                <div className="motion-demo-tip">
                  {isTourAutoRunning
                    ? 'Running all 3 desks automatically. Click any step or desk to take control.'
                    : 'Try all three desks. Your sample progress stays as you switch.'}
                </div>
              </aside>
              <div className="motion-demo-content" key={selected}>
                <div className="motion-demo-title">
                  <div>
                    <h3>{story.title}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={reset}
                    className="motion-reset"
                    aria-label="Reset this sample"
                  >
                    <RotateCcw size={18} />
                  </button>
                </div>
                <div className="motion-demo-meter" aria-hidden="true">
                  <i style={{ width: `${progressPct}%` }} />
                </div>
                <div className="motion-demo-record">
                  <div className="motion-avatar">{story.person[0]}</div>
                  <div>
                    <b>{story.person}</b>
                    <small>{story.meta}</small>
                  </div>
                </div>
                <div className="motion-demo-status" aria-live="polite" key={`${selected}-${step}`}>
                  {step === 3 ? <Check /> : <Clock3 />}
                  <strong>{story.states[step]}</strong>
                </div>
                <ul className="motion-demo-log" aria-label="Workflow event activity">
                  {story.logs.slice(0, step + 1).map((entry, idx) => (
                    <li key={entry} className={idx === step ? 'is-latest' : ''}>
                      <span aria-hidden="true">{idx < step || step === 3 ? <Check size={11} /> : '•'}</span>
                      <span>{entry}</span>
                    </li>
                  ))}
                </ul>
                <div className="motion-demo-steps">
                  {story.steps.map((s, i) => (
                    <div key={s} data-done={i <= step}>
                      <span>{i < step ? <Check size={14} /> : i + 1}</span>
                      <small>{s}</small>
                    </div>
                  ))}
                </div>
                <button
                  className="motion-primary"
                  type="button"
                  disabled={step === 3}
                  onClick={advance}
                >
                  {step === 3 ? 'Sample workflow complete' : story.actions[step]}{' '}
                  {step === 3 ? <Check size={18} /> : <ArrowRight size={18} />}
                </button>
                <p className="motion-demo-disclaimer">
                  Local preview only. No student data or payment is sent.
                </p>
              </div>
            </div>
          </div>
          <button className="motion-link" type="button" onClick={() => onDemo(story.desk)}>
            Open the full demo workspace <ArrowUpRight size={18} />
          </button>
        </div>
      </section>

      <section className="motion-stack motion-wrap" id="how" data-reveal>
        <div className="m-reveal-head">
          <h2>
            One team.
            <br />A shared rhythm.
          </h2>
        </div>
        <div className="motion-stack-grid m-reveal-card">
          <div className="motion-tools">
            <h3>Scattered work</h3>
            {[
              { Icon: FileSpreadsheet, t: 'Spreadsheet enquiry dumps' },
              { Icon: CalendarDays, t: 'Separate attendance & exam sheets' },
              { Icon: Wallet, t: 'Manual fee & receipt registers' },
              { Icon: Receipt, t: 'Disconnected expenses & payroll' },
            ].map(({ Icon, t }) => (
              <div key={t}>
                <Icon size={22} />
                {t}
              </div>
            ))}
          </div>
          <div className="motion-connector" aria-hidden="true">
            <span />
            <ArrowRight size={30} />
            <span />
          </div>
          <div className="motion-connected">
            <GraduationCap size={52} />
            <h3>Connected EduYield OS.</h3>
            <p>
              Multi-branch, multi-session operations with 14 RBAC roles, PostgreSQL RLS and
              configurable School / Coaching modes.
            </p>
            <div className="motion-connected-tags">
              <span>Admissions</span>
              <span>Students SIS</span>
              <span>Fee Desk</span>
              <span>Academics</span>
              <span>Accounting &amp; HR</span>
              <span>Family Portal</span>
            </div>
          </div>
        </div>
        <small className="m-reveal-copy">
          Run standalone or alongside your existing ERP via CSV/Excel import. Payment webhooks,
          WhatsApp/SMS and AI remain disabled until verified.
        </small>
      </section>

      <section className="motion-features motion-wrap" data-reveal>
        <div className="m-reveal-head">
          <h2>Make every step count.</h2>
        </div>
        {featureRows.map(({ n, title, text, Icon, tone, desk, cta, labels }) => (
          <article key={n} className={`motion-feature motion-${tone} m-reveal-card`}>
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
              <button className="motion-link" type="button" onClick={() => onDemo(desk)}>
                {cta} <ArrowUpRight size={18} />
              </button>
            </div>
            <div className="motion-feature-art" aria-hidden="true">
              <div className="motion-art-icon">
                <Icon size={62} />
              </div>
              {labels.map((l, i) => (
                <div
                  className="motion-art-row"
                  key={l}
                  style={{ '--delay': `${i * 0.23}s` } as React.CSSProperties}
                >
                  <span>{i === 0 ? <Check size={16} /> : i + 1}</span>
                  {l}
                </div>
              ))}
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
