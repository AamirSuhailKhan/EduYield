import type { DecisionMaker, LeadRecord, LeadSource, LeadTemperature } from './revenueLogic.ts';

export const LEAD_SOURCES: readonly LeadSource[] = [
  'Meta Ads',
  'Google Ads',
  'Walk-in QR',
  'Missed Call',
  'Referral',
  'Scholarship Test',
];
export const LEAD_TEMPERATURES: readonly LeadTemperature[] = ['Hot', 'Warm', 'Cold'];
export const DECISION_MAKERS: readonly DecisionMaker[] = ['Parent', 'Student', 'Both'];
export const LEAD_LANGUAGES: readonly LeadRecord['preferredLanguage'][] = ['English', 'Hindi', 'Hinglish'];

/** Upper bound matching the money guard used for fee accounts (₹1 crore). */
export const MAX_LEAD_FEE_VALUE_INR = 10_000_000;

export type LeadIntakeCheck =
  | {
      ok: true;
      feeValue: number;
      source: LeadSource;
      temperature: LeadTemperature;
      decisionMaker: DecisionMaker;
      preferredLanguage: LeadRecord['preferredLanguage'];
    }
  | { ok: false; error: string };

/**
 * Validates typed numeric and enum fields on manual lead submissions before persistence.
 */
export function checkLeadIntakeFields(body: {
  feeValue?: unknown;
  source?: unknown;
  temperature?: unknown;
  decisionMaker?: unknown;
  preferredLanguage?: unknown;
}): LeadIntakeCheck {
  const rawFee = body.feeValue;
  const feeValue =
    rawFee === undefined || rawFee === null || rawFee === ''
      ? 0
      : typeof rawFee === 'number'
        ? rawFee
        : Number(rawFee);
  if (!Number.isFinite(feeValue) || feeValue < 0 || feeValue > MAX_LEAD_FEE_VALUE_INR) {
    return { ok: false, error: `Fee value must be a number between 0 and ${MAX_LEAD_FEE_VALUE_INR}.` };
  }
  if (Math.abs(feeValue * 100 - Math.round(feeValue * 100)) > 0.00001) {
    return { ok: false, error: 'Fee value may have at most two decimal places.' };
  }

  const source = (body.source ?? 'Meta Ads') as LeadSource;
  if (!LEAD_SOURCES.includes(source)) {
    return { ok: false, error: `Unknown lead source. Allowed: ${LEAD_SOURCES.join(', ')}.` };
  }
  const temperature = (body.temperature ?? 'Hot') as LeadTemperature;
  if (!LEAD_TEMPERATURES.includes(temperature)) {
    return { ok: false, error: `Unknown lead temperature. Allowed: ${LEAD_TEMPERATURES.join(', ')}.` };
  }
  const decisionMaker = (body.decisionMaker ?? 'Parent') as DecisionMaker;
  if (!DECISION_MAKERS.includes(decisionMaker)) {
    return { ok: false, error: `Unknown decision maker. Allowed: ${DECISION_MAKERS.join(', ')}.` };
  }
  const preferredLanguage = (body.preferredLanguage ?? 'Hindi') as LeadRecord['preferredLanguage'];
  if (!LEAD_LANGUAGES.includes(preferredLanguage)) {
    return { ok: false, error: `Unknown preferred language. Allowed: ${LEAD_LANGUAGES.join(', ')}.` };
  }

  return { ok: true, feeValue, source, temperature, decisionMaker, preferredLanguage };
}
