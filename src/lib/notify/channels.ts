import { env } from "../config.ts";
import type { Config } from "../config.ts";
import { derivedSecret } from "../crypto.ts";
import { requestJson, ServiceError, UserError } from "../http.ts";
import { HOUR } from "../time.ts";
import type { MessagePayload, Recipient } from "../types.ts";
import { DIGEST_BODY, REMINDER_BODY } from "./format.ts";

const graph = () => `https://graph.facebook.com/${env("WHATSAPP_API_VERSION") || "v24.0"}`;

export const TEMPLATES = { reminder: "mailmind_reminder", digest: "mailmind_digest" } as const;
const TEMPLATE_LANGUAGE = "en";

const waHeaders = (c: Config) => ({ authorization: `Bearer ${c.WHATSAPP_ACCESS_TOKEN}`, "content-type": "application/json" });

export const whatsappReady = (c: Config) => Boolean(c.WHATSAPP_ACCESS_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID);

/** WhatsApp allows free-form text only within 24 hours of the person's last message to us. */
export const windowOpen = (r: Pick<Recipient, "last_inbound_at">, now = new Date()) =>
  Boolean(r.last_inbound_at) && +now - Date.parse(r.last_inbound_at!) < 23.5 * HOUR;

async function sendWhatsApp(c: Config, r: Recipient, m: MessagePayload): Promise<string> {
  if (!whatsappReady(c)) throw new ServiceError("WhatsApp", 400, "not_configured", "WhatsApp is not set up in API Settings");
  const body = windowOpen(r)
    ? { type: "text", text: { body: m.text.slice(0, 4000), preview_url: false } }
    : {
        type: "template",
        template: {
          name: TEMPLATES[m.template],
          language: { code: TEMPLATE_LANGUAGE },
          components: [{ type: "body", parameters: m.params.map((text) => ({ type: "text", text })) }],
        },
      };
  const res = await requestJson<{ messages?: { id: string }[] }>("WhatsApp", `${graph()}/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: waHeaders(c),
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: r.address!.replace("+", ""), ...body }),
  });
  return res.messages?.[0]?.id ?? "";
}

/** Telegram puts the token in the URL, so errors are built by requestJson, which never includes URLs. */
async function telegram<T>(c: Config, method: string, body: object = {}): Promise<T> {
  if (!c.TELEGRAM_BOT_TOKEN) throw new ServiceError("Telegram", 400, "not_configured", "Telegram is not set up in API Settings");
  const r = await requestJson<{ result: T }>("Telegram", `https://api.telegram.org/bot${c.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return r.result;
}

/** Sends and returns the provider's message id. Throws ServiceError on refusal. */
export async function deliver(c: Config, r: Recipient, m: MessagePayload): Promise<string> {
  if (!r.address) throw new ServiceError("Notification", 400, "no_address", "recipient is not linked yet");
  if (r.channel === "whatsapp") return sendWhatsApp(c, r, m);
  const sent = await telegram<{ message_id: number }>(c, "sendMessage", {
    chat_id: r.address, text: m.text.replace(/\*/g, "").slice(0, 4000), link_preview_options: { is_disabled: true },
  });
  return `tg:${r.address}:${sent.message_id}`;
}

export const telegramReply = (c: Config, chatId: string, text: string) => telegram(c, "sendMessage", { chat_id: chatId, text });

export async function whatsappReply(c: Config, to: string, text: string): Promise<void> {
  await requestJson("WhatsApp", `${graph()}/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST", headers: waHeaders(c), body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
  });
}

export async function whatsappNumber(c: Config): Promise<{ display: string; name: string }> {
  if (!whatsappReady(c)) throw new UserError("WhatsApp is not set up yet. Add the keys in API Settings first.", 409);
  const r = await requestJson<{ display_phone_number: string; verified_name?: string }>(
    "WhatsApp", `${graph()}/${c.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name`, { headers: waHeaders(c) });
  return { display: r.display_phone_number, name: r.verified_name ?? "" };
}

export async function telegramBot(c: Config): Promise<string> {
  if (!c.TELEGRAM_BOT_TOKEN) throw new UserError("Telegram is not set up yet. Add the bot token in API Settings first.", 409);
  return (await telegram<{ username: string }>(c, "getMe")).username;
}

export const registerTelegramWebhook = (c: Config, appUrl: string) =>
  telegram(c, "setWebhook", { url: `${appUrl}/api/webhooks/telegram`, secret_token: derivedSecret("telegram-webhook"), allowed_updates: ["message"] });

const EXAMPLES = {
  reminder: ["IMPORTANT EMAIL REMINDER", "Client Name", "Pending Project Approval", "Client requires approval of the final design.", "Today, 5:00 PM", "High", "Review and approve the design.", "https://mail.google.com/mail/"],
  digest: ["MORNING EMAIL SUMMARY", "12 new emails, 3 high priority, 2 waiting for your reply, 5 pending tasks", "Client Name: Pending Project Approval", "https://example.com/dashboard"],
};

function waba(c: Config): string {
  if (!c.WHATSAPP_ACCESS_TOKEN || !c.WHATSAPP_BUSINESS_ACCOUNT_ID) throw new UserError("Add the WhatsApp access token and Business Account ID first.", 409);
  return `${graph()}/${c.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates`;
}

export async function templateStatus(c: Config): Promise<Record<string, string>> {
  const r = await requestJson<{ data: { name: string; status: string; language: string }[] }>(
    "WhatsApp", `${waba(c)}?fields=name,status,language&limit=200`, { headers: waHeaders(c) });
  return Object.fromEntries(Object.values(TEMPLATES).map((name) =>
    [name, r.data.find((t) => t.name === name && t.language === TEMPLATE_LANGUAGE)?.status ?? "NOT_CREATED"]));
}

/** Submits whichever of the two templates does not exist yet. Meta then reviews them. */
export async function createTemplates(c: Config): Promise<Record<string, string>> {
  const now = await templateStatus(c);
  for (const kind of ["reminder", "digest"] as const) {
    if (now[TEMPLATES[kind]] !== "NOT_CREATED") continue;
    await requestJson("WhatsApp", waba(c), {
      method: "POST",
      headers: waHeaders(c),
      body: JSON.stringify({
        name: TEMPLATES[kind],
        language: TEMPLATE_LANGUAGE,
        category: "UTILITY",
        components: [{ type: "BODY", text: kind === "reminder" ? REMINDER_BODY : DIGEST_BODY, example: { body_text: [EXAMPLES[kind]] } }],
      }),
    });
  }
  return templateStatus(c);
}
