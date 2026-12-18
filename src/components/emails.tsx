"use client";

import { Clock, ExternalLink, Inbox, RotateCcw, Search, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { formatWhen } from "@/lib/time.ts";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/types.ts";
import type { Email } from "@/lib/types.ts";
import { PRIORITY, send, useAction, useApi, useMailbox, useTimezone } from "./client";
import { ProviderLogo } from "./logos";
import { Badge, Button, Card, cn, Empty, Input, Loading, Modal, Problem, Select } from "./ui";

export function Deadline({ at, hasTime, inferred }: { at: string; hasTime: boolean; inferred: boolean }) {
  const tz = useTimezone();
  return (
    <Badge tone="accent">
      <Clock />{formatWhen(at, hasTime, tz)}
      {inferred && <span title="The email did not give a full date. AI worked it out.">· AI-inferred</span>}
    </Badge>
  );
}

const Labels = ({ email }: { email: Email }) => (
  <div className="flex flex-wrap gap-1.5">
    {email.priority ? <Badge tone={PRIORITY[email.priority].tone}>{PRIORITY[email.priority].label}</Badge>
      : <Badge>{email.analysis_status === "failed" ? "Could not be analysed" : "Waiting for AI"}</Badge>}
    {email.categories.map((c) => <Badge key={c}>{CATEGORY_LABELS[c]}</Badge>)}
    {email.needs_reply && !email.replied_at && <Badge tone="warn">Needs your reply</Badge>}
    {email.replied_at && <Badge tone="good">Replied</Badge>}
    {email.deadline_at && <Deadline at={email.deadline_at} hasTime={email.deadline_has_time} inferred={email.deadline_inferred} />}
  </div>
);

export function EmailRow({ email, onOpen }: { email: Email; onOpen: () => void }) {
  const tz = useTimezone();
  const { accounts } = useMailbox();
  const account = accounts.find((a) => a.id === email.account_id);
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-xl px-3 py-3 text-left transition hover:bg-raised">
      <span className="flex items-center gap-2 text-sm">
        {email.is_unread && <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label="Unread" />}
        <span className={cn("truncate", email.is_unread ? "font-semibold" : "font-medium")}>{email.from_name || email.from_email}</span>
        {account && <span className="shrink-0 [&_svg]:size-3.5"><ProviderLogo provider={account.provider} /></span>}
        <span className="ml-auto shrink-0 text-xs text-muted">{formatWhen(email.received_at, true, tz)}</span>
      </span>
      <span className={cn("mt-0.5 block truncate text-sm", email.is_unread && "font-medium")}>{email.subject || "(no subject)"}</span>
      <span className="mt-0.5 mb-2 line-clamp-2 block text-sm text-muted">{email.summary ?? email.snippet}</span>
      <Labels email={email} />
    </button>
  );
}

export function EmailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data, error, mutate } = useApi<{ email: Email; body: string | null; problem: string | null }>(id && `emails/${id}`);
  const tz = useTimezone();
  const { busy, run } = useAction();
  const e = data?.email.id === id ? data?.email : undefined;
  return (
    <Modal open={Boolean(id)} onClose={onClose} wide title={e ? e.subject || "(no subject)" : "Email"}>
      {error ? <Problem error={error} retry={() => mutate()} /> : !e ? <Loading /> : (
        <div className="space-y-4">
          <div className="text-sm">
            <p className="break-words"><span className="font-medium">{e.from_name ?? e.from_email}</span> <span className="text-muted">&lt;{e.from_email}&gt;</span></p>
            <p className="text-muted">{formatWhen(e.received_at, true, tz)}</p>
          </div>
          <Labels email={e} />
          {e.summary && (
            <div className="space-y-2 rounded-xl border border-line bg-raised p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium text-accent-ink"><Sparkles className="size-4" />AI summary</p>
              <p>{e.summary}</p>
              {e.suggested_action && <p><span className="font-medium">AI suggestion:</span> {e.suggested_action}</p>}
              {e.amount && <p><span className="font-medium">Amount in the email:</span> {e.amount}</p>}
              {e.deadline_quote && <p className="text-muted">Deadline taken from: “{e.deadline_quote}”</p>}
            </div>
          )}
          <div className="rounded-xl border border-line p-4 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {data!.body ?? <span className="text-muted">The full text could not be loaded: {data!.problem}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild><a href={e.web_link} target="_blank" rel="noopener noreferrer"><ExternalLink />Open original</a></Button>
            <Button variant="outline" busy={busy === "again"} onClick={() => run("again", async () => {
              await send("POST", `emails/${e.id}/analyze`);
              await mutate();
            }, "Queued. The next sync will analyse it again.")}><RotateCcw />Analyse again</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function EmailList({ base, emptyText }: { base: Record<string, string>; emptyText: string }) {
  const { scoped, selected } = useMailbox();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [unread, setUnread] = useState(false);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  const key = JSON.stringify(base);
  useEffect(() => setPage(0), [q, category, priority, unread, selected, key]);

  const p = new URLSearchParams({ ...(priority && { priority }), ...base, ...(q && { q }), ...(category && { category }), ...(unread && { unread: "1" }), page: String(page) });
  const { data, error, mutate } = useApi<{ emails: Email[]; more: boolean }>(scoped(`emails?${p}`), 60_000);

  return (
    <Card>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted" />
          <Input aria-label="Search emails" placeholder="Search sender, subject or summary" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {!base.priority && !base.waiting && (
          <Select aria-label="Priority" className="w-auto" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Any priority</option>
            {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        )}
        <Select aria-label="Category" className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Any category</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </Select>
        <Button variant={unread ? "primary" : "outline"} aria-pressed={unread} onClick={() => setUnread(!unread)}>Unread only</Button>
      </div>
      {error && !data ? <Problem error={error} retry={() => mutate()} /> : !data ? <Loading rows={6} /> : data.emails.length === 0 ? (
        <Empty icon={<Inbox />} title="No emails here">{q || category || priority || unread ? "Try removing a filter." : emptyText}</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {data.emails.map((e) => <li key={e.id} className="py-1"><EmailRow email={e} onOpen={() => setOpen(e.id)} /></li>)}
        </ul>
      )}
      {data && (page > 0 || data.more) && (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
          <span className="text-sm text-muted">Page {page + 1}</span>
          <Button variant="outline" size="sm" disabled={!data.more} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      )}
      <EmailModal id={open} onClose={() => setOpen(null)} />
    </Card>
  );
}
