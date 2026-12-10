import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CallLogRecord, DailyJobLog } from '../lib/types';

interface TimelineViewProps {
  callLogs: CallLogRecord[];
  dailyJobs: DailyJobLog[];
  onGoToConsole: () => void;
}

type TimelineFilter = 'all' | 'saved' | 'refused' | 'jobs';

type TimelineEvent =
  | {
      id: string;
      kind: 'call';
      timestamp: string;
      record: CallLogRecord;
    }
  | {
      id: string;
      kind: 'job';
      timestamp: string;
      job: DailyJobLog;
    };

export function TimelineView({ callLogs, dailyJobs, onGoToConsole }: TimelineViewProps) {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(
    callLogs[0] ? `call-${callLogs[0].call_id}` : null
  );

  const events = useMemo(() => {
    const combined: TimelineEvent[] = [
      ...callLogs.map((record) => ({
        id: `call-${record.call_id}`,
        kind: 'call' as const,
        timestamp: record.created_at,
        record,
      })),
      ...dailyJobs.map((job) => ({
        id: `job-${job.id}`,
        kind: 'job' as const,
        timestamp: job.completed_at,
        job,
      })),
    ];

    combined.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return combined.filter((ev) => {
      if (filter === 'saved') {
        if (ev.kind !== 'call' || !ev.record.row_written) return false;
      } else if (filter === 'refused') {
        if (
          ev.kind !== 'call' ||
          (ev.record.gate_decision.status !== 'REFUSED' &&
            ev.record.gate_decision.status !== 'OPT_OUT_ONLY')
        ) {
          return false;
        }
      } else if (filter === 'jobs') {
        if (ev.kind !== 'job') return false;
      }

      const q = query.trim().toLowerCase();
      if (!q) return true;
      if (ev.kind === 'job') {
        return ev.job.summary.toLowerCase().includes(q) || ev.job.run_date.includes(q);
      }
      const r = ev.record;
      return (
        r.number.toLowerCase().includes(q) ||
        r.call_id.toLowerCase().includes(q) ||
        r.intent.make.toLowerCase().includes(q) ||
        r.intent.body_type_or_model.toLowerCase().includes(q) ||
        r.gate_decision.status.toLowerCase().includes(q)
      );
    });
  }, [callLogs, dailyJobs, filter, query]);

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Pipeline Activity Timeline
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Chronological log of every scheduled daily batch, live voice call, safety-gate block, and SQLite write.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Filter timeline events"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search number, car, or ID..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-52"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'saved', label: 'Saved Rows' },
                { id: 'refused', label: 'Refusals & Opt-Out' },
                { id: 'jobs', label: 'Daily Jobs' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6">
        {events.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-slate-500">
              No timeline events match the current filter.
            </p>
            <button
              type="button"
              onClick={onGoToConsole}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              Start a Voice Call or Daily Job
            </button>
          </div>
        ) : (
          <div className="relative pl-7 space-y-6 before:content-[''] before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
            {events.map((ev) => {
              if (ev.kind === 'job') {
                return (
                  <div key={ev.id} className="relative">
                    <div className="absolute -left-7 top-0.5 w-6 h-6 rounded-full bg-blue-50 border border-blue-200 flex items-center justify-center">
                      <CalendarClock className="w-3.5 h-3.5 text-blue-700" />
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="font-semibold text-slate-900">
                          Daily Outbound Schedule Run · {ev.job.run_date}
                        </div>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {new Date(ev.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 mt-1.5">{ev.job.summary}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-600 mt-2">
                        <span>Eligible: {ev.job.eligible_count}</span>
                        <span aria-hidden="true">·</span>
                        <span>Called: {ev.job.called_count}</span>
                        <span aria-hidden="true">·</span>
                        <span>Skipped: {ev.job.skipped_count}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700 font-semibold">
                          Rows Written: {ev.job.rows_written}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }

              const r = ev.record;
              const isExpanded = expandedId === ev.id;
              const isSaved = r.row_written;
              const isRefused =
                r.gate_decision.status === 'REFUSED' || r.gate_decision.status === 'OPT_OUT_ONLY';

              return (
                <div key={ev.id} className="relative">
                  <div
                    className={`absolute -left-7 top-0.5 w-6 h-6 rounded-full border flex items-center justify-center ${
                      isSaved
                        ? 'bg-emerald-50 border-emerald-200'
                        : isRefused
                          ? 'bg-red-50 border-red-200'
                          : 'bg-amber-50 border-amber-200'
                    }`}
                  >
                    {isSaved ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    ) : isRefused ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-red-700" />
                    ) : (
                      <HelpCircle className="w-3.5 h-3.5 text-amber-700" />
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                      className="w-full text-left p-4 hover:bg-slate-50/70 transition-colors flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900">{r.number}</span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono text-slate-500">{r.call_id}</span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono text-slate-600">{r.prompt_version}</span>
                          {r.eval_case && (
                            <>
                              <span aria-hidden="true" className="text-slate-400">·</span>
                              <span className="font-medium text-blue-700">eval:{r.eval_case}</span>
                            </>
                          )}
                        </div>
                        <div className="text-xs text-slate-600">
                          {isSaved
                            ? `Saved preference: ${[r.intent.make, r.intent.body_type_or_model, r.intent.budget].filter(Boolean).join(' · ') || r.intent.intent}`
                            : r.no_write_reason || r.gate_decision.reasons.join(' ')}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-xs">
                        <span
                          className={`font-mono font-semibold ${
                            isSaved
                              ? 'text-emerald-700'
                              : isRefused
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {r.gate_decision.status}
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums hidden sm:inline">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-4 pt-3 border-t border-slate-100 bg-slate-50/40 space-y-4 text-xs">
                        {/* Mini 5-stage pipeline progression */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                          {[
                            {
                              step: '1. Eligibility',
                              detail:
                                r.transcript.length === 0 && isRefused
                                  ? 'Blocked pre-call'
                                  : 'Eligible',
                            },
                            {
                              step: '2. Speech Loop',
                              detail: `${r.transcript.length} turn(s)`,
                            },
                            {
                              step: '3. Intent',
                              detail: `${r.intent.intent} (${r.intent.complete ? 'complete' : 'incomplete'})`,
                            },
                            {
                              step: '4. Safety Gate',
                              detail: r.gate_decision.status,
                            },
                            {
                              step: '5. SQLite',
                              detail: r.row_written ? '1 row inserted' : 'No write',
                            },
                          ].map((s) => (
                            <div
                              key={s.step}
                              className="p-2.5 bg-white border border-slate-200/80 rounded-lg"
                            >
                              <div className="text-[11px] font-semibold text-slate-700">{s.step}</div>
                              <div className="font-mono text-[11px] text-slate-500 mt-0.5 truncate">
                                {s.detail}
                              </div>
                            </div>
                          ))}
                        </div>

                        {r.transcript.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="font-semibold text-slate-700">Transcript</div>
                            {r.transcript.map((t, i) => (
                              <div key={i} className="p-2 bg-white border border-slate-200/80 rounded-lg">
                                <span className="font-semibold text-slate-700 mr-1.5">
                                  {t.speaker === 'agent' ? 'Agent:' : 'Caller:'}
                                </span>
                                <span dir="auto" className="text-slate-800">
                                  {t.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {r.sql_executed && (
                          <pre className="p-2.5 bg-slate-950 text-emerald-300 rounded-lg font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                            {r.sql_executed}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
