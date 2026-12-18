"use client";

import { History } from "lucide-react";
import { useState } from "react";
import { useApi, useTimezone } from "@/components/client";
import { Badge, Card, Empty, Loading, Modal, PageTitle, Problem } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { formatWhen } from "@/lib/time.ts";
import type { Notification } from "@/lib/types.ts";

const STATUS: Record<Notification["status"], [string, Tone]> = {
  sending: ["Sending", "neutral"], sent: ["Sent", "accent"], delivered: ["Delivered", "good"], read: ["Read", "good"],
  retry: ["Trying again", "warn"], failed: ["Failed", "danger"], simulated: ["Simulated (demo)", "neutral"],
};

export default function HistoryPage() {
  const { data, error, mutate } = useApi<{ notifications: Notification[] }>("notifications", 30_000);
  const tz = useTimezone();
  const [open, setOpen] = useState<Notification | null>(null);
  return (
    <>
      <PageTitle title="Notification History" hint="The last 100 messages and what happened to them." />
      <Card>
        {!data ? error ? <Problem error={error} retry={() => mutate()} /> : <Loading /> : data.notifications.length === 0 ? (
          <Empty icon={<History />} title="Nothing sent yet">Messages appear here once reminders go out.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.notifications.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => setOpen(n)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-2 py-3 text-left text-sm hover:bg-raised">
                  <span className="min-w-0 flex-1 basis-60">
                    <span className="block truncate font-medium">{n.title}</span>
                    <span className="text-muted">{n.channel === "whatsapp" ? "WhatsApp" : "Telegram"} to {n.recipient_label}</span>
                    {n.error && <span className="block text-danger">{n.error}</span>}
                  </span>
                  <Badge tone={STATUS[n.status][1]}>{STATUS[n.status][0]}</Badge>
                  <span className="text-xs text-muted">{formatWhen(n.created_at, true, tz)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={open?.title ?? ""} description="Message text">
        <p className="rounded-xl bg-raised p-4 text-sm break-words whitespace-pre-wrap">{open?.payload.text}</p>
      </Modal>
    </>
  );
}
