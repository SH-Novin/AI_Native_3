import { Check, FileCode2, Plus } from 'lucide-react';
import React, { useState } from 'react';
import type { EvalCaseKind, PromptFileStore } from '../lib/types';

interface PromptVersionsViewProps {
  promptStore: PromptFileStore;
  onRefreshState: () => Promise<void>;
  onRunEvalsWithVersion: () => void;
  onError: (msg: string) => void;
}

const ALL_EVAL_CASES: EvalCaseKind[] = ['clear', 'noisy', 'ambiguous', 'out_of_scope'];

export function PromptVersionsView({
  promptStore,
  onRefreshState,
  onRunEvalsWithVersion,
  onError,
}: PromptVersionsViewProps) {
  const activeEntry =
    promptStore.versions.find((v) => v.version === promptStore.activeVersion) ??
    promptStore.versions[promptStore.versions.length - 1];

  const [newVersion, setNewVersion] = useState(`v1.${promptStore.versions.length}.0`);
  const [summary, setSummary] = useState('');
  const [notes, setNotes] = useState('');
  const [systemPrompt, setSystemPrompt] = useState(activeEntry?.systemPrompt ?? '');
  const [saving, setSaving] = useState(false);

  async function handleActivate(version: string) {
    try {
      const res = await fetch('/api/prompts/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not switch prompt version.');
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleSaveNewVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!newVersion.trim() || !systemPrompt.trim()) {
      onError('Provide both a version number (e.g. v1.3.0) and prompt instructions.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: newVersion,
          author: 'Prompt Engineer',
          summary: summary || 'Prompt revision',
          notes: notes || 'Created via Prompt Versions editor; re-run 4-case eval suite to verify.',
          systemPrompt,
          fixedCases: [],
          brokenCases: [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save prompt version.');
      setSummary('');
      setNotes('');
      setNewVersion(`v1.${data.promptStore.versions.length}.0`);
      await onRefreshState();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Regression Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Versioned Prompt History (<span className="font-mono text-sm">prompts/agent_prompts.json</span>)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks every prompt version, which eval cases it fixed or broke, and active selection.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunEvalsWithVersion}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            Re-run 4 Evals on {promptStore.activeVersion}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-500 font-semibold">
                <th className="py-3 px-4">Version</th>
                <th className="py-3 px-4">Summary & Changelog Notes</th>
                <th className="py-3 px-3">Clear</th>
                <th className="py-3 px-3">Noisy</th>
                <th className="py-3 px-3">Ambiguous</th>
                <th className="py-3 px-3">Out of Scope</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {promptStore.versions.map((v) => {
                const isActive = v.version === promptStore.activeVersion;
                return (
                  <tr key={v.version} className={isActive ? 'bg-blue-50/30' : 'hover:bg-slate-50/70'}>
                    <td className="py-3 px-4 align-top">
                      <div className="font-mono font-semibold text-slate-900">{v.version}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {isActive ? 'Active' : v.author}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top max-w-md">
                      <div className="font-medium text-slate-900">{v.summary}</div>
                      <p className="text-slate-600 mt-1 leading-relaxed">{v.notes}</p>
                    </td>
                    {ALL_EVAL_CASES.map((c) => {
                      const fixed = v.fixedCases.includes(c);
                      const broken = v.brokenCases.includes(c);
                      return (
                        <td key={c} className="py-3 px-3 align-top font-mono text-[11px]">
                          {fixed ? (
                            <span className="text-emerald-700 font-semibold">FIXED</span>
                          ) : broken ? (
                            <span className="text-red-700 font-semibold">BROKE</span>
                          ) : (
                            <span className="text-slate-400">PENDING</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-3 px-4 text-right align-top">
                      <button
                        type="button"
                        onClick={() => {
                          setSystemPrompt(v.systemPrompt);
                          void handleActivate(v.version);
                        }}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isActive && <Check className="w-3.5 h-3.5" />}
                        {isActive ? 'Active' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create New Prompt Version */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center gap-2 pb-4 border-b border-slate-100">
          <FileCode2 className="w-4 h-4 text-slate-700" />
          <h3 className="text-base font-semibold text-slate-900">
            Create New Prompt Version
          </h3>
        </div>

        <form onSubmit={handleSaveNewVersion} className="pt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Version Tag
              </label>
              <input
                type="text"
                value={newVersion}
                onChange={(e) => setNewVersion(e.target.value)}
                placeholder="v1.3.0"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Change Summary
              </label>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="e.g., Tightened Persian budget extraction phrasing"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              System Prompt Instructions
            </label>
            <textarea
              rows={7}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Changelog Notes (what changed & hypothesis)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes on expected eval impact..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Saving to File...' : 'Save & Activate Prompt Version'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
