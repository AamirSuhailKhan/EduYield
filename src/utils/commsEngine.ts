import { canContactParent, type MessageTemplate } from './revenueLogic.ts';
import { indiaHour } from './pilotSafety.ts';

export type DispatchChannel = 'WhatsApp' | 'SMS' | 'Call';

export interface ConsentSnapshot {
  whatsappOptIn: boolean;
  smsOptIn: boolean;
  voiceOptIn: boolean;
  guardianVerifiedForMinor: boolean;
  optOutChannels: DispatchChannel[];
}

export interface TemplateRenderResult {
  ok: boolean;
  renderedBody: string;
  missingVariables: string[];
  errors: string[];
}

export interface EvaluateOutboundDispatchParams {
  template: MessageTemplate;
  channel: DispatchChannel;
  variables: Record<string, string | number>;
  holdSensitive: boolean;
  consent?: ConsentSnapshot | null;
  localHour?: number;
  outboundCountTodayOnChannel: number;
  providerConfigured?: boolean;
}

export interface OutboundDispatchEvaluation {
  allowed: boolean;
  dispatched: false;
  policyPassed: boolean;
  channel: DispatchChannel;
  reasons: string[];
  renderedBody?: string;
  evaluatedAt: string;
}

const PROHIBITED_CONTENT_PATTERNS = [
  /\bpublic\s*shaming\b/i,
  /\bblacklisted\b/i,
  /\bbarred\s+from\s+(?:class|school|exam)\b/i,
  /\bpolice\s+action\b/i,
  /\blegal\s+threat\b/i,
];

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out.trim().slice(0, 240);
}

/** Extracts unique `{{Placeholder}}` keys declared inside a message template body. */
export function extractTemplatePlaceholders(body: string): string[] {
  const keys = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    keys.add(match[1]);
  }
  return Array.from(keys);
}

function templateMatchesChannel(templateChannel: MessageTemplate['channel'], target: DispatchChannel): boolean {
  if (templateChannel === 'Call Script') return target === 'Call';
  return templateChannel === target;
}

/** Validates template approval, policy safety, and variable substitution without dispatching. */
export function renderApprovedTemplate(
  template: MessageTemplate,
  variables: Record<string, string | number>,
): TemplateRenderResult {
  const errors: string[] = [];
  if (template.approvalStatus !== 'Approved') {
    errors.push(`Template "${template.name}" is Pending Review / DLT approval and cannot be dispatched.`);
  }

  for (const pattern of PROHIBITED_CONTENT_PATTERNS) {
    if (pattern.test(template.body)) {
      errors.push('Template wording violates respectful guardian communication policy.');
      break;
    }
  }

  const placeholders = extractTemplatePlaceholders(template.body);
  const missingVariables: string[] = [];
  let rendered = template.body;

  for (const key of placeholders) {
    const raw = variables[key];
    const clean = raw === undefined || raw === null ? '' : stripControlChars(String(raw));
    if (!clean) {
      missingVariables.push(key);
      continue;
    }
    const escapedKey = key.replace(/\./g, '\\.');
    rendered = rendered.replace(new RegExp(`\\{\\{\\s*${escapedKey}\\s*\\}\\}`, 'g'), clean);
  }

  if (missingVariables.length > 0) {
    errors.push(`Missing required template variable(s): ${missingVariables.join(', ')}.`);
  }

  return {
    ok: errors.length === 0,
    renderedBody: rendered,
    missingVariables,
    errors,
  };
}

/**
 * Evaluates all pre-dispatch compliance gates fail-closed.
 * Always returns `dispatched: false` because official BSP/DLT transport adapters are not configured.
 */
export function evaluateOutboundDispatch(params: EvaluateOutboundDispatchParams): OutboundDispatchEvaluation {
  const reasons: string[] = [];

  if (!templateMatchesChannel(params.template.channel, params.channel)) {
    reasons.push(`Template channel "${params.template.channel}" cannot be dispatched over "${params.channel}".`);
  }

  const renderResult = renderApprovedTemplate(params.template, params.variables);
  if (!renderResult.ok) {
    reasons.push(...renderResult.errors);
  }

  const timingAndHold = canContactParent({
    holdSensitive: params.holdSensitive,
    localHour: params.localHour ?? indiaHour(),
    outboundCountTodayOnChannel: params.outboundCountTodayOnChannel,
  });
  if (!timingAndHold.allowed) {
    reasons.push(...timingAndHold.reasons);
  }

  const consent = params.consent;
  if (!consent) {
    reasons.push('No recorded guardian consent entry found for this contact.');
  } else {
    if (!consent.guardianVerifiedForMinor) {
      reasons.push('Verifiable guardian consent for minor is not completed.');
    }
    if (consent.optOutChannels.includes(params.channel)) {
      reasons.push(`Guardian has opted out of ${params.channel} notifications.`);
    }
    const hasChannelOptIn =
      params.channel === 'WhatsApp'
        ? consent.whatsappOptIn
        : params.channel === 'SMS'
          ? consent.smsOptIn
          : consent.voiceOptIn;
    if (!hasChannelOptIn) {
      reasons.push(`Explicit ${params.channel} opt-in has not been granted.`);
    }
  }

  const policyPassed = reasons.length === 0;
  if (!params.providerConfigured) {
    reasons.push('Official communication provider adapter (WhatsApp BSP / DLT SMS / Telephony) is not configured.');
  }

  return {
    allowed: policyPassed && Boolean(params.providerConfigured),
    dispatched: false,
    policyPassed,
    channel: params.channel,
    reasons,
    renderedBody: renderResult.ok ? renderResult.renderedBody : undefined,
    evaluatedAt: new Date().toISOString(),
  };
}
