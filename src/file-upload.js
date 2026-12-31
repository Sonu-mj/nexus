// NEXUS uploaded-file storage primitives. Originals are AES-GCM encrypted
// before Google Drive; key via HKDF-SHA256 from the existing
// NEXUS_BACKUP_KEY Worker secret (high-entropy secret, HKDF is the right
// fast KDF here; PBKDF2-100k would burn Workers Free CPU per upload).
// Fail-closed: no key => no Drive upload, never plaintext. Rs 0.
import { WEAK_PROVIDERS } from "./intelligence.js";
import { wrapAttachedFile, ATTACHED_FILE_SYSTEM_NOTE } from "./file-parser.js";

const enc = new TextEncoder(), dec = new TextDecoder();
export const FILE_ENC_FORMAT = "nexus-file-enc-v1";
export const b64 = (bytes) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000)
    s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(String(s)), c => c.charCodeAt(0));

export async function sha256HexBytes(bytes) {
  const h = await crypto.subtle.digest("SHA-256",
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
export const fileKeyOk = (secret) =>
  typeof secret === "string" && secret.trim().length >= 16;

async function deriveKey(secret, salt) {
  const base = await crypto.subtle.importKey(
    "raw", enc.encode(String(secret).trim()), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode(FILE_ENC_FORMAT) },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptFileBytes(bytes, secret, meta = {}) {
  if (!fileKeyOk(secret)) throw Object.assign(
    new Error("NEXUS_BACKUP_KEY secret >=16 chars required; file stays unsaved, plaintext never uploaded"),
    { status: 503, code: "backup_key_missing" });
  const plain = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const checksum = await sha256HexBytes(plain);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, await deriveKey(secret, salt), plain);
  const envelope = { format: FILE_ENC_FORMAT, name: meta.name || null,
    type: meta.type || null, checksum, sizeBytes: plain.length,
    cipher: "AES-GCM-256", kdf: "HKDF-SHA256",
    salt: b64(salt), iv: b64(iv), ciphertext: b64(ct),
    createdAt: new Date().toISOString() };
  return { envelope, bytes: enc.encode(JSON.stringify(envelope)), checksum };
}

export async function decryptFileBytes(input, secret) {
  if (!fileKeyOk(secret)) throw Object.assign(
    new Error("NEXUS_BACKUP_KEY secret >=16 chars required to decrypt stored file"),
    { status: 503, code: "backup_key_missing" });
  let envelope = input;
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    try { envelope = JSON.parse(dec.decode(
      input instanceof Uint8Array ? input : new Uint8Array(input))); }
    catch { throw Object.assign(new Error("stored file is not a valid encrypted envelope"),
      { status: 502, code: "file_envelope_invalid" }); }
  }
  if (!envelope || envelope.format !== FILE_ENC_FORMAT)
    throw Object.assign(new Error("stored file format not recognised"),
      { status: 502, code: "file_envelope_invalid" });
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(envelope.iv) },
      await deriveKey(secret, unb64(envelope.salt)),
      unb64(envelope.ciphertext)));
  } catch {
    throw Object.assign(new Error("stored file decrypt failed (wrong key or tampered)"),
      { status: 502, code: "file_decrypt_failed" });
  }
  if (await sha256HexBytes(plain) !== envelope.checksum)
    throw Object.assign(new Error("stored file checksum mismatch"),
      { status: 502, code: "file_checksum_mismatch" });
  return { bytes: plain, envelope };
}

// Private uploaded files: trusted authenticated free providers only.
// Crowdsourced/weak (Pollinations, AI Horde) are hard-blocked, opt-in or not.
export function fileProviderGate(provider) {
  if (WEAK_PROVIDERS.has(provider))
    return { allowed: false,
      reason: `blocked: private attached files never go to crowdsourced provider ${provider}` };
  return { allowed: true };
}
// Native PDF inline data: Gemini generateContent parts shape.
export const PDF_CAPABLE_KINDS = new Set(["gemini"]);
export function geminiPdfBody(text, pdfBase64) {
  return { contents: [{ parts: [
    { inline_data: { mime_type: "application/pdf", data: pdfBase64 } },
    { text: String(text || "Summarise this PDF and answer questions about it.") },
  ] }] };
}
export function buildAttachedContext(files = []) {
  const wrapped = files.filter(f => f && f.text)
    .map(f => wrapAttachedFile(f));
  if (!wrapped.length) return { systemNote: "", userBlock: "" };
  return { systemNote: ATTACHED_FILE_SYSTEM_NOTE,
    userBlock: wrapped.join("\n\n") };
}
