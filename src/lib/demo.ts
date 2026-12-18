import { MemoryDb } from "./db/memory.ts";
import type { Row } from "./db/types.ts";
import { atClock, DAY, HOUR } from "./time.ts";
import type { Category, Email, Priority, Provider, Task, User } from "./types.ts";

const TZ = "Asia/Kolkata";

interface Sample {
  box: Provider;
  ago: number; // hours
  from: [name: string, email: string];
  subject: string;
  body: string;
  priority: Priority;
  categories?: Category[];
  summary: string;
  action?: string;
  due?: { day: number; clock?: string; quote: string; inferred?: boolean };
  amount?: string;
  reply?: boolean;
  unread?: boolean;
  task?: string;
}

// Invented people and companies, on reserved example domains.
const SAMPLES: Sample[] = [
  {
    box: "gmail", ago: 1, from: ["Riya Design Studio", "riya@studio.example"], subject: "Pending project approval",
    body: "Hello,\n\nThe final design is ready. Please approve it today by 5:00 PM so that we can send it for printing.\n\nThank you,\nRiya",
    priority: "high", categories: ["approval", "client_requirement"], summary: "Client requires approval of the final design before printing.",
    action: "Review and approve the design.", due: { day: 0, clock: "17:00", quote: "today by 5:00 PM", inferred: true }, reply: true, unread: true, task: "Approve the final design",
  },
  {
    box: "outlook", ago: 3, from: ["Kiran Traders", "accounts@kirantraders.example"], subject: "Invoice KT-204 payment pending",
    body: "Namaste,\n\nInvoice KT-204 ka payment ₹48,500 abhi tak pending hai. Kripya kal tak payment kar dijiye.\n\nDhanyavaad,\nKiran Traders",
    priority: "high", categories: ["payment", "invoice"], summary: "Invoice KT-204 ka ₹48,500 payment pending hai, kal tak karna hai.",
    action: "Invoice check karke payment karein.", due: { day: 1, quote: "kal tak payment", inferred: true }, amount: "₹48,500", unread: true, task: "Pay invoice KT-204",
  },
  {
    box: "gmail", ago: 5, from: ["Arjun (Northline)", "arjun@northline.example"], subject: "Product review meeting tomorrow at 11:30 AM",
    body: "Hi,\n\nLet us meet tomorrow at 11:30 AM to review the new samples. Please confirm if the time works for you.\n\nArjun",
    priority: "medium", categories: ["meeting"], summary: "Product review meeting tomorrow at 11:30 AM; confirmation requested.",
    action: "Confirm the meeting time.", due: { day: 1, clock: "11:30", quote: "tomorrow at 11:30 AM", inferred: true }, reply: true, unread: true, task: "Confirm the product review meeting",
  },
  {
    box: "outlook", ago: 8, from: ["Meera Retail", "purchase@meeraretail.example"], subject: "Bulk order: need quotation for 250 pieces",
    body: "Hello team,\n\nWe need 250 pieces in matte black with custom packaging. Please share your quotation and delivery timeline.\n\nRegards,\nMeera Retail",
    priority: "high", categories: ["client_requirement", "follow_up"], summary: "Client wants a quotation and delivery timeline for 250 matte black pieces.",
    action: "Send the quotation with a delivery timeline.", reply: true, task: "Send quotation for 250 pieces",
  },
  {
    box: "gmail", ago: 12, from: ["QuickShip", "updates@quickship.example"], subject: "Order OD-7781 is out for delivery",
    body: "Your order OD-7781 is out for delivery and should arrive today.", priority: "low", categories: ["order"],
    summary: "Order OD-7781 is out for delivery.", unread: true,
  },
  {
    box: "gmail", ago: 26, from: ["CloudDesk", "billing@clouddesk.example"], subject: "Your annual plan renews soon",
    body: "Your CloudDesk annual plan (₹5,999) will renew automatically. Update your payment method if needed.",
    priority: "medium", categories: ["renewal"], summary: "CloudDesk annual plan of ₹5,999 will renew automatically.", action: "Check whether you still need this plan.",
    amount: "₹5,999", task: "Review the CloudDesk renewal",
  },
  {
    box: "outlook", ago: 30, from: ["Sana Khan", "sana@brightlabs.example"], subject: "वेबसाइट प्रोजेक्ट की जानकारी",
    body: "नमस्ते,\n\nवेबसाइट के होम पेज का कंटेंट भेज दीजिए ताकि हम काम आगे बढ़ा सकें।\n\nधन्यवाद,\nसना",
    priority: "medium", categories: ["follow_up", "client_requirement"], summary: "सना को काम आगे बढ़ाने के लिए होम पेज का कंटेंट चाहिए।",
    action: "होम पेज का कंटेंट भेजें।", reply: true, task: "होम पेज का कंटेंट भेजें",
  },
  {
    box: "gmail", ago: 50, from: ["Mega Deals", "offers@megadeals.example"], subject: "Flat 60% off this weekend!", body: "Shop now and save big.",
    priority: "promotional", summary: "Weekend sale offer.",
  },
  {
    box: "gmail", ago: 54, from: ["Prize Desk", "winner@prize.example"], subject: "You have won a lottery", body: "Send your bank details to claim your prize.",
    priority: "spam", summary: "Likely scam asking for bank details.",
  },
  {
    box: "outlook", ago: 76, from: ["Dev Packaging", "dev@packaging.example"], subject: "New box sample dispatched", body: "We have dispatched the new box sample to your office.",
    priority: "low", categories: ["order"], summary: "The new box sample has been dispatched.",
  },
];

/** Small background traffic so that the charts have two weeks to show. */
const FILLER = [5, 8, 3, 7, 9, 4, 6, 10, 7, 5];

export const demoBody = (providerMessageId: string): string =>
  SAMPLES[Number(providerMessageId.match(/^demo-(\d+)$/)?.[1])]?.body ?? "This sample email has no further text.";

export async function createDemo(now = new Date()): Promise<{ db: MemoryDb; user: User }> {
  const db = new MemoryDb();
  const at = (hoursAgo: number) => new Date(+now - hoursAgo * HOUR).toISOString();
  const user = await db.insert<User>("users", { email: "demo@example.com", name: "Demo user", role: "member" });
  await db.insert("user_settings", { user_id: user.id });

  const box = {} as Record<Provider, string>;
  for (const [provider, email] of [["gmail", "you@gmail.example"], ["outlook", "you@outlook.example"]] as const) {
    box[provider] = (await db.insert<{ id: string }>("mail_accounts", {
      user_id: user.id, provider, provider_account_id: `demo-${provider}`, email, last_synced_at: at(0.05),
    })).id;
  }
  const link = (p: Provider) => (p === "gmail" ? "https://mail.google.com/" : "https://outlook.live.com/mail/");

  for (const [i, s] of SAMPLES.entries()) {
    const due = s.due ? atClock(now, s.due.clock ?? "00:00", TZ, s.due.day).toISOString() : null;
    // "Today by 5 PM" must have arrived before 5 PM, also for someone who opens the demo in the evening.
    const received = new Date(Math.min(+now - s.ago * HOUR, s.due?.clock ? Date.parse(due!) - 4 * HOUR : Infinity)).toISOString();
    const email = await db.insert<Email>("emails", {
      user_id: user.id, account_id: box[s.box], provider_message_id: `demo-${i}`, thread_id: `demo-${i}`, from_name: s.from[0], from_email: s.from[1],
      subject: s.subject, snippet: s.body.replace(/\s+/g, " ").slice(0, 160), received_at: received, is_unread: s.unread ?? false, web_link: link(s.box),
      analysis_status: "done", priority: s.priority, categories: s.categories ?? [], summary: s.summary, suggested_action: s.action ?? null,
      deadline_at: due, deadline_has_time: Boolean(s.due?.clock), deadline_inferred: s.due?.inferred ?? false, deadline_quote: s.due?.quote ?? null,
      amount: s.amount ?? null, needs_reply: s.reply ?? false, ai_provider: "sample", analyzed_at: received,
    });
    if (!s.task) continue;
    const task = await db.insert<Task>("tasks", {
      user_id: user.id, email_id: email.id, title: s.task, category: s.categories?.[0] ?? null, priority: s.priority, due_at: due,
      due_has_time: Boolean(s.due?.clock), due_inferred: s.due?.inferred ?? false, source: "ai", created_at: received,
    });
    if (s.priority === "high") {
      await db.insert("reminders", {
        user_id: user.id, email_id: email.id, task_id: task.id, kind: due ? "deadline" : "follow_up", title: s.task,
        due_at: due && Date.parse(due) - 2 * HOUR > +now ? new Date(Date.parse(due) - 2 * HOUR).toISOString() : new Date(+now + (i + 1) * HOUR).toISOString(),
        dedupe_key: `demo:${i}`,
      });
    }
  }
  for (const [d, n] of FILLER.entries()) {
    for (let i = 0; i < n; i++) {
      const hours = (d + 3) * 24 + i;
      const row: Row = {
        user_id: user.id, account_id: i % 3 ? box.gmail : box.outlook, provider_message_id: `fill-${d}-${i}`, thread_id: `fill-${d}-${i}`,
        from_name: "Sample sender", from_email: "sender@sample.example", subject: `Sample update ${d * 10 + i + 1}`, snippet: "Sample email", received_at: at(hours),
        web_link: link("gmail"), analysis_status: "done", priority: i === 0 && d % 2 === 0 ? "high" : "low", summary: "Sample email for the charts.", ai_provider: "sample",
      };
      const e = await db.insert<Email>("emails", row);
      if (i < 1 + (d % 3)) {
        await db.insert("tasks", {
          user_id: user.id, email_id: e.id, title: `Sample task ${d * 10 + i + 1}`, priority: "low", source: "ai", status: "done",
          created_at: at(hours), completed_at: at(hours - 20),
        });
      }
    }
  }
  const phone = await db.insert<{ id: string }>("recipients", {
    user_id: user.id, channel: "whatsapp", label: "My phone", address: "+910000000000", status: "verified", is_default: true,
    consent_at: at(200), last_inbound_at: at(2),
  });
  const eight = +atClock(now, "08:00", TZ);
  const morning = eight < +now ? eight : eight - DAY;
  const sent = [[+now - 2 * HOUR, "urgent", "Pending project approval"], [morning, "morning_digest", "Morning email summary"], [morning - DAY, "morning_digest", "Morning email summary"]] as const;
  for (const [i, [ms, kind, title]] of sent.entries()) {
    const time = new Date(ms).toISOString();
    await db.insert("notifications", {
      user_id: user.id, recipient_id: phone.id, channel: "whatsapp", recipient_label: "My phone (+91 ••••• 0000)", kind, title,
      payload: { text: "Sample message", template: "reminder", params: [] }, status: "simulated", attempts: 1, dedupe_key: `demo-n:${i}`, created_at: time, sent_at: time,
    });
  }
  for (let i = 0; i < 6; i++) {
    await db.insert("cron_runs", { source: "sample", started_at: new Date(+now - i * 5 * 60_000 - 60_000).toISOString(), finished_at: now.toISOString(), ok: true });
  }
  return { db, user };
}

interface DemoSession {
  db: MemoryDb;
  user: User;
  born: number;
}
const sessions = new Map<string, DemoSession>();
const MAX_SESSIONS = 100;

/** Each visitor gets their own throw-away copy, held only in this server's memory. */
export async function demoSession(id: string): Promise<DemoSession> {
  const found = sessions.get(id);
  if (found && Date.now() - found.born < DAY) return found;
  while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  const fresh = { ...(await createDemo()), born: Date.now() };
  sessions.set(id, fresh);
  return fresh;
}
