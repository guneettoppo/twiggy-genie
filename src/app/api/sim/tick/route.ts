import { tickSimulator } from "@/lib/core/order";
import { errorResponse, json, readJson, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Demo lever for the order-status simulator (judges' "advance time" button). */
export async function POST(req: Request) {
  try {
    await requireRequestUser(req);
    const body = await readJson<{ seconds?: number }>(req).catch(() => ({ seconds: 30 }));
    const seconds = Math.max(1, Math.min(600, Number(body?.seconds ?? 30)));
    return json(await tickSimulator(seconds));
  } catch (err) {
    return errorResponse(err);
  }
}
