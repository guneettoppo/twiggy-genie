import { cancelOrder } from "@/lib/core/order";
import { errorResponse, json, readJson, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await ctx.params;
    const body = await readJson<{ reason?: string }>(req).catch(() => ({ reason: undefined }));
    return json(await cancelOrder(user, id, body?.reason));
  } catch (err) {
    return errorResponse(err);
  }
}
