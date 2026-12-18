import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { appUrl, coreReady } from "@/lib/config.ts";
import { errorText, UserError } from "@/lib/http.ts";
import { startFlow } from "@/lib/oauth.ts";
import { getContext, redirectWith, setFlow } from "@/lib/server.ts";

/** Leaves for Google or Microsoft. `mode=connect` adds a mailbox to the signed-in user. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const q = req.nextUrl.searchParams;
  const mode = q.get("mode") === "connect" ? "connect" : "login";
  try {
    const { provider } = await params;
    if (provider !== "gmail" && provider !== "outlook") throw new UserError("Unknown provider.", 404);
    const home = appUrl(req.url);
    if (new URL(home).host !== req.headers.get("host") && !q.has("home")) {
      // Opened through another of the app's addresses: the sign-in cookie must be set on the one the provider returns to.
      const there = new URL(req.nextUrl.pathname + req.nextUrl.search, home);
      there.searchParams.set("home", "1");
      return NextResponse.redirect(there, 303);
    }
    if (!coreReady()) throw new UserError("Sign-in is not set up yet. See the setup list on this page.", 503);
    if (mode === "connect") {
      const context = await getContext(req);
      if (!context || context.demo) throw new UserError("Please sign in first.", 401);
    }
    const { flow, url } = startFlow(provider, mode, `${home}/api/auth/${provider}/callback`, {
      consent: mode === "connect", hint: q.get("hint")?.slice(0, 200) || undefined,
    });
    const res = NextResponse.redirect(url, 303);
    setFlow(req, res, flow);
    return res;
  } catch (e) {
    return redirectWith(req, "/", { kind: "error", text: errorText(e) });
  }
}
