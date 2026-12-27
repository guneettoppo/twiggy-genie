import { addToCart, cartView, clearCart, removeCartItem, updateCartItem } from "@/lib/core/cart";
import { errorResponse, json, readJson, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    return json(await cartView(user));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const body = await readJson<{
      restaurantId?: string;
      items?: { dishId: string; qty?: number; notes?: string }[];
      replaceExisting?: boolean;
    }>(req);
    if (!body.restaurantId || !Array.isArray(body.items) || body.items.length === 0) {
      return json({ code: "BAD_REQUEST", message: "restaurantId and items are required" }, { status: 400 });
    }
    return json(await addToCart(user, body.restaurantId, body.items, Boolean(body.replaceExisting)));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const body = await readJson<{ dishId?: string; qty?: number }>(req);
    if (!body.dishId || typeof body.qty !== "number") {
      return json({ code: "BAD_REQUEST", message: "dishId and qty are required" }, { status: 400 });
    }
    return json(await updateCartItem(user, body.dishId, body.qty));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const url = new URL(req.url);
    const dishId = url.searchParams.get("dishId");
    if (dishId) return json(await removeCartItem(user, dishId));
    return json(await clearCart(user));
  } catch (err) {
    return errorResponse(err);
  }
}
