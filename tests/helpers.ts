import { connectMailbox, signIn } from "../src/lib/accounts.ts";
import { MemoryDb } from "../src/lib/db/memory.ts";
import type { Db } from "../src/lib/db/types.ts";
import type { MailAccount, Recipient, User } from "../src/lib/types.ts";

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.ALLOWED_EMAILS = "owner@shop.example, @team.example";
process.env.GOOGLE_CLIENT_ID = "google-client";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.MICROSOFT_CLIENT_ID = "ms-client";
process.env.MICROSOFT_CLIENT_SECRET = "ms-secret";
for (const k of ["GEMINI_API_KEY", "GROQ_API_KEY", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "TELEGRAM_BOT_TOKEN", "APP_URL"]) delete process.env[k];

export interface Call {
  method: string;
  url: string;
  headers: Headers;
  body: string;
}
export type Route = (call: Call) => unknown | Response | undefined;

/** Replaces the network. A request no route answers fails the test instead of leaving the computer. */
export function mockFetch(...routes: Route[]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", url: String(input), headers: new Headers(init.headers), body: String(init.body ?? "") };
    calls.push(call);
    for (const r of routes) {
      const out = r(call);
      if (out instanceof Response) return out;
      if (out !== undefined) return Response.json(out);
    }
    throw new Error(`Unexpected request: ${call.method} ${call.url}`);
  }) as typeof fetch;
  return calls;
}

export async function newUser(db: Db, email = "owner@shop.example"): Promise<User> {
  return signIn(db, { provider: "gmail", subject: `sub-${email}`, email, name: "Owner", emailTrusted: true, tenantId: null });
}

export async function newMailbox(db: Db, user: User, provider: "gmail" | "outlook" = "gmail"): Promise<MailAccount> {
  return (await connectMailbox(db, user.id, {
    provider, subject: `box-${provider}`, email: `me@${provider}.example`, name: null, emailTrusted: true, tenantId: null,
  }, { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: new Date(Date.now() + 3600_000), scope: "" }))!;
}

export async function newRecipient(db: Db, user: User, extra: Record<string, unknown> = {}): Promise<Recipient> {
  return db.insert<Recipient>("recipients", {
    user_id: user.id, channel: "whatsapp", label: "Phone", address: "+919876543210", status: "verified", is_default: true,
    last_inbound_at: new Date().toISOString(), ...extra,
  });
}

export const newDb = () => new MemoryDb();

export const gmailMessage = (id: string, from: string, subject: string, text: string, date: Date, labels = ["INBOX", "UNREAD"]) => ({
  id, threadId: `t-${id}`, labelIds: labels, snippet: text.slice(0, 80), internalDate: String(+date),
  payload: {
    mimeType: "text/plain", headers: [{ name: "From", value: from }, { name: "Subject", value: subject }],
    body: { data: Buffer.from(text).toString("base64url") },
  },
});

/** A pretend Gmail holding these messages. */
export function gmailRoute(inbox: ReturnType<typeof gmailMessage>[], sent: { id: string; threadId: string; internalDate: string }[] = []): Route {
  return (c) => {
    const u = new URL(c.url);
    if (u.hostname !== "gmail.googleapis.com") return undefined;
    const id = u.pathname.match(/\/messages\/(.+)$/)?.[1];
    if (id) return [...inbox, ...sent].find((m) => m.id === id) ?? Response.json({ error: { code: 404, message: "gone" } }, { status: 404 });
    const q = u.searchParams.get("q")!;
    const after = Number(q.match(/after:(\d+)/)?.[1] ?? 0) * 1000;
    const list = q.includes("in:sent") ? sent : inbox.filter((m) => !q.includes("is:unread") || m.labelIds.includes("UNREAD"));
    return { messages: list.filter((m) => Number(m.internalDate) >= after).map((m) => ({ id: m.id })) };
  };
}

export const geminiRoute = (answer: (prompt: string) => unknown): Route => (c) =>
  c.url.startsWith("https://generativelanguage.googleapis.com/")
    ? { candidates: [{ content: { parts: [{ text: JSON.stringify(answer(JSON.parse(c.body).contents[0].parts[0].text)) }] } }] }
    : undefined;

export const whatsappRoute = (): Route => {
  let n = 0;
  return (c) => (c.url.startsWith("https://graph.facebook.com/") && c.method === "POST" ? { messages: [{ id: `wamid.${++n}` }] } : undefined);
};
