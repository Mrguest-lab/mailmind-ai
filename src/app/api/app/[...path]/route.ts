import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { handleApi } from "@/lib/api.ts";
import { UserError } from "@/lib/http.ts";
import { errorResponse, getContext, sameOrigin } from "@/lib/server.ts";

export const maxDuration = 60;

async function handle(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const context = await getContext(req);
    if (!context) throw new UserError("Please sign in.", 401);
    let body: Record<string, unknown> = {};
    if (req.method !== "GET") {
      if (!sameOrigin(req)) throw new UserError("Request refused.", 403);
      const raw = await req.text();
      if (raw.length > 50_000) throw new UserError("That is too large.", 413);
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          throw new UserError("Request could not be read.");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new UserError("Request could not be read.");
      }
    }
    return NextResponse.json(await handleApi(context, { method: req.method, path: (await params).path, query: req.nextUrl.searchParams, body }));
  } catch (e) {
    return errorResponse(e);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
