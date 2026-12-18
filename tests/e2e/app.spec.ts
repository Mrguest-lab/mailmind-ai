import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const PAGES = ["dashboard", "inbox", "important", "assistant", "tasks", "reminders", "whatsapp", "accounts", "history", "api-settings", "profile"];

async function openDemo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Look around with sample data" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
}

test("without keys: sign-in explains what is missing and shows no values", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await expect(page.getByText("Setup is not finished")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/$/);
});

test("server routes refuse strangers", async ({ request }) => {
  expect((await request.get("/api/app/me")).status()).toBe(401);
  expect((await request.get("/api/cron/tick")).status()).toBe(401);
  expect((await request.get("/api/cron/tick", { headers: { authorization: "Bearer " } })).status()).toBe(401);
  expect((await request.post("/api/webhooks/whatsapp", { data: {} })).status()).toBe(503);
  expect((await request.get("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=&hub.challenge=1")).status()).toBe(403);
  expect((await request.post("/api/auth/session", { headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await request.get("/")).headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
});

for (const theme of ["dark", "light"]) {
  test(`every page works (${theme})`, async ({ page }, info) => {
    const problems: string[] = [];
    const titles = new Set<string>();
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await openDemo(page);
    if (theme === "light") await page.getByRole("button", { name: "Switch to light mode" }).click();
    for (const p of PAGES) {
      await page.goto(`/${p}`);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
      titles.add(await page.title());
      await page.waitForTimeout(700); // Lets the entry animation and charts settle for the picture.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${p} is wider than the screen`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `screenshots/${info.project.name}-${theme}-${p}.png`, fullPage: true });
    }
    expect(titles.size, "every page has its own title").toBe(PAGES.length);
    expect(problems).toEqual([]);
  });
}

test("read an email, finish a task, set a reminder, ask a question", async ({ page }) => {
  await openDemo(page);
  await page.goto("/inbox");
  await page.getByRole("button", { name: /Pending project approval/ }).click();
  await expect(page.getByText("so that we can send it for printing")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Search emails").fill("KT-204");
  await expect(page.getByRole("button", { name: /Pending project approval/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Invoice KT-204/ })).toBeVisible();

  await page.getByLabel("Mailbox to work with").selectOption({ label: "Gmail: you@gmail.example" });
  await expect(page.getByRole("button", { name: /Invoice KT-204/ })).toHaveCount(0);
  await page.getByLabel("Mailbox to work with").selectOption("");

  await page.goto("/tasks");
  await page.getByRole("button", { name: "Complete Pay invoice KT-204" }).click();
  await expect(page.getByRole("button", { name: "Complete Pay invoice KT-204" })).toHaveCount(0);
  await page.getByRole("button", { name: "Set a reminder for Approve the final design" }).click();
  await page.getByRole("button", { name: "Tomorrow 9 AM" }).click();
  await page.getByRole("button", { name: "Set reminder", exact: true }).click();
  await expect(page.getByText("Reminder set.")).toBeVisible();
  await page.goto("/reminders");
  await expect(page.getByText("Set by you")).toBeVisible();
  await page.getByRole("switch", { name: "Evening summary" }).click();
  await expect(page.getByLabel("Evening summary time")).toBeVisible();

  await page.goto("/whatsapp");
  await page.getByRole("button", { name: "Send test" }).click();
  await expect(page.getByText("the demo sends nothing")).toBeVisible();

  await page.goto("/assistant");
  await page.getByRole("button", { name: "Show all pending payments." }).click();
  await expect(page.getByText("₹48,500")).toBeVisible();
  await expect(page.getByText("Direct lookup, no AI used")).toBeVisible();
});

test("the menu works on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile");
  await openDemo(page);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.screenshot({ path: "screenshots/mobile-menu.png" });
  await page.getByRole("link", { name: "Reminders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reminders", level: 1 })).toBeVisible();
});
