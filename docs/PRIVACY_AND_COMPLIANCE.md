# EduYield — Privacy, Data Protection & India Regulatory Readiness

**Disclaimer:** This document summarizes engineering controls and open statutory obligations. It does **not** constitute legal advice or certify compliance. Qualified Indian legal counsel must review and approve agreements, notices, and workflows before processing any real student or guardian data.

---

## 1. Regulatory Scope & Ownership Matrix

| Obligation Area | Legal / Regulatory Instrument | Applicability Status | Current Engineering State | Required Gate Before Live Data |
| --- | --- | --- | --- | --- |
| **Personal Data Protection** | Digital Personal Data Protection (DPDP) Act & notified Rules | **Requires Legal Interpretation & Verification** (commencement dates & rules timelines must be confirmed with counsel) | Privacy Notice modal, synthetic-only demo separation, PII screening on AI, no Aadhaar/biometric fields | Sign Data Processing Agreement (DPA) defining Institute = Data Fiduciary, EduYield = Data Processor; verify privacy notices & grievance officer |
| **Children's Personal Data** | DPDP Act (verifiable parental/guardian consent, restrictions on tracking/behavioral profiling/targeted ads) | **Mandatory Legal Review** (K-12 schools and minor coaching students <18 yrs) | No ad tracking pixels or behavioral child profiling in workspace; Principal Hold protection | Implement verifiable parental consent capture, guardian authority linkage, and age-gating rules approved by counsel |
| **Data Principal Rights (DSAR)** | DPDP Act (access, correction, withdrawal, erasure) | **Engineering Endpoints Implemented / Legal Review Open** | Backend `/consent`, `/parent/preferences`, `/dsar/export`, `/dsar/anonymize` (preserving financial ledgers), and `/privacy/retention-sweep` implemented and HTTP-tested; demo stays non-persistent | Qualified Indian privacy counsel review of DSAR verification SLA, retention timeframes, and institution-approved DPA templates |
| **Breach & Incident Response** | DPDP Act + CERT-In timelines | **Runbook Drafted Only** | `INCIDENT_RESPONSE.md` drafted | Legal escalation contact, forensic log retention, breach notification SLA templates |
| **WhatsApp Messaging** | Meta WhatsApp Business Policy | **Blocked (External Approval)** | Draft templates labeled `Pending Review`; zero sends enabled | Complete Meta Business Verification, BSP onboarding, opt-in proof storage, opt-out keyword handler |
| **SMS & Voice Calling** | TRAI TCCCPR / DLT Regulations | **Blocked (External Approval)** | Quiet hours (`21:00–07:59 IST`), 1/channel/day cap logic unit-tested | Register Principal Entity, Headers, and Consent/Content Templates on DLT; verify transactional vs. promotional classification |
| **Fee Collection & Payments** | RBI Payment Aggregator / Gateway Guidelines | **Design Guardrail Active / Gateway Blocked** | Zero card/UPI credential storage; direct-to-school settlement architecture; webhook HMAC verifier ready | Verify direct merchant-to-school settlement with Razorpay/Cashfree; zero pooled custody by EduYield |
| **Withholding Results / TC & Fee Laws** | State Fee Regulation Acts / CBSE / ICSE / Board Norms | **Policy Guardrail Active** | AI Tone Checker & Code of Conduct explicitly forbid threatening exam/TC withholding | Institution policies govern escalations; EduYield never enforces automated academic blocking |

---

## 2. Privacy-by-Design Engineering Commitments
1. **Strict Data Minimization:** Never collect Aadhaar numbers, biometric data, religion, caste, or unnecessary sensitive attributes.
2. **Separation of Demo vs. Live Data:** Demo uses synthetic fictional records (`+91 90000 ...` numbers) and resets cleanly on sign-in/sign-out.
3. **No Dark Patterns:** Never use fake urgency, manipulative scarcity, or pressure directed at minors.
4. **AI Processing Guardrail:** External AI providers (`Gemini`) stay disabled (`ENABLE_AI=false`) until DPA/processor terms are signed; even when enabled, payloads require human confirmation and pass server-side regex PII blocking.
