/**
 * Vault — encrypted, local-only storage (IndexedDB + Web Crypto AES-GCM).
 *
 * - A random 256-bit AES-GCM key is generated on first run and stored in
 *   IndexedDB as a NON-EXTRACTABLE CryptoKey: JavaScript can use it to
 *   encrypt/decrypt but can never read the raw key bytes.
 * - Every record (profile, history, settings) is stored as {iv, data}
 *   ciphertext. Nothing ever leaves the device except the context the user
 *   sends to their chosen AI service.
 *
 * Honest threat model: this protects data at rest against casual inspection,
 * backups and other sites. It does not protect against someone who has the
 * unlocked phone and opens the app itself.
 */

const DB_NAME = 'hamdast-vault';
const DB_VERSION = 1;
const STORE = 'records';
const KEY_ID = '__key__';

let dbPromise = null;
let keyPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const store = db.transaction(STORE, mode).objectStore(STORE);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

const rawGet = (k) => tx('readonly', (s) => s.get(k));
const rawPut = (k, v) => tx('readwrite', (s) => s.put(v, k));
const rawDel = (k) => tx('readwrite', (s) => s.delete(k));

async function getKey() {
  if (keyPromise) return keyPromise;
  keyPromise = (async () => {
    let key = await rawGet(KEY_ID);
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await rawPut(KEY_ID, key);
    }
    return key;
  })();
  return keyPromise;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/* ---------- optional PIN layer ----------
 * When a PIN is set, every record is encrypted twice: first with the device
 * key, then with a key derived from the PIN (PBKDF2-SHA256, 600k rounds).
 * The PIN key lives only in memory while the app is unlocked, so a copy of
 * the database alone is useless without both the browser's device key and
 * the PIN.
 */
const PIN_META = '__pinmeta__';
const PBKDF2_ROUNDS = 600000;
let pinKey = null;

async function derivePinKey(pin, salt, rounds = PBKDF2_ROUNDS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function sealBytes(bytes) {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  if (!pinKey) return { iv, data };
  const iv2 = crypto.getRandomValues(new Uint8Array(12));
  const outer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv2 }, pinKey, data);
  return { iv, iv2, data: outer, pin: true };
}

async function openBytes(rec) {
  let data = rec.data;
  if (rec.pin) {
    if (!pinKey) throw new Error('locked');
    data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv2 }, pinKey, data);
  }
  const key = await getKey();
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, key, data);
}

/** Encrypt and store any JSON-serialisable value. */
export async function save(name, value) {
  await rawPut(name, await sealBytes(enc.encode(JSON.stringify(value))));
}

/** Load and decrypt a value; returns `fallback` if missing or unreadable. */
export async function load(name, fallback = null) {
  try {
    const rec = await rawGet(name);
    if (!rec) return fallback;
    return JSON.parse(dec.decode(await openBytes(rec)));
  } catch (err) {
    console.warn('[vault] could not read', name, err);
    return fallback;
  }
}

export async function hasPin() {
  return !!(await rawGet(PIN_META));
}

/** Try a PIN. On success the PIN key is held in memory and true is returned. */
export async function unlock(pin) {
  const meta = await rawGet(PIN_META);
  if (!meta) return true;
  const key = await derivePinKey(pin, meta.salt, meta.rounds);
  try {
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: meta.iv }, key, meta.check);
    pinKey = key;
    return true;
  } catch {
    return false;
  }
}

/**
 * Turn the PIN on, change it, or (pin = null) turn it off.
 * `names` are the record names to re-encrypt. The caller must already be unlocked.
 */
export async function setPin(pin, names) {
  const plain = {};
  for (const n of names) {
    const rec = await rawGet(n);
    if (rec) plain[n] = await openBytes(rec);
  }
  if (pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    pinKey = await derivePinKey(pin, salt);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const check = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, pinKey, enc.encode('hamdast'));
    await rawPut(PIN_META, { salt, rounds: PBKDF2_ROUNDS, iv, check });
  } else {
    pinKey = null;
    await rawDel(PIN_META);
  }
  for (const [n, bytes] of Object.entries(plain)) await rawPut(n, await sealBytes(bytes));
}

export const remove = (name) => rawDel(name);

/** Delete the whole database, including the encryption key. */
export async function wipe() {
  const db = await openDb();
  db.close();
  dbPromise = null;
  keyPromise = null;
  pinKey = null;
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  try { localStorage.clear(); } catch { /* ignore */ }
}
