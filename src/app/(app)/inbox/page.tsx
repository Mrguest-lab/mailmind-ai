import type { Metadata } from "next";
import { EmailList } from "@/components/emails";
import { PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Inbox" };

export default function InboxPage() {
  return (
    <>
      <PageTitle title="Inbox" hint="Your Gmail and Outlook emails with AI summaries. Use the mailbox menu at the top to work with just one." />
      <EmailList base={{}} emptyText="Connect a mailbox, then press Sync now." />
    </>
  );
}
