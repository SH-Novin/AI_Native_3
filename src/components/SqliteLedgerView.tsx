import { Database, Download, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CallLogRecord, CarPreferenceRow, DailyJobLog } from '../lib/types';

interface SqliteLedgerViewProps {
  dbPath: string;
  carPreferences: CarPreferenceRow[];
  callLogs: CallLogRecord[];
  dailyJobs: DailyJobLog[];
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [
    headers.join(','),
    ...rows.map((row) => headers.map((h) => esc(row[h])).join(',')),
  ].join('\n');
}

export function SqliteLedgerView({
  dbPath,
  carPreferences,
  callLogs,
  dailyJobs,
}: SqliteLedgerViewProps) {
  const [tableTab, setTableTab] = useState<'preferences' | 'calls' | 'jobs'>('preferences');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredPreferences = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return carPreferences;
    return carPreferences.filter(
      (r) =>
        r.number.toLowerCase().includes(q) ||
        r.call_id.toLowerCase().includes(q) ||
        r.make.toLowerCase().includes(q) ||
        r.body_type_or_model.toLowerCase().includes(q) ||
        r.budget.toLowerCase().includes(q)
    );
  }, [carPreferences, searchQuery]);

  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return callLogs;
    return callLogs.filter(
      (c) =>
        c.number.toLowerCase().includes(q) ||
        c.call_id.toLowerCase().includes(q) ||
        c.gate_decision.status.toLowerCase().includes(q) ||
        c.intent.intent.toLowerCase().includes(q)
    );
  }, [callLogs, searchQuery]);

  function handleExportCsv() {
    if (tableTab === 'preferences') {
      downloadFile('car_preferences.csv', toCsv(filteredPreferences as unknown as Array<Record<string, unknown>>), 'text/csv;charset=utf-8');
    } else if (tableTab === 'calls') {
      const flat = filteredCalls.map((c) => ({
        call_id: c.call_id,
        number: c.number,
        prompt_version: c.prompt_version,
        intent: c.intent.intent,
        make: c.intent.make,
        body_type_or_model: c.intent.body_type_or_model,
        budget: c.intent.budget,
        gate_status: c.gate_decision.status,
        row_written: c.row_written,
        created_at: c.created_at,
      }));
      downloadFile('call_logs.csv', toCsv(flat), 'text/csv;charset=utf-8');
    } else {
      downloadFile('daily_jobs.csv', toCsv(dailyJobs as unknown as Array<Record<string, unknown>>), 'text/csv;charset=utf-8');
    }
  }

  function handleExportJson() {
    const payload =
      tableTab === 'preferences'
        ? filteredPreferences
        : tableTab === 'calls'
          ? filteredCalls
          : dailyJobs;
    downloadFile(
      `${tableTab}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Database className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">SQLite Persistent Database</h2>
              <p className="text-xs text-slate-500 font-mono mt-0.5">{dbPath}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full">
            <button
              type="button"
              onClick={() => setTableTab('preferences')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tableTab === 'preferences'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              car_preferences ({carPreferences.length})
            </button>
            <button
              type="button"
              onClick={() => setTableTab('calls')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tableTab === 'calls'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              call_logs ({callLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setTableTab('jobs')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tableTab === 'jobs'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              daily_jobs ({dailyJobs.length})
            </button>
          </div>
        </div>

        {/* Filter + Export toolbar */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search SQLite records"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search number, call ID, make, or model..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {tableTab === 'preferences' && (
          <div className="overflow-x-auto">
            {filteredPreferences.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No car preference rows match. Complete a valid call or run the 4-case eval suite.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-semibold">
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">call_id</th>
                    <th className="py-3 px-4">number</th>
                    <th className="py-3 px-3">prompt_version</th>
                    <th className="py-3 px-3">intent</th>
                    <th className="py-3 px-3">make</th>
                    <th className="py-3 px-4">body_type_or_model</th>
                    <th className="py-3 px-4">budget</th>
                    <th className="py-3 px-3">complete</th>
                    <th className="py-3 px-4">created_at</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                  {filteredPreferences.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 tabular-nums text-slate-500">{row.id}</td>
                      <td className="py-2.5 px-4 text-slate-900">{row.call_id}</td>
                      <td className="py-2.5 px-4 text-slate-900">{row.number}</td>
                      <td className="py-2.5 px-3 text-slate-700">{row.prompt_version}</td>
                      <td className="py-2.5 px-3 font-semibold text-emerald-700">{row.intent}</td>
                      <td className="py-2.5 px-3 text-slate-900">
                        {row.make || <span className="text-slate-400">""</span>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900">
                        {row.body_type_or_model || <span className="text-slate-400">""</span>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900">
                        {row.budget || <span className="text-slate-400">""</span>}
                      </td>
                      <td className="py-2.5 px-3">{row.complete === 1 ? 'yes' : 'no'}</td>
                      <td className="py-2.5 px-4 text-slate-500">
                        {new Date(row.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tableTab === 'calls' && (
          <div className="overflow-x-auto">
            {filteredCalls.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">No calls match.</div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-semibold">
                    <th className="py-3 px-4">call_id</th>
                    <th className="py-3 px-4">number</th>
                    <th className="py-3 px-3">prompt</th>
                    <th className="py-3 px-3">intent</th>
                    <th className="py-3 px-3">gate_status</th>
                    <th className="py-3 px-3">row_written</th>
                    <th className="py-3 px-4">outcome / reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredCalls.map((log) => (
                    <tr key={log.call_id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-900">{log.call_id}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-900">{log.number}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">{log.prompt_version}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">{log.intent.intent}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] font-semibold">{log.gate_decision.status}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">{log.row_written ? 'YES' : 'NO'}</td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-md">
                        {log.row_written ? log.sql_executed : log.no_write_reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tableTab === 'jobs' && (
          <div className="overflow-x-auto">
            {dailyJobs.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No daily job runs recorded yet. Click Run Daily Job Now in the Live Console.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-semibold">
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Run Date</th>
                    <th className="py-3 px-3 text-right">Eligible</th>
                    <th className="py-3 px-3 text-right">Called</th>
                    <th className="py-3 px-3 text-right">Skipped</th>
                    <th className="py-3 px-3 text-right">Rows Written</th>
                    <th className="py-3 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {dailyJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">{job.id}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-900">{job.run_date}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{job.eligible_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{job.called_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{job.skipped_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                        {job.rows_written}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{job.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
