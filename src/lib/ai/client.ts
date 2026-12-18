import { env } from "../config.ts";
import type { Config } from "../config.ts";
import { errorText, requestJson, ServiceError } from "../http.ts";

/** Free-tier defaults, checked December 2026. Both can be changed without touching code. */
export const geminiModel = () => env("GEMINI_MODEL") || "gemini-3.5-flash-lite";
export const groqModel = () => env("GROQ_MODEL") || "openai/gpt-oss-120b";

export class AiUnavailable extends Error {
  name = "AiUnavailable";
}

type AiKeys = Pick<Config, "GEMINI_API_KEY" | "GROQ_API_KEY">;

async function gemini(key: string, system: string, user: string): Promise<string> {
  const r = await requestJson<{ candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] }>(
    "Gemini",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
    30000,
  );
  return (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
}

async function groq(key: string, system: string, user: string): Promise<string> {
  const r = await requestJson<{ choices?: { message?: { content?: string } }[] }>(
    "Groq",
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: groqModel(),
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
      }),
    },
    30000,
  );
  return r.choices?.[0]?.message?.content ?? "";
}

export function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v: unknown = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Asks Gemini, then Groq if Gemini fails or answers with something unusable. */
export async function askJson<T>(
  keys: AiKeys, system: string, user: string, accept: (json: Record<string, unknown>) => T | null,
): Promise<{ value: T; provider: "gemini" | "groq" }> {
  const options = [
    ["gemini", keys.GEMINI_API_KEY, gemini],
    ["groq", keys.GROQ_API_KEY, groq],
  ] as const;
  const problems: string[] = [];
  for (const [provider, key, ask] of options) {
    if (!key) continue;
    try {
      const json = parseJson(await ask(key, system, user));
      const value = json && accept(json);
      if (value) return { value, provider };
      problems.push(`${provider} returned an unusable answer`);
    } catch (e) {
      if (!(e instanceof ServiceError)) throw e;
      problems.push(errorText(e));
    }
  }
  throw new AiUnavailable(problems.join("; ") || "No AI key is configured");
}
