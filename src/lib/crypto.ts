import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

/**
 * Derives a 32-byte AES-256 key from OAUTH_COOKIE_SECRET (raw 64-char hex or SHA-256)
 * with fallback to SHA-256 of GOOGLE_CLIENT_SECRET or HEALTH_SYNC_API_KEY.
 */
function deriveEncryptionKey(): Buffer {
  const cookieSecret = process.env.OAUTH_COOKIE_SECRET?.trim();
  if (cookieSecret) {
    if (HEX_KEY_REGEX.test(cookieSecret)) {
      return Buffer.from(cookieSecret, "hex");
    }
    return createHash("sha256").update(cookieSecret, "utf8").digest();
  }

  const fallbackSecret =
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    process.env.HEALTH_SYNC_API_KEY?.trim();

  if (!fallbackSecret) {
    throw new Error(
      "Missing encryption secret: configure OAUTH_COOKIE_SECRET, GOOGLE_CLIENT_SECRET, or HEALTH_SYNC_API_KEY."
    );
  }

  return createHash("sha256").update(fallbackSecret, "utf8").digest();
}

/**
 * Encrypts UTF-8 plaintext using AES-256-GCM.
 * Returns `ivHex:authTagHex:cipherHex`.
 */
export function encryptSecret(plaintext: string): string {
  const key = deriveEncryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an `ivHex:authTagHex:cipherHex` payload produced by `encryptSecret`.
 */
export function decryptSecret(payload: string): string {
  const key = deriveEncryptionKey();
  const parts = payload.split(":");

  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format.");
  }

  const ivHex = parts[0];
  const authTagHex = parts[1];
  const cipherHex = parts[2];

  if (!ivHex || !authTagHex || cipherHex === undefined) {
    throw new Error("Invalid encrypted secret payload.");
  }

  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(cipherHex, "hex");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error("Invalid encrypted secret metadata lengths.");
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}
