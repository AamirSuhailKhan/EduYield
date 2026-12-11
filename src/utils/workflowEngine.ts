import { evaluateOutboundDispatch, type ConsentSnapshot, type DispatchChannel } from './commsEngine.ts';
import {
  computeFeeDue,
  type FeeAccountRecord,
  type LeadRecord,
  type MessageTemplate,
} from './revenueLogic.ts';
import { indiaDate, indiaHour } from './pilotSafety.ts';

export type WorkflowTrigger =
  | 'lead.created'
  | 'lead.sla_breached'
  | 'fee.due_approaching'
  | 'fee.overdue'
  | 'fee.promise_missed'
  | 'fee.dispute_opened'
  | 'payment.verified';

export interface WorkflowRuleDefinition {
  id: string;
  instituteId: string;
  name: string;
  trigger: WorkflowTrigger;
  channel: DispatchChannel;
  templateId?: string;
  actionType: 'create_task' | 'draft_notification' | 'escalate_principal';
  enabled: boolean;
  dryRunOnly: boolean;
  cooldownHours: number;
  maxRetries: number;
}

export interface WorkflowExecutionRecord {
  id: string;
  instituteId: string;
  ruleId: string;
  trigger: WorkflowTrigger;
  entityId: string;
  entityType: 'lead' | 'fee';
  studentName: string;
  idempotencyKey: string;
  status: 'dry_run' | 'blocked' | 'duplicate_skipped' | 'queued' | 'dead_letter';
  recommendedAction: string;
  reasons: string[];
  executedAt: string;
}

/** Returns default conservative P0 workflow rule definitions for an institute. */
export function defaultWorkflowRulesForInstitute(instituteId: string): WorkflowRuleDefinition[] {
  return [
    {
      id: `wf-${instituteId}-sla`,
      instituteId,
      name: '5-Minute Missed Lead SLA Alert',
      trigger: 'lead.sla_breached',
      channel: 'Call',
      actionType: 'create_task',
      enabled: true,
      dryRunOnly: true,
      cooldownHours: 12,
      maxRetries: 2,
    },
    {
      id: `wf-${instituteId}-fee-due`,
      instituteId,
      name: 'Overdue Fee Gentle Reminder (Consent + Quiet-Hour Checked)',
      trigger: 'fee.overdue',
      channel: 'WhatsApp',
      actionType: 'draft_notification',
      enabled: true,
      dryRunOnly: true,
      cooldownHours: 24,
      maxRetries: 3,
    },
    {
      id: `wf-${instituteId}-dispute`,
      instituteId,
      name: 'Guardian Dispute -> Immediate Hold & Review',
      trigger: 'fee.dispute_opened',
      channel: 'Call',
      actionType: 'escalate_principal',
      enabled: true,
      dryRunOnly: true,
      cooldownHours: 48,
      maxRetries: 1,
    },
  ];
}

function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

/**
 * Evaluates enabled workflow rules deterministically with idempotency, hold,
 * quiet-hour, daily cap, and consent compliance checks (zero live external sends).
 */
export function evaluateWorkflowRules(params: {
  instituteId: string;
  rules: WorkflowRuleDefinition[];
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  consentsByPhone: Map<string, ConsentSnapshot>;
  templates: MessageTemplate[];
  existingExecutionKeys: ReadonlySet<string>;
  dailyChannelCounts: ReadonlyMap<string, number>;
  now?: Date;
  providerConfigured?: boolean;
}): WorkflowExecutionRecord[] {
  const now = params.now ?? new Date();
  const dateKey = indiaDate(now);
  const hourIst = indiaHour(now);
  const out: WorkflowExecutionRecord[] = [];

  for (const rule of params.rules) {
    if (!rule.enabled || rule.instituteId !== params.instituteId) continue;

    if (rule.trigger === 'lead.created' || rule.trigger === 'lead.sla_breached') {
      for (const lead of params.leads) {
        if (lead.instituteId !== params.instituteId) continue;
        if (lead.stage === 'Admitted' || lead.stage === 'Lost') continue;

        const elapsedMin = Math.floor((now.getTime() - Date.parse(lead.createdAt)) / 60000);
        const matches =
          rule.trigger === 'lead.created'
            ? lead.stage === 'New'
            : lead.firstContactedAt === null && elapsedMin > 5;
        if (!matches) continue;

        const idempotencyKey = `${rule.id}:${lead.id}:${dateKey}`;
        if (params.existingExecutionKeys.has(idempotencyKey)) {
          out.push({
            id: `wfexec-${idempotencyKey}`,
            instituteId: params.instituteId,
            ruleId: rule.id,
            trigger: rule.trigger,
            entityId: lead.id,
            entityType: 'lead',
            studentName: lead.studentName,
            idempotencyKey,
            status: 'duplicate_skipped',
            recommendedAction: `${rule.name} already evaluated on ${dateKey}.`,
            reasons: ['Duplicate execution prevented by idempotency key.'],
            executedAt: now.toISOString(),
          });
          continue;
        }

        const digits = phoneDigits(lead.phone);
        const tpl =
          params.templates.find((t) => t.id === rule.templateId) ??
          params.templates.find((t) => t.desk === 'admissions');
        const dailyCount = params.dailyChannelCounts.get(`${digits}:${rule.channel}:${dateKey}`) ?? 0;

        if (rule.actionType === 'draft_notification' && tpl) {
          const evalRes = evaluateOutboundDispatch({
            template: tpl,
            channel: rule.channel,
            variables: {
              Student: lead.studentName,
              Guardian: lead.guardianName,
              Course: lead.courseInterest,
              Institute: 'EduYield Partner',
              Slot: lead.demoSlot || 'TBD',
            },
            holdSensitive: false,
            consent: params.consentsByPhone.get(digits) ?? null,
            localHour: hourIst,
            outboundCountTodayOnChannel: dailyCount,
            providerConfigured: params.providerConfigured ?? false,
          });
          out.push({
            id: `wfexec-${idempotencyKey}`,
            instituteId: params.instituteId,
            ruleId: rule.id,
            trigger: rule.trigger,
            entityId: lead.id,
            entityType: 'lead',
            studentName: lead.studentName,
            idempotencyKey,
            status: evalRes.policyPassed && rule.dryRunOnly ? 'dry_run' : 'blocked',
            recommendedAction: `${rule.name} (${rule.channel})`,
            reasons: evalRes.reasons,
            executedAt: now.toISOString(),
          });
        } else {
          out.push({
            id: `wfexec-${idempotencyKey}`,
            instituteId: params.instituteId,
            ruleId: rule.id,
            trigger: rule.trigger,
            entityId: lead.id,
            entityType: 'lead',
            studentName: lead.studentName,
            idempotencyKey,
            status: 'dry_run',
            recommendedAction: `Create internal operator SLA review task for ${lead.studentName}.`,
            reasons: [],
            executedAt: now.toISOString(),
          });
        }
      }
      continue;
    }

    for (const acc of params.feeAccounts) {
      if (acc.instituteId !== params.instituteId) continue;
      const due = computeFeeDue(acc);
      const promiseOverdue =
        acc.promiseStatus === 'Active' && acc.promiseDate !== null && acc.promiseDate < dateKey;

      const matches =
        (rule.trigger === 'fee.overdue' && due > 0 && acc.daysOverdue > 0) ||
        (rule.trigger === 'fee.due_approaching' && due > 0 && acc.dueDate >= dateKey) ||
        (rule.trigger === 'fee.promise_missed' && due > 0 && promiseOverdue) ||
        (rule.trigger === 'fee.dispute_opened' && acc.holdSensitive);

      if (!matches) continue;

      const idempotencyKey = `${rule.id}:${acc.id}:${dateKey}`;
      if (params.existingExecutionKeys.has(idempotencyKey)) {
        out.push({
          id: `wfexec-${idempotencyKey}`,
          instituteId: params.instituteId,
          ruleId: rule.id,
          trigger: rule.trigger,
          entityId: acc.id,
          entityType: 'fee',
          studentName: acc.studentName,
          idempotencyKey,
          status: 'duplicate_skipped',
          recommendedAction: `${rule.name} already evaluated on ${dateKey}.`,
          reasons: ['Duplicate execution prevented by idempotency key.'],
          executedAt: now.toISOString(),
        });
        continue;
      }

      if (rule.actionType === 'escalate_principal' || rule.actionType === 'create_task') {
        out.push({
          id: `wfexec-${idempotencyKey}`,
          instituteId: params.instituteId,
          ruleId: rule.id,
          trigger: rule.trigger,
          entityId: acc.id,
          entityType: 'fee',
          studentName: acc.studentName,
          idempotencyKey,
          status: 'dry_run',
          recommendedAction:
            rule.actionType === 'escalate_principal'
              ? `Keep outreach paused and route ${acc.studentName} to Principal review queue.`
              : `Create internal follow-up task for ${acc.studentName}.`,
          reasons: acc.holdSensitive ? ['Account on Principal Hold — outbound suppressed.'] : [],
          executedAt: now.toISOString(),
        });
        continue;
      }

      const digits = phoneDigits(acc.phone);
      const tpl =
        params.templates.find((t) => t.id === rule.templateId) ??
        params.templates.find((t) => t.desk === 'fees');
      if (!tpl) continue;
      const dailyCount = params.dailyChannelCounts.get(`${digits}:${rule.channel}:${dateKey}`) ?? 0;

      const evalRes = evaluateOutboundDispatch({
        template: tpl,
        channel: rule.channel,
        variables: {
          Guardian: acc.guardianName,
          Student: acc.studentName,
          Amount: `₹${due}`,
          DueDate: acc.dueDate,
        },
        holdSensitive: acc.holdSensitive,
        consent: params.consentsByPhone.get(digits) ?? null,
        localHour: hourIst,
        outboundCountTodayOnChannel: dailyCount,
        providerConfigured: params.providerConfigured ?? false,
      });
      out.push({
        id: `wfexec-${idempotencyKey}`,
        instituteId: params.instituteId,
        ruleId: rule.id,
        trigger: rule.trigger,
        entityId: acc.id,
        entityType: 'fee',
        studentName: acc.studentName,
        idempotencyKey,
        status: evalRes.policyPassed && rule.dryRunOnly ? 'dry_run' : 'blocked',
        recommendedAction: `${rule.name} (${rule.channel})`,
        reasons: evalRes.reasons,
        executedAt: now.toISOString(),
      });
    }
  }

  return out;
}
