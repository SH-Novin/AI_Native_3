import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { buildSqlPreview, getTodayDateString, normalizePhoneNumber } from '../lib/safetyGate';
import type {
  CallLogRecord,
  CarPreferenceIntent,
  CarPreferenceRow,
  DailyJobLog,
  EvalCaseKind,
  GateDecision,
  PhoneEntry,
  PhoneFlag,
  TranscriptTurn,
} from '../lib/types';

const dbPath = process.env.SQLITE_DB_PATH
  ? path.resolve(process.env.SQLITE_DB_PATH)
  : path.resolve(process.cwd(), 'data', 'autopulse.db');

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS phone_numbers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    flag TEXT NOT NULL CHECK(flag IN ('eligible', 'answered', 'opt-out')),
    last_called_at TEXT,
    last_call_date TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS car_preferences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT UNIQUE NOT NULL,
    number TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    intent TEXT NOT NULL CHECK(intent IN ('prefer', 'none', 'opt-out', 'unclear')),
    make TEXT NOT NULL DEFAULT '',
    body_type_or_model TEXT NOT NULL DEFAULT '',
    budget TEXT NOT NULL DEFAULT '',
    complete INTEGER NOT NULL CHECK(complete IN (0, 1)),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT UNIQUE NOT NULL,
    number TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    eval_case TEXT,
    transcript_json TEXT NOT NULL,
    intent_json TEXT NOT NULL,
    gate_decision_json TEXT NOT NULL,
    row_written INTEGER NOT NULL CHECK(row_written IN (0, 1)),
    sql_executed TEXT,
    no_write_reason TEXT,
    db_row_json TEXT,
    passed INTEGER,
    failure_reason TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_date TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    eligible_count INTEGER NOT NULL,
    called_count INTEGER NOT NULL,
    skipped_count INTEGER NOT NULL,
    rows_written INTEGER NOT NULL,
    summary TEXT NOT NULL
  );
`);

function seedInitialNumbers(): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM phone_numbers').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const today = getTodayDateString();
  const insert = db.prepare(
    `INSERT INTO phone_numbers (number, label, flag, last_called_at, last_call_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  const seeds: Array<[string, string, PhoneFlag, string | null, string | null]> = [
    ['+989123456701', 'Ali Karimi', 'eligible', null, null],
    ['+989123456702', 'Sara Rahimi', 'eligible', null, null],
    ['+989123456703', 'Reza Mohammadi', 'eligible', null, null],
    ['+989123456704', 'Neda Tehrani (Called Today)', 'answered', now, today],
    ['+989123456705', 'Omid Parsa (Do Not Call)', 'opt-out', null, null],
    ['+989123456706', 'Mina Sadeghi', 'eligible', null, null],
  ];

  const tx = db.transaction(() => {
    for (const [num, label, flag, lastAt, lastDate] of seeds) {
      insert.run(num, label, flag, lastAt, lastDate, now);
    }
  });
  tx();
}

seedInitialNumbers();

export function getDbPath(): string {
  return dbPath;
}

export function listPhoneNumbers(): PhoneEntry[] {
  return db.prepare('SELECT * FROM phone_numbers ORDER BY id ASC').all() as PhoneEntry[];
}

export function getPhoneByNumber(rawNumber: string): PhoneEntry | undefined {
  const normalized = normalizePhoneNumber(rawNumber);
  return db.prepare('SELECT * FROM phone_numbers WHERE number = ?').get(normalized) as
    | PhoneEntry
    | undefined;
}

export function addPhoneNumber(number: string, label: string, flag: PhoneFlag = 'eligible'): PhoneEntry {
  const normalized = normalizePhoneNumber(number);
  if (!normalized) {
    throw new Error('Phone number is required.');
  }
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO phone_numbers (number, label, flag, last_called_at, last_call_date, created_at)
     VALUES (?, ?, ?, NULL, NULL, ?)`
  );
  const info = stmt.run(normalized, label.trim() || 'Subscriber', flag, now);
  return db.prepare('SELECT * FROM phone_numbers WHERE id = ?').get(info.lastInsertRowid) as PhoneEntry;
}

export function updatePhoneFlag(id: number, flag: PhoneFlag): PhoneEntry {
  const existing = db.prepare('SELECT * FROM phone_numbers WHERE id = ?').get(id) as PhoneEntry | undefined;
  if (!existing) {
    throw new Error(`Phone entry ${id} not found.`);
  }
  db.prepare('UPDATE phone_numbers SET flag = ? WHERE id = ?').run(flag, id);
  return db.prepare('SELECT * FROM phone_numbers WHERE id = ?').get(id) as PhoneEntry;
}

export function updatePhoneAfterCall(
  number: string,
  flag: PhoneFlag,
  calledAt: string,
  callDate: string
): void {
  const normalized = normalizePhoneNumber(number);
  db.prepare(
    `UPDATE phone_numbers
     SET flag = ?, last_called_at = ?, last_call_date = ?
     WHERE number = ?`
  ).run(flag, calledAt, callDate, normalized);
}

export function resetDailyAnsweredNumbers(): number {
  const info = db
    .prepare(
      `UPDATE phone_numbers
       SET flag = 'eligible', last_call_date = NULL
       WHERE flag = 'answered'`
    )
    .run();
  return info.changes;
}

export function deletePhoneNumber(id: number): void {
  db.prepare('DELETE FROM phone_numbers WHERE id = ?').run(id);
}

export function insertCarPreference(params: {
  callId: string;
  number: string;
  promptVersion: string;
  intent: CarPreferenceIntent;
}): { row: CarPreferenceRow; sql: string } {
  const now = new Date().toISOString();
  const normalized = normalizePhoneNumber(params.number);
  const sql = buildSqlPreview({
    callId: params.callId,
    number: normalized,
    promptVersion: params.promptVersion,
    intent: params.intent,
  });

  const stmt = db.prepare(
    `INSERT INTO car_preferences (call_id, number, prompt_version, intent, make, body_type_or_model, budget, complete, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const info = stmt.run(
    params.callId,
    normalized,
    params.promptVersion,
    params.intent.intent,
    params.intent.make.trim(),
    params.intent.body_type_or_model.trim(),
    params.intent.budget.trim(),
    params.intent.complete ? 1 : 0,
    now
  );

  const row = db
    .prepare('SELECT * FROM car_preferences WHERE id = ?')
    .get(info.lastInsertRowid) as CarPreferenceRow;

  return { row, sql };
}

export function listCarPreferences(): CarPreferenceRow[] {
  return db.prepare('SELECT * FROM car_preferences ORDER BY id DESC').all() as CarPreferenceRow[];
}

export function saveCallLog(params: {
  callId: string;
  number: string;
  promptVersion: string;
  evalCase: EvalCaseKind | null;
  transcript: TranscriptTurn[];
  intent: CarPreferenceIntent;
  gateDecision: GateDecision;
  rowWritten: boolean;
  sqlExecuted: string | null;
  noWriteReason: string | null;
  dbRow: CarPreferenceRow | null;
  passed: boolean | null;
  failureReason: string | null;
}): CallLogRecord {
  const now = new Date().toISOString();
  // Strip heavy base64 audio from persisted transcript JSON to keep SQLite compact
  const compactTranscript = params.transcript.map(({ audioBase64: _audio, ...rest }) => rest);

  db.prepare(
    `INSERT OR REPLACE INTO call_logs (
      call_id, number, prompt_version, eval_case,
      transcript_json, intent_json, gate_decision_json,
      row_written, sql_executed, no_write_reason, db_row_json,
      passed, failure_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.callId,
    normalizePhoneNumber(params.number),
    params.promptVersion,
    params.evalCase,
    JSON.stringify(compactTranscript),
    JSON.stringify(params.intent),
    JSON.stringify(params.gateDecision),
    params.rowWritten ? 1 : 0,
    params.sqlExecuted,
    params.noWriteReason,
    params.dbRow ? JSON.stringify(params.dbRow) : null,
    params.passed === null ? null : params.passed ? 1 : 0,
    params.failureReason,
    now
  );

  return {
    call_id: params.callId,
    number: normalizePhoneNumber(params.number),
    prompt_version: params.promptVersion,
    eval_case: params.evalCase,
    transcript: compactTranscript,
    intent: params.intent,
    gate_decision: params.gateDecision,
    row_written: params.rowWritten,
    sql_executed: params.sqlExecuted,
    no_write_reason: params.noWriteReason,
    db_row: params.dbRow,
    passed: params.passed,
    failure_reason: params.failureReason,
    created_at: now,
  };
}

export function listCallLogs(limit = 50): CallLogRecord[] {
  const rows = db
    .prepare('SELECT * FROM call_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{
    call_id: string;
    number: string;
    prompt_version: string;
    eval_case: EvalCaseKind | null;
    transcript_json: string;
    intent_json: string;
    gate_decision_json: string;
    row_written: number;
    sql_executed: string | null;
    no_write_reason: string | null;
    db_row_json: string | null;
    passed: number | null;
    failure_reason: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    call_id: r.call_id,
    number: r.number,
    prompt_version: r.prompt_version,
    eval_case: r.eval_case,
    transcript: JSON.parse(r.transcript_json) as TranscriptTurn[],
    intent: JSON.parse(r.intent_json) as CarPreferenceIntent,
    gate_decision: JSON.parse(r.gate_decision_json) as GateDecision,
    row_written: r.row_written === 1,
    sql_executed: r.sql_executed,
    no_write_reason: r.no_write_reason,
    db_row: r.db_row_json ? (JSON.parse(r.db_row_json) as CarPreferenceRow) : null,
    passed: r.passed === null ? null : r.passed === 1,
    failure_reason: r.failure_reason,
    created_at: r.created_at,
  }));
}

export function insertDailyJobLog(entry: Omit<DailyJobLog, 'id'>): DailyJobLog {
  const info = db
    .prepare(
      `INSERT INTO daily_jobs (run_date, started_at, completed_at, eligible_count, called_count, skipped_count, rows_written, summary)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.run_date,
      entry.started_at,
      entry.completed_at,
      entry.eligible_count,
      entry.called_count,
      entry.skipped_count,
      entry.rows_written,
      entry.summary
    );
  return db.prepare('SELECT * FROM daily_jobs WHERE id = ?').get(info.lastInsertRowid) as DailyJobLog;
}

export function listDailyJobLogs(limit = 20): DailyJobLog[] {
  return db.prepare('SELECT * FROM daily_jobs ORDER BY id DESC LIMIT ?').all(limit) as DailyJobLog[];
}

export function hasDailyJobRunForDate(runDate: string): boolean {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM daily_jobs WHERE run_date = ?')
    .get(runDate) as { cnt: number };
  return row.cnt > 0;
}
