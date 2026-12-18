import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { appUrl, coreReady, env, liveDb } from "@/lib/config.ts";
import { safeEqual } from "@/lib/crypto.ts";
import { errorResponse } from "@/lib/server.ts";
import { runTick } from "@/lib/tick.ts";

export const maxDuration = 60;

/** Called by Supabase pg_cron (POST) and Vercel Cron (GET). Both send "Authorization: Bearer CRON_SECRET". */
async function handle(req: NextRequest) {
  const secret = env("CRON_SECRET");
  if (secret.length < 16 || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  if (!coreReady()) return NextResponse.json({ error: "Setup is not finished" }, { status: 503 });
  try {
    const source = req.headers.get("x-cron-source") === "supabase" ? "supabase" : "vercel";
    return NextResponse.json(await runTick(liveDb(), source, appUrl(req.url)));
  } catch (e) {
    return errorResponse(e);
  }
}

export { handle as GET, handle as POST };
