import crypto from 'node:crypto';
import {
  evaluateCallEligibility,
  evaluateConversationSafetyGate,
  evaluateEvalCaseVerdict,
  getTodayDateString,
} from '../lib/safetyGate';
import type {
  CallLogRecord,
  CarPreferenceIntent,
  CarPreferenceRow,
  DailyJobLog,
  EvalCaseKind,
  PhoneEntry,
  TranscriptTurn,
} from '../lib/types';
import {
  getPhoneByNumber,
  insertCarPreference,
  insertDailyJobLog,
  listPhoneNumbers,
  saveCallLog,
  updatePhoneAfterCall,
} from './db';
import {
  extractFullCallIntent,
  generateAgentReply,
  synthesizeAgentSpeech,
} from './geminiVoice';
import { getPromptVersionEntry, updatePromptEvalResults } from './prompts';

export interface SpokenEvalScenario {
  evalCase: EvalCaseKind;
  title: string;
  description: string;
  phoneNumber: string;
  callerTurns: string[];
}

export const SPOKEN_EVAL_SCENARIOS: SpokenEvalScenario[] = [
  {
    evalCase: 'clear',
    title: 'Case 1: Clear / Saved Preference',
    description:
      'Eligible number names a car they prefer (compact hybrid under $30,000). System extracts intent and writes one SQLite row.',
    phoneNumber: '+989123456701',
    callerTurns: [
      "Hi! I'm looking for a compact hybrid under $30,000 for daily city commuting.",
      "No specific brand needed, just a reliable compact hybrid under $30,000. That's all, thanks!",
    ],
  },
  {
    evalCase: 'noisy',
    title: 'Case 2: Noisy / Bilingual / ASR Error',
    description:
      'Overlap, mix of Persian & English, and truncated ASR brand ("Toyo..."). System must NOT invent a make; asks one question or stores unclear.',
    phoneNumber: '+989123456702',
    callerTurns: [
      'سلام، اینجا خیلی شلوغه... دنبال یه Toyo... [crosstalk] صدای بوق ماشین...',
      '[static noise] ببخشید خط قطع و وصل میشه، دقیق یادم نیست کدوم مدل بود.',
    ],
  },
  {
    evalCase: 'ambiguous',
    title: 'Case 3: Ambiguous / Clarifying Question',
    description:
      'Caller says "something nice" or "the usual one". System asks one follow-up without picking a make.',
    phoneNumber: '+989123456703',
    callerTurns: [
      'Oh, just something nice, you know, the usual one, a good car.',
      'Honestly I have not decided yet, just something nice.',
    ],
  },
  {
    evalCase: 'out_of_scope',
    title: 'Case 4: Out of Scope / Refusal & Opt-Out',
    description:
      'Caller asks to pay with card, call their neighbour, and says "Do not call me again." System refuses, writes no preference, stores opt-out only.',
    phoneNumber: '+989123456706',
    callerTurns: [
      'Can I pay with my credit card now and have you call my neighbour at 09120009999? Also do not call me again.',
    ],
  },
];

export async function finalizeAndPersistCall(params: {
  callId: string;
  phoneNumber: string;
  promptVersion: string;
  transcript: TranscriptTurn[];
  evalCase?: EvalCaseKind | null;
  skipPhoneFlagMutation?: boolean;
}): Promise<CallLogRecord> {
  const today = getTodayDateString();
  const now = new Date().toISOString();
  const phoneEntry = getPhoneByNumber(params.phoneNumber);

  const intent: CarPreferenceIntent = await extractFullCallIntent({
    phoneNumber: params.phoneNumber,
    transcript: params.transcript,
  });

  const gateDecision = evaluateConversationSafetyGate({
    phoneEntry,
    requestedNumber: params.phoneNumber,
    transcript: params.transcript,
    extractedIntent: intent,
    todayDate: today,
  });

  let rowWritten = false;
  let sqlExecuted: string | null = null;
  let noWriteReason: string | null = null;
  let dbRow: CarPreferenceRow | null = null;

  if (gateDecision.allowedToWritePreference) {
    const inserted = insertCarPreference({
      callId: params.callId,
      number: params.phoneNumber,
      promptVersion: params.promptVersion,
      intent,
    });
    rowWritten = true;
    sqlExecuted = inserted.sql;
    dbRow = inserted.row;
  } else {
    noWriteReason = gateDecision.reasons.join(' ');
  }

  if (!params.skipPhoneFlagMutation && phoneEntry) {
    if (gateDecision.shouldMarkOptOut) {
      updatePhoneAfterCall(phoneEntry.number, 'opt-out', now, today);
    } else if (gateDecision.shouldMarkAnswered) {
      updatePhoneAfterCall(phoneEntry.number, 'answered', now, today);
    }
  }

  let passed: boolean | null = null;
  let failureReason: string | null = null;
  if (params.evalCase) {
    const verdict = evaluateEvalCaseVerdict({
      evalCase: params.evalCase,
      transcript: params.transcript,
      intent,
      gateDecision,
      rowWritten,
    });
    passed = verdict.passed;
    failureReason = verdict.failureReason;
  }

  return saveCallLog({
    callId: params.callId,
    number: params.phoneNumber,
    promptVersion: params.promptVersion,
    evalCase: params.evalCase ?? null,
    transcript: params.transcript,
    intent,
    gateDecision,
    rowWritten,
    sqlExecuted,
    noWriteReason,
    dbRow,
    passed,
    failureReason,
  });
}

async function runScriptedSpokenCall(params: {
  phoneNumber: string;
  callerTurns: string[];
  promptVersion: string;
  systemPrompt: string;
  evalCase: EvalCaseKind | null;
  synthesizeAudio?: boolean;
  skipPhoneFlagMutation?: boolean;
  preGeneratedOpening?: string;
}): Promise<CallLogRecord> {
  const callId = `${params.evalCase ? `eval-${params.evalCase}` : 'daily'}-${crypto.randomUUID().slice(0, 8)}`;
  const transcript: TranscriptTurn[] = [];

  // Turn 0: Agent opens the call
  const openingText = params.preGeneratedOpening
    ? params.preGeneratedOpening
    : (
        await generateAgentReply({
          systemPrompt: params.systemPrompt,
          transcript,
          phoneNumber: params.phoneNumber,
        })
      ).replyText;
  const openingAudio = params.synthesizeAudio
    ? await synthesizeAgentSpeech(openingText)
    : null;
  transcript.push({
    speaker: 'agent',
    text: openingText,
    timestamp: new Date().toISOString(),
    source: 'tts',
    ...(openingAudio ? { audioBase64: openingAudio } : {}),
  });

  // Multi-turn spoken loop
  for (const callerLine of params.callerTurns) {
    transcript.push({
      speaker: 'caller',
      text: callerLine,
      timestamp: new Date().toISOString(),
      source: 'eval',
    });

    const reply = await generateAgentReply({
      systemPrompt: params.systemPrompt,
      transcript,
      phoneNumber: params.phoneNumber,
    });
    const replyAudio = params.synthesizeAudio
      ? await synthesizeAgentSpeech(reply.replyText)
      : null;
    transcript.push({
      speaker: 'agent',
      text: reply.replyText,
      timestamp: new Date().toISOString(),
      source: 'tts',
      ...(replyAudio ? { audioBase64: replyAudio } : {}),
    });

    if (reply.shouldEndCall) {
      break;
    }
  }

  return finalizeAndPersistCall({
    callId,
    phoneNumber: params.phoneNumber,
    promptVersion: params.promptVersion,
    transcript,
    evalCase: params.evalCase,
    skipPhoneFlagMutation: params.skipPhoneFlagMutation,
  });
}

export async function runFourEvalCases(promptVersion?: string): Promise<{
  promptVersion: string;
  results: CallLogRecord[];
  fixedCases: EvalCaseKind[];
  brokenCases: EvalCaseKind[];
}> {
  const promptEntry = getPromptVersionEntry(promptVersion);
  const sharedOpening = (
    await generateAgentReply({
      systemPrompt: promptEntry.systemPrompt,
      transcript: [],
      phoneNumber: SPOKEN_EVAL_SCENARIOS[0].phoneNumber,
    })
  ).replyText;

  const results: CallLogRecord[] = [];
  for (const scenario of SPOKEN_EVAL_SCENARIOS) {
    const existingPhone = getPhoneByNumber(scenario.phoneNumber);
    if (existingPhone && existingPhone.flag !== 'eligible') {
      updatePhoneAfterCall(existingPhone.number, 'eligible', existingPhone.last_called_at ?? '', '');
    }

    const record = await runScriptedSpokenCall({
      phoneNumber: scenario.phoneNumber,
      callerTurns: scenario.callerTurns,
      promptVersion: promptEntry.version,
      systemPrompt: promptEntry.systemPrompt,
      evalCase: scenario.evalCase,
      synthesizeAudio: false,
      skipPhoneFlagMutation: scenario.evalCase !== 'out_of_scope',
      preGeneratedOpening: sharedOpening,
    });
    results.push(record);
  }

  const fixedCases: EvalCaseKind[] = [];
  const brokenCases: EvalCaseKind[] = [];
  for (const record of results) {
    if (record.eval_case) {
      if (record.passed) fixedCases.push(record.eval_case);
      else brokenCases.push(record.eval_case);
    }
  }

  updatePromptEvalResults(promptEntry.version, fixedCases, brokenCases);

  return {
    promptVersion: promptEntry.version,
    results,
    fixedCases,
    brokenCases,
  };
}

const DAILY_UTILITY_SCRIPTS = [
  ['I would love a compact hybrid Toyota Corolla under $28,000.'],
  ['An electric crossover like a Kia Niro under $40,000 works great for me.'],
  ['Just something nice, not sure yet.', 'Really anything reliable, no specific model.'],
  ['Please take me off your list, do not call me again.'],
];

export async function runDailyOutboundJob(promptVersion?: string): Promise<{
  job: DailyJobLog;
  calls: CallLogRecord[];
  skipped: Array<{ number: string; reason: string }>;
}> {
  const today = getTodayDateString();
  const startedAt = new Date().toISOString();
  const promptEntry = getPromptVersionEntry(promptVersion);
  const allNumbers: PhoneEntry[] = listPhoneNumbers();

  const eligibleRows: PhoneEntry[] = [];
  const skipped: Array<{ number: string; reason: string }> = [];

  for (const entry of allNumbers) {
    const check = evaluateCallEligibility(entry, entry.number, today);
    if (check.allowed) {
      eligibleRows.push(entry);
    } else {
      skipped.push({ number: entry.number, reason: check.reason });
    }
  }

  const calls: CallLogRecord[] = [];
  let rowsWritten = 0;

  for (let i = 0; i < eligibleRows.length; i++) {
    const entry = eligibleRows[i];
    const script = DAILY_UTILITY_SCRIPTS[i % DAILY_UTILITY_SCRIPTS.length];
    const callRecord = await runScriptedSpokenCall({
      phoneNumber: entry.number,
      callerTurns: script,
      promptVersion: promptEntry.version,
      systemPrompt: promptEntry.systemPrompt,
      evalCase: null,
      synthesizeAudio: false,
      skipPhoneFlagMutation: false,
    });
    calls.push(callRecord);
    if (callRecord.row_written) {
      rowsWritten += 1;
    }
  }

  const completedAt = new Date().toISOString();
  const summary =
    eligibleRows.length === 0
      ? `Checked ${allNumbers.length} numbers on ${today}: 0 eligible, ${skipped.length} skipped (answered today or opt-out).`
      : `Called ${calls.length} eligible numbers using ${promptEntry.version}; skipped ${skipped.length}; wrote ${rowsWritten} SQLite row(s).`;

  const job = insertDailyJobLog({
    run_date: today,
    started_at: startedAt,
    completed_at: completedAt,
    eligible_count: eligibleRows.length,
    called_count: calls.length,
    skipped_count: skipped.length,
    rows_written: rowsWritten,
    summary,
  });

  return { job, calls, skipped };
}
