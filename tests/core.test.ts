import "./helpers.ts";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { checkAnalysis } from "../src/lib/ai/analyze.ts";
import { decrypt, encrypt, encryptionReady, validHubSignature } from "../src/lib/crypto.ts";
import { gmailBody } from "../src/lib/mail/gmail.ts";
import { htmlToText, parseAddress } from "../src/lib/mail/text.ts";
import { normalPhone } from "../src/lib/notify/recipients.ts";
import { isOwner, readIdToken, signInAllowed, startFlow } from "../src/lib/oauth.ts";
import { atClock, dayKey, formatWhen, quietUntil, startOfDay, zonedToUtc } from "../src/lib/time.ts";

const IST = "Asia/Kolkata";
const received = new Date("2026-12-18T05:00:00Z"); // Friday 10:30 in India

test("encryption round-trips, and rejects tampering or another row's value", () => {
  const e = encrypt("refresh-token", "row-a");
  assert.equal(decrypt(e, "row-a"), "refresh-token");
  assert.notEqual(e, encrypt("refresh-token", "row-a"));
  assert.ok(!e.includes("refresh-token"));
  assert.throws(() => decrypt(e, "row-b"));
  assert.throws(() => decrypt(e.slice(0, -2) + (e.endsWith("AA") ? "BB" : "AA"), "row-a"));
});

test("without a usable ENCRYPTION_KEY the key comes from the Supabase secret key, and never from a public or short one", () => {
  const { ENCRYPTION_KEY: own, SUPABASE_SERVICE_ROLE_KEY: service } = process.env;
  const withOwn = encrypt("token", "row");
  try {
    for (const unusable of ["", "too short"]) {
      process.env.ENCRYPTION_KEY = unusable;
      process.env.SUPABASE_SERVICE_ROLE_KEY = `sb_secret_${"a".repeat(31)}`;
      const e = encrypt("token", "row");
      assert.equal(decrypt(e, "row"), "token");
      assert.throws(() => decrypt(withOwn, "row"));
      process.env.SUPABASE_SERVICE_ROLE_KEY = `sb_secret_${"b".repeat(31)}`;
      assert.throws(() => decrypt(e, "row"));
      for (const bad of ["", "short", `sb_publishable_${"a".repeat(31)}`]) {
        process.env.SUPABASE_SERVICE_ROLE_KEY = bad;
        assert.equal(encryptionReady(), false);
      }
    }
  } finally {
    process.env.ENCRYPTION_KEY = own;
    if (service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = service;
  }
});

test("webhook signatures", () => {
  const good = `sha256=${createHmac("sha256", "app-secret").update("{}").digest("hex")}`;
  assert.ok(validHubSignature("{}", good, "app-secret"));
  assert.ok(!validHubSignature("{ }", good, "app-secret"));
  assert.ok(!validHubSignature("{}", null, "app-secret"));
  assert.ok(!validHubSignature("{}", good, ""));
});

test("time zones", () => {
  assert.equal(zonedToUtc(2026, 12, 18, 17, 0, IST).toISOString(), "2026-12-18T11:30:00.000Z");
  assert.equal(dayKey(new Date("2026-12-18T19:00:00Z"), IST), "2026-12-19");
  assert.equal(startOfDay(received, IST, 1).toISOString(), "2026-12-18T18:30:00.000Z");
  assert.equal(atClock(new Date("2026-12-31T10:00:00Z"), "08:00", IST, 1).toISOString(), "2027-01-01T02:30:00.000Z");
  assert.equal(zonedToUtc(2026, 7, 1, 9, 0, "America/New_York").toISOString(), "2026-07-01T13:00:00.000Z");
  assert.equal(formatWhen("2026-12-18T11:30:00Z", true, IST, received), "Today, 5:00 PM");
  assert.equal(formatWhen("2026-12-18T18:30:00Z", false, IST, received), "Tomorrow");
});

test("Do Not Disturb, including windows that cross midnight", () => {
  const until = (iso: string, s: string, e: string) => quietUntil(new Date(iso), s, e, IST)?.toISOString() ?? null;
  assert.equal(until("2026-12-18T17:30:00Z", "22:00", "08:00"), "2026-12-19T02:30:00.000Z"); // 23:00
  assert.equal(until("2026-12-18T20:30:00Z", "22:00", "08:00"), "2026-12-19T02:30:00.000Z"); // 02:00 next day
  assert.equal(until("2026-12-18T02:30:00Z", "22:00", "08:00"), null); // exactly 08:00
  assert.equal(until("2026-12-18T08:00:00Z", "13:00", "14:00"), "2026-12-18T08:30:00.000Z"); // 13:30
  assert.equal(until("2026-12-18T08:00:00Z", "13:00", "13:00"), null);
});

const model = (over: object) => ({ priority: "high", categories: ["approval", "nonsense"], summary: "S", suggested_action: "A", needs_reply: true, task_title: "T", deadline: null, amount: null, ...over });
const check = (over: object, text: string) => checkAnalysis(model(over), text, received, IST)!;

test("a stated deadline is kept; the day shown in the email is not marked as inferred", () => {
  const a = check({ deadline: { date: "2026-12-25", time: "17:00", quote: "by 25 December, 5 PM" } }, "Please send it by 25  December, 5 PM.");
  assert.equal(a.deadline_at, "2026-12-25T11:30:00.000Z");
  assert.equal(a.deadline_has_time, true);
  assert.equal(a.deadline_inferred, false);
  assert.deepEqual(a.categories, ["approval"]);
});

test("a deadline the email does not contain is thrown away", () => {
  assert.equal(check({ deadline: { date: "2026-12-25", time: null, quote: "by 25 December" } }, "Please send it soon.").deadline_at, null);
  assert.equal(check({ deadline: { date: "2026-12-25", time: null, quote: null } }, "by 25 December").deadline_at, null);
  assert.equal(check({ deadline: { date: "2026-02-31", time: null, quote: "31 February" } }, "31 February").deadline_at, null);
  assert.equal(check({ deadline: { date: "2031-12-25", time: null, quote: "25 December" } }, "25 December").deadline_at, null);
});

test("relative days are labelled inferred, and an invented clock time is dropped", () => {
  const a = check({ deadline: { date: "2026-12-19", time: "18:00", quote: "kal tak payment" } }, "Kripya kal tak payment kar dijiye");
  assert.equal(a.deadline_inferred, true);
  assert.equal(a.deadline_has_time, false);
  assert.equal(a.deadline_at, "2026-12-18T18:30:00.000Z");
  const h = check({ deadline: { date: "2026-12-25", time: "17:00", quote: "२५ दिसंबर शाम ५ बजे" } }, "कृपया २५ दिसंबर शाम ५ बजे तक भेजें");
  assert.equal(h.deadline_inferred, false);
  assert.equal(h.deadline_has_time, true);
});

test("amounts must be in the email; promotions never create work; nonsense is refused", () => {
  assert.equal(check({ amount: "₹48,500" }, "Pending ₹48,500").amount, "₹48,500");
  assert.equal(check({ amount: "₹99,000" }, "Pending ₹48,500").amount, null);
  const promo = check({ priority: "promotional", deadline: { date: "2026-12-25", time: null, quote: "25 December" } }, "Sale till 25 December");
  assert.deepEqual([promo.task_title, promo.deadline_at, promo.needs_reply, promo.suggested_action], [null, null, false, null]);
  assert.equal(checkAnalysis(model({ priority: "URGENT!!" }), "x", received, IST), null);
  assert.equal(checkAnalysis(model({ summary: "" }), "x", received, IST), null);
});

test("email text", () => {
  const html = "<style>p{}</style><p>Hello&nbsp;&amp; welcome</p><script>alert(1)</script><ul><li>One<li>Two</ul><img src=x onerror=alert(1)>&#x20B9;500";
  const t = htmlToText(html);
  assert.match(t, /^Hello & welcome/);
  assert.match(t, /• One\n• Two/);
  assert.match(t, /₹500$/);
  assert.doesNotMatch(t, /alert|onerror|<|p\{\}/);
  assert.deepEqual(parseAddress('"Sharma, A." <A@X.example>'), { name: "Sharma, A.", email: "a@x.example" });
  assert.deepEqual(parseAddress("a@x.example"), { name: null, email: "a@x.example" });
  const data = (s: string) => ({ data: Buffer.from(s).toString("base64url") });
  assert.equal(gmailBody({ mimeType: "multipart/mixed", parts: [
    { mimeType: "text/plain", filename: "notes.txt", body: data("attachment") },
    { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: data("<b>नमस्ते</b>") }] },
  ] }), "नमस्ते");
});

test("phone numbers need a country code", () => {
  assert.equal(normalPhone("+91 98765-43210"), "+919876543210");
  assert.equal(normalPhone("0091 98765 43210"), "+919876543210");
  for (const bad of ["9876543210", "+0123456789", "+91abc", ""]) assert.throws(() => normalPhone(bad));
});

test("who may sign in", () => {
  assert.ok(signInAllowed("OWNER@shop.example") && signInAllowed("x@team.example"));
  assert.ok(!signInAllowed("x@evilteam.example") && !signInAllowed("x@shop.example") && !signInAllowed(""));
  assert.ok(isOwner("owner@shop.example") && !isOwner("x@team.example"));
});

const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const exp = Math.floor(Date.now() / 1000) + 600;

test("identity tokens", () => {
  const g = { iss: "https://accounts.google.com", aud: "google-client", sub: "1", email: "A@x.example", email_verified: true, nonce: "n", exp };
  assert.deepEqual(readIdToken("gmail", token(g), "n", "google-client").email, "a@x.example");
  for (const bad of [{ aud: "other" }, { nonce: "z" }, { iss: "https://evil.example" }, { exp: 1 }]) {
    assert.throws(() => readIdToken("gmail", token({ ...g, ...bad }), "n", "google-client"));
  }
  assert.equal(readIdToken("gmail", token({ ...g, email_verified: false }), "n", "google-client").emailTrusted, false);

  const ms = (tid: string) => token({ iss: `https://login.microsoftonline.com/${tid}/v2.0`, aud: "ms-client", tid, oid: "o", preferred_username: "owner@shop.example", nonce: "n", exp });
  assert.equal(readIdToken("outlook", ms("9188040d-6c67-4c5b-b112-36a304b66dad"), "n", "ms-client").emailTrusted, true);
  assert.equal(readIdToken("outlook", ms("attacker-tenant"), "n", "ms-client").emailTrusted, false, "any tenant admin can claim any address");
});

test("sign-in links ask only for read access", () => {
  const g = new URL(startFlow("gmail", "login", "https://app.example/cb", { consent: true }).url);
  assert.equal(g.searchParams.get("scope"), "openid email profile https://www.googleapis.com/auth/gmail.readonly");
  assert.equal(g.searchParams.get("code_challenge_method"), "S256");
  const m = new URL(startFlow("outlook", "connect", "https://app.example/cb", { consent: false }).url);
  assert.match(m.searchParams.get("scope")!, /Mail\.Read$/);
  assert.doesNotMatch(m.searchParams.get("scope")!, /Send|ReadWrite/);
});
