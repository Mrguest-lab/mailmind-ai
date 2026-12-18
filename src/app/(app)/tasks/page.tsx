"use client";

import { BellPlus, Check, ExternalLink, ListChecks, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { PRIORITY, send, useAction, useApi, useMailbox, useTimezone } from "@/components/client";
import { Deadline } from "@/components/emails";
import { ReminderForm } from "@/components/reminder-form";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageTitle, Problem, Select } from "@/components/ui";
import { fromLocalInput, toLocalInput, WhenInput } from "@/components/when";
import { DAY } from "@/lib/time.ts";
import type { Task } from "@/lib/types.ts";

type TaskRow = Task & { email: { from: string; subject: string; link: string } | null };

function TaskForm({ task, onDone }: { task: TaskRow | null; onDone: () => void }) {
  const tz = useTimezone();
  const start = task?.due_at ? toLocalInput(new Date(task.due_at), tz) : "";
  const [title, setTitle] = useState(task?.title ?? "");
  const [priority, setPriority] = useState<Task["priority"]>(task?.priority ?? "medium");
  const [due, setDue] = useState(start);
  const { busy, run } = useAction();
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      // The date is sent only if it was changed, so an untouched AI date keeps its label.
      const body = { title, priority, ...(due !== start || !task ? { due_at: due ? fromLocalInput(due, tz) : null } : {}) };
      run("save", async () => {
        await send(task ? "PATCH" : "POST", task ? `tasks/${task.id}` : "tasks", body);
        onDone();
      }, "Saved.");
    }}>
      <Field label="Task"><Input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Priority">
        <Select value={priority} onChange={(e) => setPriority(e.target.value as Task["priority"])}>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
      </Field>
      <div><p className="mb-1.5 text-sm font-medium">Due (optional)</p><WhenInput value={due} onChange={setDue} tz={tz} /></div>
      <Button type="submit" busy={busy === "save"}>Save task</Button>
    </form>
  );
}

export default function TasksPage() {
  const { scoped } = useMailbox();
  const { data, error, mutate } = useApi<{ tasks: TaskRow[] }>(scoped("tasks"), 60_000);
  const [done, setDone] = useState(false);
  const [edit, setEdit] = useState<TaskRow | "new" | null>(null);
  const [remind, setRemind] = useState<TaskRow | null>(null);
  const { busy, run } = useAction();
  const list = data?.tasks.filter((t) => (t.status === "done") === done) ?? [];
  const late = (t: Task) => t.status === "pending" && t.due_at !== null && Date.now() > Date.parse(t.due_at) + (t.due_has_time ? 0 : DAY);
  const toggle = (t: TaskRow) => run(t.id, async () => {
    await send("PATCH", `tasks/${t.id}`, { status: done ? "pending" : "done" });
    await mutate();
  }, done ? "Reopened." : "Done. Its reminders are stopped.");

  return (
    <>
      <PageTitle title="Pending Tasks" hint="Found by AI in your emails, or added by you.">
        <Button variant="outline" aria-pressed={done} onClick={() => setDone(!done)}>{done ? "Show pending" : "Show completed"}</Button>
        <Button onClick={() => setEdit("new")}><Plus />Add task</Button>
      </PageTitle>
      <Card>
        {!data ? (error ? <Problem error={error} retry={() => mutate()} /> : <Loading />) : list.length === 0 ? (
          <Empty icon={<ListChecks />} title={done ? "No completed tasks yet" : "You are all caught up"}>
            {done ? "Tasks you finish show here." : "New tasks appear when an email needs action."}
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                <Button size="icon" variant="outline" className="size-8 rounded-full" aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`} busy={busy === t.id} onClick={() => toggle(t)}>
                  {busy !== t.id && (done ? <RotateCcw /> : <Check />)}
                </Button>
                <div className="min-w-0 flex-1 basis-60 space-y-1">
                  <p className="text-sm font-medium break-words">{t.title}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Badge>
                    {t.due_at && <Deadline at={t.due_at} hasTime={t.due_has_time} inferred={t.due_inferred} />}
                    {late(t) && <Badge tone="danger">Overdue</Badge>}
                    {t.source === "ai" && <Badge>Found by AI</Badge>}
                  </div>
                  {t.email && (
                    <a href={t.email.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent-ink">
                      <ExternalLink className="size-3" />{t.email.from}: {t.email.subject}
                    </a>
                  )}
                </div>
                {!done && (
                  <div className="flex">
                    <Button variant="ghost" size="icon" aria-label={`Set a reminder for ${t.title}`} onClick={() => setRemind(t)}><BellPlus /></Button>
                    <Button variant="ghost" size="icon" aria-label={`Edit ${t.title}`} onClick={() => setEdit(t)}><Pencil /></Button>
                    {t.source === "manual" && (
                      <Button variant="ghost" size="icon" aria-label={`Delete ${t.title}`} onClick={() => run(`d${t.id}`, async () => {
                        await send("DELETE", `tasks/${t.id}`);
                        await mutate();
                      }, "Deleted.")}><Trash2 /></Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit === "new" ? "Add task" : "Edit task"}>
        {edit && <TaskForm task={edit === "new" ? null : edit} onDone={() => { setEdit(null); mutate(); }} />}
      </Modal>
      <Modal open={Boolean(remind)} onClose={() => setRemind(null)} title="Set a reminder">
        {remind && <ReminderForm title={remind.title} taskId={remind.id} onDone={() => setRemind(null)} />}
      </Modal>
    </>
  );
}
