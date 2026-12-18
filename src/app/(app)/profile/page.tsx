"use client";

import { useState } from "react";
import { send, useAction, useApi } from "@/components/client";
import { useSaveSettings } from "@/components/schedule-settings";
import type { Me } from "@/components/shell";
import { Badge, Button, Card, CardTitle, Field, Input, Loading, Modal, PageTitle, Select } from "@/components/ui";
import type { Settings } from "@/lib/types.ts";

export default function ProfilePage() {
  const { data: me } = useApi<Me>("me");
  const { settings: s, save } = useSaveSettings();
  const { busy, run } = useAction();
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  if (!me || !s) return <Loading />;
  const zones = [...new Set(["Asia/Kolkata", s.timezone, ...Intl.supportedValuesOf("timeZone")])];
  return (
    <>
      <PageTitle title="Profile Settings" />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle title="You" />
          <p className="font-medium">{me.user.name ?? "No name"}</p>
          <p className="mb-3 text-sm break-all text-muted">{me.user.email}</p>
          <Badge tone="accent">{me.demo ? "Demo visitor" : me.user.role === "owner" ? "App owner" : "Member"}</Badge>
        </Card>
        <Card>
          <CardTitle title="Preferences" />
          <div className="space-y-4">
            <Field label="Time zone" hint="Reminders and Do Not Disturb follow this clock">
              <Select value={s.timezone} onChange={(e) => save({ timezone: e.target.value })}>{zones.map((z) => <option key={z}>{z}</option>)}</Select>
            </Field>
            <Field label="Language of AI summaries" hint="Applies to emails analysed from now on">
              <Select value={s.ai_language} onChange={(e) => save({ ai_language: e.target.value as Settings["ai_language"] })}>
                <option value="auto">Same as the email</option>
                <option value="english">English</option>
                <option value="hindi">हिन्दी</option>
                <option value="hinglish">Hinglish</option>
              </Select>
            </Field>
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <CardTitle title="Security and data" hint="MailMind keeps sender, subject, a short preview and the AI result. The full text of an email is read live and never stored." />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" busy={busy === "all"} onClick={() => run("all", async () => {
              await send("POST", "me/signout-everywhere");
              window.location.assign("/");
            })}>Sign out on all devices</Button>
            <Button variant="danger" onClick={() => { setTyped(""); setDeleting(true); }}>Delete my MailMind account</Button>
          </div>
        </Card>
      </div>
      <Modal open={deleting} onClose={() => setDeleting(false)} title="Delete your account?"
        description="This removes every connected mailbox, task, reminder and number from MailMind. It cannot be undone. Your real emails are not touched.">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          run("delete", async () => {
            await send("DELETE", "me");
            window.location.assign("/");
          });
        }}>
          <Field label="Type DELETE to confirm"><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></Field>
          <Button type="submit" variant="danger" disabled={typed !== "DELETE"} busy={busy === "delete"}>Delete everything</Button>
        </form>
      </Modal>
    </>
  );
}
