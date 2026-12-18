"use client";

import { Link2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { ago, send, useAction, useApi } from "@/components/client";
import type { Account, AccountsData } from "@/components/client";
import { ProviderLogo, providerName } from "@/components/logos";
import { Frequency } from "@/components/schedule-settings";
import { Badge, Button, Card, CardTitle, Empty, Loading, Modal, PageTitle, Problem, Toggle } from "@/components/ui";

const connect = (provider: string, hint?: string) => `/api/auth/${provider}/start?mode=connect${hint ? `&hint=${encodeURIComponent(hint)}` : ""}`;

export default function AccountsPage() {
  const { data, error, mutate } = useApi<AccountsData>("accounts", 30_000);
  const [leaving, setLeaving] = useState<Account | null>(null);
  const { busy, run } = useAction();
  const remove = (purge: boolean) => run(purge ? "purge" : "leave", async () => {
    await send("DELETE", `accounts/${leaving!.id}${purge ? "?purge=1" : ""}`);
    await mutate();
    setLeaving(null);
  }, purge ? "Disconnected, and its data deleted." : "Disconnected.");

  return (
    <>
      <PageTitle title="Connected Accounts" hint="Choose which Gmail and Outlook mailboxes MailMind works with. Access is read-only." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        {(["gmail", "outlook"] as const).map((p) => (
          <a key={p} href={connect(p)} className="glass flex items-center gap-4 rounded-2xl p-5 font-medium transition hover:-translate-y-0.5 hover:border-accent">
            <span className="grid size-11 place-items-center rounded-xl bg-raised"><ProviderLogo provider={p} /></span>Connect {providerName(p)}
          </a>
        ))}
      </div>
      <Card>
        <CardTitle title="Your mailboxes" hint={<Frequency />} />
        {!data ? (error ? <Problem error={error} retry={() => mutate()} /> : <Loading rows={2} />) : data.accounts.length === 0 ? (
          <Empty icon={<Link2 />} title="No mailbox connected">Choose Gmail or Outlook above.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.accounts.map((a) => (
              <li key={a.id} className="py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <ProviderLogo provider={a.provider} />
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate font-medium">{a.email}</p>
                    <p className="text-xs text-muted">{providerName(a.provider)} · synced {ago(a.last_synced_at)}</p>
                  </div>
                  {a.status === "active" ? <Badge tone="good">Connected</Badge> : a.status === "disconnected" ? <Badge>Disconnected</Badge> : <Badge tone="danger">Needs reconnecting</Badge>}
                  {a.status !== "active" && <Button asChild size="sm"><a href={connect(a.provider, a.email)}>Reconnect</a></Button>}
                  <Button size="sm" variant="danger" onClick={() => setLeaving(a)}>{a.status === "disconnected" ? "Delete data" : "Disconnect"}</Button>
                </div>
                {a.last_sync_error && <p className="mt-2 flex gap-2 text-sm text-danger"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{a.last_sync_error}</p>}
                {a.status === "active" && (
                  <Toggle label="Use this mailbox" hint="Off: new emails are not read and cause no reminders" checked={a.sync_enabled} onChange={(v) => run(a.id, async () => {
                    await send("PATCH", `accounts/${a.id}`, { sync_enabled: v });
                    await mutate();
                  })} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal open={Boolean(leaving)} onClose={() => setLeaving(null)} title={`Disconnect ${leaving?.email ?? ""}`}
        description="You can keep what MailMind already found, or delete it too. Your real mailbox is not touched either way.">
        <div className="flex flex-wrap gap-2">
          {leaving?.status !== "disconnected" && <Button busy={busy === "leave"} onClick={() => remove(false)}>Disconnect, keep data</Button>}
          <Button variant="danger" busy={busy === "purge"} onClick={() => remove(true)}>{leaving?.status === "disconnected" ? "Delete its data" : "Disconnect and delete data"}</Button>
        </div>
        {leaving?.provider === "outlook" && <p className="mt-4 text-xs text-muted">Microsoft also lists the permission at account.live.com/consent/Manage, where you can remove it.</p>}
      </Modal>
    </>
  );
}
