"use client";

import { Copy, ExternalLink, MessageCircle, Plus, Send, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { send, useAction, useApi } from "@/components/client";
import type { PublicRecipient } from "@/components/reminder-form";
import { useSaveSettings } from "@/components/schedule-settings";
import { Badge, Button, Card, CardTitle, Empty, Field, Input, Loading, Modal, PageTitle, Problem, Select, Toggle } from "@/components/ui";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/types.ts";

interface Pending {
  recipient: PublicRecipient;
  verification: { code: string; link: string };
}

function AddRecipient({ onAdded }: { onAdded: (p: Pending) => void }) {
  const [channel, setChannel] = useState("whatsapp");
  const [label, setLabel] = useState("");
  const [address, setAddress] = useState("+91 ");
  const { busy, run } = useAction();
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      run("add", async () => onAdded(await send<Pending>("POST", "recipients", { channel, label, ...(channel === "whatsapp" ? { address } : {}) })));
    }}>
      <Field label="Send by">
        <Select value={channel} onChange={(e) => setChannel(e.target.value)}><option value="whatsapp">WhatsApp</option><option value="telegram">Telegram</option></Select>
      </Field>
      <Field label="Name"><Input required maxLength={60} placeholder="My phone" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      {channel === "whatsapp" && (
        <Field label="WhatsApp number" hint="With the country code, for example +91 98765 43210">
          <Input required type="tel" value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
      )}
      <Button type="submit" busy={busy === "add"}>Continue</Button>
    </form>
  );
}

export default function WhatsAppPage() {
  const [verifying, setVerifying] = useState<Pending | null>(null);
  const { data, error, mutate } = useApi<{ recipients: PublicRecipient[] }>("recipients", verifying ? 4000 : 0);
  const { settings: s, save } = useSaveSettings();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PublicRecipient | null>(null);
  const { busy, run } = useAction();
  const verified = verifying !== null && data?.recipients.find((r) => r.id === verifying.recipient.id)?.status === "verified";
  const telegram = verifying?.recipient.channel === "telegram";

  const change = (r: PublicRecipient, body: object, message: string) => run(r.id, async () => {
    await send("PATCH", `recipients/${r.id}`, body);
    await mutate();
  }, message);
  const test = (r: PublicRecipient) => run(`t${r.id}`, async () => {
    const n = await send<{ status: string; error: string | null }>("POST", `recipients/${r.id}/test`);
    if (n.status === "sent") toast.success("Test message sent.");
    else if (n.status === "simulated") toast.success("Simulated: the demo sends nothing.");
    else toast.error(n.error ?? "The message could not be sent.");
  });

  return (
    <>
      <PageTitle title="WhatsApp Settings" hint="Who gets reminders, and about what. Telegram works here too, as a free alternative.">
        <Button onClick={() => setAdding(true)}><Plus />Add number</Button>
      </PageTitle>
      <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardTitle title="Recipients" />
          {!data ? (error ? <Problem error={error} retry={() => mutate()} /> : <Loading />) : data.recipients.length === 0 ? (
            <Empty icon={<MessageCircle />} title="No numbers yet">Add your WhatsApp number to receive reminders.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {data.recipients.map((r) => (
                <li key={r.id} className="py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.label}</span>
                    <span className="text-sm text-muted">{r.channel === "telegram" && "Telegram, "}{r.address}</span>
                    {r.status === "verified" ? <Badge tone="good">Verified</Badge> : r.status === "pending" ? <Badge tone="warn">Not verified</Badge> : <Badge tone="danger">Opted out</Badge>}
                    {r.is_default && <Badge tone="accent">Default</Badge>}
                    {!r.enabled && <Badge>Paused</Badge>}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {r.status === "verified" ? (
                      <>
                        <Button size="sm" variant="outline" busy={busy === `t${r.id}`} onClick={() => test(r)}><Send />Send test</Button>
                        {!r.is_default && <Button size="sm" variant="outline" onClick={() => change(r, { is_default: true }, "Default changed.")}><Star />Make default</Button>}
                        <Button size="sm" variant="outline" onClick={() => change(r, { enabled: !r.enabled }, r.enabled ? "Paused." : "Switched on.")}>{r.enabled ? "Pause" : "Switch on"}</Button>
                      </>
                    ) : (
                      <Button size="sm" busy={busy === `v${r.id}`} onClick={() => run(`v${r.id}`, async () => setVerifying(await send<Pending>("POST", `recipients/${r.id}/verify`)))}>Verify</Button>
                    )}
                    <Button size="sm" variant="danger" onClick={() => setRemoving(r)}><Trash2 />Remove</Button>
                  </div>
                  {r.status === "verified" && !r.window_open && (
                    <p className="mt-2 text-xs text-muted">No message from this number in the last 24 hours, so WhatsApp needs the approved template. Meta may charge a small fee for it.</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle title="Notifications" />
          {!s ? <Loading /> : (
            <div className="divide-y divide-line">
              <Toggle label="Notifications" hint="Turns every reminder on or off" checked={s.notify_enabled} onChange={(v) => save({ notify_enabled: v })} />
              <Toggle label="Send to everyone verified" hint="Off: only the default recipient" checked={s.send_to === "all"} onChange={(v) => save({ send_to: v ? "all" : "default" })} />
              <Toggle label="Include the AI summary" hint="Off: only sender, subject and deadline. The full email is never sent." checked={s.include_summary} onChange={(v) => save({ include_summary: v })} />
              <div className="pt-4" role="group" aria-labelledby="remind-about">
                <p id="remind-about" className="mb-2 text-sm font-medium">Remind me about</p>
                <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {CATEGORIES.map((c) => (
                    <label key={c} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1.5 text-sm">
                      <input type="checkbox" className="size-4 accent-(--accent)" checked={s.notify_categories.includes(c)}
                        onChange={(e) => save({ notify_categories: e.target.checked ? [...s.notify_categories, c] : s.notify_categories.filter((x) => x !== c) })} />
                      {CATEGORY_LABELS[c]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a recipient" description="The person confirms by sending one message, so nobody is added without consent.">
        <AddRecipient onAdded={(p) => { setAdding(false); setVerifying(p); mutate(); }} />
      </Modal>
      <Modal open={Boolean(verifying)} onClose={() => setVerifying(null)} title={verified ? "Verified" : "Confirm it is yours"}
        description={verified ? "Reminders will arrive there." : telegram ? "Open this link in Telegram and press Start. It works for 30 minutes." : "From that WhatsApp number, open the link and press Send. It works for 30 minutes."}>
        {verifying && (verified ? <Button onClick={() => setVerifying(null)}>Done</Button> : (
          <div className="space-y-4">
            {!telegram && <p className="rounded-xl bg-raised p-4 text-center font-mono text-lg tracking-wider">MAILMIND {verifying.verification.code}</p>}
            <div className="flex flex-wrap gap-2">
              <Button asChild><a href={verifying.verification.link} target="_blank" rel="noopener noreferrer"><ExternalLink />Open {telegram ? "Telegram" : "WhatsApp"}</a></Button>
              <Button variant="outline" onClick={() => run("copy", () => navigator.clipboard.writeText(verifying.verification.link), "Link copied.")}><Copy />Copy link</Button>
            </div>
            <p className="text-sm text-muted" role="status">Waiting for the message. This page updates by itself.</p>
          </div>
        ))}
      </Modal>
      <Modal open={Boolean(removing)} onClose={() => setRemoving(null)} title={`Remove ${removing?.label ?? ""}?`} description="Reminders will stop going there.">
        <Button variant="danger" busy={busy === "remove"} onClick={() => run("remove", async () => {
          await send("DELETE", `recipients/${removing!.id}`);
          await mutate();
          setRemoving(null);
        }, "Removed.")}><Trash2 />Remove</Button>
      </Modal>
    </>
  );
}
