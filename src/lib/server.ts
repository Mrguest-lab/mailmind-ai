import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { sessionUser } from "./accounts.ts";
import type { ApiContext } from "./api.ts";
import { appUrl, coreReady, demoEnabled, liveDb } from "./config.ts";
import { decrypt, encrypt } from "./crypto.ts";
import { demoSession } from "./demo.ts";
import { errorText, ServiceError, UserError } from "./http.ts";
import type { OAuthFlow } from "./oauth.ts";

export const SESSION_COOKIE = "mm_session";
export const DEMO_COOKIE = "mm_demo";
const FLOW_COOKIE = "mm_oauth";
const NOTICE_COOKIE = "mm_notice";

const secure = (req: NextRequest) => appUrl(req.url).startsWith("https://");

export const cookieOptions = (req: NextRequest, maxAge: number) =>
  ({ httpOnly: true, secure: secure(req), sameSite: "lax", path: "/", maxAge }) as const;

/** Who is asking: a signed-in user, a demo visitor, or nobody (null). */
export async function getContext(req: NextRequest): Promise<ApiContext | null> {
  const base = { appUrl: appUrl(req.url) };
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token && coreReady()) {
    const user = await sessionUser(liveDb(), token);
    if (user) return { ...base, db: liveDb(), user, demo: false };
  }
  const demo = req.cookies.get(DEMO_COOKIE)?.value;
  if (demo && demoEnabled()) return { ...base, ...(await demoSession(demo)), demo: true };
  return null;
}

/** Another website must not be able to use the visitor's cookies to change anything. */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  try {
    return Boolean(origin) && new URL(origin!).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof ServiceError) return NextResponse.json({ error: e.message }, { status: 502 });
  if (e instanceof Error && e.name === "AiUnavailable") return NextResponse.json({ error: e.message }, { status: 502 });
  console.error("request failed:", errorText(e));
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export function setFlow(req: NextRequest, res: NextResponse, flow: OAuthFlow) {
  res.cookies.set(FLOW_COOKIE, encrypt(JSON.stringify(flow), "oauth-flow"), cookieOptions(req, 600));
}

export function readFlow(req: NextRequest): OAuthFlow | null {
  try {
    const flow = JSON.parse(decrypt(req.cookies.get(FLOW_COOKIE)?.value ?? "", "oauth-flow")) as OAuthFlow;
    return flow.expires > Date.now() ? flow : null;
  } catch {
    return null;
  }
}

/** Goes to a page with a one-time message. The message travels in a cookie, so a link cannot fake one. */
export function redirectWith(req: NextRequest, path: string, notice?: { kind: "error" | "success"; text: string }) {
  const res = NextResponse.redirect(new URL(path, appUrl(req.url)), 303);
  res.cookies.delete(FLOW_COOKIE);
  if (notice) res.cookies.set(NOTICE_COOKIE, JSON.stringify(notice), { ...cookieOptions(req, 60), httpOnly: false });
  return res;
}
