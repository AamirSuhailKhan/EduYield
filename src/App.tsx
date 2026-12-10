import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  UserPlus,
  IndianRupee,
  PhoneCall,
  BookOpen,
  FileSpreadsheet,
  Menu,
  X,
  LogIn,
  LogOut,
  Database,
  ArrowUpRight,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import { auth, cloudConfigured, logOut, signInWithGoogle } from './lib/firebase';
import { commitChanges, fetchWorkspaceData, recordManualPayment, syncUserProfile, type Change } from './lib/firestoreStore';
import { computePaymentPatch, feeReviewTask, firstCallTask, indiaDate, overdueDays, validateFee } from './utils/pilotSafety';
import {
  SEED_FEE_ACCOUNTS,
  SEED_INSTITUTES,
  SEED_INTERACTIONS,
  SEED_LEADS,
  SEED_TASKS,
} from './data/seedData';
import {
  computeFeeDue,
  feeImportKey,
  type FeeAccountRecord,
  type Institute,
  type LeadRecord,
  type LeadStage,
  type OperatorTask,
  type PaymentMode,
  type TaskStatus,
  type TimelineInteraction,
  type UserRole,
} from './utils/revenueLogic';
import { useDialogFocus } from './lib/useDialogFocus';
import { LandingPage, Brand } from './components/LandingPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { AdmissionsDeskView } from './components/AdmissionsDeskView';
import { FeeDeskView } from './components/FeeDeskView';
import { TaskQueueView } from './components/TaskQueueView';
import { PlaybooksAiView } from './components/PlaybooksAiView';
import { AuditImportView } from './components/AuditImportView';
import { TimelineDrawer } from './components/TimelineDrawer';

type ActiveTab = 'overview' | 'admissions' | 'fees' | 'tasks' | 'playbooks' | 'audit';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'admissions', label: 'Admissions Desk', icon: UserPlus },
  { id: 'fees', label: 'Fee Desk', icon: IndianRupee },
  { id: 'tasks', label: 'Task Queue', icon: PhoneCall },
  { id: 'playbooks', label: 'Playbooks & AI', icon: BookOpen },
  { id: 'audit', label: 'Import & Audit', icon: FileSpreadsheet },
];

const ROLES: UserRole[] = ['Owner', 'Principal', 'Counsellor', 'Caller', 'Accountant'];

function EduYieldWorkspace() {
  useDialogFocus();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!cloudConfigured);
  const [saving, setSaving] = useState(false);
  const [notice,setNotice]=useState<string|null>(null);
  const [showLanding,setShowLanding]=useState(window.location.pathname !== '/workspace');
  const busy = useRef(false);
  const generation = useRef(0);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceCity, setWorkspaceCity] = useState('');
  const [workspaceSegment, setWorkspaceSegment] = useState<Institute['segment']>('Coaching');
  const [clock, setClock] = useState(Date.now());
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [cloudNeedsSeed, setCloudNeedsSeed] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const openLanding = () => { window.history.pushState({}, '', '/welcome'); setShowLanding(true); window.scrollTo(0,0); };
  const openDemo = (desk?: 'admissions'|'fees') => { window.history.pushState({}, '', '/workspace'); setActiveTab(desk || 'overview'); setShowLanding(false); window.scrollTo(0,0); };
  useEffect(() => { const handlePop = () => { setShowLanding(window.location.pathname !== '/workspace'); }; window.addEventListener('popstate',handlePop); return () => window.removeEventListener('popstate',handlePop); }, []);
  useEffect(() => { window.scrollTo(0,0); }, [activeTab]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => { if (!mobileNavOpen) return; const close = (e: KeyboardEvent) => { if(e.key==='Escape') setMobileNavOpen(false); }; window.addEventListener('keydown',close); return () => window.removeEventListener('keydown',close); }, [mobileNavOpen]);
  const [role, setRole] = useState<UserRole>('Owner');

  // Workspace Data (starts with deterministic Indian coaching/school pilot dataset)
  const [institutes, setInstitutes] = useState<Institute[]>(SEED_INSTITUTES);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string>(SEED_INSTITUTES[0].id);
  const [leads, setLeads] = useState<LeadRecord[]>(SEED_LEADS);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>(SEED_FEE_ACCOUNTS);
  const [tasks, setTasks] = useState<OperatorTask[]>(SEED_TASKS);
  const [interactions, setInteractions] = useState<TimelineInteraction[]>(SEED_INTERACTIONS);

  // Unified Timeline Drawer State
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [selectedFeeId, setSelectedFeeId] = useState<string | null>(null);

  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  function resetDemo() {
    setInstitutes(SEED_INSTITUTES); setSelectedInstituteId(SEED_INSTITUTES[0].id);
    setLeads(SEED_LEADS); setFeeAccounts(SEED_FEE_ACCOUNTS); setTasks(SEED_TASKS); setInteractions(SEED_INTERACTIONS);
  }
  function applySnapshot(snap: Awaited<ReturnType<typeof fetchWorkspaceData>>) {
    setInstitutes(snap.institutes); setSelectedInstituteId(old => snap.institutes.some(i => i.id === old) ? old : snap.institutes[0]?.id || '');
    setLeads(snap.leads); setFeeAccounts(snap.feeAccounts); setTasks(snap.tasks); setInteractions(snap.interactions);
    setCloudNeedsSeed(snap.institutes.length === 0);
  }
  useEffect(() => {
    if (!cloudConfigured) return;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const version = ++generation.current;
      setUser(nextUser); setAuthReady(true); setAuthError(null); setNotice(null); setRole('Owner'); setSelectedLeadId(null); setSelectedFeeId(null); setCloudNeedsSeed(false);
      setInstitutes([]); setSelectedInstituteId(''); setLeads([]); setFeeAccounts([]); setTasks([]); setInteractions([]);
      if (!nextUser) { resetDemo(); setSyncingCloud(false); return; }
      setSyncingCloud(true);
      try {
        if (!nextUser.emailVerified) throw new Error('Verified account required.');
        await syncUserProfile({uid: nextUser.uid, email: nextUser.email || '', displayName: nextUser.displayName || 'Owner', role: 'Owner'});
        const snap = await fetchWorkspaceData(nextUser.uid);
        if (version === generation.current) applySnapshot(snap);
      } catch (err) { if (version === generation.current) setAuthError(err instanceof Error ? err.message : 'Unable to sync workspace.'); }
      finally { if (version === generation.current) setSyncingCloud(false); }
    });
    return () => { ++generation.current; unsubscribe(); };
  }, []);
  useEffect(() => { setSelectedLeadId(null); setSelectedFeeId(null); }, [selectedInstituteId]);

  const activeInstitute = useMemo(
    () => institutes.find((i) => i.id === selectedInstituteId) ?? institutes[0],
    [institutes, selectedInstituteId],
  );

  const instituteLeads = useMemo(
    () => leads.filter((l) => l.instituteId === activeInstitute?.id),
    [leads, activeInstitute?.id],
  );

  const instituteFees = useMemo(
    () => feeAccounts.filter((f) => f.instituteId === activeInstitute?.id).map(f => ({...f, daysOverdue: computeFeeDue(f) > 0 ? overdueDays(f.dueDate, new Date(clock)) : 0})),
    [feeAccounts, activeInstitute?.id, clock],
  );

  const instituteTasks = useMemo(
    () => tasks.filter((t) => t.instituteId === activeInstitute?.id && !(t.desk === 'fees' && feeAccounts.find(f => f.id === t.entityId)?.holdSensitive && t.channel !== 'Principal Review')).map(t => ({...t, elapsedMinutes: t.status === 'Pending' ? Math.max(0, Math.floor((clock - Date.parse(t.dueAt))/60000) + t.slaMinutes) : t.elapsedMinutes})),
    [tasks, activeInstitute?.id, feeAccounts, clock],
  );

  const pendingTaskCount = useMemo(
    () => instituteTasks.filter((t) => t.status === 'Pending').length,
    [instituteTasks],
  );

  const selectedLead = useMemo(
    () => (selectedLeadId ? leads.find((l) => l.id === selectedLeadId) ?? null : null),
    [leads, selectedLeadId],
  );

  const selectedFeeAccount = useMemo(
    () => (selectedFeeId ? feeAccounts.find((f) => f.id === selectedFeeId) ?? null : null),
    [feeAccounts, selectedFeeId],
  );

  async function handleSignIn() {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.');
    }
  }

  const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
  function auditRecord(params: Omit<TimelineInteraction, 'id' | 'timestamp' | 'actor'>): TimelineInteraction {
    return {...params, summary: params.summary.trim().slice(0,800) || 'No additional note.', id: id('int'), timestamp: new Date().toISOString(), actor: user ? user.uid : 'Demo operator'};
  }
  function create(collection: Change['collection'], data: {id:string}): Change { return {collection,id:data.id,data,create:true}; }
  function update(collection: Change['collection'], id:string, data:object): Change { return {collection,id,data}; }
  async function run(action: () => Promise<void>) {
    if (busy.current || syncingCloud || (user && !activeInstitute && !cloudNeedsSeed)) return;
    busy.current = true; setSaving(true); setAuthError(null);setNotice(null);
    try { await action(); setNotice(user ? 'Workspace action completed.' : 'Demo updated (not saved).'); } catch (err) { setAuthError(err instanceof Error ? err.message : 'Save failed. No changes confirmed.'); }
    finally { busy.current = false; setSaving(false); }
  }
  async function save(changes: Change[], local: () => void) {
    if (user) { const uid=user.uid; await commitChanges(uid, changes); try {const snap=await fetchWorkspaceData(uid); if(auth.currentUser?.uid===uid)applySnapshot(snap);} catch {throw new Error('Write committed, but refresh failed. Reload before retrying to avoid duplicates.');} }
    else local();
  }
  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault(); if (!user) return;
    const name = workspaceName.trim(), city = workspaceCity.trim();
    if (name.length < 2 || city.length < 2) { setAuthError('Enter institute name and city.'); return; }
    await run(async () => {
      const institute: Institute = {id:id('inst'), name, city, segment:workspaceSegment, deskMode:'both', monthlyAdSpend:0, avgAdmissionValue:0, activeStudents:0, retainerFee:0, performanceRate:0};
      await save([create('institutes', institute)], () => {});
    });
  }
  function appendAudit(params: Omit<TimelineInteraction, 'id' | 'timestamp'>) {
    const record = auditRecord(params);
    void run(() => save([create('interactions', record)], () => setInteractions(prev => [record,...prev])));
  }
  function handleAddLead(input: Omit<LeadRecord, 'id' | 'createdAt'>) { handleImportLeads([input]); }
  function handleImportLeads(imported: Omit<LeadRecord, 'id' | 'createdAt'>[]) {
    void run(async () => {
      if (imported.length > 100) throw new Error('Import at most 100 rows at a time.');
      const records = imported.map(item => { if (!item.studentName.trim() || !item.guardianName.trim() || !item.courseInterest.trim() || !/^\+?[\d\s-]{10,24}$/.test(item.phone) || !Number.isFinite(item.feeValue) || item.feeValue < 0 || item.feeValue > 10000000) throw new Error('Invalid lead data.'); return {...item, assignedTo:'Owner', id:id('lead'), createdAt:new Date().toISOString()}; });
      const newTasks = records.map(firstCallTask);
      const notes = records.map(l => auditRecord({instituteId:l.instituteId, entityId:l.id, entityType:'lead', channel:'Audit', outcome:'Lead created', summary:'Manual follow-up task created. No message sent.'}));
      await save([...records.map(l => create('leads',l)), ...newTasks.map(t => create('tasks',t)), ...notes.map(n=>create('interactions',n))], () => {setLeads(prev=>[...records,...prev]);setTasks(prev=>[...newTasks,...prev]);setInteractions(prev=>[...notes,...prev]);});
    });
  }
  function handleAdvanceLeadStage(leadId:string, nextStage:LeadStage, note:string, demoSlot?:string) {
    const target = instituteLeads.find(l=>l.id===leadId); if (!target) return;
    void run(async () => {
      if (['Admitted','Lost'].includes(target.stage)) throw new Error('Closed lead cannot be changed.');
      const contacted = nextStage === 'Contacted' && target.firstContactedAt === null;
      const patch = {stage:nextStage, firstContactedAt: contacted ? new Date().toISOString() : target.firstContactedAt, responseMinutes: contacted ? Math.max(0,Math.ceil((Date.now()-Date.parse(target.createdAt))/60000)) : target.responseMinutes, demoSlot:demoSlot ?? target.demoSlot, lastNote:note.slice(0,600)};
      const entry = auditRecord({instituteId:target.instituteId, entityId:leadId, entityType:'lead', channel:'Audit', outcome:`Stage -> ${nextStage}`,summary:note});
      const initialTask=contacted?instituteTasks.find(t=>t.id===`task-${leadId}` && t.status==='Pending'):undefined;
      const taskPatch={status:'Completed' as const,outcome:'First contact logged',notes:'Owner recorded contact in admissions desk.'};
      await save([update('leads',leadId,patch),create('interactions',entry),...(initialTask?[update('tasks',initialTask.id,taskPatch)]:[])],()=>{setLeads(prev=>prev.map(l=>l.id===leadId?{...l,...patch}:l));setInteractions(prev=>[entry,...prev]);if(initialTask)setTasks(prev=>prev.map(t=>t.id===initialTask.id?{...t,...taskPatch}:t));});
    });
  }
  function handleRecordPayment(accountId:string, amount:number, mode:PaymentMode, reference:string) {
    const target = instituteFees.find(f=>f.id===accountId); if (!target) return;
    void run(async () => {
      if (!reference.trim()) throw new Error('Enter the actual payment reference.');
      const entry = auditRecord({instituteId:target.instituteId, entityId:accountId, entityType:'fee', channel:'Payment', outcome:'Manual payment logged (unverified)', summary:`₹${amount} via ${mode}. Bank verification pending.`});
      if (user) { const uid=user.uid; await recordManualPayment(uid,target,amount,mode,reference,entry); try {const snap=await fetchWorkspaceData(uid); if(auth.currentUser?.uid===uid)applySnapshot(snap);} catch {throw new Error('Payment entry committed, but refresh failed. Reload before retrying.');} }
      else { const patch = computePaymentPatch(target,amount,mode); setFeeAccounts(prev=>prev.map(f=>f.id===accountId?{...f,...patch}:f));setInteractions(prev=>[entry,...prev]); }
    });
  }
  function feeChange(target: FeeAccountRecord, patch: Partial<FeeAccountRecord>, outcome: string, summary: string) {
    const entry = auditRecord({instituteId:target.instituteId,entityId:target.id,entityType:'fee',channel:'Audit',outcome,summary});
    return save([update('feeAccounts',target.id,patch),create('interactions',entry)],()=>{setFeeAccounts(prev=>prev.map(f=>f.id===target.id?{...f,...patch}:f));setInteractions(prev=>[entry,...prev]);});
  }
  function handleLogPromise(accountId:string, amount:number, promiseDate:string) {
    const target=instituteFees.find(f=>f.id===accountId); if (!target) return;
    void run(async()=>{if(target.holdSensitive || !Number.isFinite(amount) || amount<=0 || amount>computeFeeDue(target) || promiseDate<indiaDate())throw new Error('Invalid promise or account on hold.'); overdueDays(promiseDate); await feeChange(target,{promiseStatus:'Active',promiseAmount:amount,promiseDate},'Promise logged',`Parent commitment ₹${amount} by ${promiseDate}. No automated reminder scheduled.`);});
  }
  function handleToggleHold(accountId:string,nextHold:boolean,reason:string) {
    const target=instituteFees.find(f=>f.id===accountId); if(!target)return;
    void run(()=>feeChange(target,{holdSensitive:nextHold,holdReason:nextHold?(reason.trim().slice(0,240)||'Sensitive case'):null,cadenceStage:nextHold?'Hold':computeFeeDue(target)===0?'Settled':'Manual review'},nextHold?'Hold enabled':'Hold released','Operator recorded a sensitive-case status change.'));
  }
  function handleAddFeeAccount(input:Omit<FeeAccountRecord,'id'>) {handleImportFees([input]);}
  function handleImportFees(imported:Omit<FeeAccountRecord,'id'>[]) {
    void run(async()=>{if(imported.length>100)throw new Error('Import at most 100 rows at a time.');const records=imported.map(f=>{const record={...f,id:id('fee'),daysOverdue:computeFeeDue(f)>0?overdueDays(f.dueDate):0};validateFee(record);return record;});const notes=records.map(f=>auditRecord({instituteId:f.instituteId,entityId:f.id,entityType:'fee',channel:'Audit',outcome:'Ledger added',summary:'Manual ledger record created.'}));await save([...records.map(f=>create('feeAccounts',f)),...notes.map(n=>create('interactions',n))],()=>{setFeeAccounts(prev=>[...records,...prev]);setInteractions(prev=>[...notes,...prev]);});});
  }
  function generateFeeReviews() {
    void run(async()=>{
      const existing = new Set(tasks.map(t=>t.id));
      const records=instituteFees.map(f=>feeReviewTask(f)).filter((t):t is OperatorTask=>Boolean(t)).filter(t=>!existing.has(t.id)).slice(0,100);
      if(!records.length)throw new Error('No new fee reviews are due today.');
      await save(records.map(t=>create('tasks',t)),()=>setTasks(prev=>[...records,...prev]));
    });
  }
  function handleCompleteTask(params:{taskId:string;status:TaskStatus;outcome:string;notes:string;flagHold?:boolean}) {
    const task=instituteTasks.find(t=>t.id===params.taskId); if(!task || task.status==='Completed')return;
    void run(async()=>{
      const patch={status:params.status,outcome:params.outcome.slice(0,120),notes:params.notes.slice(0,600)};
      const entry=auditRecord({instituteId:task.instituteId,entityId:task.entityId,entityType:task.desk==='admissions'?'lead':'fee',channel:task.channel==='Principal Review'?'Escalation':task.channel,outcome:patch.outcome,summary:patch.notes});
      const target=params.flagHold&&task.desk==='fees'?instituteFees.find(f=>f.id===task.entityId):undefined;
      const hold={holdSensitive:true,holdReason:'Hardship reported; owner review required.',cadenceStage:'Hold'};
      await save([update('tasks',task.id,patch),create('interactions',entry),...(target?[update('feeAccounts',target.id,hold)]:[])],()=>{setTasks(prev=>prev.map(t=>t.id===task.id?{...t,...patch}:t));setInteractions(prev=>[entry,...prev]);if(target)setFeeAccounts(prev=>prev.map(f=>f.id===target.id?{...f,...hold}:f));});
    });
  }
  if (!authReady || syncingCloud || (user && !activeInstitute)) return <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50"><div className="w-full max-w-md bg-white border rounded-xl p-6 space-y-4"><h1 className="text-xl font-bold">EduYield workspace</h1>{authError && <p role="alert" className="text-red-700">{authError}</p>}{cloudNeedsSeed && !syncingCloud ? <form onSubmit={handleCreateWorkspace} className="space-y-3"><p>Create a clean, private institute workspace. No sample records are imported.</p><label className="block">Institute name<input required maxLength={140} className="block w-full border p-2 rounded" value={workspaceName} onChange={e=>setWorkspaceName(e.target.value)}/></label><label className="block">City<input required maxLength={80} className="block w-full border p-2 rounded" value={workspaceCity} onChange={e=>setWorkspaceCity(e.target.value)}/></label><label className="block">Segment<select className="block w-full border p-2 rounded" value={workspaceSegment} onChange={e=>setWorkspaceSegment(e.target.value as Institute['segment'])}>{['Coaching','School','Preschool','Skill Institute'].map(s=><option key={s}>{s}</option>)}</select></label><button disabled={saving} className="bg-emerald-900 text-white rounded p-2" type="submit">{saving?'Saving…':'Create workspace'}</button></form> : <p>{syncingCloud||!authReady?'Loading private workspace…':'Workspace unavailable. Reload or sign out.'}</p>}{user && <button disabled={saving} onClick={()=>void logOut()} className="underline">Sign out</button>}</div></div>;
  if (!activeInstitute) return null;
  if (!user && showLanding) return <LandingPage onDemo={openDemo} onSignIn={handleSignIn} canSignIn={cloudConfigured} error={authError}/>;

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Overview';

  return (
    <div className="ey-app min-h-screen flex text-slate-900">
      {/* Desktop Sidebar Navigation */}
      <aside className="ey-sidebar hidden lg:flex lg:flex-col w-64 shrink-0">
        <div className="ey-sidebar-brand h-16 px-5 flex items-center">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <Brand/>
          </button>
          {!user && <button className="ey-about ml-auto" aria-label="Marketing website" title="Marketing website" onClick={openLanding}><ArrowUpRight className="w-4 h-4"/></button>}
        </div>

        {/* Multi-Tenant Institute Switcher */}
        <div className="ey-switcher p-4 space-y-1.5">
          <label htmlFor="institute-switcher" className="block text-xs font-medium text-slate-500">
            YOUR INSTITUTE
          </label>
          <select
            id="institute-switcher"
            value={activeInstitute.id}
            onChange={(e) => setSelectedInstituteId(e.target.value)}
            className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 bg-[#F8F9FB] border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
          >
            {institutes.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.name} ({inst.city})
              </option>
            ))}
          </select>
        </div>

        {/* Nav Links */}
        <nav aria-label="Main navigation" className="ey-main-nav flex-1 p-3 space-y-1"><div className="ey-nav-section">WORKSPACE</div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'ey-nav-active'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'tasks' && pendingTaskCount > 0 && (
                  <span
                    className={`text-xs font-mono-num ${
                      active ? 'text-emerald-800' : 'text-amber-700 font-semibold'
                    }`}
                  >
                    {pendingTaskCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="ey-sidebar-note"><span className="ey-sidebar-note-icon"><ShieldCheck className="w-4 h-4"/></span><div><strong>{user?'Private workspace':'Sample workspace'}</strong><p>{user?'Owner-managed records':'Explore with fictional data'}</p></div></div>
        {/* Role Perspective Selector */}
        <div className="p-4 border-t border-slate-200 space-y-2">
          <label htmlFor="role-switcher" className="block text-xs font-medium text-slate-500">
            Demo role preview (not access control)
          </label>
          <select
            id="role-switcher"
            value={role}
            disabled={Boolean(user)}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-[#F8F9FB] border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside role="dialog" aria-modal="true" aria-label="Workspace navigation" className="ey-mobile-sidebar relative z-10 w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
              <Brand/>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 border-b border-slate-200">
              <label htmlFor="mobile-inst-switcher" className="block text-xs font-medium text-slate-500 mb-1">
                Active Institute
              </label>
              <select
                id="mobile-inst-switcher"
                value={activeInstitute.id}
                onChange={(e) => setSelectedInstituteId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-medium bg-[#F8F9FB] border border-slate-200 rounded-lg"
              >
                {institutes.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-[#0F4C3A] text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}
              {!user && <button type="button" className="w-full px-3 py-2 text-left text-sm" onClick={()=>{setMobileNavOpen(false);openLanding();}}>Marketing website ↗</button>}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Primary Action / Account Right */}
        <header className="ey-topbar h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-display font-semibold text-slate-900 lg:hidden">EduYield</span>
              <span className="hidden lg:inline text-slate-400">Revenue Desk</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true"/>
              <span className="font-medium text-slate-900 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="ey-mode hidden md:inline-flex"><i/>{user?'Private pilot':'Demo mode'}</span>
            {authReady && user ? (
              <div className="flex items-center gap-2.5">
                <span className="hidden sm:inline text-xs text-slate-600 max-w-[180px] truncate">
                  {user.email}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void logOut()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={!cloudConfigured || saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In to Sync
              </button>
            )}
          </div>
        </header>

        <div className="ey-status px-5 py-2 text-xs" role="status">{user ? 'Private owner workspace · Manual pilot · No automated outreach or gateway verification.' : 'Demo only — sample data, changes are not saved. Do not enter real student information.'}{!cloudConfigured && ' Configure Firebase to enable sign-in.'}</div>
        {saving && <div role="status" className="fixed inset-0 z-[100] bg-white/70 flex items-center justify-center"><span className="bg-white border rounded p-4">Saving workspace…</span></div>}
        {notice && <div role="status" className="px-5 py-2 bg-emerald-50 text-emerald-900 text-xs">{notice}</div>}
        {authError && (
          <div className="bg-red-50 border-b border-red-200 px-4 sm:px-6 lg:px-8 py-2.5 text-xs text-red-800 flex items-center justify-between">
            <span>{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="underline ml-3">
              Dismiss
            </button>
          </div>
        )}

        <main key={`${activeInstitute.id}:${activeTab}`} className="ey-main flex-1 w-full max-w-[1540px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {activeTab === 'overview' && (
            <OverviewView
              institute={activeInstitute}
              role={role}
              leads={instituteLeads}
              feeAccounts={instituteFees}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'admissions' && (
            <AdmissionsDeskView
              instituteId={activeInstitute.id}
              instituteName={activeInstitute.name}
              defaultFeeValue={activeInstitute.avgAdmissionValue}
              leads={instituteLeads}
              onAddLead={handleAddLead}
              onAdvanceLeadStage={handleAdvanceLeadStage}
              onSelectLead={(lead) => {
                setSelectedFeeId(null);
                setSelectedLeadId(lead.id);
              }}
              onTriggerReactivation={(count) => {
                appendAudit({
                  instituteId: activeInstitute.id,
                  entityId: instituteLeads[0]?.id || 'campaign',
                  entityType: 'lead',
                  channel: 'WhatsApp',
                  actor: `${role} Desk`,
                  outcome: 'Reactivation reviewed',
                  summary: `Reviewed ${count} cold/nurture leads for manual follow-up; no messages sent.`,
                });
              }}
            />
          )}

          {activeTab === 'fees' && (
            <FeeDeskView
              instituteId={activeInstitute.id}
              instituteName={activeInstitute.name}
              accounts={instituteFees}
              onRecordPayment={handleRecordPayment}
              onLogPromise={handleLogPromise}
              onToggleHold={handleToggleHold}
              onAddAccount={handleAddFeeAccount}
              onSelectAccount={(acc) => {
                setSelectedLeadId(null);
                setSelectedFeeId(acc.id);
              }}
            />
          )}

          {activeTab === 'tasks' && (
            <TaskQueueView onGenerateReviews={generateFeeReviews}
              instituteName={activeInstitute.name}
              tasks={instituteTasks}
              onCompleteTask={handleCompleteTask}
            />
          )}

          {activeTab === 'playbooks' && <PlaybooksAiView instituteName={activeInstitute.name} />}

          {activeTab === 'audit' && (
            <AuditImportView
              isDemo={!user}
              instituteId={activeInstitute.id}
              instituteName={activeInstitute.name}
              avgAdmissionValue={activeInstitute.avgAdmissionValue}
              existingLeadPhones={instituteLeads.map((l) => l.phone)}
              existingFeePhones={instituteFees.map(f=>feeImportKey(f.phone,f.studentName,f.classBatch,f.dueDate))}
              onImportLeads={handleImportLeads}
              onImportFees={handleImportFees}
            />
          )}
        </main>
      </div>

      {/* Unified Student / Lead Timeline Drawer */}
      <TimelineDrawer
        lead={selectedLead}
        feeAccount={selectedFeeAccount}
        interactions={interactions}
        onClose={() => {
          setSelectedLeadId(null);
          setSelectedFeeId(null);
        }}
        onAddNote={(entityId, entityType, summary) => {
          appendAudit({
            instituteId: activeInstitute.id,
            entityId,
            entityType,
            channel: 'Audit',
            actor: `${role}`,
            outcome: 'Manual Note Logged',
            summary,
          });
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EduYieldWorkspace />
    </ErrorBoundary>
  );
}
