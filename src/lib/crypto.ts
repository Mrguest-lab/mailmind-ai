import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * ENCRYPTION_KEY when it holds 32 bytes (base64 or 64 hex characters). Otherwise a key derived from the Supabase secret key,
 * which is random, is never stored in the database, and is there already. Changing whichever is in use means connecting mailboxes again.
 */
function key(): Buffer {
  const raw = (process.env.ENCRYPTION_KEY ?? "").trim();
  const own = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (own.length === 32) return own;
  const secret = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (secret.length < 32 || secret.startsWith("sb_publishable_")) throw new Error("There is no encryption key: set SUPABASE_SERVICE_ROLE_KEY or ENCRYPTION_KEY");
  return Buffer.from(hkdfSync("sha256", secret, "", "mailmind:encryption", 32));
}

export function encryptionReady(): boolean {
  try {
    return key().length === 32;
  } catch {
    return false;
  }
}

/** AES-256-GCM. `context` is authenticated, so a value copied to another row or column will not decrypt. */
export function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url")}`;
}

export function decrypt(value: string, context: string): string {
  if (!value.startsWith("v1.")) throw new Error("Unknown encrypted value");
  const buf = Buffer.from(value.slice(3), "base64url");
  const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const sha256url = (s: string) => createHash("sha256").update(s).digest("base64url");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sixDigitCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** Stable secrets derived from the encryption key, so webhooks need no extra configuration. */
export const derivedSecret = (purpose: string) => createHmac("sha256", key()).update(`mailmind:${purpose}`).digest("hex").slice(0, 48);

export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

export function validHubSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  return safeEqual(header, `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
}
