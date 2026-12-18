import type { Metadata } from "next";
import { connection } from "next/server";
import { Landing } from "@/components/landing";
import { coreReady, demoEnabled, googleReady, microsoftReady } from "@/lib/config.ts";
import { setupProblems } from "@/lib/setup.ts";

export const metadata: Metadata = { title: "Sign in" };

export default async function Home() {
  await connection(); // Reads the environment on each visit, not at build time.
  const ready = coreReady();
  return <Landing google={ready && googleReady()} microsoft={ready && microsoftReady()} demo={demoEnabled()} problems={await setupProblems()} />;
}
