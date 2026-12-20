import { Timestamp } from "./firebase-config.js";

function toBase64(bytes) {
  let binary = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(b64);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    arr[i] = binary.charCodeAt(i);
  }
  return arr;
}

async function deriveAesKey(password, salt, iterations = 100000) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypt JSON string with PBKDF2 + AES-GCM.
 */
export async function encryptBackupJson(jsonString, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 100000;
  const key = await deriveAesKey(password, salt, iterations);

  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(jsonString)
  );

  return JSON.stringify({
    encrypted: true,
    alg: "PBKDF2-AES-GCM",
    iter: iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(cipherBuf),
  });
}

/**
 * Decrypt an encrypted backup envelope (.json.enc) back to the original JSON string.
 */
export async function decryptBackupJson(envelopeText, password) {
  const env = JSON.parse(envelopeText);
  if (!env || !env.encrypted || !env.salt || !env.iv || !env.ciphertext) {
    throw new Error("Invalid encrypted backup format.");
  }

  const salt = fromBase64(env.salt);
  const iv = fromBase64(env.iv);
  const ciphertext = fromBase64(env.ciphertext);
  const iterations = Number(env.iter || 100000);

  const key = await deriveAesKey(password, salt, iterations);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );
    return new TextDecoder().decode(plainBuf);
  } catch (_) {
    throw new Error("Decryption failed. Incorrect password or corrupted file.");
  }
}

/**
 * Recursively convert Firestore Timestamps into { __ts: ISOString }.
 */
export function serializeFirestoreData(val) {
  if (val === null || val === undefined) return val;
  if (typeof val.toDate === "function") {
    return { __ts: val.toDate().toISOString() };
  }
  if (val instanceof Date) {
    return { __ts: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeFirestoreData);
  }
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeFirestoreData(v);
    }
    return out;
  }
  return val;
}

/**
 * Recursively restore { __ts: ISOString } back into Firestore Timestamp instances.
 */
export function deserializeFirestoreData(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeFirestoreData);
  }
  if (typeof val === "object") {
    if (
      Object.keys(val).length === 1 &&
      typeof val.__ts === "string"
    ) {
      const d = new Date(val.__ts);
      if (!Number.isNaN(d.getTime())) {
        return Timestamp.fromDate(d);
      }
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deserializeFirestoreData(v);
    }
    return out;
  }
  return val;
}
