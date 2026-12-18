import { coreReady, env, googleReady, liveDb, microsoftReady } from "./config.ts";
import { encryptionReady } from "./crypto.ts";
import { DbError } from "./db/postgrest.ts";

let databaseWorks = false;

/** What still stops people from signing in: missing names and values that cannot work. Never includes a value. */
export async function setupProblems(): Promise<string[]> {
  if (coreReady() && databaseWorks) return [];
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const out = [
    !url && "SUPABASE_URL",
    !key && "SUPABASE_SERVICE_ROLE_KEY",
    !encryptionReady() && (env("ENCRYPTION_KEY") ? "ENCRYPTION_KEY: not a 32-byte key, please make a new one" : "ENCRYPTION_KEY"),
    !env("ALLOWED_EMAILS") && "ALLOWED_EMAILS",
    !env("CRON_SECRET") && "CRON_SECRET",
    !googleReady() && !microsoftReady() && "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET",
    url && key && (await databaseProblem(key)),
  ].filter((x): x is string => Boolean(x));
  // The scheduler's secret can follow later; nothing else may be missing once people can sign in.
  return coreReady() ? out.filter((x) => x !== "CRON_SECRET") : out;
}

async function databaseProblem(key: string): Promise<string | null> {
  if (key.startsWith("sb_publishable_")) return "SUPABASE_SERVICE_ROLE_KEY: this is the publishable key, use the secret one";
  try {
    await liveDb().select("users", { limit: 1 });
    databaseWorks = true;
    return null;
  } catch (e) {
    const status = e instanceof DbError ? e.status : 0;
    if (status === 401 || status === 403) return "SUPABASE_SERVICE_ROLE_KEY: Supabase does not accept this key";
    if (status === 404) return "Database tables are missing: run supabase/schema.sql in Supabase";
    return "Database could not be reached: check SUPABASE_URL, and that the Supabase project is not paused";
  }
}
