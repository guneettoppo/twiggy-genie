import { getOrder } from "@/lib/core/order";
import { errorResponse, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** G3: server-sent events stream live order status into the chat UI. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await ctx.params;
    await getOrder(user, id);

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let closed = false;
    const started = Date.now();

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, data: unknown) => {
          if (closed) return;
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const tick = async () => {
          try {
            const order = await getOrder(user, id);
            send("order", order);
            if (order.status === "DELIVERED" || order.status === "CANCELED" || Date.now() - started > 115_000) {
              send("end", { reason: order.status });
              closed = true;
              if (timer) clearInterval(timer);
              controller.close();
            }
          } catch {
            closed = true;
            if (timer) clearInterval(timer);
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          }
        };
        send("open", { orderId: id });
        void tick();
        timer = setInterval(tick, 1500);
      },
      cancel() {
        closed = true;
        if (timer) clearInterval(timer);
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
  } catch (err) {
    return errorResponse(err);
  }
}
