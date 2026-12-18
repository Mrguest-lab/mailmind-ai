import { requestJson, ServiceError } from "../http.ts";
import type { MailClient, MailMessage, SentMessage } from "./client.ts";
import { tidy } from "./text.ts";

const API = "https://graph.microsoft.com/v1.0/me";

interface GraphMessage {
  id: string;
  conversationId: string;
  subject: string | null;
  bodyPreview?: string;
  receivedDateTime: string;
  sentDateTime?: string;
  isRead: boolean;
  webLink: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  body?: { content?: string };
}

export function outlookClient(token: string): MailClient {
  // Immutable ids stay the same when a message moves between folders, so it is never stored twice.
  const headers = { authorization: `Bearer ${token}`, prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' };

  async function list(path: string, params: Record<string, string>, max: number): Promise<GraphMessage[]> {
    const out: GraphMessage[] = [];
    let url: string | undefined = `${API}${path}?${new URLSearchParams(params)}`;
    while (url && out.length < max) {
      const page: { value: GraphMessage[]; "@odata.nextLink"?: string } = await requestJson("Outlook", url, { headers });
      out.push(...page.value);
      url = page["@odata.nextLink"];
      if (url && !url.startsWith("https://graph.microsoft.com/")) throw new ServiceError("Outlook", 502, "bad_link", "unexpected page link");
    }
    return out.slice(0, max);
  }

  return {
    async listNew(since, max, known) {
      const rows = await list("/mailFolders/inbox/messages", {
        $filter: `receivedDateTime ge ${since.toISOString()}`,
        $orderby: "receivedDateTime desc",
        $select: "id,conversationId,subject,from,receivedDateTime,bodyPreview,isRead,webLink",
        $top: "100",
      }, max);
      return rows.filter((m) => !known.has(m.id)).map((m): MailMessage => ({
        id: m.id,
        threadId: m.conversationId,
        fromName: m.from?.emailAddress?.name || null,
        fromEmail: (m.from?.emailAddress?.address ?? "unknown").toLowerCase(),
        subject: m.subject ?? "",
        snippet: tidy((m.bodyPreview ?? "").replace(/\s+/g, " ")),
        receivedAt: new Date(m.receivedDateTime),
        isUnread: !m.isRead,
        promotional: false, // Outlook has no reliable equivalent of Gmail's Promotions label; the AI decides.
        webLink: m.webLink,
      }));
    },

    async unreadIds(since) {
      const rows = await list("/mailFolders/inbox/messages", {
        $filter: `receivedDateTime ge ${since.toISOString()} and isRead eq false`, $select: "id", $top: "500",
      }, 2000);
      return new Set(rows.map((m) => m.id));
    },

    async listSent(since) {
      const rows = await list("/mailFolders/sentitems/messages", {
        $filter: `sentDateTime ge ${since.toISOString()}`, $select: "conversationId,sentDateTime", $top: "100",
      }, 100);
      return rows.map((m): SentMessage => ({ threadId: m.conversationId, sentAt: new Date(m.sentDateTime!) }));
    },

    async body(id) {
      const m = await requestJson<GraphMessage>("Outlook", `${API}/messages/${encodeURIComponent(id)}?$select=body,bodyPreview`, { headers });
      return tidy(m.body?.content ?? m.bodyPreview ?? "");
    },
  };
}
