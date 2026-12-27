import { runGenie, type ChatTurn, type GenieEvent } from "@/lib/agent/run";
import { AppError } from "@/lib/core/errors";
import { errorResponse, readJson, requireRequestUser } from "@/lib/api";
import type { Profile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  let user: Profile;
  try {
    user = await requireRequestUser(req);
  } catch (err) {
    return errorResponse(err);
  }

  let body: { message?: string; history?: ChatTurn[]; name?: string };
  try {
    body = await readJson(req);
  } catch (err) {
    return errorResponse(err);
  }

  const message = (body.message ?? "").trim();
  if (!message) return errorResponse(new AppError("BAD_REQUEST", "message is required"));
  if (message.length > 2000) return errorResponse(new AppError("BAD_REQUEST", "message is too long (max 2000 chars)"));
  const history = Array.isArray(body.history) ? body.history.slice(-10) : [];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (ev: GenieEvent | { type: "done_marker" }) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        await runGenie({
          profile: user,
          history,
          userMessage: message,
          signal: req.signal,
          onEvent: (ev) => send(ev),
        });
      } catch (err) {
        send({
          type: "error",
          message: err instanceof AppError ? err.message : err instanceof Error ? err.message : "Something broke",
          code: err instanceof AppError ? err.code : "UPSTREAM",
        });
      } finally {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          } catch {
            /* client went away */
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
