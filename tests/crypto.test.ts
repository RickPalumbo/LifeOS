import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const ORIGINAL_ENV = {
  OAUTH_COOKIE_SECRET: process.env.OAUTH_COOKIE_SECRET,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  HEALTH_SYNC_API_KEY: process.env.HEALTH_SYNC_API_KEY,
};

function restoreEnv(): void {
  if (ORIGINAL_ENV.OAUTH_COOKIE_SECRET === undefined) {
    delete process.env.OAUTH_COOKIE_SECRET;
  } else {
    process.env.OAUTH_COOKIE_SECRET = ORIGINAL_ENV.OAUTH_COOKIE_SECRET;
  }

  if (ORIGINAL_ENV.GOOGLE_CLIENT_SECRET === undefined) {
    delete process.env.GOOGLE_CLIENT_SECRET;
  } else {
    process.env.GOOGLE_CLIENT_SECRET = ORIGINAL_ENV.GOOGLE_CLIENT_SECRET;
  }

  if (ORIGINAL_ENV.HEALTH_SYNC_API_KEY === undefined) {
    delete process.env.HEALTH_SYNC_API_KEY;
  } else {
    process.env.HEALTH_SYNC_API_KEY = ORIGINAL_ENV.HEALTH_SYNC_API_KEY;
  }
}

describe("crypto AES-256-GCM helpers", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("encrypts and decrypts with a 64-hex-char OAUTH_COOKIE_SECRET", () => {
    process.env.OAUTH_COOKIE_SECRET = "a".repeat(64);
    const plaintext = "ya29.test-access-token-value";
    const encrypted = encryptSecret(plaintext);

    const parts = encrypted.split(":");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toHaveLength(24);
    expect(parts[1]).toHaveLength(32);

    expect(decryptSecret(encrypted)).toBe(plaintext);
  });

  it("hashes non-hex OAUTH_COOKIE_SECRET and supports empty string", () => {
    process.env.OAUTH_COOKIE_SECRET = "human-readable-passphrase";
    const encrypted = encryptSecret("");
    expect(decryptSecret(encrypted)).toBe("");
  });

  it("falls back to GOOGLE_CLIENT_SECRET then HEALTH_SYNC_API_KEY", () => {
    delete process.env.OAUTH_COOKIE_SECRET;
    process.env.GOOGLE_CLIENT_SECRET = "google-secret-123";
    const enc1 = encryptSecret("refresh-token-1");
    expect(decryptSecret(enc1)).toBe("refresh-token-1");

    delete process.env.GOOGLE_CLIENT_SECRET;
    process.env.HEALTH_SYNC_API_KEY = "health-key-456";
    const enc2 = encryptSecret("refresh-token-2");
    expect(decryptSecret(enc2)).toBe("refresh-token-2");
  });

  it("throws when no secret env vars exist or payload is tampered", () => {
    delete process.env.OAUTH_COOKIE_SECRET;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.HEALTH_SYNC_API_KEY;

    expect(() => encryptSecret("secret")).toThrow(/Missing encryption secret/);
    expect(() => decryptSecret("00:00:00")).toThrow(/Missing encryption secret/);

    process.env.OAUTH_COOKIE_SECRET = "b".repeat(64);
    const encrypted = encryptSecret("integrity-check");
    const tampered = `${encrypted.slice(0, -2)}ff`;
    expect(() => decryptSecret(tampered)).toThrow();
  });
});
