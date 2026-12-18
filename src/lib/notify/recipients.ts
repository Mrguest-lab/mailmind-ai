import type { Config } from "../config.ts";
import { safeEqual, sha256, sixDigitCode, randomToken } from "../crypto.ts";
import type { Db, Filter } from "../db/types.ts";
import { errorText, UserError } from "../http.ts";
import { MINUTE } from "../time.ts";
import type { Channel, Notification, Recipient } from "../types.ts";
import { telegramBot, telegramReply, whatsappNumber, whatsappReply } from "./channels.ts";

const CODE_MINUTES = 30;

/** E.164: a plus, the country code, then the number. Spaces, dashes and brackets are forgiven. */
export function normalPhone(input: string): string {
  const s = input.replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (!/^\+[1-9]\d{7,14}$/.test(s)) throw new UserError("Enter the number with its country code, for example +91 98765 43210.");
  return s;
}

/** Shown in lists and history instead of the full number. */
export function maskAddress(channel: Channel, address: string | null): string {
  if (!address) return "not linked yet";
  return channel === "telegram" ? `chat …${address.slice(-4)}` : `${address.slice(0, 3)} ••••• ${address.slice(-4)}`;
}

export interface Verification {
  code: string;
  link: string;
  expiresAt: string;
}

/**
 * Ownership and consent are proved by the recipient writing to us from that very number (or Telegram chat),
 * so nobody can sign up someone else. It also opens WhatsApp's 24-hour window.
 */
export async function startVerification(db: Db, c: Config, r: Recipient): Promise<Verification> {
  const telegram = r.channel === "telegram";
  // The Telegram code is the only proof we get there, so it is long; on WhatsApp the sender's number must match too.
  const code = telegram ? randomToken(16) : sixDigitCode();
  const link = telegram
    ? `https://t.me/${await telegramBot(c)}?start=${code}`
    : `https://wa.me/${(await whatsappNumber(c)).display.replace(/\D/g, "")}?text=${encodeURIComponent(`MAILMIND ${code}`)}`;
  const expiresAt = new Date(Date.now() + CODE_MINUTES * MINUTE).toISOString();
  await db.update("recipients", [["id", "eq", r.id]], { verify_code_hash: sha256(code), verify_expires_at: expiresAt });
  return { code, link, expiresAt };
}

async function verify(db: Db, r: Recipient, address: string, name: string | null): Promise<void> {
  const now = new Date().toISOString();
  const others = await db.count("recipients", [["user_id", "eq", r.user_id], ["status", "eq", "verified"], ["is_default", "eq", true], ["id", "neq", r.id]]);
  await db.update("recipients", [["id", "eq", r.id]], {
    address, status: "verified", consent_at: now, last_inbound_at: now, verify_code_hash: null, verify_expires_at: null,
    is_default: others === 0, ...(r.label ? {} : { label: name ?? "Recipient" }),
  });
}

/** One incoming message from a person. Returns the reply to send, if any. */
export async function handleInbound(db: Db, channel: Channel, from: string, text: string, name: string | null): Promise<string | null> {
  const now = new Date().toISOString();
  const word = text.trim();
  const here: Filter[] = [["channel", "eq", channel], ["address", "eq", from]];
  await db.update("recipients", here, { last_inbound_at: now });

  if (/^\/?(stop|unsubscribe|band karo)$/i.test(word)) {
    const hit = await db.update("recipients", [...here, ["status", "eq", "verified"]], { status: "opted_out", is_default: false });
    return hit.length ? "You will not receive any more MailMind reminders here. To start again, verify from the app." : null;
  }

  const code = channel === "telegram" ? word.match(/^\/start ([\w-]{16,})$/)?.[1] : word.match(/^mailmind\s+(\d{6})$/i)?.[1];
  if (!code) return null;
  const scope: Filter[] = channel === "telegram" ? [["channel", "eq", channel], ["verify_code_hash", "eq", sha256(code)]] : [...here, ["verify_code_hash", "not_null"]];
  const waiting = await db.select<Recipient>("recipients", { where: [...scope, ["verify_expires_at", "gt", now]] });
  const match = waiting.find((r) => safeEqual(r.verify_code_hash!, sha256(code)));
  if (!match) return "That code is not valid or has expired. Please create a new one in MailMind.";

  if (channel === "telegram") {
    // The same chat linked earlier by the same user would break the unique rule: the new link replaces it.
    await db.remove("recipients", [["user_id", "eq", match.user_id], ...here, ["id", "neq", match.id]]);
  }
  await verify(db, match, from, name);
  return "✅ Verified. MailMind reminders will arrive here. Reply STOP at any time to opt out.";
}

interface WhatsAppValue {
  contacts?: { profile?: { name?: string } }[];
  messages?: { from: string; type: string; text?: { body: string } }[];
  statuses?: { id: string; status: string; errors?: { title?: string; message?: string }[] }[];
}

export async function handleWhatsAppWebhook(db: Db, c: Config, body: { entry?: { changes?: { field?: string; value?: WhatsAppValue }[] }[] }): Promise<void> {
  for (const change of (body.entry ?? []).flatMap((e) => e.changes ?? [])) {
    if (change.field !== "messages") continue;
    for (const m of change.value?.messages ?? []) {
      const reply = await handleInbound(db, "whatsapp", `+${m.from}`, m.text?.body ?? "", change.value?.contacts?.[0]?.profile?.name ?? null);
      if (reply) await whatsappReply(c, m.from, reply).catch((e) => console.error("whatsapp reply failed:", errorText(e)));
    }
    for (const s of change.value?.statuses ?? []) await applyStatus(db, s);
  }
}

const ORDER = ["sending", "sent", "delivered", "read"];

async function applyStatus(db: Db, s: NonNullable<WhatsAppValue["statuses"]>[number]) {
  const n = await db.one<Notification>("notifications", [["provider_message_id", "eq", s.id]]);
  if (!n) return;
  if (s.status === "failed") {
    const why = s.errors?.[0];
    await db.update("notifications", [["id", "eq", n.id]], { status: "failed", error: (why?.message ?? why?.title ?? "Delivery failed").slice(0, 300) });
  } else if (ORDER.indexOf(s.status) > ORDER.indexOf(n.status)) { // Updates can arrive out of order.
    await db.update("notifications", [["id", "eq", n.id]], { status: s.status });
  }
}

export async function handleTelegramUpdate(db: Db, c: Config, u: { message?: { text?: string; chat?: { id: number; type: string; first_name?: string } } }): Promise<void> {
  const chat = u.message?.chat;
  if (!chat || chat.type !== "private") return;
  const reply = await handleInbound(db, "telegram", String(chat.id), u.message?.text ?? "", chat.first_name ?? null);
  if (reply) await telegramReply(c, String(chat.id), reply).catch((e) => console.error("telegram reply failed:", errorText(e)));
}
