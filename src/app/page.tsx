import type { Metadata } from "next";
import { connection } from "next/server";
import { Landing } from "@/components/landing";
import { coreReady, demoEnabled, env, googleReady, microsoftReady } from "@/lib/config.ts";
import { encryptionReady } from "@/lib/crypto.ts";

export const metadata: Metadata = { title: "Sign in" };

export default async function Home() {
  await connection(); // Reads the environment on each visit, not at build time.
  const ready = coreReady();
  // Names only, and only until setup is finished.
  const missing = ready ? [] : [
    !env("SUPABASE_URL") && "SUPABASE_URL",
    !env("SUPABASE_SERVICE_ROLE_KEY") && "SUPABASE_SERVICE_ROLE_KEY",
    !encryptionReady() && "ENCRYPTION_KEY (32 bytes)",
    !env("ALLOWED_EMAILS") && "ALLOWED_EMAILS",
    !env("CRON_SECRET") && "CRON_SECRET",
    !googleReady() && !microsoftReady() && "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET",
  ].filter((x): x is string => Boolean(x));
  return <Landing google={ready && googleReady()} microsoft={ready && microsoftReady()} demo={demoEnabled()} missing={missing} />;
}
