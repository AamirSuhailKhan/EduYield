import React, {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, ArrowRight, Check, ChevronDown, Menu, X} from 'lucide-react';
import { Brand } from './Brand';
import { MotionBackdrop } from './MotionBackdrop';
import { RevenueShowcase } from './RevenueShowcase';

declare global {
 interface Window {
  turnstile?: {
   render: (
    container: HTMLElement,
    options: {
     sitekey: string;
     callback?: (token: string) => void;
     'expired-callback'?: () => void;
     'error-callback'?: () => void;
    },
   ) => string;
   reset?: (widgetId?: string) => void;
   remove?: (widgetId?: string) => void;
  };
 }
}

export { Brand };

export function LandingPage({onDemo,onSignIn,canSignIn,error}:{onDemo:(desk?:'admissions'|'fees'|'students'|'academics'|'operations'|'tasks')=>void;onSignIn:()=>void;canSignIn:boolean;error:string|null}) {
 const initialPath = typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '/';
 const [menu,setMenu]=useState(false);
 const [motionPaused,setMotionPaused]=useState(false);
 const [legalModal,setLegalModal]=useState<'privacy'|'terms'|'trust'|null>(
   initialPath === '/privacy' ? 'privacy' : initialPath === '/terms' ? 'terms' : initialPath === '/trust' || initialPath === '/security' ? 'trust' : null,
 );
 const [demoModalOpen,setDemoModalOpen]=useState(initialPath === '/demo' || initialPath === '/contact');
 const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
 const turnstileWidgetIdRef = useRef<string | null>(null);
 const [turnstileReady, setTurnstileReady] = useState(false);
 const [turnstileLoadError, setTurnstileLoadError] = useState(false);
 const [demoContactName,setDemoContactName]=useState('');
 const [demoRoleTitle,setDemoRoleTitle]=useState('Director / Principal');
 const [demoInstituteName,setDemoInstituteName]=useState('');
 const [demoCity,setDemoCity]=useState('');
 const [demoSegment,setDemoSegment]=useState<'Coaching'|'School'|'Preschool'|'Skill Institute'>('Coaching');
 const [demoContactChannel,setDemoContactChannel]=useState('');
 const [demoEnquiries,setDemoEnquiries]=useState('100-300 / month');
 const [demoDesk,setDemoDesk]=useState<'admissions'|'fees'|'both'>('both');
 const [demoNotes,setDemoNotes]=useState('');
 const [demoHoneypot,setDemoHoneypot]=useState('');
 const [demoCaptchaToken,setDemoCaptchaToken]=useState('');
 const turnstileSiteKey = typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_TURNSTILE_SITE_KEY || '').trim() : '';
 const [demoSubmitting,setDemoSubmitting]=useState(false);
 const [demoFeedback,setDemoFeedback]=useState<{ok:boolean;text:string}|null>(null);
 const [roiEnquiries,setRoiEnquiries]=useState(150);
 const [roiFeeInr,setRoiFeeInr]=useState(45000);
 const [roiRecoveryLiftPct,setRoiRecoveryLiftPct]=useState(2);
 const estimatedRoiAdmissions=Math.round((roiEnquiries*roiRecoveryLiftPct)/100);
 const estimatedRoiRevenue=estimatedRoiAdmissions*roiFeeInr;

 async function handleSubmitDemoRequest(e:React.FormEvent) {
   e.preventDefault();
   setDemoSubmitting(true);
   setDemoFeedback(null);
   try {
     const res = await fetch('/api/public/demo-request', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({
         contactName: demoContactName,
         roleTitle: demoRoleTitle,
         institutionName: demoInstituteName,
         city: demoCity,
         segment: demoSegment,
         contactChannel: demoContactChannel,
         monthlyEnquiries: demoEnquiries,
         preferredDesk: demoDesk,
         notes: demoNotes,
         websiteUrl: demoHoneypot,
         ...(demoCaptchaToken.trim() ? { captchaToken: demoCaptchaToken.trim() } : {}),
       }),
       signal: AbortSignal.timeout(10000),
     });
     const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string; requestId?: string };
     if (!res.ok) throw new Error(data.error || `Unable to submit request (HTTP ${res.status}).`);
     setDemoFeedback({
       ok: true,
       text: `${data.message || 'Demo enquiry recorded.'} Reference: ${data.requestId || 'logged'}.`,
     });
     setDemoContactName('');
     setDemoInstituteName('');
     setDemoCity('');
     setDemoContactChannel('');
     setDemoNotes('');
     setDemoCaptchaToken('');
     if (turnstileWidgetIdRef.current && window.turnstile?.reset) {
      window.turnstile.reset(turnstileWidgetIdRef.current);
     }
   } catch (err) {
     setDemoFeedback({
       ok: false,
       text: err instanceof Error
         ? `${err.message} (Static hosting without Express API cannot store enquiries; use official email or explore demo.)`
         : 'Unable to submit demo request.',
     });
   } finally {
     setDemoSubmitting(false);
   }
 }
 useEffect(()=>{
   if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
     document.querySelectorAll('.loop-site [data-reveal]').forEach((el)=>el.classList.add('motion-seen'));
     return;
   }
   const nodes=Array.from(document.querySelectorAll<HTMLElement>('.ey-site .ey-section-intro,.ey-site .ey-feature,.ey-site .ey-steps article,.ey-site .ey-price,.ey-site .ey-last,.loop-site [data-reveal]'));
   const revealVisible=()=>{
     const cutoff=window.innerHeight*0.96;
     for(const node of nodes){
       if(node.getBoundingClientRect().top<=cutoff){
         node.classList.add('ey-arrived');
         node.classList.add('motion-seen');
       }
     }
   };
   if(!('IntersectionObserver' in window)){
     nodes.forEach((n)=>{n.classList.add('ey-arrived');n.classList.add('motion-seen');});
     return;
   }
   const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){entry.target.classList.add('ey-arrived');entry.target.classList.add('motion-seen');observer.unobserve(entry.target);}}},{threshold:.04,rootMargin:'0px 0px -4% 0px'});
   nodes.forEach(node=>observer.observe(node));
   revealVisible();
   window.addEventListener('scroll',revealVisible,{passive:true});
   window.addEventListener('resize',revealVisible);
   return()=>{observer.disconnect();window.removeEventListener('scroll',revealVisible);window.removeEventListener('resize',revealVisible);};
 },[]);
 useEffect(()=>{if(!menu)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setMenu(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[menu]);
 useEffect(()=>{if(!demoModalOpen||!turnstileSiteKey)return;let cancelled=false;setTurnstileLoadError(false);const mountWidget=()=>{if(cancelled||!turnstileContainerRef.current||!window.turnstile)return;if(turnstileWidgetIdRef.current&&window.turnstile.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}turnstileContainerRef.current.innerHTML='';try{turnstileWidgetIdRef.current=window.turnstile.render(turnstileContainerRef.current,{sitekey:turnstileSiteKey,callback:(token:string)=>{if(!cancelled)setDemoCaptchaToken(token);},'expired-callback':()=>{if(!cancelled)setDemoCaptchaToken('');},'error-callback':()=>{if(!cancelled)setTurnstileLoadError(true);}});if(!cancelled)setTurnstileReady(true);}catch{if(!cancelled)setTurnstileLoadError(true);}};if(window.turnstile){mountWidget();}else{let script=document.querySelector<HTMLScriptElement>('script[data-ey-turnstile="true"]');if(!script){script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;script.dataset.eyTurnstile='true';document.head.appendChild(script);}const onLoad=()=>mountWidget();const onError=()=>{if(!cancelled)setTurnstileLoadError(true);};script.addEventListener('load',onLoad);script.addEventListener('error',onError);return()=>{cancelled=true;script?.removeEventListener('load',onLoad);script?.removeEventListener('error',onError);if(turnstileWidgetIdRef.current&&window.turnstile?.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}};}return()=>{cancelled=true;if(turnstileWidgetIdRef.current&&window.turnstile?.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}};},[demoModalOpen,turnstileSiteKey]);
 useEffect(()=>{if(initialPath==='/pricing'){document.getElementById('pricing')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/schools'||initialPath==='/coaching'){document.getElementById('product')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/how-it-works'){document.getElementById('how')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/about'){document.getElementById('faq')?.scrollIntoView({behavior:'smooth'});}},[initialPath]);
 const email=import.meta.env.VITE_BUSINESS_EMAIL;
 const contact=typeof email==='string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:'';
 const auditUrl=contact?`mailto:${contact}?subject=EduYield%20pilot%20enquiry`:'';
 return <div className={`ey-site atlas-site nx-site loop-site ${motionPaused?'motion-paused':''}`} id="top"><MotionBackdrop paused={motionPaused}/><a className="ey-skip" href="#main-content">Skip to content</a><header className="ey-site-header"><div className="ey-nav ey-container"><a href="#top" aria-label="EduYield home"><Brand/></a><nav aria-label="Website navigation" className={menu?'ey-nav-links open':'ey-nav-links'}>{[['#product','Product'],['#how','How it works'],['#pricing','Pricing'],['#faq','FAQ']].map(([href,label])=><a href={href} key={href} onClick={()=>setMenu(false)}>{label}</a>)}</nav><div className="ey-nav-actions"><button className="ey-login" onClick={onSignIn} title={!canSignIn?'Preview sign-in & parent access options (configure Firebase for live sync)':undefined}>Sign in</button><button className="ey-btn ey-btn-lime ey-nav-demo" onClick={()=>onDemo()}>Try the demo <ArrowUpRight size={16}/></button><button className="ey-mobile-menu" aria-label={menu?'Close menu':'Open menu'} aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button></div></div></header>
 <main id="main-content"><RevenueShowcase onDemo={onDemo} onBook={()=>{setDemoFeedback(null);setDemoModalOpen(true);}} error={error} paused={motionPaused} onTogglePause={()=>setMotionPaused((v)=>!v)}/>
 <section id="pricing" className="ey-section ey-container" data-reveal><div className="ey-section-intro center m-reveal-head"><h2>A clear plan.<br/>Built for Indian campuses.</h2><p>Proposed pilot retainers across admissions growth, fee recovery and daily campus operations. Scope is agreed in writing before kickoff.</p></div><div className="ey-prices m-reveal-card">{[{title:'Admissions & Growth OS',desk:'admissions' as const,price:'30,000',desc:'For coaching institutes and admissions teams scaling conversions.',features:['Shareable /enquire intake + +91 dedupe guard','CSV & Excel (.xlsx) import with inline error repair','5m SLA pipeline, counsellors & follow-up task queue','1-click Lead -> Student SIS enrolment & attendance']},{title:'Fee, Finance & Campus OS',desk:'fees' as const,price:'20,000',desc:'For schools and accounts teams modernising collections and ledgers.',features:['Paise-exact fee ledger, instalments, concessions & refunds','Principal Hold safeguards & role-isolated Family Portal','Balanced Dr = Cr Trial Balance, expenses & period locks','Exam report card publishing, leaves, library & transport']}].map((p,i)=><article className={`ey-price ${i===0?'ey-price-dark':''}`} key={p.title}><h3>{p.title}</h3><p>{p.desc}</p><div className="ey-price-value">₹{p.price}<small>/ month</small></div><div className="ey-price-features">{p.features.map(f=><div key={f}><Check size={17}/>{f}</div>)}</div>{contact?<a className={`ey-btn ${i===0?'ey-btn-lime':'ey-btn-outline'}`} href={auditUrl}>Discuss a pilot <ArrowRight size={17}/></a>:<button type="button" className={`ey-btn ${i===0?'ey-btn-lime':'ey-btn-outline'}`} onClick={()=>{setDemoFeedback(null);setDemoDesk(p.desk);setDemoModalOpen(true);}}>Request pilot proposal <ArrowRight size={17}/></button>}</article>)}</div></section>
 <section id="roi" className="ey-section ey-container" data-reveal>
   <div className="motion-roi-card m-reveal-card space-y-5">
     <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
       <div>
         <h2 className="text-2xl sm:text-3xl font-bold">Explore an admissions scenario</h2>
         <p className="text-xs text-slate-600 mt-1">Change the assumptions to estimate potential enrolled tuition. This is a scenario, not a forecast or guaranteed return.</p>
       </div>
       <button type="button" onClick={()=>{setDemoFeedback(null);setDemoModalOpen(true);}} className="motion-primary self-start">Request Baseline Audit <ArrowRight size={16}/></button>
     </div>
     <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs items-end">
       <label className="block font-medium">Monthly Enquiries
         <input type="number" min={10} max={10000} value={roiEnquiries} onChange={(e)=>setRoiEnquiries(Math.max(0,Number(e.target.value)))} className="mt-1 w-full border p-2.5 font-mono-num"/>
       </label>
       <label className="block font-medium">Average Annual Fee (₹)
         <input type="number" min={1000} max={1000000} step={1000} value={roiFeeInr} onChange={(e)=>setRoiFeeInr(Math.max(0,Number(e.target.value)))} className="mt-1 w-full border p-2.5 font-mono-num"/>
       </label>
       <label className="block font-medium">Assumed Conversion Recovery (+%)
         <input type="number" min={0} max={20} step={0.5} value={roiRecoveryLiftPct} onChange={(e)=>setRoiRecoveryLiftPct(Math.max(0,Math.min(20,Number(e.target.value))))} className="mt-1 w-full border p-2.5 font-mono-num"/>
       </label>
       <div className="motion-roi-output">
         <div className="font-mono-num text-[11px] uppercase tracking-wider">Illustrative Monthly Fee Potential</div>
         <div className="text-base font-bold font-mono-num mt-0.5">₹{estimatedRoiRevenue.toLocaleString('en-IN')} ({estimatedRoiAdmissions} seats)</div>
       </div>
     </div>
   </div>
 </section>
 <section id="faq" className="ey-section ey-container ey-faq" data-reveal><div className="ey-section-intro m-reveal-head"><h2>Know what’s included.<br/>And what stays guarded.</h2><p>Every workflow in EduYield OS 2027, with clear boundaries around live payments, messaging and compliance.</p></div><div className="m-reveal-card">{[['Does EduYield replace our ERP or work alongside it?','Both. Sync spreadsheets using guided CSV and .xlsx inline import alongside an existing ERP, or run EduYield OS standalone with Student SIS, batch capacity, session promotion, attendance, timetables, exam publishing, library, transport, double-entry accounts and confidential payroll.'],['How are payroll, accounting and family data isolated?','14 strict role profiles—from Owner, Principal, Finance Manager and Teacher to Parent—are enforced by the API and PostgreSQL Row-Level Security. Teachers and Parents are blocked (HTTP 403) from payroll and cash books, and Parents only see their own linked students.'],['Can parents pay directly through EduYield?','Online gateway webhooks and payment links stay disabled until an institution completes merchant KYC and bank settlement verification. Meanwhile, accounts teams log verified UTR payments, instalments, concessions, refunds and receipts accurately in integer paise.'],['Does it automatically send WhatsApp or SMS messages?','No. Automated messaging remains disabled by default until Meta Business Verification, BSP onboarding and TRAI DLT templates are approved. Quiet hours (9 PM–8 AM IST), opt-outs and Principal Holds are enforced across operator playbooks.'],['Can I test staff invite links and real roles safely?','Use Demo mode in the browser for instant synthetic exploration, or sign in with Firebase Auth in private pilot mode to issue single-use ?invite= links, inspect audit logs and test Server RBAC safely without touching real customer PII before legal sign-off.']].map(([q,a])=><details key={q}><summary>{q}<ChevronDown size={19}/></summary><p>{a}</p></details>)}</div></section>
 <section className="ey-container ey-last" data-reveal><div className="m-reveal-head"><h2>Let every campus<br/>desk connect.</h2></div><button className="ey-btn ey-btn-lime" onClick={()=>onDemo()}>Explore the workspace <ArrowRight size={19}/></button></section></main>
 <footer className="ey-footer ey-container"><a href="#top" aria-label="EduYield home"><Brand/></a><p>EduYield OS 2027 — Revenue, SIS, Academics &amp; Finance for education. <span>Controlled technical release candidate: external payment gateways, messaging providers and AI remain fail-closed until verified.</span></p><div className="flex flex-wrap items-center gap-4 text-xs"><button type="button" onClick={()=>setLegalModal('trust')} className="underline hover:text-slate-900">Trust &amp; Conduct</button><button type="button" onClick={()=>setLegalModal('privacy')} className="underline hover:text-slate-900">Privacy Notice</button><button type="button" onClick={()=>setLegalModal('terms')} className="underline hover:text-slate-900">Pilot Terms</button><a href="#top" className="font-bold">Back to top ↑</a></div></footer>
 {legalModal && (
   <div role="dialog" aria-modal="true" aria-labelledby="landing-legal-title" className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
     <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl text-slate-800">
       <div className="flex items-center justify-between">
         <h2 id="landing-legal-title" className="text-lg font-bold text-slate-900">
           {legalModal==='privacy'?'Privacy Notice (Pilot Candidate)':legalModal==='terms'?'Pilot Terms & Scope':'Trust & Operator Code of Conduct'}
         </h2>
         <button type="button" aria-label="Close dialog" onClick={()=>setLegalModal(null)} className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><X size={18}/></button>
       </div>
       {legalModal==='privacy' && (
         <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">
           <p><strong>Data Fiduciary &amp; Processor Role:</strong> Educational institutions act as the Data Fiduciary; EduYield acts as a Data Processor under institution-approved scope and a signed Data Processing Agreement (DPA).</p>
           <p><strong>Demo Environment:</strong> The public workspace uses synthetic, non-personal sample data only. Changes in demo mode are never persisted. Do not enter real student or guardian information in demo mode.</p>
           <p><strong>Pilot Controls:</strong> AI features are disabled by default, quiet hours (9 PM–8 AM IST) and Principal Hold safeguards are enforced in software logic, and no Aadhaar or biometric data is collected.</p>
           <p><strong>Regulatory Note:</strong> Legal readiness under India’s DPDP Act, TRAI/DLT, and RBI payment-provider rules requires qualified legal review and executed agreements prior to processing real student records.</p>
         </div>
       )}
       {legalModal==='terms' && (
         <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">
           <p><strong>Controlled Pilot Scope:</strong> This software release is a controlled manual-pilot candidate, not a general public-production release.</p>
           <p><strong>Payments &amp; Settlement:</strong> EduYield does not hold institutional funds or provide payment aggregation. Gateway webhooks and direct payment links are disabled until an authorized institution merchant account is connected and verified.</p>
           <p><strong>Messaging:</strong> Automated WhatsApp/SMS/telephony dispatch is not active in this build; all operator outreach is human-reviewed and manually logged.</p>
         </div>
       )}
       {legalModal==='trust' && (
         <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">
           <p><strong>Respectful Parent Communication:</strong> Zero threats, zero public shaming, zero pressure directed at children, and no unauthorized result/certificate withholding assertions.</p>
           <p><strong>Principal Hold Escalation:</strong> Hardship or sensitive family cases can be flagged for Principal-only handling, immediately pausing standard reminder queues.</p>
           <p><strong>Transparent Attribution:</strong> Accelerated fee collection and verified incremental revenue are reported separately with explicit audit logs.</p>
         </div>
       )}
       <div className="flex justify-end pt-2">
         <button type="button" onClick={()=>setLegalModal(null)} className="px-4 py-2 text-xs font-semibold text-white bg-[#1f5944] rounded-lg">Close</button>
       </div>
     </div>
   </div>
 )}
 {demoModalOpen && (
   <div role="dialog" aria-modal="true" aria-labelledby="landing-demo-title" className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
     <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl text-slate-800">
       <div className="flex items-center justify-between">
         <div>
           <h2 id="landing-demo-title" className="text-lg font-bold text-slate-900">Book an Institutional Pilot Demo</h2>
           <p className="text-xs text-slate-500">Institutional decision-makers only. Do not enter student or parent records here.</p>
         </div>
         <button type="button" aria-label="Close demo dialog" onClick={()=>setDemoModalOpen(false)} className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><X size={18}/></button>
       </div>
       {demoFeedback && (
         <div role="alert" className={`p-3 rounded-lg border text-xs ${demoFeedback.ok?'bg-emerald-50 border-emerald-200 text-emerald-900':'bg-red-50 border-red-200 text-red-800'}`}>
           {demoFeedback.text}
         </div>
       )}
       <form onSubmit={(e)=>void handleSubmitDemoRequest(e)} className="space-y-3 text-xs">
         <input type="text" tabIndex={-1} autoComplete="off" value={demoHoneypot} onChange={(e)=>setDemoHoneypot(e.target.value)} aria-hidden="true" className="hidden" />
         <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
           <label className="block">Your Name
             <input required maxLength={120} value={demoContactName} onChange={(e)=>setDemoContactName(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
           <label className="block">Role / Designation
             <input maxLength={80} value={demoRoleTitle} onChange={(e)=>setDemoRoleTitle(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
         </div>
         <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
           <label className="block">Institution Name
             <input required maxLength={140} value={demoInstituteName} onChange={(e)=>setDemoInstituteName(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
           <label className="block">City
             <input required maxLength={80} value={demoCity} onChange={(e)=>setDemoCity(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
         </div>
         <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
           <label className="block">Institution Type
             <select value={demoSegment} onChange={(e)=>setDemoSegment(e.target.value as 'Coaching'|'School'|'Preschool'|'Skill Institute')} className="mt-1 w-full border border-slate-200 rounded-lg p-2 bg-white">
               <option value="Coaching">Coaching Institute</option>
               <option value="School">K-12 School</option>
               <option value="Preschool">Preschool</option>
               <option value="Skill Institute">Skill Institute</option>
             </select>
           </label>
           <label className="block">Work Email or Official Phone
             <input required maxLength={160} value={demoContactChannel} onChange={(e)=>setDemoContactChannel(e.target.value)} placeholder="principal@school.edu.in" className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
         </div>
         <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
           <label className="block">Primary Focus
             <select value={demoDesk} onChange={(e)=>setDemoDesk(e.target.value as 'admissions'|'fees'|'both')} className="mt-1 w-full border border-slate-200 rounded-lg p-2 bg-white">
               <option value="both">Both Admissions &amp; Fee Desks</option>
               <option value="admissions">Admissions Recovery Desk</option>
               <option value="fees">Fee Collection &amp; Recovery Desk</option>
             </select>
           </label>
           <label className="block">Monthly Enquiries / Students
             <input maxLength={60} value={demoEnquiries} onChange={(e)=>setDemoEnquiries(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
           </label>
         </div>
         <label className="block">Notes / Current CRM or ERP (optional)
           <textarea rows={2} maxLength={500} value={demoNotes} onChange={(e)=>setDemoNotes(e.target.value)} className="mt-1 w-full border border-slate-200 rounded-lg p-2" />
         </label>
         {turnstileSiteKey && (
           <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 space-y-2">
             <div>Anti-spam verification configured (Site Key: <code className="font-mono">{turnstileSiteKey.slice(0, 12)}…</code>).</div>
             <div ref={turnstileContainerRef} className="min-h-[65px] flex items-center" />
             {(!turnstileReady || turnstileLoadError) && (
               <input
                 type="text"
                 value={demoCaptchaToken}
                 onChange={(e)=>setDemoCaptchaToken(e.target.value)}
                 placeholder="Fallback verification token (if Turnstile widget is blocked)"
                 className="w-full border border-slate-200 rounded px-2 py-1 bg-white"
               />
             )}
           </div>
         )}
         <div className="flex justify-end gap-2 pt-2">
           <button type="button" onClick={()=>setDemoModalOpen(false)} className="px-3.5 py-2 border border-slate-200 rounded-lg">Close</button>
           <button type="submit" disabled={demoSubmitting} className="px-4 py-2 font-semibold text-white bg-[#1f5944] rounded-lg disabled:opacity-50">
             {demoSubmitting ? 'Submitting…' : 'Submit Demo Request'}
           </button>
         </div>
       </form>
     </div>
   </div>
 )}
 </div>;
}
