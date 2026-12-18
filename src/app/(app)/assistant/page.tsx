"use client";

import { Bot, ExternalLink, LoaderCircle, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { send, useMailbox } from "@/components/client";
import { Badge, Button, Card, cn, Input, PageTitle } from "@/components/ui";
import type { Answer } from "@/lib/ai/assistant.ts";

interface Message {
  role: "user" | "assistant";
  text: string;
  answer?: Answer;
  failed?: boolean;
}

const EXAMPLES = [
  "What are my important emails today?", "Which clients are waiting for my response?", "Show all pending payments.", "What are my upcoming deadlines?",
  "Summarize today's emails.", "Which tasks are pending?", "Show emails related to orders.", "Which meetings are scheduled tomorrow?",
];
const BY: Record<Answer["by"], string> = { gemini: "Answered by Gemini", groq: "Answered by Groq", rules: "Direct lookup, no AI used" };

export default function AssistantPage() {
  const { scoped } = useMailbox();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a Promise here, which React would take for a cleanup function.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    const history = messages.filter((m) => !m.failed).map(({ role, text: t }) => ({ role, text: t }));
    setMessages((m) => [...m, { role: "user", text }]);
    setInput("");
    setBusy(true);
    try {
      const answer = await send<Answer>("POST", scoped("chat"), { message: text, history });
      setMessages((m) => [...m, { role: "assistant", text: answer.text, answer }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: e instanceof Error ? e.message : "Something went wrong.", failed: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle title="AI Assistant" hint="Ask about your synced emails in English, Hindi or Hinglish. The chat is not saved." />
      <Card className="flex h-[calc(100dvh-15rem)] min-h-96 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto pr-1" aria-live="polite">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-5 text-center">
              <span className="rounded-2xl bg-accent/15 p-3 text-accent-ink"><Bot className="size-7" /></span>
              <p className="font-medium">What would you like to know?</p>
              <div className="flex max-w-2xl flex-wrap justify-center gap-2">{EXAMPLES.map((q) => <Button key={q} variant="outline" size="sm" className="h-auto py-2 whitespace-normal" onClick={() => ask(q)}>{q}</Button>)}</div>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={cn("flex", m.role === "user" && "justify-end")}>
              <div className={cn("max-w-[85%] rounded-2xl px-4 py-3 text-sm", m.role === "user" ? "bg-accent text-white" : "border border-line bg-raised")}>
                <p className="break-words whitespace-pre-wrap">{m.text}</p>
                {m.answer && (
                  <div className="mt-3 space-y-2">
                    {m.answer.sources.length > 0 && (
                      <ul className="space-y-1">
                        {m.answer.sources.map((s) => (
                          <li key={s.id}><a href={s.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1.5 text-accent-ink hover:underline"><ExternalLink className="mt-0.5 size-3.5 shrink-0" />{s.subject} ({s.from})</a></li>
                        ))}
                      </ul>
                    )}
                    <Badge>{BY[m.answer.by]}</Badge>
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && <p className="flex items-center gap-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin" />Looking through your emails</p>}
          <div ref={end} />
        </div>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
          <Input aria-label="Your question" placeholder="Ask about your emails" maxLength={1000} value={input} onChange={(e) => setInput(e.target.value)} />
          <Button type="submit" disabled={!input.trim() || busy} aria-label="Send"><SendHorizontal /></Button>
        </form>
      </Card>
    </>
  );
}
