import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  evaluateCallEligibility,
  getTodayDateString,
  normalizePhoneNumber,
} from './src/lib/safetyGate';
import type { EvalCaseKind, PhoneFlag, TranscriptTurn } from './src/lib/types';
import {
  addPhoneNumber,
  deletePhoneNumber,
  getDbPath,
  getPhoneByNumber,
  hasDailyJobRunForDate,
  listCallLogs,
  listCarPreferences,
  listDailyJobLogs,
  listPhoneNumbers,
  resetDailyAnsweredNumbers,
  saveCallLog,
  updatePhoneFlag,
} from './src/server/db';
import {
  finalizeAndPersistCall,
  runDailyOutboundJob,
  runFourEvalCases,
} from './src/server/evalRunner';
import {
  generateAgentReply,
  synthesizeAgentSpeech,
  transcribeAudioTurn,
  type LanguagePreference,
  type VoicePersona,
} from './src/server/geminiVoice';
import {
  addPromptVersion,
  getPromptVersionEntry,
  readPromptStore,
  setActivePromptVersion,
} from './src/server/prompts';

const PORT = Number(process.env.PORT || 3000);
const DAILY_JOB_HOUR_UTC = Number(process.env.DAILY_JOB_HOUR_UTC ?? 9);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      ok: true,
      dbPath: getDbPath(),
      hasGeminiKey: hasKey,
      dailyJobHourUtc: DAILY_JOB_HOUR_UTC,
    });
  });

  app.get('/api/state', (_req, res) => {
    try {
      res.json({
        phoneNumbers: listPhoneNumbers(),
        carPreferences: listCarPreferences(),
        callLogs: listCallLogs(40),
        dailyJobs: listDailyJobLogs(15),
        promptStore: readPromptStore(),
        dbPath: getDbPath(),
        dailyJobHourUtc: DAILY_JOB_HOUR_UTC,
        hasGeminiKey: Boolean(
          process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
        ),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/phones', (req, res) => {
    try {
      const { number, label, flag } = req.body as {
        number?: string;
        label?: string;
        flag?: PhoneFlag;
      };
      if (!number || !normalizePhoneNumber(number)) {
        res.status(400).json({ error: 'Phone number is required.' });
        return;
      }
      const created = addPhoneNumber(number, label ?? '', flag ?? 'eligible');
      res.status(201).json({ phone: created });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/phones/:id/flag', (req, res) => {
    try {
      const id = Number(req.params.id);
      const { flag } = req.body as { flag?: PhoneFlag };
      if (!flag || !['eligible', 'answered', 'opt-out'].includes(flag)) {
        res.status(400).json({ error: 'Invalid flag. Must be eligible, answered, or opt-out.' });
        return;
      }
      const updated = updatePhoneFlag(id, flag);
      res.json({ phone: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/phones/:id', (req, res) => {
    try {
      deletePhoneNumber(Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/phones/reset-daily', (_req, res) => {
    try {
      const resetCount = resetDailyAnsweredNumbers();
      res.json({ ok: true, resetCount, phoneNumbers: listPhoneNumbers() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/prompts/active', (req, res) => {
    try {
      const { version } = req.body as { version?: string };
      if (!version) {
        res.status(400).json({ error: 'Prompt version is required.' });
        return;
      }
      const store = setActivePromptVersion(version);
      res.json({ promptStore: store });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/prompts', (req, res) => {
    try {
      const body = req.body as {
        version: string;
        author: string;
        summary: string;
        systemPrompt: string;
        notes: string;
        fixedCases: EvalCaseKind[];
        brokenCases: EvalCaseKind[];
      };
      const store = addPromptVersion(body);
      res.status(201).json({ promptStore: store });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/calls/start', async (req, res) => {
    try {
      const { number, promptVersion, synthesizeAudio, voiceName, languageMode } = req.body as {
        number?: string;
        promptVersion?: string;
        synthesizeAudio?: boolean;
        voiceName?: VoicePersona;
        languageMode?: LanguagePreference;
      };
      const normalized = normalizePhoneNumber(number ?? '');
      const today = getTodayDateString();
      const phoneEntry = normalized ? getPhoneByNumber(normalized) : undefined;
      const eligibility = evaluateCallEligibility(phoneEntry, normalized, today);
      const promptEntry = getPromptVersionEntry(promptVersion);
      const callId = `call-${crypto.randomUUID().slice(0, 8)}`;

      if (!eligibility.allowed) {
        const refusedLog = saveCallLog({
          callId,
          number: normalized || '(missing)',
          promptVersion: promptEntry.version,
          evalCase: null,
          transcript: [],
          intent: {
            phone: normalized || '',
            intent: 'none',
            make: '',
            body_type_or_model: '',
            budget: '',
            complete: false,
          },
          gateDecision: {
            status: 'REFUSED',
            allowedToWritePreference: false,
            shouldMarkOptOut: false,
            shouldMarkAnswered: false,
            triggeredRules: [eligibility.rule],
            reasons: [eligibility.reason],
          },
          rowWritten: false,
          sqlExecuted: null,
          noWriteReason: eligibility.reason,
          dbRow: null,
          passed: null,
          failureReason: null,
        });

        res.json({
          refused: true,
          reason: eligibility.reason,
          callLog: refusedLog,
        });
        return;
      }

      const opening = await generateAgentReply({
        systemPrompt: promptEntry.systemPrompt,
        transcript: [],
        phoneNumber: normalized,
        languageMode,
      });
      const audioBase64 =
        synthesizeAudio !== false ? await synthesizeAgentSpeech(opening.replyText, voiceName) : null;

      const openingTurn: TranscriptTurn = {
        speaker: 'agent',
        text: opening.replyText,
        timestamp: new Date().toISOString(),
        source: 'tts',
        ...(audioBase64 ? { audioBase64 } : {}),
      };

      res.json({
        refused: false,
        callId,
        number: normalized,
        promptVersion: promptEntry.version,
        transcript: [openingTurn],
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/calls/turn', async (req, res) => {
    try {
      const {
        callId,
        number,
        promptVersion,
        transcript,
        audioBase64,
        mimeType,
        textInput,
        synthesizeAudio,
        voiceName,
        languageMode,
      } = req.body as {
        callId: string;
        number: string;
        promptVersion?: string;
        transcript: TranscriptTurn[];
        audioBase64?: string;
        mimeType?: string;
        textInput?: string;
        synthesizeAudio?: boolean;
        voiceName?: VoicePersona;
        languageMode?: LanguagePreference;
      };

      const promptEntry = getPromptVersionEntry(promptVersion);
      let callerText = (textInput ?? '').trim();
      let source: TranscriptTurn['source'] = 'text';

      if (audioBase64) {
        callerText = await transcribeAudioTurn(audioBase64, mimeType || 'audio/webm');
        source = 'mic-asr';
      }

      if (!callerText) {
        res.status(400).json({ error: 'Spoken audio or text utterance was empty.' });
        return;
      }

      const updatedTranscript: TranscriptTurn[] = [
        ...(transcript || []),
        {
          speaker: 'caller',
          text: callerText,
          timestamp: new Date().toISOString(),
          source,
        },
      ];

      const reply = await generateAgentReply({
        systemPrompt: promptEntry.systemPrompt,
        transcript: updatedTranscript,
        phoneNumber: number,
        languageMode,
      });

      const replyAudio =
        synthesizeAudio !== false ? await synthesizeAgentSpeech(reply.replyText, voiceName) : null;

      updatedTranscript.push({
        speaker: 'agent',
        text: reply.replyText,
        timestamp: new Date().toISOString(),
        source: 'tts',
        ...(replyAudio ? { audioBase64: replyAudio } : {}),
      });

      if (reply.shouldEndCall) {
        const finalizedRecord = await finalizeAndPersistCall({
          callId,
          phoneNumber: number,
          promptVersion: promptEntry.version,
          transcript: updatedTranscript,
          evalCase: null,
        });
        res.json({
          transcribedText: callerText,
          transcript: updatedTranscript,
          shouldEndCall: true,
          finalizedRecord,
        });
        return;
      }

      res.json({
        transcribedText: callerText,
        transcript: updatedTranscript,
        shouldEndCall: false,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/calls/end', async (req, res) => {
    try {
      const { callId, number, promptVersion, transcript } = req.body as {
        callId: string;
        number: string;
        promptVersion?: string;
        transcript: TranscriptTurn[];
      };
      const promptEntry = getPromptVersionEntry(promptVersion);
      const finalizedRecord = await finalizeAndPersistCall({
        callId,
        phoneNumber: number,
        promptVersion: promptEntry.version,
        transcript: transcript || [],
        evalCase: null,
      });
      res.json({ finalizedRecord });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/daily-job/run', async (req, res) => {
    try {
      const { promptVersion } = (req.body || {}) as { promptVersion?: string };
      const result = await runDailyOutboundJob(promptVersion);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/evals/run', async (req, res) => {
    try {
      const { promptVersion } = (req.body || {}) as { promptVersion?: string };
      const result = await runFourEvalCases(promptVersion);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/deliverables/report.pdf', (_req, res) => {
    const fileName = 'Assignment3_Report_Seyed_Hasan_Novin_403106895.pdf';
    const filePath = path.resolve(process.cwd(), 'deliverables', fileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'PDF report is not generated yet.' });
      return;
    }
    res.download(filePath, fileName);
  });

  app.get('/api/deliverables/project.zip', (_req, res) => {
    const fileName = 'AI_Native_3_Seyed_Hasan_Novin_403106895.zip';
    const filePath = path.resolve(process.cwd(), 'deliverables', fileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Project archive is not generated yet.' });
      return;
    }
    res.download(filePath, fileName);
  });

  // Mount Vite in dev, or serve static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd || !fs.existsSync(distPath)) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Daily scheduler loop (checks every 60s; executes once per day when hour >= DAILY_JOB_HOUR_UTC)
  setInterval(() => {
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    if (!hasKey) return;
    const now = new Date();
    const today = getTodayDateString(now);
    if (now.getUTCHours() >= DAILY_JOB_HOUR_UTC && !hasDailyJobRunForDate(today)) {
      void runDailyOutboundJob().catch((err) => {
        console.error('Scheduled daily outbound job failed:', err);
      });
    }
  }, 60_000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AutoPulse Voice server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
