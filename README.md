# Yaren (یارن) — v4.0 "Spatial"

## What's new in v5.0 — life & financial intelligence
- **Readable everywhere:** every message sits in dark frosted glass (`rgba(5,22,17,.82)` + 16px blur; white glass in light mode). Once a chat starts, the orb rises and dims behind it.
- **Smart Ledger (📊):** a private accounting book stored only in the encrypted on-device vault (and in the encrypted backup). Monthly income / expenses / net, upcoming bills and installments with "Paid", spending by category, manual add / edit / delete with undo.
- **Bill & receipt scanning:** 📷 Documents → "Scan a bill or receipt" (or 📷 Scan in the ledger). Gemini Vision reads type, category, amount, currency, date and due date and returns a `[[LEDGER: {...}]]` tag; the app shows "Save to your private ledger?" in the chat. Nothing is saved without a tap.
- **Budget advice with real numbers:** a compact `[PRIVATE_LEDGER]` summary (this month's totals, top categories, the next unpaid bills) goes to Gemini **only** with a scan or when one of the last two messages is about money. Settings → "Use my ledger in money questions" turns it off.
- **For everyone:** the persona adapts from survival mode to executive / high-net-worth strategist; new financial levels (comfortable, business owner, significant wealth).
- **5 pillars in the radial dock:** ⚖️ Legal & Civic, 📊 Smart Ledger, 📷 Documents & Vision, 💬 Mind & Relationships, 🎨 Create & Settings. ⚙ Settings is also in the top bar.
- **Self-aware:** `[APP_MAP]` in the prompt describes the real v5 interface, so "where is…?" questions get exact directions.
- Unchanged: `/api/gemini` locked to `gemini-3.5-flash-lite`, origin lock and rate limits, no developer/API settings for users, crisis numbers.

## What's new in v4.0
- **Spatial interface.** No chat boxes or button rows. The app is a deep cosmic-emerald void (`#030D0A` → `#081F18`) with starlight. Yaren's words float as luminous text under a **Living Core** (`js/orb.js`, an HTML5 canvas). The core breathes when idle, ripples with your voice, sends golden-emerald waves while thinking, pulses with Yaren's voice, and changes colour with your mood (deep teal for anxiety, emerald-gold for a breakthrough). The AI reports the mood with a hidden `[[MOOD: …]]` tag, and the app also guesses it on the device.
- **Radial glass dock.** All tools sit behind the ✦ button: document/photo reader, feelings canvas, life navigator, talk it through, memory and settings. The read-aloud and theme toggles and the quiet support link sit there too. The **FA | TR | EN** pill is always pinned top-right.
- **Awakening intro.** On first launch the core wakes with "I am Yaren. I belong only to your device. Speak to me — no masks, no judgment." The honest privacy card comes next.
- **2035 persona.** The prompt was rewritten: 3–4 sharp, human lines by default, no clichés ("I understand how you feel", "here are 5 tips" are forbidden), future-back perspective with no fake predictions. It keeps all the survival, legal-safety, crisis-number and intimacy rules.
- **Natural neural voice.** `/api/tts` uses Azure AI Speech: `fa-IR-DilaraNeural`/`FaridNeural`, `tr-TR-EmelNeural`/`AhmetNeural`, `en-US-JennyNeural`/`GuyNeural`. Choose the voice in Settings. Until you add the key, the app uses the phone's own voice, and only one that really speaks the language. That fixes the wrong-accent bug.
  - Vercel env vars: `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` (e.g. `westeurope`). Create a "Speech" resource in the Azure portal; the free F0 tier includes a monthly allowance of neural characters.
- **Voice mode 🎧 (hands-free).** Yaren listens, sends after 1.5 s of silence, speaks the reply, and listens again. Tapping the core stops or starts. Inside the Android APK the native recogniser (`@capacitor-community/speech-recognition`) is used, so the mic works there too.

# v3.1

## What's new in v3.1
- **Pure "Yaren" name.** The Persian header reads "یارن" over "Yaren"; the old name is gone from the interface.
- **Breathing aurora** behind the dark forest theme: two soft layers drift and breathe slowly (GPU-friendly, switched off for "reduce motion").
- **Faster mic.** Voice input sends 1.5 seconds after you stop talking, or at once when you tap 🎙️ again (`SILENCE_MS` in `js/speech.js`).
- **Country & city suggestions** while typing, in onboarding and the profile (Turkey, Iran, Afghanistan, Europe and more; `js/places.js`).
- **Voice picker** in Settings: automatic / female / male or any installed voice, plus pitch and reading speed, with a test button.
- **Preview servers work.** `/api/gemini` also accepts this project's own Vercel preview addresses (`kind-friend-…-kindfriend1.vercel.app`), but not other `*.vercel.app` sites.
- **Android APK.** `.github/workflows/build-apk.yml` builds an APK with Capacitor (`capacitor.config.json`) on every push. Pushes to `main` publish it under **Releases → Yaren Android (latest)**. The app opens the live site, so it is always up to date. Note: Android's in-app browser has no speech recognition, so the 🎙️ button is hidden inside the APK (read-aloud still works). Use the Home Screen web app for voice input.
- **iOS Home Screen.** Apple touch icon, dark status bar and launch screens for current iPhones and iPads (`icons/splash/`).

# v3.0 "Master Update"

Yaren (formerly Hamdast) is a warm life companion. It's an installable PWA built from plain HTML, CSS and ES-module JavaScript, with no build step. The interface comes in Persian (right-to-left), Turkish and English.

## What's new in v3.0
- **New name: Yaren.** Storage keys are unchanged, so existing users keep their data.
- **Ownership welcome + honest privacy.** The first card says "Hi, I belong only to you…". The second card states plainly that the profile, drawings and chat history stay encrypted on the device, while messages are sent to Google AI to generate replies. The old "100% private / no server" wording is gone everywhere.
- **Soothing dark forest green theme by default** (`#071A15` background, `#0F2922` cards, `#34D399` / `#6EE7B7` mint, warm gold/pink accents). The soft pastel light theme is one tap away: 🌙/☀️ in the header, and it is remembered.
- **FA | TR | EN switcher** in the header and on every onboarding card.
- **Yaren solves tasks itself.** The AI Guide / Prompt Maker, the "ask Claude/Gemini" consultation and all links to other AI tools are removed. The 4th lifeline is now the Feelings Canvas 🎨.
- **Legal safety.** The prompt makes Yaren check the user's country before legal or administrative advice, cite official sources, and say so when live search wasn't used. The app also shows a small "written without live search" note under such replies.
- **Hard-coded crisis numbers.** When a message mentions suicide, self-harm, abuse or violence, the app itself shows a tap-to-call card before the AI answers (`js/safety.js`, numbers in `CRISIS_LINES` in `js/config.js`). Turkey: 112, 155, 156, ALO 183, YİMER 157. Iran: 115, 110, 123, 1480, 4030. Elsewhere: 112.
- **API lock-down.** `/api/claude` is deleted. `/api/gemini` refuses requests without an allowed `Origin` (`https://kind-friend-six.vercel.app`, the deployment's own preview URL, plus `ALLOWED_ORIGINS`), limits each IP to 20 messages per 10 minutes and 150 per day, and forwards only the fields the app sends.
- **Quiet support link** in the 🫶 menu, never in chat, and hidden while the user seems distressed (recent crisis words, or "survival mode" finances). It stays hidden until you set `SUPPORT_URL` in `js/config.js` (for example your Ko-fi page).

---

# Earlier notes (v2.x, when the app was called Hamdast)

Hamdast is a warm, private life companion. It's an installable PWA built from plain HTML, CSS and ES-module JavaScript, with no build step. The interface comes in Persian (فارسی, right-to-left), English and Turkish (Türkçe).

## What's new in v2.0
- **Soulful look.** A pastel pink (#F9A8D4 / #FCE7F3) and sky blue (#7DD3FC / #E0F2FE) palette, with a "dawn sky" light theme and a deep-midnight dark theme (#0F172A) that has a soft pink/blue glow. A living, pulsing heart sits in the header.
- **Avatars.** The user can upload a profile photo. It's stored encrypted on the device and is never sent to the AI. They also pick a face for Hamdast from 8 options. Both avatars appear beside the chat messages.
- **Welcome story.** Three cards explain what Hamdast does, that memories stay on the phone, and that it adapts to real life. Then comes a 5-step onboarding: language → city → money → **vibe & closeness** (casual best friend / gentle advisor / short & practical) → what's on your mind.
- **Texting-style tone.** Replies are 3–5 short lines by default. Hamdast mirrors the user's mood in their own language ("واااای چه عالی!", "Kanka süpersin!") and switches to a soothing voice when they're stressed or sad. The read-aloud voice follows the chosen vibe. A big 🎙️ button and a 🔈/🔊 auto-read toggle in the header keep voice easy to reach.
- **Feelings canvas 🎨** (بوم احساسات). Draw or handwrite with a finger, mouse or stylus (pen pressure is supported). It has pastel brushes, an eraser, brush size, undo and clear. The user can save the image or send it to Hamdast, which reads the drawing and any handwriting and responds gently.
- **Encrypted backup** (🫶 menu → Backup):
  - The file is encrypted with a password the user chooses (AES-GCM, PBKDF2 with 600,000 rounds). API keys are never included.
  - **Send backup to my email.** On phones, this opens the share sheet with the file attached, so the user just picks their mail app. On computers, it downloads the file and opens a pre-filled `mailto:` email with a readable summary of the notes.
  - **Restore from a backup file** brings everything back on a new phone. A wrong password is refused.
- **Relationship & sexual wellness support** in the system prompt. Hamdast is a shame-free, accurate confidant that stays non-explicit. Answers are age-appropriate if the user seems under 18. It puts safety first when there are signs of abuse or a medical emergency.
- **Zero-friction mode.** Users chat through a central proxy, so they need no API key. The provider and key settings are hidden under **Settings → Advanced / Developer**.

Still included from v1.x: the document reader 📷, the money & life navigator 🧭, talk it through 💬, the AI Guide & Prompt Maker 🤖, multi-AI consultation ("ask Claude/Gemini…"), live Google Search with Gemini, the optional PIN lock, and the encrypted on-device memory.

## ⚠️ One step before launch: add your keys on Vercel

The central proxy now runs **inside the Vercel deployment** as two functions, `api/gemini.js` and `api/claude.js`, so the app calls `/api/...` on its own domain. Nothing runs on workers.dev any more, which some ISPs (for example in Turkey) block. `js/config.js` has `PROXY_API_URL = '/api'`.

1. Keep `api/` and `package.json` at the repo root, next to `index.html`. Vercel turns every file in `api/` into a function; `package.json` needs `"type": "module"`.
2. Vercel → your project → **Settings → Environment Variables**:
   - `GEMINI_API_KEY` (**required**: the main chat brain, Gemini 3.5 Flash-Lite with Google Search)
   - ~~`ANTHROPIC_API_KEY`~~ is no longer used (v3.0). Delete it from Vercel.
   - `ALLOWED_ORIGINS` (optional: extra comma-separated origins, such as a custom domain; the app's own domain is always allowed)
3. **Deployments → ⋯ → Redeploy**, because env vars apply only to new deployments.

The old Cloudflare Worker and Node proxy are still in `server/` if you ever want them (set `PROXY_API_URL` to their full URL).

**Cost and safety.** Every user now spends *your* API credits.
- The proxy allows 40 messages per 10 minutes per IP, caps reply length and only allows known models.
- Requests from other websites are refused (403).
- Set a monthly spend limit in the Anthropic and Google consoles.
- For a big launch, add Cloudflare Rate Limiting or Turnstile.

Proxy contract: `POST {base}/claude` takes an Anthropic Messages body and returns SSE. `POST {base}/gemini?model=ID` takes a Gemini generateContent body and returns SSE.

## Test on your phone (about 2 minutes)
The camera, microphone, offline mode and install all need **HTTPS**.
1. Unzip `hamdast-v2.0.zip`.
2. Drag the `hamdast` folder onto **https://app.netlify.com/drop** (or Cloudflare Pages / Vercel).
3. Open the `https://…` link on your phone.
4. Install it. On Android Chrome, open the menu and choose **Install app**. On iPhone Safari, tap Share ⬆️, then **Add to Home Screen**.

On a computer, run `npx http-server -p 8080 -c-1` inside `hamdast` and open http://localhost:8080.

## Files
| File | Role |
|---|---|
| `js/config.js` | `PROXY_API_URL`, the system prompt (the original, word for word, plus the v2 tone and wellness sections), `APP_PROTOCOL`, `EXPERT_PROMPT`, avatars, vibes |
| `js/ai.js` | Main brain (`auto` = central proxy), Claude and Gemini (own key or the proxy), demo, multi-AI `consult()`, Google Search grounding, reply parsing |
| `js/memory.js` | Life Profile (including vibe, photo, email), history, context injection, encrypted backup export and import |
| `js/vault.js` | AES-GCM encrypted IndexedDB storage, plus the optional PIN layer |
| `js/onboarding.js` | The 3-card welcome story and the 5-step onboarding |
| `js/canvas.js` | The feelings canvas |
| `js/lock.js` | The 4-digit PIN lock screen |
| `js/speech.js` | Voice input, and read-aloud styled by vibe |
| `js/i18n.js` | All interface text in Persian, English and Turkish |
| `js/app.js` | Chat UI, avatars, the 4 lifelines, AI guide, drawers, backup |
| `service-worker.js`, `manifest.json`, `icons/` | Installable offline PWA |
| `api/gemini.js`, `api/claude.js`, `package.json` | Central proxy as Vercel functions (keys in Vercel env vars) |
| `server/worker.js`, `server/proxy.mjs` | Old proxy (Cloudflare Worker or Node), optional |

## Known limits
- **PIN.** A 4-digit PIN deters someone who picks up the phone. It is not strong against a determined attacker who has copied the device's data.
- **Persian voices.** Read-aloud in Persian depends on the voices the device has. iOS often has no Persian text-to-speech voice.
- **Backup email on desktop.** `mailto:` can't attach files, so on computers the backup file downloads and the user attaches it by hand. Phones attach it automatically through the share sheet.
