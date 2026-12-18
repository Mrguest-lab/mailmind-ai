import { decrypt, encrypt, encryptionReady, safeEqual, sha256 } from "./crypto.ts";
import { PostgrestDb } from "./db/postgrest.ts";
import type { Db } from "./db/types.ts";

/**
 * Two kinds of configuration:
 * - BOOTSTRAP: needed before anyone can sign in, so environment variables only.
 * - SERVICE: may be an environment variable, or be saved (encrypted) by the owner on the API Settings page.
 *   An environment variable always wins.
 */
export const BOOTSTRAP_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ENCRYPTION_KEY",
  "CRON_SECRET",
  "ALLOWED_EMAILS",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "MICROSOFT_CLIENT_ID",
  "MICROSOFT_CLIENT_SECRET",
] as const;

export const SERVICE_KEYS = [
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_BUSINESS_ACCOUNT_ID",
  "WHATSAPP_APP_SECRET",
  "TELEGRAM_BOT_TOKEN",
] as const;

export type BootstrapKey = (typeof BOOTSTRAP_KEYS)[number];
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const env = (name: string): string => (process.env[name] ?? "").trim();

export const googleReady = () => Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
export const microsoftReady = () => Boolean(env("MICROSOFT_CLIENT_ID") && env("MICROSOFT_CLIENT_SECRET"));

/** True when the core pieces are present and people can sign in with at least one provider. */
export function coreReady(): boolean {
  return Boolean(
    env("SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY") && encryptionReady() && env("ALLOWED_EMAILS") &&
      (googleReady() || microsoftReady()),
  );
}

export const demoEnabled = () => env("DEMO_MODE").toLowerCase() !== "off";

let db: PostgrestDb | null = null;
export function liveDb(): Db {
  if (!env("SUPABASE_URL") || !env("SUPABASE_SERVICE_ROLE_KEY")) throw new Error("Supabase is not configured");
  return (db ??= new PostgrestDb(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY")));
}

/** Public address of the app. Never taken from the Host header in production. */
export function appUrl(requestUrl?: string): string {
  const fixed = env("APP_URL") || (env("VERCEL_PROJECT_PRODUCTION_URL") && `https://${env("VERCEL_PROJECT_PRODUCTION_URL")}`);
  if (fixed) return fixed.replace(/\/+$/, "");
  return requestUrl ? new URL(requestUrl).origin : "http://localhost:3000";
}

export type Config = Record<ServiceKey, string>;

export async function loadConfig(database: Db): Promise<Config> {
  const rows = await database.select<{ key: string; value_enc: string }>("app_config");
  const saved = new Map(rows.map((r) => [r.key, r.value_enc]));
  const out = {} as Config;
  for (const k of SERVICE_KEYS) {
    out[k] = env(k);
    const enc = saved.get(k);
    if (!out[k] && enc) {
      try {
        out[k] = decrypt(enc, `config:${k}`);
      } catch {
        out[k] = ""; // Saved with a different ENCRYPTION_KEY: treat as missing so the page asks for it again.
      }
    }
  }
  return out;
}

export async function saveConfig(database: Db, key: ServiceKey, value: string): Promise<void> {
  if (!value) return database.remove("app_config", [["key", "eq", key]]);
  await database.upsert("app_config", { key, value_enc: encrypt(value, `config:${key}`), updated_at: new Date().toISOString() }, "key");
}

/** supabase/cron.sql makes the scheduler's secret inside the database and leaves only its SHA-256 here. */
const CRON_HASH = "CRON_SECRET_SHA256";

/** The scheduler proves itself with the secret made by cron.sql, or with CRON_SECRET when that is set. */
export async function cronAllowed(database: () => Db, authorization: string | null): Promise<boolean> {
  const given = authorization?.match(/^Bearer (\S{16,})$/)?.[1];
  if (!given) return false;
  if (env("CRON_SECRET") && safeEqual(given, env("CRON_SECRET"))) return true;
  if (!env("SUPABASE_URL") || !env("SUPABASE_SERVICE_ROLE_KEY")) return false;
  const saved = await database().one<{ value_enc: string }>("app_config", [["key", "eq", CRON_HASH]]);
  return saved !== null && safeEqual(sha256(given), saved.value_enc);
}

/** Where each key comes from, never its value. */
export async function configStatus(database: Db): Promise<Record<string, "env" | "saved" | "missing">> {
  const rows = await database.select<{ key: string }>("app_config");
  const saved = new Set(rows.map((r) => r.key));
  const out: Record<string, "env" | "saved" | "missing"> = {};
  for (const k of BOOTSTRAP_KEYS) out[k] = env(k) ? "env" : "missing";
  if (out.CRON_SECRET === "missing" && saved.has(CRON_HASH)) out.CRON_SECRET = "saved";
  for (const k of SERVICE_KEYS) out[k] = env(k) ? "env" : saved.has(k) ? "saved" : "missing";
  return out;
}
