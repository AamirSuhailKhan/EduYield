import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLeadIntakeFields, MAX_LEAD_FEE_VALUE_INR } from './leadIntake.ts';

test('leadIntake accepts a valid submission and applies typed defaults', () => {
  const result = checkLeadIntakeFields({ feeValue: '12500.50' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.feeValue, 12500.5);
  assert.equal(result.source, 'Meta Ads');
  assert.equal(result.temperature, 'Hot');
  assert.equal(result.decisionMaker, 'Parent');
  assert.equal(result.preferredLanguage, 'Hindi');
});

test('leadIntake treats a missing or blank fee value as zero instead of NaN', () => {
  for (const feeValue of [undefined, null, '']) {
    const result = checkLeadIntakeFields({ feeValue });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.feeValue, 0);
  }
});

test('leadIntake rejects non-numeric, negative, oversized, and sub-paise fee values', () => {
  for (const feeValue of ['abc', -1, MAX_LEAD_FEE_VALUE_INR + 1, 'Infinity', NaN]) {
    assert.equal(checkLeadIntakeFields({ feeValue }).ok, false, `expected rejection for ${String(feeValue)}`);
  }
  assert.equal(checkLeadIntakeFields({ feeValue: 10.005 }).ok, false);
});

test('leadIntake rejects unknown enum values instead of storing them', () => {
  assert.equal(checkLeadIntakeFields({ source: 'Billboard' }).ok, false);
  assert.equal(checkLeadIntakeFields({ temperature: 'Boiling' }).ok, false);
  assert.equal(checkLeadIntakeFields({ decisionMaker: 'Teacher' }).ok, false);
  assert.equal(checkLeadIntakeFields({ preferredLanguage: 'Klingon' }).ok, false);
});
