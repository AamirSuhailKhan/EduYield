import React, {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, ArrowRight, Check, ChevronDown, CircleDollarSign, GraduationCap, ListChecks, Menu, ShieldCheck, Sparkles, TrendingUp, X, Zap, FileSpreadsheet, Users} from 'lucide-react';
import { Brand } from './Brand';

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

const previews = {
 admissions:{title:'Admissions pipeline',subtitle:'From first enquiry to enrolment',metric:'8',label:'Enquiries in view',second:'25%',secondLabel:'Admission conversion',rows:[['New enquiries','2'],['Demo booked','1'],['Fee discussion','1'],['Admitted','2']],bars:[38,65,43,85,61,96,72]},
 fees:{title:'Fee performance',subtitle:'Understand every outstanding balance',metric:'₹1.68L',label:'Recorded payments',second:'70.6%',secondLabel:'Collection ratio',rows:[['Current','₹0'],['1–15 days','₹20k'],['16–30 days','₹30k'],['31–60 days','₹20k']],bars:[15,42,62,84,58,38,68]},
 tasks:{title:'Daily action queue',subtitle:'Give every follow-up a next step',metric:'4',label:'Open tasks',second:'2',secondLabel:'Desks in view',rows:[['First contact','Review'],['Demo follow-up','Review'],['Fee check-in','Review'],['Owner review','Review']],bars:[25,55,45,74,40,90,60]}
} as const;
type PreviewKey=keyof typeof previews;
function ProductPreview(){const [tab,setTab]=useState<PreviewKey>('admissions');const p=previews[tab];return <div className="ey-product-wrap"><div className="ey-orbit ey-orbit-one"/><div className="ey-orbit ey-orbit-two"/><div className="ey-preview"><div className="ey-preview-top"><span className="ey-window-dots"><i/><i/><i/></span><span>Revenue workspace</span><span className="ey-sample">SAMPLE DATA</span></div><div className="ey-preview-body"><aside className="ey-preview-nav"><Brand/><div className="ey-preview-nav-label">WORKSPACE</div>{([['admissions','Admissions',GraduationCap],['fees','Fee desk',CircleDollarSign],['tasks','Tasks',ListChecks]] as const).map(([key,label,Icon])=><button key={key} onClick={()=>setTab(key)} aria-pressed={tab===key} aria-label={label} className={tab===key?'selected':''}><Icon size={15}/><span>{label}</span></button>)}<div className="ey-preview-mini"><ShieldCheck size={15}/> Owner review</div></aside><div className="ey-preview-content" key={tab}><div className="ey-preview-heading"><div><small>PERFORMANCE OVERVIEW</small><h3>{p.title}</h3><p>{p.subtitle}</p></div><span className="ey-preview-icon"><TrendingUp size={19}/></span></div><div className="ey-preview-kpis"><div><small>{p.label}</small><strong>{p.metric}</strong></div><div><small>{p.secondLabel}</small><strong>{p.second}</strong></div></div><div className="ey-preview-chart"><div><b>Activity overview</b><small>Illustrative</small></div><div className="ey-bars" aria-hidden="true">{p.bars.map((n,i)=><span key={i} style={{height:`${n}%`,animationDelay:`${i*65}ms`}}/>)}</div><div className="ey-chart-axis"><span>01</span><span>02</span><span>03</span><span>04</span><span>05</span><span>06</span><span>07</span></div></div><div className="ey-preview-rows">{p.rows.map(([label,value])=><div key={label}><span><i/>{label}</span><b>{value}</b></div>)}</div></div></div></div><div className="ey-float ey-float-top"><span><Zap size={18}/></span><div><b>5-minute target</b><small>First contact SLA</small></div></div><div className="ey-float ey-float-bottom"><span><ShieldCheck size={18}/></span><div><b>Human-led operations</b><small>Review before action</small></div></div></div>}

export function LandingPage({onDemo,onSignIn,canSignIn,error}:{onDemo:(desk?:'admissions'|'fees')=>void;onSignIn:()=>void;canSignIn:boolean;error:string|null}) {
 const initialPath = typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '/';
 const [menu,setMenu]=useState(false);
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
   if(!('IntersectionObserver' in window)||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
   const nodes=document.querySelectorAll('.ey-site .ey-section-intro,.ey-site .ey-feature,.ey-site .ey-steps article,.ey-site .ey-price,.ey-site .ey-last');
   const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){entry.target.classList.add('ey-arrived');observer.unobserve(entry.target);}}},{threshold:.12});
   nodes.forEach(node=>observer.observe(node));return()=>observer.disconnect();
 },[]);
 useEffect(()=>{if(!menu)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setMenu(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[menu]);
 useEffect(()=>{if(!demoModalOpen||!turnstileSiteKey)return;let cancelled=false;setTurnstileLoadError(false);const mountWidget=()=>{if(cancelled||!turnstileContainerRef.current||!window.turnstile)return;if(turnstileWidgetIdRef.current&&window.turnstile.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}turnstileContainerRef.current.innerHTML='';try{turnstileWidgetIdRef.current=window.turnstile.render(turnstileContainerRef.current,{sitekey:turnstileSiteKey,callback:(token:string)=>{if(!cancelled)setDemoCaptchaToken(token);},'expired-callback':()=>{if(!cancelled)setDemoCaptchaToken('');},'error-callback':()=>{if(!cancelled)setTurnstileLoadError(true);}});if(!cancelled)setTurnstileReady(true);}catch{if(!cancelled)setTurnstileLoadError(true);}};if(window.turnstile){mountWidget();}else{let script=document.querySelector<HTMLScriptElement>('script[data-ey-turnstile="true"]');if(!script){script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;script.dataset.eyTurnstile='true';document.head.appendChild(script);}const onLoad=()=>mountWidget();const onError=()=>{if(!cancelled)setTurnstileLoadError(true);};script.addEventListener('load',onLoad);script.addEventListener('error',onError);return()=>{cancelled=true;script?.removeEventListener('load',onLoad);script?.removeEventListener('error',onError);if(turnstileWidgetIdRef.current&&window.turnstile?.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}};}return()=>{cancelled=true;if(turnstileWidgetIdRef.current&&window.turnstile?.remove){window.turnstile.remove(turnstileWidgetIdRef.current);turnstileWidgetIdRef.current=null;}};},[demoModalOpen,turnstileSiteKey]);
 useEffect(()=>{if(initialPath==='/pricing'){document.getElementById('pricing')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/schools'||initialPath==='/coaching'){document.getElementById('product')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/how-it-works'){document.getElementById('how')?.scrollIntoView({behavior:'smooth'});}else if(initialPath==='/about'){document.getElementById('faq')?.scrollIntoView({behavior:'smooth'});}},[initialPath]);
 const email=import.meta.env.VITE_BUSINESS_EMAIL;
 const contact=typeof email==='string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:'';
 const auditUrl=contact?`mailto:${contact}?subject=EduYield%20pilot%20enquiry`:'';
 return <div className="ey-site" id="top"><a className="ey-skip" href="#main-content">Skip to content</a><header className="ey-site-header"><div className="ey-nav ey-container"><a href="#top" aria-label="EduYield home"><Brand/></a><nav aria-label="Website navigation" className={menu?'ey-nav-links open':'ey-nav-links'}>{[['#product','Product'],['#how','How it works'],['#pricing','Pricing'],['#faq','FAQ']].map(([href,label])=><a href={href} key={href} onClick={()=>setMenu(false)}>{label}</a>)}</nav><div className="ey-nav-actions"><button className="ey-login" onClick={onSignIn} title={!canSignIn?'Preview sign-in & parent access options (configure Firebase for live sync)':undefined}>Sign in</button><button className="ey-btn ey-btn-lime ey-nav-demo" onClick={()=>onDemo()}>Explore demo <ArrowUpRight size={16}/></button><button className="ey-mobile-menu" aria-label={menu?'Close menu':'Open menu'} aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button></div></div></header>
 <main id="main-content"><section className="ey-hero"><div className="ey-grid-bg"/><div className="ey-container ey-hero-grid"><div className="ey-hero-copy"><div className="ey-kicker"><span className="ey-pulse"/> THE REVENUE WORKSPACE FOR EDUCATION</div><h1>More time for education.<br className="ey-desktop-break"/> <em>Less revenue guesswork.</em></h1><p>Turn enquiries into admissions, stay ahead of outstanding fees and give your team a clear plan for every day. Built for schools and coaching institutes in India.</p><div className="ey-hero-actions"><button className="ey-btn ey-btn-lime" onClick={()=>onDemo()}>Explore the workspace <ArrowRight size={19}/></button><button type="button" className="ey-btn ey-btn-ghost" onClick={()=>{setDemoFeedback(null);setDemoModalOpen(true);}}>Book a Pilot Demo <ArrowUpRight size={17}/></button></div><div className="ey-hero-proof"><span><Check size={15}/> No account needed for demo</span><span><Check size={15}/> Sample records only</span></div>{error&&<p className="ey-error" role="alert">{error}</p>}</div><ProductPreview/></div><div className="ey-container ey-hero-footer"><span>BUILT FOR THE WAY EDUCATION WORKS</span><div><GraduationCap size={18}/> Admissions <i/> <CircleDollarSign size={18}/> Fees <i/> <ListChecks size={18}/> Operations</div></div></section>
 <section className="ey-outcomes ey-container" aria-label="What EduYield helps you do">
 <article><span className="ey-outcome-number">01</span><div><h3>Never lose the next step.</h3><p>One place for enquiries and follow-ups.</p></div></article>
 <article><span className="ey-outcome-number">02</span><div><h3>Know what is outstanding.</h3><p>A clearer view of fee balances and recorded payments.</p></div></article>
 <article><span className="ey-outcome-number">03</span><div><h3>Stay in control.</h3><p>Human review, consent and sensitive-case safeguards.</p></div></article>
 </section><section className="ey-section ey-container" id="product"><div className="ey-section-intro"><span className="ey-eyebrow">THE PRODUCT / 01</span><h2>Two desks.<br/><em>One clear direction.</em></h2><p>Two focused desks, connected by a single operating workspace.</p></div><div className="ey-bento"><article className="ey-feature ey-feature-adm"><span className="ey-feature-icon"><GraduationCap/></span><span className="ey-feature-tag">01 / ADMISSIONS</span><h3>Turn enquiries into<br/>clear next steps.</h3><p>Track lead sources, response times, demo bookings and counsellor follow-ups.</p><div className="ey-stage-list">{['New enquiry','Contacted','Demo booked','Admitted'].map((s,i)=><div key={s}><span>{String(i+1).padStart(2,'0')}</span>{s}<span className="ey-stage-dot"/></div>)}</div><button className="ey-text-link" onClick={()=>onDemo('admissions')}>Explore admissions <ArrowRight size={16}/></button></article><article className="ey-feature ey-feature-fee"><span className="ey-feature-icon"><CircleDollarSign/></span><span className="ey-feature-tag">02 / FEE DESK</span><h3>Bring order to<br/>fee collections.</h3><p>See outstanding balances, record payments and protect sensitive cases.</p><div className="ey-fee-visual"><div><small>Sample ledger balance</small><strong>₹70,000</strong></div><div className="ey-fee-progress"><span/></div><div className="ey-fee-caption"><span>70.6% recorded</span><span>29.4% outstanding</span></div></div><button className="ey-text-link" onClick={()=>onDemo('fees')}>Explore fee desk <ArrowRight size={16}/></button></article><article className="ey-feature ey-feature-small"><span className="ey-feature-icon"><ListChecks/></span><h3>A queue that prioritizes.</h3><p>Know which lead or fee account requires review next, with contextual notes.</p></article><article className="ey-feature ey-feature-small"><span className="ey-feature-icon"><Sparkles/></span><h3>Thoughtful AI assistance.</h3><p>Optional draft replies and tone checks, subject to configuration and human review.</p></article><article className="ey-feature ey-feature-small"><span className="ey-feature-icon"><ShieldCheck/></span><h3>Trust comes first.</h3><p>Owner-controlled records, sensitive-case holds and manual review workflows.</p></article></div></section>
 <section className="ey-how" id="how"><div className="ey-container ey-how-grid"><div className="ey-section-intro"><span className="ey-eyebrow">HOW IT WORKS</span><h2>From scattered records<br/>to <em>clear action.</em></h2><p>A human-led pilot, designed to work alongside your existing ERP or spreadsheets.</p></div><div className="ey-steps">{([[FileSpreadsheet,'Connect your records','Agree on scope and data permissions, then import approved CSV records.'],[Users,'Work the queue','Review priorities, log interactions and keep your team aligned.'],[TrendingUp,'Measure the outcomes','Review admissions and ledger metrics together, with transparent records.']] as const).map(([StepIcon,title,desc],i)=>{return <article key={String(title)}><span className="ey-step-no">0{i+1}</span><span className="ey-feature-icon"><StepIcon/></span><div><h3>{String(title)}</h3><p>{String(desc)}</p></div></article>})}</div></div></section>
 <section id="pricing" className="ey-section ey-container"><div className="ey-section-intro center"><span className="ey-eyebrow">SERVICE PLANS / 03</span><h2>Start with the desk<br/>your institute needs.</h2><p>Proposed monthly service pricing. Final scope and terms agreed for each pilot.</p></div><div className="ey-prices">{[{title:'Admissions Desk',desk:'admissions' as const,price:'30,000',desc:'For coaching institutes and admissions teams.',features:['Lead pipeline and source tracking','Response SLA visibility','Follow-up task queue','Owner reporting']},{title:'Fee Desk',desk:'fees' as const,price:'20,000',desc:'For schools and accounts teams.',features:['Fee ledger and ageing review','Manual payment records','Promise-to-pay tracking','Sensitive-case review']}].map((p,i)=><article className={`ey-price ${i===0?'ey-price-dark':''}`} key={p.title}><span className="ey-eyebrow">PILOT PLAN</span><h3>{p.title}</h3><p>{p.desc}</p><div className="ey-price-value">₹{p.price}<small>/ month</small></div><div className="ey-price-features">{p.features.map(f=><div key={f}><Check size={17}/>{f}</div>)}</div>{contact?<a className={`ey-btn ${i===0?'ey-btn-lime':'ey-btn-outline'}`} href={auditUrl}>Discuss a pilot <ArrowRight size={17}/></a>:<button type="button" className={`ey-btn ${i===0?'ey-btn-lime':'ey-btn-outline'}`} onClick={()=>{setDemoFeedback(null);setDemoDesk(p.desk);setDemoModalOpen(true);}}>Request pilot proposal <ArrowRight size={17}/></button>}</article>)}</div></section>
 <section id="roi" className="ey-section ey-container">
   <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
     <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
       <div>
         <span className="ey-eyebrow">PLANNING WORKSHEET / TRANSPARENT ASSUMPTIONS</span>
         <h2 className="text-xl font-bold text-slate-900 mt-1">Illustrative Operational Scope Estimator</h2>
         <p className="text-xs text-slate-500 mt-1">Model how your own enquiry volume and conversion assumptions translate into enrolled tuition value. Not a guaranteed return.</p>
       </div>
       <button type="button" onClick={()=>{setDemoFeedback(null);setDemoModalOpen(true);}} className="px-4 py-2 text-xs font-semibold text-white bg-[#1f5944] rounded-lg self-start">Request Baseline Audit</button>
     </div>
     <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs items-end">
       <label className="block">Monthly Enquiries
         <input type="number" min={10} max={10000} value={roiEnquiries} onChange={(e)=>setRoiEnquiries(Math.max(0,Number(e.target.value)))} className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"/>
       </label>
       <label className="block">Average Annual Fee (₹)
         <input type="number" min={1000} max={1000000} step={1000} value={roiFeeInr} onChange={(e)=>setRoiFeeInr(Math.max(0,Number(e.target.value)))} className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"/>
       </label>
       <label className="block">Assumed Conversion Recovery (+%)
         <input type="number" min={0} max={20} step={0.5} value={roiRecoveryLiftPct} onChange={(e)=>setRoiRecoveryLiftPct(Math.max(0,Math.min(20,Number(e.target.value))))} className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"/>
       </label>
       <div className="bg-[#eef5ee] border border-[#d6e7d8] rounded-xl p-3">
         <div className="text-slate-600">Illustrative Monthly Fee Potential</div>
         <div className="text-base font-bold font-mono-num text-[#1f5944] mt-0.5">₹{estimatedRoiRevenue.toLocaleString('en-IN')} ({estimatedRoiAdmissions} seats)</div>
       </div>
     </div>
   </div>
 </section>
 <section id="faq" className="ey-section ey-container ey-faq"><div className="ey-section-intro"><span className="ey-eyebrow">YOUR QUESTIONS</span><h2>Clear answers.<br/>No surprises.</h2><p>Understand exactly what this pilot can and cannot do.</p></div><div>{[['Does EduYield replace our ERP?','No. The pilot supports CSV imports and manual revenue operations alongside your existing systems.'],['Can parents pay directly through EduYield?','Not yet. Integrated payment links and gateway reconciliation are not enabled. Owners can record independently verified payments.'],['Does it automatically send WhatsApp messages?','No. Automated messaging is not enabled in this version. Provider approval, consent and delivery verification are required before activation.'],['Can I use real student data in the demo?','No. Demo records are illustrative and changes are not saved. Live use requires security, legal, privacy and provider sign-off.'],['How do I start a pilot?',contact?'Use the audit enquiry link to discuss scope and readiness.':'Use Book a Pilot Demo to submit an institution onboarding enquiry, or explore the sample workspace first.']].map(([q,a])=><details key={q}><summary>{q}<ChevronDown size={19}/></summary><p>{a}</p></details>)}</div></section>
 <section className="ey-container ey-last"><div><span className="ey-eyebrow">START WITH YOUR OWN WORKFLOW</span><h2>Make the next step<br/>the right one.</h2></div><button className="ey-btn ey-btn-lime" onClick={()=>onDemo()}>Explore the workspace <ArrowRight size={19}/></button></section></main>
 <footer className="ey-footer ey-container"><a href="#top" aria-label="EduYield home"><Brand/></a><p>Revenue operations for education. <span>Manual pilot candidate — no fake metrics or live payment/messaging automation.</span></p><div className="flex flex-wrap items-center gap-4 text-xs"><button type="button" onClick={()=>setLegalModal('trust')} className="underline hover:text-slate-900">Trust &amp; Conduct</button><button type="button" onClick={()=>setLegalModal('privacy')} className="underline hover:text-slate-900">Privacy Notice</button><button type="button" onClick={()=>setLegalModal('terms')} className="underline hover:text-slate-900">Pilot Terms</button><a href="#top" className="font-bold">Back to top ↑</a></div></footer>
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
