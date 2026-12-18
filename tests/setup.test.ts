import { mockFetch } from "./helpers.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupProblems } from "../src/lib/setup.ts";

test("setup problems are named, wrong values are recognised, and no value is shown", async () => {
  mockFetch();
  for (const k of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET"]) delete process.env[k];
  assert.deepEqual(await setupProblems(), ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET"]);

  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_publishable_abc";
  assert.match((await setupProblems()).join(), /publishable key, use the secret one/);

  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_hidden";
  for (const [status, text] of [[401, /does not accept this key/], [404, /schema\.sql/], [500, /could not be reached/]] as const) {
    mockFetch(() => Response.json({ message: "no" }, { status }));
    const found = (await setupProblems()).join();
    assert.match(found, text);
    assert.doesNotMatch(found, /hidden|abc/);
  }

  const calls = mockFetch(() => []);
  assert.deepEqual(await setupProblems(), []);
  assert.deepEqual(await setupProblems(), []);
  assert.equal(calls.length, 1, "a working database is not asked on every visit");
  assert.equal(calls[0].headers.get("apikey"), "sb_secret_hidden");
  assert.equal(calls[0].headers.get("authorization"), null);
});
