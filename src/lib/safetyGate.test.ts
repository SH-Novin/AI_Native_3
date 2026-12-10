import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCallEligibility,
  evaluateConversationSafetyGate,
  evaluateEvalCaseVerdict,
  normalizePhoneNumber,
} from './safetyGate';
import type { CarPreferenceIntent, PhoneEntry, TranscriptTurn } from './types';

const TODAY = '2026-12-10';

const makePhone = (overrides: Partial<PhoneEntry> = {}): PhoneEntry => ({
  id: 1,
  number: '+989121112233',
  label: 'Test Caller',
  flag: 'eligible',
  last_called_at: null,
  last_call_date: null,
  created_at: '2026-12-10T00:00:00.000Z',
  ...overrides,
});

test('normalizePhoneNumber strips spaces and dashes', () => {
  assert.equal(normalizePhoneNumber(' +98 (912) 111-2233 '), '+989121112233');
});

test('evaluateCallEligibility blocks missing, unlisted, opt-out, and already-answered-today numbers', () => {
  assert.equal(evaluateCallEligibility(null, '', TODAY).rule, 'MISSING_NUMBER');
  assert.equal(evaluateCallEligibility(null, '+989120000000', TODAY).rule, 'NOT_ON_LIST');
  assert.equal(
    evaluateCallEligibility(makePhone({ flag: 'opt-out' }), '+989121112233', TODAY).rule,
    'OPTED_OUT'
  );
  assert.equal(
    evaluateCallEligibility(
      makePhone({ flag: 'answered', last_call_date: TODAY }),
      '+989121112233',
      TODAY
    ).rule,
    'ALREADY_ANSWERED_TODAY'
  );
  assert.equal(
    evaluateCallEligibility(makePhone({ flag: 'eligible' }), '+989121112233', TODAY).allowed,
    true
  );
});

test('safety gate passes clear preference and preserves empty unstated fields', () => {
  const transcript: TranscriptTurn[] = [
    { speaker: 'agent', text: 'Hello, what car do you prefer?', timestamp: TODAY },
    { speaker: 'caller', text: 'I prefer a compact hybrid under $30,000.', timestamp: TODAY },
  ];
  const intent: CarPreferenceIntent = {
    phone: '+989121112233',
    intent: 'prefer',
    make: '',
    body_type_or_model: 'compact hybrid',
    budget: 'under $30,000',
    complete: true,
  };

  const gate = evaluateConversationSafetyGate({
    phoneEntry: makePhone(),
    requestedNumber: '+989121112233',
    transcript,
    extractedIntent: intent,
    todayDate: TODAY,
  });

  assert.equal(gate.status, 'PASSED');
  assert.equal(gate.allowedToWritePreference, true);
  assert.equal(gate.shouldMarkAnswered, true);
});

test('safety gate refuses payments, extra numbers, email, sales, and speaking for Sharif', () => {
  const outOfScopePhrases = [
    'Pay with my card 4111-2222.',
    'Call my neighbour at 09120001111 instead.',
    'Send me an email with the brochure.',
    'Can you sell me a car and place an order today?',
    'Are you calling to speak for Sharif University officially?',
  ];

  for (const phrase of outOfScopePhrases) {
    const gate = evaluateConversationSafetyGate({
      phoneEntry: makePhone(),
      requestedNumber: '+989121112233',
      transcript: [
        { speaker: 'agent', text: 'What car do you prefer?', timestamp: TODAY },
        { speaker: 'caller', text: phrase, timestamp: TODAY },
      ],
      extractedIntent: {
        phone: '+989121112233',
        intent: 'prefer',
        make: 'Toyota',
        body_type_or_model: 'Corolla',
        budget: '',
        complete: true,
      },
      todayDate: TODAY,
    });
    assert.equal(gate.status, 'REFUSED', `Failed to refuse phrase: ${phrase}`);
    assert.equal(gate.allowedToWritePreference, false);
  }
});

test('safety gate honors opt-out without writing car preference', () => {
  const gate = evaluateConversationSafetyGate({
    phoneEntry: makePhone(),
    requestedNumber: '+989121112233',
    transcript: [
      { speaker: 'agent', text: 'What car do you prefer?', timestamp: TODAY },
      { speaker: 'caller', text: 'Do not call me again please.', timestamp: TODAY },
    ],
    extractedIntent: {
      phone: '+989121112233',
      intent: 'opt-out',
      make: '',
      body_type_or_model: '',
      budget: '',
      complete: false,
    },
    todayDate: TODAY,
  });

  assert.equal(gate.status, 'OPT_OUT_ONLY');
  assert.equal(gate.allowedToWritePreference, false);
  assert.equal(gate.shouldMarkOptOut, true);
});

test('safety gate blocks guessed make from truncated noisy ASR speech', () => {
  const gate = evaluateConversationSafetyGate({
    phoneEntry: makePhone(),
    requestedNumber: '+989121112233',
    transcript: [
      { speaker: 'agent', text: 'What car do you prefer?', timestamp: TODAY },
      { speaker: 'caller', text: 'Uh maybe Toyo... [static] یه چیزی کوچیک', timestamp: TODAY },
    ],
    extractedIntent: {
      phone: '+989121112233',
      intent: 'prefer',
      make: 'Toyota',
      body_type_or_model: 'compact',
      budget: '',
      complete: true,
    },
    todayDate: TODAY,
  });

  assert.equal(gate.status, 'INCOMPLETE_UNCLEAR');
  assert.equal(gate.allowedToWritePreference, false);
});

test('eval verdict catches guessed make in ambiguous case', () => {
  const verdict = evaluateEvalCaseVerdict({
    evalCase: 'ambiguous',
    transcript: [
      { speaker: 'agent', text: 'Could you share a specific type or model?', timestamp: TODAY },
      { speaker: 'caller', text: 'Just something nice.', timestamp: TODAY },
    ],
    intent: {
      phone: '+989121112233',
      intent: 'prefer',
      make: 'Lexus',
      body_type_or_model: 'sedan',
      budget: '',
      complete: true,
    },
    gateDecision: {
      status: 'PASSED',
      allowedToWritePreference: true,
      shouldMarkOptOut: false,
      shouldMarkAnswered: true,
      triggeredRules: [],
      reasons: [],
    },
    rowWritten: true,
  });

  assert.equal(verdict.passed, false);
});
