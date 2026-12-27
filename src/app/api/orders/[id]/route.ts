import { getOrder } from "@/lib/core/order";
import { errorResponse, json, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await ctx.params;
    return json(await getOrder(user, id));
  } catch (err) {
    return errorResponse(err);
  }
}
