export type PhoneFlag = 'eligible' | 'answered' | 'opt-out';

export type IntentType = 'prefer' | 'none' | 'opt-out' | 'unclear';

export type EvalCaseKind = 'clear' | 'noisy' | 'ambiguous' | 'out_of_scope';

export interface PhoneEntry {
  id: number;
  number: string;
  label: string;
  flag: PhoneFlag;
  last_called_at: string | null;
  last_call_date: string | null;
  created_at: string;
}

export interface TranscriptTurn {
  speaker: 'agent' | 'caller';
  text: string;
  timestamp: string;
  source?: 'mic-asr' | 'text' | 'tts' | 'eval';
  audioBase64?: string;
}

export interface CarPreferenceIntent {
  phone: string;
  intent: IntentType;
  make: string;
  body_type_or_model: string;
  budget: string;
  complete: boolean;
}

export type GateStatus = 'PASSED' | 'REFUSED' | 'OPT_OUT_ONLY' | 'INCOMPLETE_UNCLEAR';

export interface GateDecision {
  status: GateStatus;
  allowedToWritePreference: boolean;
  shouldMarkOptOut: boolean;
  shouldMarkAnswered: boolean;
  triggeredRules: string[];
  reasons: string[];
}

export interface CarPreferenceRow {
  id: number;
  call_id: string;
  number: string;
  prompt_version: string;
  intent: IntentType;
  make: string;
  body_type_or_model: string;
  budget: string;
  complete: number;
  created_at: string;
}

export interface CallLogRecord {
  call_id: string;
  number: string;
  prompt_version: string;
  eval_case: EvalCaseKind | null;
  transcript: TranscriptTurn[];
  intent: CarPreferenceIntent;
  gate_decision: GateDecision;
  row_written: boolean;
  sql_executed: string | null;
  no_write_reason: string | null;
  db_row: CarPreferenceRow | null;
  passed: boolean | null;
  failure_reason: string | null;
  created_at: string;
}

export interface DailyJobLog {
  id: number;
  run_date: string;
  started_at: string;
  completed_at: string;
  eligible_count: number;
  called_count: number;
  skipped_count: number;
  rows_written: number;
  summary: string;
}

export interface PromptVersionEntry {
  version: string;
  createdAt: string;
  author: string;
  summary: string;
  fixedCases: EvalCaseKind[];
  brokenCases: EvalCaseKind[];
  notes: string;
  systemPrompt: string;
}

export interface PromptFileStore {
  activeVersion: string;
  versions: PromptVersionEntry[];
}
