import { listOrders, placeOrder } from "@/lib/core/order";
import { errorResponse, json, readJson, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const url = new URL(req.url);
    const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : 10;
    return json({ orders: await listOrders(user, Math.max(1, Math.min(50, limit))) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const body = await readJson<{ confirmationId?: string; acknowledgeHighValue?: boolean }>(req);
    return json(
      await placeOrder(user, body.confirmationId ?? "", { acknowledgeHighValue: Boolean(body.acknowledgeHighValue) }),
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
