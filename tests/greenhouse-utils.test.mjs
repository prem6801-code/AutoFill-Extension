import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuestionKey, getProfileCompletion, normalizeLabel } from '../content/greenhouse-utils.js';

test('normalizes labels into stable question keys', () => {
  assert.equal(normalizeLabel('What is your salary expectation?'), 'what_is_your_salary_expectation');
  assert.equal(createQuestionKey('Work authorization *'), 'work_authorization');
});

test('reports missing profile fields for onboarding', () => {
  const result = getProfileCompletion({ firstName: 'Ada', email: 'ada@example.com' });

  assert.equal(result.complete, false);
  assert.deepEqual(result.missing, ['lastName', 'phone']);
  assert.equal(result.percent, 50);
});

test('creates stable keys for workday-style questions', () => {
  assert.equal(createQuestionKey('How did you hear about this role?'), 'how_did_you_hear_about_this_role');
});
