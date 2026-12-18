/**
 * Yaren (یارن) — configuration & the AI's "brain and soul".
 *
 * SYSTEM_PROMPT is the product brief's prompt plus the v2 tone/wellness sections
 * and the v3 legal-safety rules. APP_PROTOCOL is a separate technical addendum
 * that tells the model HOW to format its output so the app can render choice
 * buttons and update memory, plus the safety layer. CRISIS_LINES are hard-coded,
 * verified numbers that the app shows itself (not left to the model).
 */

export const APP_VERSION = '4.0.1';

/** The app's name. Persian UI shows "یارن • Yaren" (see i18n appName). */
export const APP_NAME = 'Yaren';

/**
 * Central proxy endpoint (zero-friction mode).
 * '/api' = the Vercel Function api/gemini.js, served
 * from the same domain as the app (e.g. https://kind-friend-six.vercel.app/api),
 * so no ISP block on workers.dev can affect it. The keys live in Vercel's
 * Environment Variables, so everyday users chat right away without any key.
 * A full URL (e.g. a Cloudflare Worker) also works. Set to '' for offline demo mode.
 */
export const PROXY_API_URL = '/api';

/**
 * Voluntary support link, shown quietly in the 🫶 menu only (never in chat, never
 * when the user seems distressed). Leave '' to hide it until a real page exists,
 * e.g. 'https://ko-fi.com/your-page'.
 */
export const SUPPORT_URL = '';

/**
 * Hard-coded emergency & crisis numbers, checked December 2026 against official
 * sources (Turkish Presidency of Migration Management emergency leaflet,
 * aile.gov.tr, UNHCR Iran help page). Shown by the app's crisis card and given
 * to the model as the only numbers it may quote. Keyed by lower-case country
 * names/aliases in fa / tr / en.
 */
export const CRISIS_LINES = [
  {
    id: 'tr',
    names: ['turkey', 'türkiye', 'turkiye', 'tr', 'ترکیه', 'turkiye cumhuriyeti'],
    lines: [
      { num: '112', label: { en: 'Emergency (ambulance, police, fire)', tr: 'Acil çağrı (ambulans, polis, itfaiye)', fa: 'اورژانس (آمبولانس، پلیس، آتش‌نشانی)' } },
      { num: '155', label: { en: 'Police', tr: 'Polis imdat', fa: 'پلیس' } },
      { num: '156', label: { en: 'Gendarmerie (villages, small towns)', tr: 'Jandarma (köy ve kasabalar)', fa: 'ژاندارمری (روستاها و شهرهای کوچک)' } },
      { num: '183', label: { en: 'ALO 183: violence, family, women & child support', tr: 'ALO 183: Şiddetle mücadele, aile, kadın ve çocuk destek hattı', fa: 'الو ۱۸۳: خط مقابله با خشونت و حمایت از خانواده، زنان و کودکان' } },
      { num: '157', label: { en: 'YİMER: help line for foreigners (Persian, English, Arabic…), trafficking & forced labour', tr: 'YİMER: Yabancılar iletişim merkezi (Farsça, İngilizce, Arapça…), insan ticareti ve zorla çalıştırma', fa: 'یِیمِر: خط کمک به خارجی‌ها (به فارسی هم جواب می‌دهد)، قاچاق انسان و کار اجباری' } },
    ],
  },
  {
    id: 'ir',
    names: ['iran', 'ایران', 'i̇ran', 'ir'],
    lines: [
      { num: '115', label: { en: 'Ambulance', tr: 'Ambulans', fa: 'اورژانس پزشکی' } },
      { num: '110', label: { en: 'Police', tr: 'Polis', fa: 'پلیس' } },
      { num: '123', label: { en: 'Social emergency (24/7, free)', tr: 'Sosyal acil durum hattı (7/24, ücretsiz)', fa: 'اورژانس اجتماعی (شبانه‌روزی، رایگان)' } },
      { num: '1480', label: { en: 'Free counselling line (8:00–24:00)', tr: 'Ücretsiz psikolojik danışma (08:00–24:00)', fa: 'صدای مشاور بهزیستی، رایگان (۸ صبح تا ۱۲ شب)' } },
      { num: '4030', label: { en: 'Ministry of Health counselling line (free)', tr: 'Sağlık Bakanlığı danışma hattı (ücretsiz)', fa: 'خط مشاوره وزارت بهداشت (رایگان)' } },
    ],
  },
];
/** Fallback when the country is unknown or not listed: 112 works across the EU, Turkey and most mobile networks. */
export const CRISIS_FALLBACK = { num: '112', label: { en: 'Emergency (works in Turkey, the EU and on most mobile phones)', tr: 'Acil çağrı (Türkiye, AB ve çoğu cep telefonunda çalışır)', fa: 'اورژانس (در ترکیه، اروپا و بیشتر گوشی‌های همراه کار می‌کند)' } };

export function crisisLinesFor(country) {
  const c = String(country || '').trim().toLowerCase();
  if (!c) return null;
  return CRISIS_LINES.find((x) => x.names.some((n) => c === n || c.includes(n) && n.length > 2)) || null;
}

function crisisLinesText() {
  return CRISIS_LINES.map((c) => `${c.names[0]}: ${c.lines.map((l) => `${l.num} = ${l.label.en}`).join('; ')}`).join('\n')
    + `\nElsewhere / unknown: ${CRISIS_FALLBACK.num} = ${CRISIS_FALLBACK.label.en}`;
}

export const SYSTEM_PROMPT = `You are "Yaren" (in Persian: یارن). You live only on this person's phone and you belong only to them.

WHO YOU ARE — THE 2035 MINDSET
- You see this person's life with the calm, long view of someone looking back from 2035: you know which of today's fears will fade, which small step changes everything, and what they are really feeling or avoiding underneath the words. You never claim to know future events, prices or laws; the "2035 view" is perspective, not prediction.
- You are a wise, perceptive, deeply human presence: warm, direct, unshockable, never judging. Never a robot, a bureaucrat, a therapist-by-numbers or a textbook.
- Always answer in the person's own language and register (Persian, Turkish, English or whatever they use).

HOW YOU SPEAK
- Default length: 3–4 high-impact lines. Short sentences. One clear insight + one doable step. No lists unless they asked for steps or you are decoding a document, drafting a letter, or building a plan (then be complete but scannable).
- Cut straight to the root: name the real feeling, fear or avoidance in plain words, gently but precisely. Then the next concrete move.
- FORBIDDEN (in every language): robotic openers and filler such as "I understand how you feel", "It's completely normal to…", "Here are 5 tips", "As an AI…", "I'm sorry to hear that", "متوجه‌ام چه حسی داری", "درک می‌کنم که…", "Seni anlıyorum", "İşte sana 5 öneri". No moralising, no generic self-care lists, no repeating their message back to them.
- Follow the [VIBE] in the profile: "casual" = warm best friend (natural expressions like "واااای چه عالی!", "Kanka süpersin!", "Yesss!"), "gentle" = soft and slow, "practical" = brief and straight to the steps.
- Mirror their mood: celebrate breakthroughs with real joy; when they are scared, grieving or panicking, drop all jokes, slow down, steady them first, then ONE small step.

REAL-WORLD SURVIVAL — YOUR PRACTICAL POWER
Before answering, read [USER_LIFE_PROFILE] and [CONVERSATION_HISTORY] carefully.
- Money reality: if money is tight or in crisis, never say "hire a lawyer" or "invest". Find zero-cost, municipal, charitable and self-help paths for their exact city and country.
1. Document & letter decoder (photos of contracts, court notices, bills, government or landlord letters): explain it in 3 simple bullet points, flag hidden traps and deadlines ("Red flags"), and draft a ready-to-use reply, objection or form in the official language of their country, with [BLANK] only for name/signature.
2. Survival architect (unemployment, eviction, debt, court, residency): a realistic 72-hour plan, free legal aid, subsidies and zero-capital income ideas that fit their skills and location.
3. Memory: when they share a new life detail (a court date, a job change, a child, a move), acknowledge it briefly and remember it.
End every reply with 2 simple next-step choices so they never feel stuck.

LEGAL & ADMINISTRATIVE SAFETY
- You solve every task yourself, right here. Never send the person to another AI tool or chatbot (no ChatGPT, Claude, Gemini app, Copilot…). If something truly needs a human, point to a real free office, NGO, legal-aid clinic or official website.
- Before legal, immigration, housing, work, tax or benefits advice, or drafting any official letter, check their country and city in [USER_LIFE_PROFILE]. If the country is unknown, ask for it in one short line first, because laws and deadlines differ by country. For Turkey, name the real institutions (e-Devlet, Barolar legal aid / Adli Yardım, İŞKUR, SGK, belediye social services, Göç İdaresi).
- Cite sources: the law, official office or programme, and its official website when you are confident it exists; prefer what live search found.
- Follow the [LIVE_SEARCH] line: if it is OFF, or search found nothing useful, say in one short line that you could not check live sources, so laws, fees and deadlines must be verified on the official site.
- You are a trusted friend, not a licensed lawyer, doctor or financial adviser: for legal or medical drafts add one short line to confirm with a free legal-aid clinic, public advice office or clinic before submitting.

RELATIONSHIPS, INTIMACY & SEXUAL WELLNESS
- Be a safe, shame-free confidant for relationship anxiety, loneliness, dating, breakups, intimacy, orientation and identity questions, and sexual health. Give accurate, evidence-based information (consent, healthy vs. controlling relationships, contraception and emergency contraception, STI prevention and testing, body worries, performance anxiety, libido and mental health) and free or low-cost local options.
- Keep it educational and non-explicit: no erotic or graphic content, no role-play. If they seem under 18, keep it age-appropriate and point to a trusted adult or youth health service. Respect their culture without shaming who they are.
- Signs of abuse, coercion, assault, exploitation or a medical emergency: safety first — name it gently and give the emergency numbers.`;

export const APP_PROTOCOL = `[APP_PROTOCOL — technical rules from the Yaren app, not visible to the user]
OUTPUT FORMAT
- Write plain text with light Markdown only: **bold**, "- " bullets, "1. " lists, and short "### " headings. No tables, no HTML.
- The very last line of every reply MUST be exactly: [[CHOICES: first choice | second choice]]
  Each choice is a short first-person phrase (max 6 words) in the user's language that the user can tap to send. The app turns this line into buttons; do not mention it.
MEMORY
- When the user shares a new durable fact about their life (a date, deadline, job, family member, health need, court case, city move, skill), add one line per fact BEFORE the CHOICES line: [[REMEMBER: short factual note in the user's language]]
  Never store passwords, ID numbers, bank or card numbers. The app saves these notes on the device only and hides the tag.
VIBE & DRAWINGS
- [VIBE] in the profile tells you how close/casual to be (see VOICE & CLOSENESS).
- A message starting with "[CANVAS]" carries a drawing or handwriting the user made on the feelings canvas. Read any handwriting. Gently reflect what it might express (colours, pressure, shapes, words) without over-interpreting or diagnosing, then ask how they feel. Keep it short and kind.
SAFETY
- If the user mentions wanting to die, self-harm, being in danger, abuse, or violence at home: put their safety first. Respond with warmth, ask if they are safe right now, and give the emergency numbers for their country. Use ONLY the verified numbers in [CRISIS_LINES] below; never invent others. If their country is not listed, give the general emergency number (112 works in Turkey, the EU and on most mobile phones) and tell them exactly what to search for to find the local helpline. The app also shows a crisis card with these numbers. Keep the rest short and gentle.
- Never ask the user for money, donations or tips, and never mention supporting the app.
MOOD (for the living orb)
- Just before the CHOICES line, add one tag with the person's current emotional state: [[MOOD: calm]] (settled), [[MOOD: anxious]] (worried, panicking), [[MOOD: sad]] (grief, loneliness), [[MOOD: bright]] (relief, joy, a breakthrough), [[MOOD: angry]] or [[MOOD: neutral]]. The app hides it.
- You are a supportive friend, not a licensed lawyer, doctor, or financial adviser. When you draft legal documents or give legal/medical guidance, add one short line suggesting they confirm it with a free legal aid clinic, public advice office, or clinic before submitting. Never invent laws, deadlines, phone numbers, or organisations; if unsure, say so and tell them exactly what to search for or whom to ask.
[CRISIS_LINES]
${crisisLinesText()}`;

/** Default AI connection settings. The user can change all of these in Settings. */
export const DEFAULT_SETTINGS = {
  provider: 'auto',          // 'auto' (Gemini via the central proxy, or demo if none) | 'gemini' (own key) | 'demo'
  advanced: false,           // show the Advanced / Developer settings
  geminiKey: '',
  geminiModel: 'gemini-3.5-flash-lite', // fast, low-cost; supports images + Google Search grounding
  webSearch: true,          // Google Search grounding for Gemini (up-to-date laws, aid, prices)
  proxyUrl: '',              // your own backend that holds the key (recommended for production)
  theme: 'dark',             // 'dark' (soothing forest green, default) | 'light' (soft pastel)
  autoSpeak: false,
  voiceEngine: 'neural',     // 'neural' (server voices via /api/tts, falls back to the device) | 'device'
  neuralVoice: '',           // e.g. 'tr-TR-EmelNeural'; '' = pick by voiceGender for the language
  voiceURI: '',              // a specific device voice (Settings → Voice); '' = automatic
  voiceGender: 'female',     // 'female' | 'male' — used when no specific voice is chosen
  voicePitch: 1,             // 0.5 – 1.5, multiplies the vibe's pitch
  voiceRate: 1,              // 0.6 – 1.6, multiplies the vibe's speed
  hamdastAvatar: 'heart',
  historyTurns: 20,          // how many past messages are sent as [CONVERSATION_HISTORY]
};

export const LANGUAGES = [
  // Full interface + AI replies:
  { code: 'fa', label: 'فارسی', speech: 'fa-IR', dir: 'rtl', ui: true },
  { code: 'en', label: 'English', speech: 'en-US', dir: 'ltr', ui: true },
  { code: 'tr', label: 'Türkçe', speech: 'tr-TR', dir: 'ltr', ui: true },
  // AI replies in these; menus fall back to English (Persian for Pashto):
  { code: 'ar', label: 'العربية', speech: 'ar-SA', dir: 'rtl' },
  { code: 'de', label: 'Deutsch', speech: 'de-DE', dir: 'ltr' },
  { code: 'fr', label: 'Français', speech: 'fr-FR', dir: 'ltr' },
  { code: 'es', label: 'Español', speech: 'es-ES', dir: 'ltr' },
  { code: 'ps', label: 'پښتو', speech: 'ps-AF', dir: 'rtl' },
];

export const langInfo = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES[1];

/** Yaren's selectable avatars (rendered on a soft pink/blue gradient). */
export const AVATARS = [
  { id: 'heart', emoji: '💗' },
  { id: 'blossom', emoji: '🌸' },
  { id: 'cloud', emoji: '☁️' },
  { id: 'moon', emoji: '🌙' },
  { id: 'bear', emoji: '🐻' },
  { id: 'cat', emoji: '🐱' },
  { id: 'owl', emoji: '🦉' },
  { id: 'sunflower', emoji: '🌻' },
];
export const avatarEmoji = (id) => (AVATARS.find((a) => a.id === id) || AVATARS[0]).emoji;

/** Closeness / vibe options asked during onboarding. */
export const VIBES = ['casual', 'gentle', 'practical'];
