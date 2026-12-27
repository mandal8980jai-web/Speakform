# SpeakForm

An independent citizen-focused form assistant, built from scratch. The BoloForm repository is a product-category reference only; this folder contains no BoloForm source or assets.

## Run locally

### Option 1: Node server (recommended for static app + optional Whisper/AI proxy routes)

```powershell
cd C:\Users\dell\Desktop\SpeakForm
npm start
```

Open `http://localhost:8000` in your browser.

To enable Gemini form analysis, explanations, full-interface translations, speech input, and read-aloud, copy `.env.example` to `.env`, set `GEMINI_API_KEY`, and run `npm start`. Gemini is the default AI provider; set `SPEAKFORM_AI_PROVIDER=openai-compatible` to use the optional OpenAI-compatible/Whisper provider instead. English, Hindi, Hinglish, Bengali, Tamil, Telugu, Marathi, and Gujarati are available in the landing language menu. The five additional regional landing translations are bundled; Gemini can translate the remaining interface catalog on demand. After microphone consent, the app records until **Stop listening**, sends the audio to the configured server speech service, and shows an editable transcript. Read-aloud sends the exact text being spoken, which can include answers on the review screen. Analysis of a fillable PDF sends extracted field metadata; analysis of a flat text PDF sends the PDF itself to Gemini after the user accepts the analysis consent. Explanation requests send the field label and form title. An OpenAI-compatible provider can also handle server-side Whisper transcription.

### Option 2: Static server (local-only mode)

```powershell
cd C:\Users\dell\Desktop\SpeakForm
python -m http.server 8000
```

## Dependencies & licenses

- **`pdf-lib` (MIT License):** bundled at `vendor/pdf-lib.min.js` for real AcroForm PDF inspection and filling of uploaded fillable PDFs in browser memory.

## Deploying to Vercel

The static landing page is served by Vercel and `api/[...path].js` forwards API requests to the Node server handler. Configure `GEMINI_API_KEY` in Vercel Project Settings → Environment Variables after importing the Git repository; never commit `.env`. Requests use a 3 MB PDF/audio limit on Vercel to stay below its default function request-body limit. Deploy without the key for local-only form flow and add it when ready to enable Gemini features.

## Feature status: implemented vs. partial vs. blocked

### Implemented
- **Phase 1 (Citizen-first UI):** Welcome screen ("Choose a form to begin."), one pre-flow `English` / `हिंदी` / `Hinglish` selector (not repeated in the header), large sample form cards (`pension`, `scholarship`, `aid`), one PDF upload panel, one-question-at-a-time flow, **Speak** & **Type instead** actions, **Explain this question**, **Back** / **Repeat** / **Edit** / **All forms** / **Start over**, persistent light/dark and high-contrast modes, >= 48px touch targets, reduced-motion support, and scroll reveal effects.
- **Phase 2 (Blind Mode & accessible navigation):** Optional Blind Mode reading form instructions, progress, questions, available help, answer status, errors, and confirmation state aloud; distinct `next` / `back` / `repeat` / `change my answer` commands; Pause/Resume/Stop speech controls; global `aria-live` announcer; and skip-to-main link.
- **Phase 3 (Deterministic verification & review):** Required-field, format (`date`, `tel`, `number`), and cross-field checks (phone match on `pension`, age plausibility on `pension` & `scholarship`), uncertain-requirement resolution, Edit/Keep-answer options for plausible conflicts, repeatable answer read-back, explicit final confirmation, and localized recovery notices when PDF characters cannot be written.
- **Phase 4 (Privacy Guardian):** Per-purpose consent gates (`privacy-guardian.js`) explaining **Data sent**, **Service**, and **What it does**, easy decline with typed fallback, in-memory-only answers/PDFs, and full cleanup on **Clear my information**, **Start over**, home navigation, and `pagehide`.
- **Phase 5 PDF & Server infrastructure (`pdf-engine.js`, `server.js`, `.env.example`):**
  - Real `pdf-lib` (MIT) AcroForm inspection (`inspectPdfBufferAsync`) and **original-PDF filling** (`fillOriginalPdf`) for uploaded fillable PDFs (labeled experimental), with preview and download.
  - `server.js` providing `/api/capabilities`, `/api/transcribe` (OpenAI-compatible Whisper), `/api/analyze-form`, and `/api/explain-term` with upload limits, timeouts, per-IP rate limiting (30 req/min), zero logging of personal data, and clean `503` fallback when no provider key is configured. Gemini `generateContent` powers analysis and explanations when `SPEAKFORM_AI_PROVIDER=gemini` and `GEMINI_API_KEY` are configured. Flat PDF scanning uses Gemini by default and can optionally use Grok by setting `SPEAKFORM_PDF_PROVIDER=grok`, `XAI_API_KEY`, and `SPEAKFORM_PDF_MODEL=grok-4.7`; uploaded PDFs expire after an hour and are deleted after each scan.

### Partially implemented / awaiting external inputs
- **Flat text PDFs:** Gemini or optional Grok can detect fields from the PDF and guide the user through them after consent. SpeakForm generates a separate reviewable draft because a flat PDF has no editable fields to fill in place.
- **Server AI/Whisper routes:** Gemini integration is implemented but needs a valid `GEMINI_API_KEY` in `.env` to run live. Whisper is a separate optional OpenAI-compatible configuration and is not enabled by the Gemini key.
- **Hindi/Hinglish read-aloud:** Uses Gemini TTS when `GEMINI_API_KEY` is configured; otherwise it falls back to installed device voices. Device fallback quality varies, and Gemini TTS needs a network connection.
- **Additional regional languages:** Bengali, Tamil, Telugu, Marathi, and Gujarati have bundled landing-page translations. Full form-flow strings are translated on demand through the configured AI provider; without an API key, the landing stays localized while unsupported flow strings fall back to English.

### Blocked / not implemented
- **Official government source PDFs:** No official government PDFs are present in the workspace. Provide the exact official PDFs and versions to create verified field maps.
- **Scanned PDFs / OCR:** Scanned or image-only PDFs are detected and rejected with a localized explanation; OCR is not verified or enabled.
- **Live accessibility & usability testing:** Screen-reader (TalkBack, NVDA, JAWS, VoiceOver) and low-digital-literacy user evaluations have not been conducted.
- **Public deployment:** Pending the GitHub repository and Vercel account connection.

## Demo script (local verification)

1. Open `http://localhost:8000`.
2. Choose a language on the welcome screen (`English` / `हिंदी` / `Hinglish`) and toggle Dark / High-contrast mode in the header.
3. Choose **Pension support form (Sample)**, grant or decline voice consent, and answer questions (e.g., enter mismatched phone numbers or an out-of-range birth date to trigger verification).
4. On the review screen, inspect the conflict warning, click **Edit** to fix it, click **Read all answers aloud**, check the confirmation checkbox, and preview/download the draft PDF.
5. Optionally upload a fillable `.pdf` via **Upload a PDF form** to inspect its AcroForm fields, fill them, and preview the filled original PDF.
6. Click **Clear my information** to verify answers, object URLs, and consents are cleared.
