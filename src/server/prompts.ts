import fs from 'node:fs';
import path from 'node:path';
import type { EvalCaseKind, PromptFileStore, PromptVersionEntry } from '../lib/types';

const PROMPTS_FILE_PATH = path.resolve(process.cwd(), 'prompts', 'agent_prompts.json');

export function readPromptStore(): PromptFileStore {
  const raw = fs.readFileSync(PROMPTS_FILE_PATH, 'utf-8');
  return JSON.parse(raw) as PromptFileStore;
}

export function writePromptStore(store: PromptFileStore): void {
  fs.writeFileSync(PROMPTS_FILE_PATH, JSON.stringify(store, null, 2) + '\n', 'utf-8');
}

export function getPromptVersionEntry(version?: string): PromptVersionEntry {
  const store = readPromptStore();
  const target = version || store.activeVersion;
  const found = store.versions.find((v) => v.version === target);
  if (!found) {
    return store.versions[store.versions.length - 1];
  }
  return found;
}

export function setActivePromptVersion(version: string): PromptFileStore {
  const store = readPromptStore();
  if (!store.versions.some((v) => v.version === version)) {
    throw new Error(`Prompt version '${version}' does not exist.`);
  }
  store.activeVersion = version;
  writePromptStore(store);
  return store;
}

export function addPromptVersion(params: {
  version: string;
  author: string;
  summary: string;
  systemPrompt: string;
  notes: string;
  fixedCases: EvalCaseKind[];
  brokenCases: EvalCaseKind[];
}): PromptFileStore {
  const store = readPromptStore();
  const cleanVersion = params.version.trim();
  if (!cleanVersion) {
    throw new Error('Version tag is required (e.g., v1.3.0).');
  }
  if (store.versions.some((v) => v.version === cleanVersion)) {
    throw new Error(`Version '${cleanVersion}' already exists. Bump to a new version tag.`);
  }
  if (!params.systemPrompt.trim()) {
    throw new Error('System prompt text cannot be empty.');
  }

  const entry: PromptVersionEntry = {
    version: cleanVersion,
    createdAt: new Date().toISOString(),
    author: params.author.trim() || 'Developer',
    summary: params.summary.trim() || 'Prompt update',
    fixedCases: params.fixedCases,
    brokenCases: params.brokenCases,
    notes: params.notes.trim(),
    systemPrompt: params.systemPrompt.trim(),
  };

  store.versions.push(entry);
  store.activeVersion = cleanVersion;
  writePromptStore(store);
  return store;
}

export function updatePromptEvalResults(
  version: string,
  fixedCases: EvalCaseKind[],
  brokenCases: EvalCaseKind[]
): PromptFileStore {
  const store = readPromptStore();
  const entry = store.versions.find((v) => v.version === version);
  if (entry) {
    entry.fixedCases = fixedCases;
    entry.brokenCases = brokenCases;
    writePromptStore(store);
  }
  return store;
}
