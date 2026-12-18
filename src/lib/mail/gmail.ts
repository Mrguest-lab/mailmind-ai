import { pool, requestJson, ServiceError } from "../http.ts";
import type { MailClient, MailMessage, SentMessage } from "./client.ts";
import { decodeEntities, htmlToText, parseAddress, tidy } from "./text.ts";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

interface Part {
  mimeType?: string;
  filename?: string;
  body?: { data?: string };
  headers?: { name: string; value: string }[];
  parts?: Part[];
}
interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate: string;
  payload?: Part;
}

function findBody(part: Part | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && !part.filename && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
  for (const p of part.parts ?? []) {
    const found = findBody(p, mime);
    if (found) return found;
  }
  return null;
}

export function gmailBody(payload: Part | undefined): string {
  const plain = findBody(payload, "text/plain");
  if (plain?.trim()) return tidy(plain);
  const html = findBody(payload, "text/html");
  return html ? htmlToText(html) : "";
}

export function gmailClient(token: string, accountEmail: string): MailClient {
  const get = <T>(path: string) => requestJson<T>("Gmail", `${API}${path}`, { headers: { authorization: `Bearer ${token}` } });

  async function listIds(q: string, max: number): Promise<string[]> {
    const ids: string[] = [];
    let page = "";
    while (ids.length < max) {
      const p = new URLSearchParams({ q, maxResults: String(Math.min(500, max - ids.length)) });
      if (page) p.set("pageToken", page);
      const r = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${p}`);
      ids.push(...(r.messages ?? []).map((m) => m.id));
      if (!r.nextPageToken) break;
      page = r.nextPageToken;
    }
    return ids;
  }

  /** A message deleted between listing and reading is simply left out. */
  async function read(id: string, query: string): Promise<GmailMessage | null> {
    try {
      return await get<GmailMessage>(`/messages/${encodeURIComponent(id)}?${query}`);
    } catch (e) {
      if (e instanceof ServiceError && e.status === 404) return null;
      throw e;
    }
  }

  return {
    async listNew(since, max, known) {
      const ids = await listIds(`in:inbox after:${Math.floor(since.getTime() / 1000)}`, max);
      const fresh = ids.filter((id) => !known.has(id));
      const rows = await pool(fresh, 8, (id) =>
        read(id, "format=metadata&metadataHeaders=From&metadataHeaders=Subject"));
      return rows.filter((m): m is GmailMessage => m !== null).map((m): MailMessage => {
        const header = (n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? "";
        const from = parseAddress(header("from"));
        const labels = m.labelIds ?? [];
        return {
          id: m.id,
          threadId: m.threadId,
          fromName: from.name,
          fromEmail: from.email,
          subject: header("subject"),
          snippet: tidy(decodeEntities(m.snippet ?? "")),
          receivedAt: new Date(Number(m.internalDate)),
          isUnread: labels.includes("UNREAD"),
          promotional: labels.includes("CATEGORY_PROMOTIONS"),
          webLink: `https://mail.google.com/mail/?authuser=${encodeURIComponent(accountEmail)}#all/${m.threadId}`,
        };
      });
    },

    async unreadIds(since) {
      return new Set(await listIds(`in:inbox is:unread after:${Math.floor(since.getTime() / 1000)}`, 2000));
    },

    async listSent(since) {
      const ids = await listIds(`in:sent after:${Math.floor(since.getTime() / 1000)}`, 100);
      const rows = await pool(ids, 8, (id) => read(id, "format=minimal"));
      return rows.filter((m): m is GmailMessage => m !== null)
        .map((m): SentMessage => ({ threadId: m.threadId, sentAt: new Date(Number(m.internalDate)) }));
    },

    async body(id) {
      const m = await get<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`);
      return gmailBody(m.payload) || tidy(decodeEntities(m.snippet ?? ""));
    },
  };
}
