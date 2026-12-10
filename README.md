# AutoPulse Voice — Daily Car-Preference Agent (Assignment 3)

Outbound Gemini voice agent that calls eligible phone numbers once a day, conducts a multi-turn spoken conversation (transcription + Gemini dialogue + Gemini TTS), enforces deterministic safety gates, extracts one typed car-preference record from the full conversation, and writes valid records into SQLite.

## Architecture & Pipeline

```
eligible numbers -> daily schedule -> call -> speech (mic/eval) -> Gemini ASR transcript
-> Gemini spoken reply (text + TTS WAV) -> repeat until call ends
-> full-conversation intent extraction -> safety gate -> SQLite row or refusal
```

## Setup & API Key Placement

1. **Where to place `GEMINI_API_KEY`**:
   - **In Google AI Studio**: Open **Settings > Secrets** and add `GEMINI_API_KEY`.
   - **Locally**: Create a `.env` file at the project root (copied from `.env.example`) and set `GEMINI_API_KEY="your_actual_key"`.
   - **On Hamravesh**: Add `GEMINI_API_KEY` and `NODE_ENV=production` in your Hamravesh App **Environment Variables / Secrets** panel.
   - Never expose `GEMINI_API_KEY` in client/React code—all Gemini calls run exclusively in `src/server/geminiVoice.ts`.

2. **Install & Run Locally**:
   ```bash
   npm install
   npm run dev
   ```
   Open `http://localhost:3000`.

3. **Run Unit Tests**:
   ```bash
   npx --yes tsx --test src/lib/safetyGate.test.ts
   ```

4. **Production Build (Hamravesh)**:
   ```bash
   npm run build
   npm run start
   ```
   A `Dockerfile` is included at the repository root exposing port `3000`.
