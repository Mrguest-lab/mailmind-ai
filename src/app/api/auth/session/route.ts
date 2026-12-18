import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { endSession } from "@/lib/accounts.ts";
import { coreReady, demoEnabled, liveDb } from "@/lib/config.ts";
import { randomToken } from "@/lib/crypto.ts";
import { UserError } from "@/lib/http.ts";
import { cookieOptions, DEMO_COOKIE, errorResponse, sameOrigin, SESSION_COOKIE } from "@/lib/server.ts";

/** Opens the demo. */
export async function POST(req: NextRequest) {
  try {
    if (!sameOrigin(req)) throw new UserError("Request refused.", 403);
    if (!demoEnabled()) throw new UserError("The demo is switched off.", 403);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(DEMO_COOKIE, randomToken(16), cookieOptions(req, 86_400));
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

/** Signs out, or leaves the demo. */
export async function DELETE(req: NextRequest) {
  try {
    if (!sameOrigin(req)) throw new UserError("Request refused.", 403);
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    if (token && coreReady()) await endSession(liveDb(), token);
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    res.cookies.delete(DEMO_COOKIE);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
