"use client";

import Link from "next/link";
import { useState } from "react";
import { send, useAction, useApi, useTimezone } from "./client";
import { Button, Field, Input, Select } from "./ui";
import { fromLocalInput, WhenInput } from "./when";

export interface PublicRecipient {
  id: string;
  channel: "whatsapp" | "telegram";
  label: string;
  address: string;
  status: "pending" | "verified" | "opted_out";
  is_default: boolean;
  enabled: boolean;
  consent_at: string | null;
  window_open: boolean;
}

export function ReminderForm({ title: given = "", taskId, onDone }: { title?: string; taskId?: string; onDone: () => void }) {
  const tz = useTimezone();
  const { data } = useApi<{ recipients: PublicRecipient[] }>("recipients");
  const ready = data?.recipients.filter((r) => r.status === "verified" && r.enabled) ?? [];
  const [title, setTitle] = useState(given);
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  const [repeat, setRepeat] = useState("0");
  const [recipient, setRecipient] = useState("");
  const { busy, run } = useAction();
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      run("save", async () => {
        await send("POST", "reminders", {
          title, note, due_at: fromLocalInput(due, tz), repeat_minutes: Number(repeat) || null, task_id: taskId, recipient_id: recipient || null,
        });
        onDone();
      }, "Reminder set.");
    }}>
      <Field label="Remind me about"><Input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Note (optional)"><Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div><p className="mb-1.5 text-sm font-medium">When</p><WhenInput required value={due} onChange={setDue} tz={tz} /></div>
      <Field label="Repeat until marked complete">
        <Select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
          <option value="0">Do not repeat</option>
          <option value="60">Every hour</option>
          <option value="180">Every 3 hours</option>
          <option value="1440">Every day</option>
          <option value="10080">Every week</option>
        </Select>
      </Field>
      {data && ready.length === 0 ? (
        <p className="rounded-xl bg-amber-500/10 p-3 text-sm">
          No verified number yet, so this reminder could not be sent. <Link href="/whatsapp" className="text-accent-ink underline">Add one</Link>
        </p>
      ) : (
        <Field label="Send to">
          <Select value={recipient} onChange={(e) => setRecipient(e.target.value)}>
            <option value="">Usual recipients</option>
            {ready.map((r) => <option key={r.id} value={r.id}>{r.label} ({r.address})</option>)}
          </Select>
        </Field>
      )}
      <Button type="submit" busy={busy === "save"}>Set reminder</Button>
    </form>
  );
}
