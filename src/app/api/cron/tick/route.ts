import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { appUrl, coreReady, cronAllowed, liveDb } from "@/lib/config.ts";
import { errorResponse } from "@/lib/server.ts";
import { runTick } from "@/lib/tick.ts";

export const maxDuration = 60;

/** Called by Supabase pg_cron (POST) and Vercel Cron (GET). Both send "Authorization: Bearer <secret>". */
async function handle(req: NextRequest) {
  try {
    if (!(await cronAllowed(liveDb, req.headers.get("authorization")))) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
    if (!coreReady()) return NextResponse.json({ error: "Setup is not finished" }, { status: 503 });
    const source = req.headers.get("x-cron-source") === "supabase" ? "supabase" : "vercel";
    return NextResponse.json(await runTick(liveDb(), source, appUrl(req.url)));
  } catch (e) {
    return errorResponse(e);
  }
}

export { handle as GET, handle as POST };
