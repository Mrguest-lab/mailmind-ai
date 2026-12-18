/** What the app needs from a mailbox. Read-only by design: nothing here can send, change or delete mail. */
export interface MailMessage {
  id: string;
  threadId: string;
  fromName: string | null;
  fromEmail: string;
  subject: string;
  snippet: string;
  receivedAt: Date;
  isUnread: boolean;
  promotional: boolean;
  webLink: string;
}

export interface SentMessage {
  threadId: string;
  sentAt: Date;
}

export interface MailClient {
  listNew(since: Date, max: number, known: Set<string>): Promise<MailMessage[]>;
  unreadIds(since: Date): Promise<Set<string>>;
  listSent(since: Date): Promise<SentMessage[]>;
  body(id: string): Promise<string>;
}
