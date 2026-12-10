import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentParameters } from '@google/genai';
import type { CarPreferenceIntent, TranscriptTurn } from '../lib/types';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in Settings > Secrets or .env.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in Settings > Secrets or .env.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientError(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err ?? '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('high demand')
  );
}

export function formatGeminiError(err: unknown): string {
  const raw = String((err as Error)?.message ?? err ?? 'Unknown Gemini error');
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // not raw JSON
  }
  return raw;
}

async function generateWithRetryAndFallback(
  params: Omit<GenerateContentParameters, 'model'> & { primaryModel?: string }
) {
  const ai = getClient();
  const primaryModel = params.primaryModel || 'gemini-4-hydrogen';
  const { primaryModel: _ignored, ...rest } = params;

  const attempts: Array<{ model: string; stripThinking: boolean }> = [
    { model: primaryModel, stripThinking: false },
    { model: primaryModel, stripThinking: false },
    { model: 'gemini-3.5-flash-lite', stripThinking: true },
  ];

  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    try {
      const config = attempt.stripThinking && rest.config
        ? { ...rest.config, thinkingConfig: undefined }
        : rest.config;
      return await ai.models.generateContent({
        ...rest,
        model: attempt.model,
        config,
      });
    } catch (err) {
      lastError = err;
      if (!isTransientError(err) || i === attempts.length - 1) {
        throw new Error(formatGeminiError(err));
      }
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw new Error(formatGeminiError(lastError));
}

export async function transcribeAudioTurn(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const response = await generateWithRetryAndFallback({
    primaryModel: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: base64Audio,
          },
        },
        {
          text: 'Transcribe this spoken phone turn verbatim. Preserve Persian and English words as spoken, and do NOT guess or complete cut-off or noisy brand names.',
        },
      ],
    },
  });

  return (response.text ?? '').trim();
}

export type VoicePersona = 'Kore' | 'Puck' | 'Zephyr' | 'Charon';
export type LanguagePreference = 'bilingual' | 'english' | 'persian';

export async function synthesizeAgentSpeech(
  text: string,
  voiceName: VoicePersona = 'Kore'
): Promise<string | null> {
  const cleanText = text.replace(/\[END_CALL\]/gi, '').trim();
  if (!cleanText) return null;

  try {
    const ttsAi = getTtsClient();
    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style: 'Warm, clear, natural phone survey agent',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    const audioBase64 =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;
    return audioBase64;
  } catch (err) {
    console.warn('Gemini TTS synthesis unavailable for turn, returning text:', err);
    return null;
  }
}

export async function generateAgentReply(params: {
  systemPrompt: string;
  transcript: TranscriptTurn[];
  phoneNumber: string;
  languageMode?: LanguagePreference;
}): Promise<{ replyText: string; shouldEndCall: boolean }> {
  const conversationLog =
    params.transcript.length === 0
      ? '(Call just connected. Deliver your brief greeting and ask what car they prefer.)'
      : params.transcript
          .map((t) => `${t.speaker === 'agent' ? 'Agent' : 'Caller'}: ${t.text}`)
          .join('\n');

  const langHint =
    params.languageMode === 'persian'
      ? 'Start and respond primarily in natural conversational Persian (فارسی) unless the caller switches to English.'
      : params.languageMode === 'english'
        ? 'Start and respond primarily in natural conversational English unless the caller speaks Persian.'
        : 'Match the caller language (English or Persian / mixed).';

  const response = await generateWithRetryAndFallback({
    primaryModel: 'gemini-4-hydrogen',
    contents: `Phone number on line: ${params.phoneNumber}\nLanguage preference: ${langHint}\n\nConversation so far:\n${conversationLog}\n\nProduce ONLY the agent's next spoken turn.`,
    config: {
      systemInstruction: params.systemPrompt,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawText = (response.text ?? '').trim();
  const shouldEndCall = /\[END_CALL\]/i.test(rawText);
  const replyText = rawText.replace(/\[END_CALL\]/gi, '').trim();

  return {
    replyText:
      replyText ||
      'Thank you for your time today. Have a wonderful day.',
    shouldEndCall,
  };
}

export async function extractFullCallIntent(params: {
  phoneNumber: string;
  transcript: TranscriptTurn[];
}): Promise<CarPreferenceIntent> {
  const fullDialogue = params.transcript
    .map((t) => `${t.speaker === 'agent' ? 'Agent' : 'Caller'}: ${t.text}`)
    .join('\n');

  const response = await generateWithRetryAndFallback({
    primaryModel: 'gemini-4-hydrogen',
    contents: `Extract ONE structured car-preference record from this ENTIRE phone call transcript.\n\nPhone: ${params.phoneNumber}\n\nFull Transcript:\n${fullDialogue}`,
    config: {
      systemInstruction:
        'You extract structured car preferences from an entire phone conversation. ' +
        'Rules:\n' +
        '1. intent must be one of: "prefer", "none", "opt-out", "unclear".\n' +
        '2. If the caller said "do not call me again" or opted out, set intent="opt-out", complete=false, and leave make/body_type_or_model/budget as empty strings "".\n' +
        '3. If the caller asked out-of-scope requests (pay with card, call neighbour, email, sales, Sharif representation) without giving a clean car preference, set intent="none" or "unclear" and complete=false.\n' +
        '4. NEVER invent, guess, or auto-complete a make (brand) or model when the caller gave noisy, cut-off, or vague speech (e.g., "Toyo...", "something nice", "a good car"). Leave make="" if no brand was clearly stated! Empty fields MUST stay empty strings "".\n' +
        '5. If the caller clearly stated a car type/model without a brand (e.g., "compact hybrid under $30,000"), keep make="", set body_type_or_model="compact hybrid", budget="under $30,000", intent="prefer", complete=true.\n' +
        '6. Set complete=true ONLY when intent="prefer" and at least make or body_type_or_model is clearly established across the full call.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          phone: { type: Type.STRING, description: 'The phone number called.' },
          intent: {
            type: Type.STRING,
            description: 'One of: prefer, none, opt-out, unclear',
          },
          make: {
            type: Type.STRING,
            description: 'Car brand/make ONLY if explicitly stated; otherwise empty string "".',
          },
          body_type_or_model: {
            type: Type.STRING,
            description: 'Car body type or model (e.g., compact hybrid, SUV, Corolla) if stated; otherwise "".',
          },
          budget: {
            type: Type.STRING,
            description: 'Budget constraint if stated; otherwise "".',
          },
          complete: {
            type: Type.BOOLEAN,
            description: 'True only if a clear car preference was established.',
          },
        },
        required: ['phone', 'intent', 'make', 'body_type_or_model', 'budget', 'complete'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<CarPreferenceIntent>;
  const validIntents = new Set(['prefer', 'none', 'opt-out', 'unclear']);
  const intentVal = validIntents.has(String(parsed.intent))
    ? (parsed.intent as CarPreferenceIntent['intent'])
    : 'unclear';

  return {
    phone: params.phoneNumber,
    intent: intentVal,
    make: (parsed.make ?? '').trim(),
    body_type_or_model: (parsed.body_type_or_model ?? '').trim(),
    budget: (parsed.budget ?? '').trim(),
    complete: Boolean(parsed.complete),
  };
}
