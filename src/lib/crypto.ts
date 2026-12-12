// Application-level encryption for sensitive personal data (a rider's NIN).
// The key lives only in the DATA_ENCRYPTION_KEY env var, never in the database,
// so a copy of the database alone cannot be read.
//
// Make a key with:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
import crypto from "node:crypto";

function key(): Buffer {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("DATA_ENCRYPTION_KEY is not set");
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return buf;
}

/** True when sensitive data can be stored safely. Callers refuse to collect it otherwise. */
export function encryptionConfigured(): boolean {
  try {
    key();
    return true;
  } catch {
    return false;
  }
}

/** AES-256-GCM. The result is "v1.<iv>.<tag>.<ciphertext>", all base64. */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decrypt(token: string): string {
  const [version, iv, tag, data] = token.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognised encrypted value");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

/** A keyed fingerprint, so the same NIN can be spotted twice without storing it readably. */
export function blindIndex(value: string): string {
  return crypto.createHmac("sha256", key()).update(`blind-index:${value}`).digest("hex");
}
