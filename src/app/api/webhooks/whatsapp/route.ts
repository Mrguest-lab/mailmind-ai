import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { coreReady, liveDb, loadConfig } from "@/lib/config.ts";
import { derivedSecret, safeEqual, validHubSignature } from "@/lib/crypto.ts";
import { errorText } from "@/lib/http.ts";
import { handleWhatsAppWebhook } from "@/lib/notify/recipients.ts";

/** Meta calls this once, when the webhook address is saved. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (!coreReady() || q.get("hub.mode") !== "subscribe" || !safeEqual(q.get("hub.verify_token") ?? "", derivedSecret("whatsapp-verify"))) {
    return new NextResponse("Not allowed", { status: 403 });
  }
  return new NextResponse((q.get("hub.challenge") ?? "").replace(/[^\w-]/g, ""), { headers: { "content-type": "text/plain" } });
}

export async function POST(req: NextRequest) {
  if (!coreReady()) return new NextResponse("Setup is not finished", { status: 503 });
  try {
    const raw = await req.text();
    const config = await loadConfig(liveDb());
    if (!validHubSignature(raw, req.headers.get("x-hub-signature-256"), config.WHATSAPP_APP_SECRET)) return new NextResponse("Not allowed", { status: 401 });
    await handleWhatsAppWebhook(liveDb(), config, JSON.parse(raw));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("whatsapp webhook failed:", errorText(e));
    return new NextResponse("Error", { status: 500 }); // Meta will deliver it again.
  }
}
