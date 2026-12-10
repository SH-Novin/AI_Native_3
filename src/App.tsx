import {
  AlertTriangle,
  Clock,
  Database,
  FileCode2,
  FlaskConical,
  PhoneCall,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EvalSuiteView } from './components/EvalSuiteView';
import { LiveCallConsole } from './components/LiveCallConsole';
import { PromptVersionsView } from './components/PromptVersionsView';
import { SqliteLedgerView } from './components/SqliteLedgerView';
import { TimelineView } from './components/TimelineView';
import type {
  CallLogRecord,
  CarPreferenceRow,
  DailyJobLog,
  PhoneEntry,
  PromptFileStore,
} from './lib/types';

type NavView = 'console' | 'timeline' | 'evals' | 'prompts' | 'database';

interface AppStateResponse {
  phoneNumbers: PhoneEntry[];
  carPreferences: CarPreferenceRow[];
  callLogs: CallLogRecord[];
  dailyJobs: DailyJobLog[];
  promptStore: PromptFileStore;
  dbPath: string;
  dailyJobHourUtc: number;
  hasGeminiKey: boolean;
}

export default function App() {
  const [view, setView] = useState<NavView>('console');
  const [state, setState] = useState<AppStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load workspace state.');
      setState(data);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  const navItems: Array<{ id: NavView; label: string; icon: typeof PhoneCall }> = [
    { id: 'console', label: 'Calls & Daily Job', icon: PhoneCall },
    { id: 'timeline', label: 'Pipeline Timeline', icon: Clock },
    { id: 'evals', label: 'Eval Suite (4 Cases)', icon: FlaskConical },
    { id: 'prompts', label: 'Prompt Versions', icon: FileCode2 },
    { id: 'database', label: 'SQLite Ledger', icon: Database },
  ];

  const activePromptVersion = state?.promptStore.activeVersion ?? 'v1.2.0';

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Left Sidebar Navigation (Desktop) */}
      <aside className="lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center shrink-0" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-white" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M4 12h2M9 7v10M14 4v16M19 9v6" />
            </svg>
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
              AutoPulse Voice
            </div>
            <div className="text-[11px] text-slate-500">
              Car-Preference Agent
            </div>
          </div>
        </div>

        <nav aria-label="Primary navigation" className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {state && (
          <div className="hidden lg:block mt-auto p-4 border-t border-slate-100 text-xs text-slate-500 space-y-1.5">
            <div className="flex items-center justify-between">
              <span>Active prompt</span>
              <span className="font-mono font-semibold text-slate-900">{activePromptVersion}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Saved rows</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {state.carPreferences.length}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Daily schedule</span>
              <span className="font-mono tabular-nums text-slate-700">
                {String(state.dailyJobHourUtc).padStart(2, '0')}:00 UTC
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="text-sm font-medium text-slate-600 truncate">
            Workspace <span aria-hidden="true">/</span>{' '}
            <span className="text-slate-900 font-semibold">
              {navItems.find((n) => n.id === view)?.label}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0 text-xs text-slate-600">
            <span className="hidden sm:inline font-mono">
              Prompt: <strong className="text-slate-900">{activePromptVersion}</strong>
            </span>
            <button
              type="button"
              onClick={() => setView('evals')}
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Inspect 4 Eval Cases
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-7 max-w-[1360px] w-full mx-auto space-y-5">
          {state && !state.hasGeminiKey && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                <strong>GEMINI_API_KEY is not set yet.</strong> Add your Gemini API key in{' '}
                <strong>Settings &gt; Secrets</strong> (or in <code className="font-mono">.env</code> / Hamravesh environment variables) to run live Gemini voice calls, audio transcription, TTS, and eval runs.
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start justify-between gap-4 text-xs text-red-800"
            >
              <span className="min-w-0 break-words flex-1">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="font-semibold text-red-900 hover:underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading || !state ? (
            <div className="space-y-4">
              <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              {view === 'console' && (
                <LiveCallConsole
                  phoneNumbers={state.phoneNumbers}
                  carPreferences={state.carPreferences}
                  callLogs={state.callLogs}
                  dailyJobs={state.dailyJobs}
                  activePromptVersion={activePromptVersion}
                  onRefreshState={fetchState}
                  onOpenTimeline={() => setView('timeline')}
                  onError={setErrorMsg}
                />
              )}

              {view === 'timeline' && (
                <TimelineView
                  callLogs={state.callLogs}
                  dailyJobs={state.dailyJobs}
                  onGoToConsole={() => setView('console')}
                />
              )}

              {view === 'evals' && (
                <EvalSuiteView
                  callLogs={state.callLogs}
                  activePromptVersion={activePromptVersion}
                  onRefreshState={fetchState}
                  onError={setErrorMsg}
                />
              )}

              {view === 'prompts' && (
                <PromptVersionsView
                  promptStore={state.promptStore}
                  onRefreshState={fetchState}
                  onRunEvalsWithVersion={() => setView('evals')}
                  onError={setErrorMsg}
                />
              )}

              {view === 'database' && (
                <SqliteLedgerView
                  dbPath={state.dbPath}
                  carPreferences={state.carPreferences}
                  callLogs={state.callLogs}
                  dailyJobs={state.dailyJobs}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
