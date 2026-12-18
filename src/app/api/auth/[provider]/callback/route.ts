import type { NextRequest } from "next/server";
import { connectMailbox, createSession, SESSION_DAYS, signIn } from "@/lib/accounts.ts";
import { appUrl, liveDb } from "@/lib/config.ts";
import { safeEqual } from "@/lib/crypto.ts";
import { errorText, ServiceError, UserError } from "@/lib/http.ts";
import { finishFlow } from "@/lib/oauth.ts";
import { cookieOptions, DEMO_COOKIE, getContext, readFlow, redirectWith, SESSION_COOKIE } from "@/lib/server.ts";

export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const q = req.nextUrl.searchParams;
  const flow = readFlow(req);
  const home = flow?.mode === "connect" ? "/accounts" : "/";
  try {
    if (!flow || flow.provider !== provider || !safeEqual(flow.state, q.get("state") ?? "")) {
      throw new UserError("Sign-in expired or was started in another window. Please try again.");
    }
    if (q.get("error")) throw new UserError(q.get("error") === "access_denied" ? "You cancelled the sign-in." : "The provider refused the sign-in.");
    const { profile, tokens, mailGranted } = await finishFlow(flow, q.get("code") ?? "", `${appUrl(req.url)}/api/auth/${provider}/callback`);
    const db = liveDb();

    let userId: string;
    let session: string | null = null;
    if (flow.mode === "connect") {
      const context = await getContext(req);
      if (!context || context.demo) throw new UserError("Please sign in first.", 401);
      userId = context.user.id;
    } else {
      userId = (await signIn(db, profile)).id;
      session = await createSession(db, userId);
    }

    const saved = mailGranted ? await connectMailbox(db, userId, profile, tokens) : null;
    const res = !mailGranted
      ? redirectWith(req, "/accounts", { kind: "error", text: "Permission to read email was not given, so this mailbox is not connected. Connect it again and tick the box." })
      : saved
        ? redirectWith(req, flow.mode === "connect" ? "/accounts" : "/dashboard", { kind: "success", text: `${saved.email} is connected.` })
        // The provider sent no long-term permission: ask once more, this time with the consent screen.
        : redirectWith(req, `/api/auth/${flow.provider}/start?mode=connect&hint=${encodeURIComponent(profile.email)}`);
    if (session) {
      res.cookies.set(SESSION_COOKIE, session, cookieOptions(req, SESSION_DAYS * 86_400));
      res.cookies.delete(DEMO_COOKIE);
    }
    return res;
  } catch (e) {
    if (!(e instanceof UserError)) console.error("sign-in failed:", errorText(e));
    const text = e instanceof UserError || e instanceof ServiceError ? e.message : "Sign-in failed. Please check the setup and try again.";
    return redirectWith(req, home, { kind: "error", text });
  }
}
