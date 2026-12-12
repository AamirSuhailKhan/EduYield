# EduYield OS 2027 — Competitive Intelligence Matrix

**Research Date:** 2026-12-12  
**Methodology:** Public official vendor websites inspected via live web search; unknown proprietary pricing or undocumented details are marked honestly rather than guessed.

| Capability | Entab (`entab.in`) | Fedena (`fedena.com`) | MyClassboard (`myclassboard.com`) | Edunext (`edunexttechnologies.com`) | EduYield Baseline | EduYield OS 2027 Target (P0+P1) | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Target Market & Positioning | Large enterprise private K-12 schools | Multi-institute schools & colleges | K-12 CBSE/ICSE/IB school ERP | Indian K-12 full-stack ERP + e-learning | Admissions + Fee Recovery Desk (Indian Schools & Coaching) | Revenue OS + Essential School/Coaching ERP | Core Differentiator |
| Admissions Enquiry SLA & Lead Recovery | Basic inquiry form | Applicant registration | Enquiry pipeline | Admission CRM pipeline | **Strong**: 5m SLA timers, dedupe `+91`, attribution, approvals | Keep Revenue Desk SLA edge + 1-click canonical student enrollment | **P0** |
| Fee Ledger, Paise Safety & Reconciliation | Comprehensive fines/billing + app | Concessions, installments, PG | PG aggregators, PDC, Tally integration | Dynamic fee engine + PG reporting | **Strong**: Integer paise, receipts, holds, disputes, Razorpay HMAC stub | Add student-linked installments + direct bank/PG prep | **P0** |
| Canonical Student Information System (SIS) | Full multi-campus SIS | Core SIS | Core K-12 SIS | Core SIS | **SQL schema only (`001`)** | Canonical `ErpStudentRecord`, lifecycle status, promote/transfer | **P0** |
| School Mode vs Coaching Mode Switching | School-focused | Multi-institute generic | School-focused | School-focused | `segment` field only | Config-driven School (`Class/Section`) & Coaching (`Course/Batch`) UX + gates | **P0** |
| Daily Attendance & Timetable | Mobile app attendance + timetable | Attendance + timetable | Attendance + timetable | Mobile attendance + lesson planner | **Not present** | Fast roster marking, post-submit reason audit, conflict-checked timetable & substitutions | **P0** |
| Exams & Report Cards | Board templates (claims CBSE/ICSE) | Gradebook & exams | Exams & report cards | Exams & academic analytics | **Not present** | Range-validated marks, Draft->Publish gate, provisional Report Card PDF | **P0** |
| Family Self-Service Portal | CampusCare mobile app | Parent/Student login | Parent portal + push/WhatsApp | Parent app | **Fees, receipts, disputes & consent only** | Add Child Switcher, Attendance, Timetable, Homework, Published Report Cards | **P0** |
| Campus Operations (HR/Leave, Library, Transport) | Library, inventory, HR/payroll, GPS transport | Co-modules & HR | HR, library, transport | Admin & transport | **Not present** | Focused P1 slices: Staff Leave (links to substitutions), Library Loans, Transport Capacity (zero GPS tracking) | **P1** |
| Tenant & Cost Efficiency for Small/Mid India | Custom high enterprise quote + setup fees | Tiered SaaS (est. ₹80k–₹1.5L+/yr reported; quote-based) | Custom quote by student volume | Custom demo-gated quote | **₹0 Neon Postgres + static/Express starter** | Transparent pilot pricing + Neon Free/Launch (`1 GB`, `100 CU-hr` budget fit) | Differentiator |

## Task-Level Friction Hypothesis (To Validate in Pilot Interviews)
- **Legacy ERPs** commonly scatter enquiries in one spreadsheet, fee follow-ups in manual WhatsApp/registers, and daily school attendance/exams across heavy multi-screen menus.
- **EduYield OS Target**: Preserve single-inbox triage (`Today`) while keeping Admissions -> Student Enrollment -> Fee Ledger -> Attendance -> Published Report Card connected in one tenant-isolated workspace without duplicate student creation.
- **Honest Limitations / Unknowns**: Vendor internal UI click counts and unpublished Indian distributor discounts cannot be observed without live customer walkthroughs (`LB-06` open).
