"use client";

import { useState } from "react";
import { EmailList } from "@/components/emails";
import { Button, PageTitle } from "@/components/ui";

export default function ImportantPage() {
  const [view, setView] = useState<"high" | "waiting">("high");
  return (
    <>
      <PageTitle title="Important Emails" hint="What needs you first.">
        <Button variant={view === "high" ? "primary" : "outline"} aria-pressed={view === "high"} onClick={() => setView("high")}>High priority</Button>
        <Button variant={view === "waiting" ? "primary" : "outline"} aria-pressed={view === "waiting"} onClick={() => setView("waiting")}>Waiting for my reply</Button>
      </PageTitle>
      <EmailList base={view === "high" ? { priority: "high" } : { waiting: "1" }} emptyText={view === "high" ? "No high-priority emails right now." : "Nobody is waiting for your reply."} />
    </>
  );
}
