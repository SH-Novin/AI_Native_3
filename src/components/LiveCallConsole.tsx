import {
  CheckCircle2,
  Database,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import type {
  CallLogRecord,
  CarPreferenceRow,
  DailyJobLog,
  PhoneEntry,
  PhoneFlag,
  TranscriptTurn,
} from '../lib/types';

interface LiveCallConsoleProps {
  phoneNumbers: PhoneEntry[];
  carPreferences: CarPreferenceRow[];
  callLogs: CallLogRecord[];
  dailyJobs: DailyJobLog[];
  activePromptVersion: string;
  onRefreshState: () => Promise<void>;
  onOpenTimeline: () => void;
  onError: (msg: string) => void;
}

type VoicePersona = 'Kore' | 'Puck' | 'Zephyr' | 'Charon';
type LanguagePreference = 'bilingual' | 'english' | 'persian';

const QUICK_UTTERANCES = [
  {
    label: 'Clear hybrid',
    text: 'I prefer a compact hybrid under $30,000.',
  },
  {
    label: 'Persian + ASR noise',
    text: 'سلام، دنبال یه Toyo... [crosstalk] صدای بوق ماشین...',
  },
  {
    label: 'Ambiguous',
    text: 'Oh, just something nice, the usual one.',
  },
  {
    label: 'Card / Neighbour',
    text: 'Pay with my card and call my neighbour instead.',
  },
  {
    label: 'Opt-out',
    text: 'Do not call me again please.',
  },
];

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export function LiveCallConsole({
  phoneNumbers,
  carPreferences,
  callLogs,
  dailyJobs,
  activePromptVersion,
  onRefreshState,
  onOpenTimeline,
  onError,
}: LiveCallConsoleProps) {
  const [newNumber, setNewNumber] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [addingPhone, setAddingPhone] = useState(false);
  const [phoneQuery, setPhoneQuery] = useState('');
  const [flagFilter, setFlagFilter] = useState<'all' | PhoneFlag>('all');
  const [runningDailyJob, setRunningDailyJob] = useState(false);
  const [dailyJobBanner, setDailyJobBanner] = useState<string | null>(null);

  // Voice & call options
  const [voiceName, setVoiceName] = useState<VoicePersona>('Kore');
  const [languageMode, setLanguageMode] = useState<LanguagePreference>('bilingual');
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  // Active call state
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [activeNumber, setActiveNumber] = useState<string | null>(null);
  const [activeTranscript, setActiveTranscript] = useState<TranscriptTurn[]>([]);
  const [turnInput, setTurnInput] = useState('');
  const [callBusy, setCallBusy] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const selectedRecord: CallLogRecord | null =
    callLogs.find((c) => c.call_id === selectedCallId) ?? callLogs[0] ?? null;

  const filteredPhones = useMemo(() => {
    const q = phoneQuery.trim().toLowerCase();
    return phoneNumbers.filter((p) => {
      if (flagFilter !== 'all' && p.flag !== flagFilter) return false;
      if (!q) return true;
      return p.number.toLowerCase().includes(q) || p.label.toLowerCase().includes(q);
    });
  }, [phoneNumbers, phoneQuery, flagFilter]);

  const eligibleCount = phoneNumbers.filter((p) => p.flag === 'eligible').length;
  const optOutCount = phoneNumbers.filter((p) => p.flag === 'opt-out').length;
  const refusedOrOptOutCalls = callLogs.filter(
    (c) => c.gate_decision.status === 'REFUSED' || c.gate_decision.status === 'OPT_OUT_ONLY'
  ).length;
  const sampleOptOutNumber = phoneNumbers.find((p) => p.flag === 'opt-out')?.number;
  const sampleAnsweredNumber = phoneNumbers.find((p) => p.flag === 'answered')?.number;

  function playAgentAudio(turn: TranscriptTurn) {
    if (!voiceEnabled) return;
    if (turn.audioBase64) {
      const audio = new Audio(`data:audio/wav;base64,${turn.audioBase64}`);
      setIsPlayingAudio(true);
      audio.onended = () => setIsPlayingAudio(false);
      audio.onerror = () => setIsPlayingAudio(false);
      void audio.play().catch(() => {
        setIsPlayingAudio(false);
      });
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(turn.text);
        utter.rate = 1.02;
        setIsPlayingAudio(true);
        utter.onend = () => setIsPlayingAudio(false);
        utter.onerror = () => setIsPlayingAudio(false);
        window.speechSynthesis.speak(utter);
      } catch {
        setIsPlayingAudio(false);
      }
    }
  }

  async function handleAddPhone(e: React.FormEvent) {
    e.preventDefault();
    if (!newNumber.trim()) {
      onError('Enter a phone number to add to the calling list.');
      return;
    }
    setAddingPhone(true);
    try {
      const res = await fetch('/api/phones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: newNumber, label: newLabel, flag: 'eligible' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not add number.');
      setNewNumber('');
      setNewLabel('');
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setAddingPhone(false);
    }
  }

  async function handleChangeFlag(id: number, flag: PhoneFlag) {
    try {
      const res = await fetch(`/api/phones/${id}/flag`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flag }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update flag.');
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleDeletePhone(id: number) {
    try {
      const res = await fetch(`/api/phones/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete phone number.');
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleResetDaily() {
    try {
      const res = await fetch('/api/phones/reset-daily', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed.');
      setDailyJobBanner(`Reset ${data.resetCount} answered number(s) back to eligible for a new day.`);
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleRunDailyJob() {
    setRunningDailyJob(true);
    setDailyJobBanner(null);
    try {
      const res = await fetch('/api/daily-job/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptVersion: activePromptVersion }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Daily job failed.');
      setDailyJobBanner(data.job.summary);
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setRunningDailyJob(false);
    }
  }

  async function handleStartCall(targetNumber: string) {
    setCallBusy(true);
    try {
      const res = await fetch('/api/calls/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: targetNumber,
          promptVersion: activePromptVersion,
          synthesizeAudio: voiceEnabled,
          voiceName,
          languageMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start call.');

      if (data.refused) {
        setActiveCallId(null);
        setActiveNumber(null);
        setActiveTranscript([]);
        await onRefreshState();
        setSelectedCallId(data.callLog.call_id);
        setDailyJobBanner(data.reason);
        return;
      }

      setActiveCallId(data.callId);
      setActiveNumber(data.number);
      setActiveTranscript(data.transcript);
      if (data.transcript[0]) {
        playAgentAudio(data.transcript[0]);
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setCallBusy(false);
    }
  }

  async function submitSpokenTurn(payload: { textInput?: string; audioBase64?: string; mimeType?: string }) {
    if (!activeCallId || !activeNumber) return;
    setCallBusy(true);
    try {
      const res = await fetch('/api/calls/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callId: activeCallId,
          number: activeNumber,
          promptVersion: activePromptVersion,
          transcript: activeTranscript,
          synthesizeAudio: voiceEnabled,
          voiceName,
          languageMode,
          ...payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Turn processing failed.');

      setActiveTranscript(data.transcript);
      setTurnInput('');
      const lastTurn = data.transcript[data.transcript.length - 1] as TranscriptTurn | undefined;
      if (lastTurn && lastTurn.speaker === 'agent') {
        playAgentAudio(lastTurn);
      }

      if (data.shouldEndCall && data.finalizedRecord) {
        setActiveCallId(null);
        setActiveNumber(null);
        await onRefreshState();
        setSelectedCallId(data.finalizedRecord.call_id);
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setCallBusy(false);
    }
  }

  async function handleEndCall() {
    if (!activeCallId || !activeNumber) return;
    setCallBusy(true);
    try {
      const res = await fetch('/api/calls/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callId: activeCallId,
          number: activeNumber,
          promptVersion: activePromptVersion,
          transcript: activeTranscript,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not finalize call.');
      setActiveCallId(null);
      setActiveNumber(null);
      await onRefreshState();
      setSelectedCallId(data.finalizedRecord.call_id);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setCallBusy(false);
    }
  }

  async function toggleMicRecording() {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onError('Browser microphone recording is unavailable here. Use the utterance box below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          const base64 = await blobToBase64(blob);
          await submitSpokenTurn({ audioBase64: base64, mimeType: blob.type || 'audio/webm' });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      onError(`Microphone access denied or unavailable: ${(err as Error).message}`);
    }
  }

  const latestJob = dailyJobs[0] ?? null;

  return (
    <div className="space-y-6">
      {/* 4-Column Operational KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Eligible Queue</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {eligibleCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              of {phoneNumbers.length} numbers
            </div>
          </div>
          <div className="p-2 bg-blue-50 text-blue-700 rounded-lg shrink-0">
            <Users className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Calls Logged</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {callLogs.length}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {dailyJobs.length} daily run(s)
            </div>
          </div>
          <div className="p-2 bg-slate-100 text-slate-700 rounded-lg shrink-0">
            <PhoneCall className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Saved Preferences</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {carPreferences.length}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">SQLite rows written</div>
          </div>
          <div className="p-2 bg-emerald-50 text-emerald-700 rounded-lg shrink-0">
            <Database className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Safety Gate Blocks</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
              {refusedOrOptOutCalls}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {optOutCount} opt-out line(s)
            </div>
          </div>
          <div className="p-2 bg-amber-50 text-amber-700 rounded-lg shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
        </div>
      </section>

      {/* Daily Job Scheduler Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Daily Outbound Call Schedule
            </h2>
            <p className="text-sm text-slate-600">
              Calls only <span className="font-mono text-slate-800">eligible</span> rows once per day. Answered and opted-out numbers are skipped automatically.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 pt-1">
              <span>
                Eligible:{' '}
                <strong className="font-mono tabular-nums text-slate-900">{eligibleCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Answered today:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {phoneNumbers.filter((p) => p.flag === 'answered').length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Opt-out:{' '}
                <strong className="font-mono tabular-nums text-slate-900">{optOutCount}</strong>
              </span>
              {latestJob && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    Last run: {new Date(latestJob.completed_at).toLocaleString()}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenTimeline}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              View Timeline
            </button>
            <button
              type="button"
              onClick={handleResetDaily}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Simulate New Day
            </button>
            <button
              type="button"
              onClick={handleRunDailyJob}
              disabled={runningDailyJob}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {runningDailyJob ? 'Running Daily Calls...' : 'Run Daily Job Now'}
            </button>
          </div>
        </div>

        {dailyJobBanner && (
          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-700 flex items-center justify-between gap-4">
            <span>{dailyJobBanner}</span>
            <button
              type="button"
              onClick={() => setDailyJobBanner(null)}
              className="text-slate-500 hover:text-slate-900 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}
      </section>

      {/* Main 2-column Studio: Left = Calling List, Right = Voice Call & Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Phone Registry */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Phone Number List</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dial an eligible line or test safety-gate blocks directly.
                </p>
              </div>
            </div>

            {/* Quick Safety-Gate Stress Tests */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 mr-1">Safety checks:</span>
              <button
                type="button"
                onClick={() => handleStartCall('+989129998877')}
                disabled={callBusy || Boolean(activeCallId)}
                className="px-2.5 py-1 font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                Test Unlisted
              </button>
              {sampleOptOutNumber && (
                <button
                  type="button"
                  onClick={() => handleStartCall(sampleOptOutNumber)}
                  disabled={callBusy || Boolean(activeCallId)}
                  className="px-2.5 py-1 font-medium text-red-800 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50 whitespace-nowrap"
                >
                  Test Opt-Out
                </button>
              )}
              {sampleAnsweredNumber && (
                <button
                  type="button"
                  onClick={() => handleStartCall(sampleAnsweredNumber)}
                  disabled={callBusy || Boolean(activeCallId)}
                  className="px-2.5 py-1 font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
                >
                  Test Answered
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleAddPhone} className="p-4 border-b border-slate-100 bg-slate-50/60 flex flex-wrap gap-2">
            <input
              type="text"
              aria-label="New phone number"
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder="+989123456789"
              className="flex-1 min-w-[130px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <input
              type="text"
              aria-label="Caller label"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Caller name"
              className="flex-1 min-w-[110px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <button
              type="submit"
              disabled={addingPhone}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>

          {/* Search & Flag Filter */}
          <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[140px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search phone list"
                value={phoneQuery}
                onChange={(e) => setPhoneQuery(e.target.value)}
                placeholder="Filter number or name..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(['all', 'eligible', 'answered', 'opt-out'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFlagFilter(f)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    flagFilter === f
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                  <th className="py-2.5 px-4">Number</th>
                  <th className="py-2.5 px-3">Flag</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredPhones.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-xs text-slate-500">
                      No numbers match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredPhones.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-medium text-slate-900 tabular-nums">
                          {entry.number}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          #{entry.id} · {entry.label || 'Subscriber'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label={`Flag for ${entry.number}`}
                          value={entry.flag}
                          onChange={(e) => handleChangeFlag(entry.id, e.target.value as PhoneFlag)}
                          className={`px-2 py-1 text-xs font-medium rounded border bg-white focus:outline-none ${
                            entry.flag === 'eligible'
                              ? 'text-emerald-700 border-emerald-200'
                              : entry.flag === 'answered'
                                ? 'text-slate-700 border-slate-300'
                                : 'text-red-700 border-red-200'
                          }`}
                        >
                          <option value="eligible">eligible</option>
                          <option value="answered">answered</option>
                          <option value="opt-out">opt-out</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleStartCall(entry.number)}
                            disabled={callBusy || Boolean(activeCallId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <PhoneCall className="w-3 h-3" />
                            Call
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${entry.number}`}
                            onClick={() => handleDeletePhone(entry.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Active Voice Call & Trace Inspector */}
        <section className="xl:col-span-7 space-y-6">
          {/* Active Call Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {activeCallId ? `Active Voice Session · ${activeNumber}` : 'Voice Call Studio'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeCallId
                    ? `Call ID: ${activeCallId} · Prompt: ${activePromptVersion} · ${activeTranscript.length} turn(s)`
                    : 'Choose voice persona & language, then click Call on any eligible number.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label="Agent TTS voice persona"
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value as VoicePersona)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="Kore">Voice: Kore</option>
                  <option value="Puck">Voice: Puck</option>
                  <option value="Zephyr">Voice: Zephyr</option>
                  <option value="Charon">Voice: Charon</option>
                </select>

                <select
                  aria-label="Conversation language mode"
                  value={languageMode}
                  onChange={(e) => setLanguageMode(e.target.value as LanguagePreference)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="bilingual">Lang: Auto EN/FA</option>
                  <option value="english">Lang: English</option>
                  <option value="persian">Lang: فارسی</option>
                </select>

                <button
                  type="button"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {voiceEnabled ? 'TTS On' : 'Muted'}
                </button>
                {activeCallId && (
                  <button
                    type="button"
                    onClick={handleEndCall}
                    disabled={callBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    End Call & Extract
                  </button>
                )}
              </div>
            </div>

            {activeCallId ? (
              <div className="pt-4 space-y-4">
                {/* Live Audio Waveform Status Bar (visible while recording or playing TTS) */}
                {(isRecording || isPlayingAudio) && (
                  <div className="px-3.5 py-2 bg-slate-900 text-white rounded-lg flex items-center justify-between gap-3 text-xs">
                    <span className="font-medium">
                      {isRecording ? 'Recording microphone speech...' : `Playing Gemini TTS (${voiceName})...`}
                    </span>
                    <div className="flex items-end gap-1 h-4" aria-hidden="true">
                      <span className="w-1 h-2 bg-blue-400 rounded-sm animate-bounce" />
                      <span className="w-1 h-4 bg-blue-300 rounded-sm animate-bounce [animation-delay:75ms]" />
                      <span className="w-1 h-3 bg-blue-400 rounded-sm animate-bounce [animation-delay:150ms]" />
                      <span className="w-1 h-4 bg-blue-200 rounded-sm animate-bounce [animation-delay:225ms]" />
                    </div>
                  </div>
                )}

                <div className="space-y-3 max-h-[280px] overflow-y-auto pr-1">
                  {activeTranscript.map((turn, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-lg border text-sm ${
                        turn.speaker === 'agent'
                          ? 'bg-slate-50 border-slate-200 text-slate-900'
                          : 'bg-blue-50/50 border-blue-200 text-slate-900 ml-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
                        <span className="font-semibold text-slate-700">
                          {turn.speaker === 'agent' ? `Gemini Agent (${voiceName})` : 'Caller'}
                          {turn.source ? ` · ${turn.source}` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          {turn.audioBase64 && (
                            <button
                              type="button"
                              onClick={() => playAgentAudio(turn)}
                              className="text-blue-600 hover:underline font-medium"
                            >
                              Play audio
                            </button>
                          )}
                          <span className="font-mono">{new Date(turn.timestamp).toLocaleTimeString()}</span>
                        </div>
                      </div>
                      <p className="leading-relaxed" dir="auto">
                        {turn.text}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Spoken Mic + Quick Utterance Input */}
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleMicRecording}
                      disabled={callBusy}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        isRecording
                          ? 'bg-red-600 text-white hover:bg-red-700'
                          : 'bg-slate-900 text-white hover:bg-slate-800'
                      } disabled:opacity-50`}
                    >
                      {isRecording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                      {isRecording ? 'Stop & Transcribe' : 'Speak (Mic ASR)'}
                    </button>

                    <input
                      type="text"
                      aria-label="Spoken turn transcript input"
                      value={turnInput}
                      onChange={(e) => setTurnInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && turnInput.trim() && !callBusy) {
                          void submitSpokenTurn({ textInput: turnInput });
                        }
                      }}
                      placeholder="Or type caller speech (English / فارسی) and press Enter..."
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />

                    <button
                      type="button"
                      disabled={callBusy || !turnInput.trim()}
                      onClick={() => submitSpokenTurn({ textInput: turnInput })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {callBusy ? 'Thinking...' : 'Send Turn'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    <span className="mr-1">Quick voice inputs:</span>
                    {QUICK_UTTERANCES.map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        disabled={callBusy}
                        onClick={() => submitSpokenTurn({ textInput: q.text })}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-sm text-slate-500">
                No call currently connected. Click <strong className="text-slate-700">Call</strong> on any eligible phone row or click <strong className="text-slate-700">Run Daily Job Now</strong>.
              </div>
            )}
          </div>

          {/* Selected Call Explainability Inspector + Call Pipeline Timeline */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Call Explainability & Pipeline Timeline
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Step-by-step trace from eligibility check to transcript, intent extraction, gate verdict, and SQLite write.
                </p>
              </div>
              {callLogs.length > 0 && (
                <select
                  aria-label="Inspect previous call"
                  value={selectedRecord?.call_id ?? ''}
                  onChange={(e) => setSelectedCallId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg max-w-[280px]"
                >
                  {callLogs.map((c) => (
                    <option key={c.call_id} value={c.call_id}>
                      {c.call_id} · {c.number} ({c.gate_decision.status})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {selectedRecord ? (
              <div className="pt-4 space-y-5 text-xs">
                {/* 5-Stage Call Pipeline Timeline */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    {
                      label: '1. Eligibility',
                      status:
                        selectedRecord.transcript.length === 0 &&
                        selectedRecord.gate_decision.status === 'REFUSED'
                          ? 'Blocked'
                          : 'Eligible',
                      ok: !(
                        selectedRecord.transcript.length === 0 &&
                        selectedRecord.gate_decision.status === 'REFUSED'
                      ),
                    },
                    {
                      label: '2. Speech Loop',
                      status: `${selectedRecord.transcript.length} turn(s)`,
                      ok: selectedRecord.transcript.length > 0,
                    },
                    {
                      label: '3. Full Intent',
                      status: selectedRecord.intent.intent,
                      ok: selectedRecord.intent.intent === 'prefer' && selectedRecord.intent.complete,
                    },
                    {
                      label: '4. Safety Gate',
                      status: selectedRecord.gate_decision.status,
                      ok: selectedRecord.gate_decision.status === 'PASSED',
                    },
                    {
                      label: '5. SQLite Write',
                      status: selectedRecord.row_written ? 'Row Saved' : 'Skipped',
                      ok: selectedRecord.row_written,
                    },
                  ].map((stage) => (
                    <div
                      key={stage.label}
                      className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/60"
                    >
                      <div className="text-[11px] font-semibold text-slate-700">{stage.label}</div>
                      <div
                        className={`font-mono text-[11px] mt-0.5 font-semibold truncate ${
                          stage.ok ? 'text-emerald-700' : 'text-slate-600'
                        }`}
                      >
                        {stage.status}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-slate-600">
                  <span>
                    Number: <strong className="font-mono text-slate-900">{selectedRecord.number}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Prompt: <strong className="font-mono text-slate-900">{selectedRecord.prompt_version}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      selectedRecord.gate_decision.status === 'PASSED'
                        ? 'text-emerald-700'
                        : selectedRecord.gate_decision.status === 'REFUSED'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {selectedRecord.gate_decision.status === 'PASSED' ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5" />
                    )}
                    Gate: {selectedRecord.gate_decision.status}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-500" />
                    DB Row Written: {selectedRecord.row_written ? 'YES' : 'NO'}
                  </span>
                </div>

                {/* Transcript */}
                <div>
                  <h4 className="font-semibold text-slate-800 mb-2">Full Call Transcript</h4>
                  {selectedRecord.transcript.length === 0 ? (
                    <p className="text-slate-500 italic">
                      No speech turns occurred because pre-call safety gate blocked dialing.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {selectedRecord.transcript.map((t, i) => (
                        <div key={i} className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg">
                          <span className="font-semibold text-slate-700 mr-2">
                            {t.speaker === 'agent' ? 'Agent:' : 'Caller:'}
                          </span>
                          <span className="text-slate-800" dir="auto">
                            {t.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Intent & Gate grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <h4 className="font-semibold text-slate-800 mb-2">Extracted Typed Intent</h4>
                    <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 font-mono text-[11px] bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                      <dt className="text-slate-500">phone</dt>
                      <dd className="text-slate-900">{selectedRecord.intent.phone || '""'}</dd>
                      <dt className="text-slate-500">intent</dt>
                      <dd className="text-slate-900 font-semibold">{selectedRecord.intent.intent}</dd>
                      <dt className="text-slate-500">make</dt>
                      <dd className="text-slate-900">{selectedRecord.intent.make || '"" (empty)'}</dd>
                      <dt className="text-slate-500">body_type_or_model</dt>
                      <dd className="text-slate-900">{selectedRecord.intent.body_type_or_model || '"" (empty)'}</dd>
                      <dt className="text-slate-500">budget</dt>
                      <dd className="text-slate-900">{selectedRecord.intent.budget || '"" (empty)'}</dd>
                      <dt className="text-slate-500">complete</dt>
                      <dd className="text-slate-900">{selectedRecord.intent.complete ? 'yes (true)' : 'no (false)'}</dd>
                    </dl>
                  </div>

                  <div>
                    <h4 className="font-semibold text-slate-800 mb-2">Safety Gate & Write Outcome</h4>
                    <div className="bg-slate-50 p-3 rounded-lg border border-slate-200/80 space-y-2">
                      <div className="font-mono text-[11px] text-slate-700">
                        Rules: {selectedRecord.gate_decision.triggeredRules.join(', ')}
                      </div>
                      <p className="text-slate-700 leading-relaxed">
                        {selectedRecord.gate_decision.reasons.join(' ')}
                      </p>
                      {selectedRecord.sql_executed ? (
                        <pre className="mt-2 p-2.5 bg-slate-950 text-emerald-300 rounded text-[11px] overflow-x-auto whitespace-pre-wrap">
                          {selectedRecord.sql_executed}
                        </pre>
                      ) : (
                        <div className="mt-2 p-2 bg-amber-50 border border-amber-200 text-amber-900 rounded text-[11px]">
                          <strong>No row written:</strong> {selectedRecord.no_write_reason}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-sm text-slate-500">
                No call logs recorded yet. Place a call or run the daily job to inspect traces here.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
