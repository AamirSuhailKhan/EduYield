import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Upload, FileSpreadsheet, AlertTriangle, CheckCircle2, RotateCcw, Server } from 'lucide-react';
import {
  applyCsvRowCellEdits,
  formatINR,
  inspectCsvImportTable,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_ROWS,
  remapCsvColumns,
  type CsvImportAuditResult,
  type CsvImportInspectionResult,
  type FeeAccountRecord,
  type LeadRecord,
} from '../utils/revenueLogic';
import { ApiRequestError, tenantApi } from '../lib/tenantApiClient';

interface AuditImportViewProps {
  instituteId: string;
  isDemo: boolean;
  isServerRbac?: boolean;
  instituteName: string;
  avgAdmissionValue: number;
  existingLeadPhones: string[];
  existingFeePhones: string[];
  onImportLeads: (leads: Omit<LeadRecord, 'id' | 'createdAt'>[]) => Promise<boolean>;
  onImportFees: (accounts: Omit<FeeAccountRecord, 'id'>[]) => Promise<boolean>;
  onBatchCsvImport?: (
    mode: 'leads' | 'fees',
    csvText: string,
  ) => Promise<{ id: string; importedCount: number; duplicateCount: number } | null>;
  onRefreshWorkspace?: () => Promise<void>;
}

const COLUMN_ALIASES: Record<string, string> = {
  studentname: 'student',
  student_name: 'student',
  pupilname: 'student',
  guardianname: 'guardian',
  guardian_name: 'guardian',
  parentname: 'guardian',
  fathername: 'guardian',
  mobile: 'phone',
  mobileno: 'phone',
  contact: 'phone',
  courseinterest: 'course',
  program: 'course',
  classbatch: 'class',
  batch: 'class',
  totalfee: 'total',
  paidamount: 'paid',
  duedate: 'due_date',
  feevalue: 'value',
  leadsource: 'source',
};

const LEAD_TARGET_FIELDS = ['__ignore__', 'student', 'guardian', 'phone', 'course', 'source', 'value'] as const;
const FEE_TARGET_FIELDS = ['__ignore__', 'student', 'guardian', 'phone', 'class', 'total', 'paid', 'due_date', 'due', 'days_overdue'] as const;

function splitRawHeaderLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur || out.length) out.push(cur.trim());
  return out.filter(Boolean);
}

const SAMPLE_LEADS_CSV = [
  'student,guardian,phone,course,source,value',
  'Aryan Deshpande,Sanjay Deshpande,+91 90000 00021,NEET 2027 Classroom,Meta Ads,62000',
  'Nidhi Joshi,Manisha Joshi,+91 90000 00022,JEE Main Target,Google Ads,64000',
  'Rohan Deshmukh,Rajesh Deshmukh,+91 90000 00001,NEET 2027 Classroom,Meta Ads,64000',
  'Prathamesh Kale,Ashok Kale,+91 90000 00023,Class 12 Boards + CET,Walk-in QR,52000',
].join('\n');

const SAMPLE_FEES_CSV = [
  'student,guardian,phone,class,total,paid,due,days_overdue,due_date',
  'Myra Sethi,Rajiv Sethi,+91 90000 00024,Class 8-B,46000,28000,18000,19,2026-11-21',
  'Devansh Gupta,Anil Gupta,+91 90000 00025,Class 10-C,48000,24000,24000,34,2026-11-06',
  'Ananya Shekhawat,Vikram Shekhawat,+91 90000 00016,Class 9-A,46500,46500,0,0,2026-12-10',
].join('\n');

const SAMPLE_BAD_ROWS_CSV = [
  'student,guardian,phone,course,source,value',
  ',Sanjay Verma,+91 98765 11101,NEET 2027,Meta Ads,62000',
  'Kavya Nair,Meera Nair,12345,JEE Main,Google Ads,64000',
  'Rohan Kulkarni,,+91 98765 11103,Class 12 CET,Walk-in QR,=badformula',
].join('\n');

const COMPLIANCE_ITEMS = [
  'DPDP Act Data Processing Agreement (DPA) signed with Institute Fiduciary',
  'WhatsApp Business API number verified & 15+ English/Hindi templates approved',
  'TRAI / DLT headers registered (fee reminders classified transactional)',
  'Direct-to-School Razorpay / UPI settlement configured (zero aggregator custody)',
  'Operator Code of Conduct & Principal-Hold escalation protocol signed',
];

export const AuditImportView: React.FC<AuditImportViewProps> = ({
  instituteId,
  isDemo,
  isServerRbac = false,
  instituteName,
  avgAdmissionValue,
  existingLeadPhones,
  existingFeePhones,
  onImportLeads,
  onImportFees,
  onBatchCsvImport,
  onRefreshWorkspace,
}) => {
  const [importPanel, setImportPanel] = useState<'records' | 'readiness'>('records');
  const [importType, setImportType] = useState<'leads' | 'fees'>('leads');
  const [csvText, setCsvText] = useState(isDemo ? SAMPLE_LEADS_CSV : 'student,guardian,phone,course,source,value\n');
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [auditResult, setAuditResult] = useState<CsvImportAuditResult | null>(null);
  const [inspection, setInspection] = useState<CsvImportInspectionResult | null>(null);
  const [rowEdits, setRowEdits] = useState<Record<number, Record<string, string>>>({});
  const [importedBanner, setImportedBanner] = useState<string | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [checklistVersion, setChecklistVersion] = useState(0);
  const [checklistSaving, setChecklistSaving] = useState(false);
  const [checklistNotice, setChecklistNotice] = useState<string | null>(null);
  const [importJobs, setImportJobs] = useState<
    Array<{ id: string; mode: 'leads' | 'fees'; importedCount: number; duplicateCount: number; status: 'committed' | 'rolled_back'; createdAt: string }>
  >([]);
  const [healthStatus, setHealthStatus] = useState<{
    ok: boolean;
    persistenceMode?: string;
    aiEnabled: boolean;
    paymentWebhooksEnabled: boolean;
  } | null>(null);

  const loadImportState = useCallback(async () => {
    void tenantApi
      .getHealth()
      .then((h) => setHealthStatus(h))
      .catch(() => setHealthStatus(null));

    if (!isServerRbac || !instituteId) {
      setImportJobs([]);
      setChecklistVersion(0);
      return;
    }
    try {
      const [jobsRes, obRes] = await Promise.all([
        tenantApi.listImportJobs(instituteId),
        tenantApi.getOnboardingChecklist(instituteId),
      ]);
      setImportJobs(jobsRes.jobs);
      const nextChecked: Record<number, boolean> = {};
      COMPLIANCE_ITEMS.forEach((_, idx) => {
        if (obRes.onboarding.items[String(idx)]) nextChecked[idx] = true;
      });
      setCheckedItems(nextChecked);
      setChecklistVersion(obRes.onboarding.version);
      setChecklistNotice(null);
    } catch {
      setImportJobs([]);
    }
  }, [isServerRbac, instituteId]);

  useEffect(() => {
    void loadImportState();
  }, [loadImportState]);

  const detectedHeaders = useMemo(() => {
    const firstLine = csvText.replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '';
    return splitRawHeaderLine(firstLine);
  }, [csvText]);

  const allowedTargets = importType === 'leads' ? LEAD_TARGET_FIELDS : FEE_TARGET_FIELDS;

  useEffect(() => {
    const nextMap: Record<string, string> = {};
    for (const raw of detectedHeaders) {
      const key = raw.toLowerCase().replace(/[\s_-]+/g, '');
      const normalized = COLUMN_ALIASES[key] ?? raw.trim().toLowerCase().replace(/\s+/g, '_');
      if ((allowedTargets as readonly string[]).includes(normalized)) {
        nextMap[raw] = normalized;
      } else {
        nextMap[raw] = columnMap[raw] ?? normalized;
      }
    }
    setColumnMap(nextMap);
    // Re-sync auto-detected suggestions only when raw header list changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detectedHeaders.join('|'), importType]);

  function handleTypeSwitch(nextType: 'leads' | 'fees') {
    setImportType(nextType);
    setCsvText(
      isDemo
        ? nextType === 'leads'
          ? SAMPLE_LEADS_CSV
          : SAMPLE_FEES_CSV
        : nextType === 'leads'
          ? 'student,guardian,phone,course,source,value\n'
          : 'student,guardian,phone,class,total,paid,due_date\n',
    );
    setAuditResult(null);
    setInspection(null);
    setRowEdits({});
    setImportedBanner(null);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (/\.xls$/i.test(file.name)) {
      setImportedBanner('Legacy binary .xls format is unsupported. Save as .xlsx or .csv in Excel first.');
      return;
    }
    if (/\.xlsx$/i.test(file.name)) {
      if (file.size > 2_000_000) {
        setImportedBanner('Excel .xlsx file exceeds 2 MB maximum limit.');
        return;
      }
      try {
        const buffer = await file.arrayBuffer();
        const res = await fetch('/api/imports/parse-xlsx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          body: buffer,
          signal: AbortSignal.timeout(15000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          csvText?: string;
          sheetName?: string;
          rowCount?: number;
          error?: string;
        };
        if (!res.ok || !data.csvText) {
          throw new Error(data.error || `Unable to convert .xlsx file (HTTP ${res.status}).`);
        }
        setCsvText(data.csvText);
        setAuditResult(null);
        setInspection(null);
        setRowEdits({});
        setImportedBanner(
          `Loaded "${file.name}" (sheet "${data.sheetName || 'Sheet1'}", ${data.rowCount ?? 0} rows). Review column mappings below before running audit.`,
        );
      } catch (err) {
        setImportedBanner(err instanceof Error ? err.message : 'Unable to parse uploaded .xlsx workbook.');
      }
      return;
    }
    if (file.size > MAX_CSV_IMPORT_BYTES) {
      setImportedBanner(`CSV file exceeds ${Math.round(MAX_CSV_IMPORT_BYTES / 1000000)} MB maximum limit.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setAuditResult(null);
        setInspection(null);
        setRowEdits({});
        setImportedBanner(`Loaded "${file.name}". Review column mappings below before running audit.`);
      }
    };
    reader.onerror = () => {
      setImportedBanner('Could not read uploaded CSV file.');
    };
    reader.readAsText(file);
  }

  function runInspectionOnCsv(sourceCsv: string) {
    try {
      const normalized = remapCsvColumns(sourceCsv, columnMap);
      const existing = importType === 'leads' ? existingLeadPhones : existingFeePhones;
      const checked = inspectCsvImportTable(normalized, existing, avgAdmissionValue, importType);
      setCsvText(normalized);
      setInspection(checked);
      setAuditResult({
        importedCount: checked.validRows.length,
        duplicateCount: checked.duplicateCount,
        estimatedLeakageValue: checked.estimatedLeakageValue,
        rows: checked.validRows,
      });
      const initialEdits: Record<number, Record<string, string>> = {};
      for (const bad of checked.invalidRows) {
        initialEdits[bad.dataRowIndex] = { ...bad.cells };
      }
      setRowEdits(initialEdits);
      setImportedBanner(null);
    } catch (e) {
      setInspection(null);
      setAuditResult(null);
      setRowEdits({});
      setImportedBanner(e instanceof Error ? e.message : 'Invalid CSV');
    }
  }

  function handleAnalyzeCsv() {
    runInspectionOnCsv(csvText);
  }

  function handleApplyInlineFixes() {
    try {
      const fixedCsv = applyCsvRowCellEdits(csvText, rowEdits);
      runInspectionOnCsv(fixedCsv);
    } catch (e) {
      setImportedBanner(e instanceof Error ? e.message : 'Unable to apply inline row fixes.');
    }
  }

  async function handleToggleChecklistItem(idx: number) {
    const nextChecked = { ...checkedItems, [idx]: !checkedItems[idx] };
    setCheckedItems(nextChecked);
    if (!isServerRbac || !instituteId) return;
    setChecklistSaving(true);
    setChecklistNotice(null);
    try {
      const serialized: Record<string, boolean> = {};
      COMPLIANCE_ITEMS.forEach((_, i) => {
        serialized[String(i)] = Boolean(nextChecked[i]);
      });
      const res = await tenantApi.saveOnboardingChecklist(instituteId, {
        expectedVersion: checklistVersion,
        items: serialized,
      });
      setChecklistVersion(res.onboarding.version);
      setChecklistNotice(`Saved onboarding checklist revision v${res.onboarding.version} on server.`);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        setChecklistNotice('Checklist updated concurrently by another admin. Reloading latest server state.');
        await loadImportState();
      } else {
        setChecklistNotice(err instanceof Error ? err.message : 'Unable to save onboarding checklist.');
      }
    } finally {
      setChecklistSaving(false);
    }
  }

  const invalidRowsPreview = useMemo(() => {
    if (!inspection) return [];
    return inspection.invalidRows;
  }, [inspection]);

  const onboardingSteps = [
    { label: 'Institute Profile Configured', done: Boolean(instituteName.trim()) },
    { label: 'Admissions Leads Loaded (>= 1)', done: existingLeadPhones.length > 0 },
    { label: 'Fee Ledger Accounts Loaded (>= 1)', done: existingFeePhones.length > 0 },
    {
      label: 'DPDP & Operations Checklist Reviewed',
      done: Object.values(checkedItems).filter(Boolean).length === COMPLIANCE_ITEMS.length,
    },
  ];
  const onboardingCompleteCount = onboardingSteps.filter((s) => s.done).length;

  async function handleConfirmImport() {
    if (!auditResult || auditResult.rows.length === 0) return;
    if (invalidRowsPreview.length > 0) {
      setImportedBanner('Missing required fields or invalid amounts. Fix the CSV and analyze again.');
      return;
    }

    if (isServerRbac && onBatchCsvImport) {
      const job = await onBatchCsvImport(importType, csvText);
      if (job) {
        setImportedBanner(
          `Committed server batch ${job.id}: ${job.importedCount} new ${importType} (${job.duplicateCount} duplicates skipped).`,
        );
        setAuditResult(null);
        await loadImportState();
      } else {
        setImportedBanner('Batch import did not complete. Check the notice banner above.');
      }
      return;
    }

    if (importType === 'leads') {
      const mapped: Omit<LeadRecord, 'id' | 'createdAt'>[] = auditResult.rows.map((r) => ({
        instituteId,
        studentName: r['student'] || 'Unnamed Student',
        guardianName: r['guardian'] || 'Parent',
        phone: r['phone'] || '+91 90000 00026',
        courseInterest: r['course'] || 'General Batch',
        source: (['Meta Ads', 'Google Ads', 'Walk-in QR', 'Missed Call', 'Referral', 'Scholarship Test'].includes(r['source'])
          ? r['source']
          : 'Meta Ads') as LeadRecord['source'],
        campaign: 'CSV Audit Import',
        stage: 'New',
        temperature: 'Warm',
        decisionMaker: 'Parent',
        assignedTo: 'Owner',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: Number(r['value']) || avgAdmissionValue,
        lostReason: null,
        preferredLanguage: 'Hindi',
        lastNote: 'Imported via EduYield CSV Dedupe & Audit tool.',
      }));
      const ok = await onImportLeads(mapped);
      if (ok) {
        setImportedBanner(`Imported ${mapped.length} unique leads for ${instituteName} (${auditResult.duplicateCount} duplicates skipped).`);
        setAuditResult(null);
      } else {
        setImportedBanner('Import was not confirmed. Check the error notice above.');
      }
    } else {
      const mapped: Omit<FeeAccountRecord, 'id'>[] = auditResult.rows.map((r) => {
        const total = Number(r['total']);
        const paid = Number(r['paid']) || 0;
        const days = Number(r['days_overdue']) || 0;
        return {
          instituteId,
          studentName: r['student'] || 'Unnamed Student',
          guardianName: r['guardian'] || 'Parent',
          phone: r['phone'] || '+91 90000 00026',
          classBatch: r['class'] || 'Class 10',
          termLabel: 'Imported Ledger',
          totalFee: total,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: Math.min(total, paid),
          dueDate: r['due_date'],
          daysOverdue: days,
          paymentMode: 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: 'Hindi',
          cadenceStage: days >= 30 ? 'T+30' : days >= 15 ? 'T+15' : days > 0 ? 'T+7' : 'Settled',
          lastOutboundAt: null,
        };
      });
      const ok = await onImportFees(mapped);
      if (ok) {
        setImportedBanner(`Imported ${mapped.length} unique fee ledger rows for ${instituteName} (${auditResult.duplicateCount} duplicates skipped).`);
        setAuditResult(null);
      } else {
        setImportedBanner('Import was not confirmed. Check the error notice above.');
      }
    }
  }

  async function handleRollbackBatch(jobId: string) {
    if (!isServerRbac || !instituteId) return;
    try {
      await tenantApi.rollbackImportJob(instituteId, jobId);
      setImportedBanner(`Safely rolled back import batch ${jobId}.`);
      await loadImportState();
      if (onRefreshWorkspace) await onRefreshWorkspace();
    } catch (err) {
      setImportedBanner(err instanceof Error ? err.message : 'Rollback blocked for this batch.');
    }
  }

  return (
    <div className="ey-view studio-auditimport space-y-6">
      <div className="ey-page-heading">
        <p className="text-xs text-slate-500">
          Bring your institute records into EduYield · {instituteName}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-0.5">
          Import records
        </h1>
      </div>

      <nav className="studio-mode-tabs" aria-label="Import and readiness"><button type="button" aria-pressed={importPanel==='records'} onClick={()=>setImportPanel('records')}>Import records</button><button type="button" aria-pressed={importPanel==='readiness'} onClick={()=>setImportPanel('readiness')}>Launch checklist</button></nav>
      <div hidden={importPanel!=='records'} className="nx-import-progress" aria-label="Import workflow"><div aria-current={!auditResult?'step':undefined}><span>01</span><strong>Prepare &amp; map</strong><small>Choose records and verify columns.</small></div><div aria-current={auditResult?'step':undefined}><span>02</span><strong>Review &amp; confirm</strong><small>Check errors before committing.</small></div></div>
      {/* Onboarding Progress + Live API Health */}
      <div hidden={importPanel!=='readiness'} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Guided Institution Onboarding Progress</h2>
            <p className="text-xs text-slate-500">Live activation readiness tracker for {instituteName}.</p>
          </div>
          <div className="flex items-center gap-3">
            {healthStatus && (
              <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                <Server className="w-3 h-3 text-[#0F4C3A]" />
                API {healthStatus.ok ? 'Online' : 'Degraded'} · AI {healthStatus.aiEnabled ? 'On' : 'Off'} · Webhooks {healthStatus.paymentWebhooksEnabled ? 'On' : 'Off'}
              </span>
            )}
            <span className="text-xs font-mono-num font-semibold text-[#0F4C3A]">
              {onboardingCompleteCount} / {onboardingSteps.length} Complete
            </span>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {onboardingSteps.map((step) => (
            <div
              key={step.label}
              className={`border rounded-lg p-3 flex items-center gap-2 ${
                step.done ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-[#F8F9FB] border-slate-200 text-slate-600'
              }`}
            >
              <CheckCircle2 className={`w-4 h-4 shrink-0 ${step.done ? 'text-emerald-700' : 'text-slate-300'}`} />
              <span className="font-medium">{step.label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 items-start">
        {/* Left: CSV Upload, Column Mapper & Dedupe Engine */}
        <div hidden={importPanel!=='records'} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div hidden={Boolean(auditResult)} className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[#0F4C3A]" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">Upload and map your records</h2>
                <p className="text-xs text-slate-500">Upload a CSV file or paste ERP export, map columns, and check duplicates.</p>
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => handleTypeSwitch('leads')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                  importType === 'leads' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Leads CSV
              </button>
              <button
                type="button"
                onClick={() => handleTypeSwitch('fees')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                  importType === 'fees' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Fee Ledger CSV
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F8F9FB] border border-slate-200 rounded-lg px-3 py-2 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700">
              <span>Upload `.csv` or `.xlsx` (max 2 MB / {MAX_CSV_IMPORT_ROWS} rows):</span>
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Upload CSV or Excel file"
                onChange={(e) => void handleFileUpload(e)}
                className="text-xs file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-200 file:bg-white file:text-slate-700 hover:file:bg-slate-50"
              />
            </label>
            <span className="text-[11px] text-slate-500">
              Safe in-memory OpenXML <code className="font-mono">.xlsx</code> &amp; formula neutralization active.
            </span>
          </div>

          {/* Interactive Column Mapper */}
          {detectedHeaders.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3 space-y-2 bg-[#F8F9FB]">
              <div className="text-xs font-semibold text-slate-700">Column Mapping ({detectedHeaders.length} detected)</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {detectedHeaders.map((raw) => (
                  <label key={raw} className="block bg-white border border-slate-200 rounded p-2">
                    <span className="block font-mono text-[11px] text-slate-500 truncate" title={raw}>
                      {raw}
                    </span>
                    <select
                      aria-label={`Map column ${raw}`}
                      value={columnMap[raw] ?? raw}
                      onChange={(e) =>
                        setColumnMap((prev) => ({
                          ...prev,
                          [raw]: e.target.value,
                        }))
                      }
                      className="mt-1 w-full border border-slate-200 rounded px-1.5 py-1 text-xs bg-white"
                    >
                      {allowedTargets.map((t) => (
                        <option key={t} value={t}>
                          {t === '__ignore__' ? 'Ignore column' : t}
                        </option>
                      ))}
                      {!(allowedTargets as readonly string[]).includes(columnMap[raw] ?? raw) && (
                        <option value={columnMap[raw] ?? raw}>{columnMap[raw] ?? raw} (custom)</option>
                      )}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          <textarea
            aria-label="CSV input data"
            rows={7}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setAuditResult(null);
            }}
            className="w-full font-mono-num text-xs px-3.5 py-3 bg-[#F8F9FB] border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C3A]"
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleAnalyzeCsv}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] transition-colors"
            >
              <Upload className="w-4 h-4" />
              Review records
            </button>
            <button
              type="button"
              onClick={() => {
                setCsvText(
                  isDemo
                    ? importType === 'leads'
                      ? SAMPLE_LEADS_CSV
                      : SAMPLE_FEES_CSV
                    : importType === 'leads'
                      ? 'student,guardian,phone,course,source,value\n'
                      : 'student,guardian,phone,class,total,paid,due_date\n',
                );
                setAuditResult(null);
              }}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              {isDemo ? 'Reset Sample CSV' : 'Clear to CSV headers'}
            </button>
            <button
              type="button"
              onClick={() => {
                setImportType('leads');
                setCsvText(SAMPLE_BAD_ROWS_CSV);
                setAuditResult(null);
                setInspection(null);
                setRowEdits({});
                setImportedBanner(null);
              }}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Try sample validation errors
            </button>
          </div>

          </div>
          {auditResult && (
            <div className="bg-[#F8F9FB] border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="nx-import-review-head"><div><h2>Review your import</h2><p>Check duplicates, validation errors and the number of new records.</p></div><button type="button" className="nx-outline" onClick={()=>{setAuditResult(null);setInspection(null);setRowEdits({});}}>Back to mapping</button></div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Unique New Rows</div>
                  <div className="text-lg font-semibold font-mono-num text-slate-900">{auditResult.importedCount}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Duplicates Filtered</div>
                  <div className="text-lg font-semibold font-mono-num text-amber-700">{auditResult.duplicateCount}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Recoverable Value</div>
                  <div className="text-lg font-semibold font-mono-num text-emerald-700">
                    {formatINR(auditResult.estimatedLeakageValue, true)}
                  </div>
                </div>
              </div>
              {inspection && inspection.formulaInjectionCells > 0 && (
                <div className="bg-slate-100 border border-slate-200 rounded-lg p-3 text-xs text-slate-800">
                  <strong>Formula Safety:</strong> {inspection.formulaInjectionCells} cell(s) starting with{' '}
                  <code className="font-mono">=</code>, <code className="font-mono">+</code>,{' '}
                  <code className="font-mono">-</code>, or <code className="font-mono">@</code> are treated strictly as literal text on import and escaped with a leading single quote on CSV export.
                </div>
              )}
              {invalidRowsPreview.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-950 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {invalidRowsPreview.length} row(s) need inline correction before import:
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyInlineFixes}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C3A] rounded-md hover:bg-[#0B3B2D]"
                    >
                      Apply Inline Fixes &amp; Re-Validate
                    </button>
                  </div>
                  <div className="space-y-2.5 max-h-80 overflow-y-auto">
                    {invalidRowsPreview.map((bad) => {
                      const edited = rowEdits[bad.dataRowIndex] ?? bad.cells;
                      const editableCols = inspection?.headers ?? Object.keys(bad.cells);
                      return (
                        <div key={bad.dataRowIndex} className="bg-white border border-amber-200 rounded-lg p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800">
                            <span>Row #{bad.rowNumber}</span>
                            <span className="text-[11px] font-normal text-red-700">
                              {Object.values(bad.errors).join(' · ')}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {editableCols.map((col) => (
                              <label key={col} className="block">
                                <span className="text-[11px] font-mono text-slate-500">
                                  {col}
                                  {bad.errors[col] && <span className="text-red-600 ml-1">*</span>}
                                </span>
                                <input
                                  aria-label={`Row ${bad.rowNumber} ${col}`}
                                  value={edited[col] ?? ''}
                                  onChange={(e) =>
                                    setRowEdits((prev) => ({
                                      ...prev,
                                      [bad.dataRowIndex]: {
                                        ...(prev[bad.dataRowIndex] ?? bad.cells),
                                        [col]: e.target.value,
                                      },
                                    }))
                                  }
                                  className={`mt-0.5 w-full rounded border px-2 py-1 text-xs font-mono-num ${
                                    bad.errors[col]
                                      ? 'border-red-400 bg-red-50/40'
                                      : 'border-slate-200 bg-white'
                                  }`}
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleConfirmImport()}
                  disabled={auditResult.importedCount === 0 || invalidRowsPreview.length > 0}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0F4C3A] rounded-lg hover:bg-[#0B3B2D] disabled:opacity-50"
                >
                  Confirm &amp; Import {auditResult.importedCount} Record{auditResult.importedCount === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          )}

          {importedBanner && (
            <div className="flex items-center gap-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span>{importedBanner}</span>
            </div>
          )}

          {/* Server Import Batch History & Safe Rollback */}
          {isServerRbac && (
            <div className="border-t border-slate-200 pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Server Import History &amp; Safe Rollback ({importJobs.length})
              </div>
              {importJobs.length === 0 ? (
                <p className="text-xs text-slate-500">No committed CSV batches yet for this institute.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                  {importJobs.slice(0, 5).map((job) => (
                    <div key={job.id} className="p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900 uppercase">{job.mode}</span> · {job.importedCount} rows (
                        {job.duplicateCount} skipped) ·{' '}
                        <span className={job.status === 'rolled_back' ? 'text-amber-700' : 'text-emerald-700'}>
                          {job.status}
                        </span>
                        <div className="text-[11px] font-mono text-slate-400">{job.id}</div>
                      </div>
                      {job.status === 'committed' && (
                        <button
                          type="button"
                          onClick={() => void handleRollbackBatch(job.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Rollback Batch
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Trust & Compliance Launch Checklist */}
        <div hidden={importPanel!=='readiness'} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Trust &amp; Compliance Checklist</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Mandatory legal, DPDP, TRAI/DLT, and direct-settlement guardrails before launching outbound campaigns.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {COMPLIANCE_ITEMS.map((item, idx) => (
              <label key={idx} className="flex items-start gap-3 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={checklistSaving}
                  checked={Boolean(checkedItems[idx])}
                  onChange={() => void handleToggleChecklistItem(idx)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F4C3A] focus:ring-[#0F4C3A]"
                />
                <span className={`text-xs leading-relaxed ${checkedItems[idx] ? 'text-slate-900 font-medium' : 'text-slate-600'}`}>
                  {item}
                </span>
              </label>
            ))}
          </div>
          {checklistNotice && (
            <div role="status" className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
              {checklistNotice}
            </div>
          )}
          <div className="pt-2 text-xs text-slate-500 leading-relaxed">
            <strong>Status:</strong>{' '}
            {isServerRbac
              ? `Persisted per-tenant checklist (server revision v${checklistVersion}) — operational activation state only, not external legal sign-off.`
              : 'Demo mode: sign in to persist per-tenant onboarding state on the server. Humans stay in the loop for sensitive parent communication.'}
          </div>
        </div>
      </div>
    </div>
  );
};
