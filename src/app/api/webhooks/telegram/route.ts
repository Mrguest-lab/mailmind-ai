import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { coreReady, liveDb, loadConfig } from "@/lib/config.ts";
import { derivedSecret, safeEqual } from "@/lib/crypto.ts";
import { errorText } from "@/lib/http.ts";
import { handleTelegramUpdate } from "@/lib/notify/recipients.ts";

export async function POST(req: NextRequest) {
  if (!coreReady()) return new NextResponse("Setup is not finished", { status: 503 });
  try {
    if (!safeEqual(req.headers.get("x-telegram-bot-api-secret-token") ?? "", derivedSecret("telegram-webhook"))) return new NextResponse("Not allowed", { status: 401 });
    await handleTelegramUpdate(liveDb(), await loadConfig(liveDb()), await req.json());
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("telegram webhook failed:", errorText(e));
    return new NextResponse("Error", { status: 500 });
  }
}
