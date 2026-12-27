import { previewOrder } from "@/lib/core/order";
import { errorResponse, json, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    return json(await previewOrder(user));
  } catch (err) {
    return errorResponse(err);
  }
}
