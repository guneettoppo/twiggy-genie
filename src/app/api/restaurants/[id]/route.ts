import { getMenu } from "@/lib/core/catalog";
import { errorResponse, json, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await ctx.params;
    const url = new URL(req.url);
    const maxPrice = url.searchParams.has("maxPrice") ? Number(url.searchParams.get("maxPrice")) : undefined;
    const result = await getMenu(user, id, {
      includeBlocked: url.searchParams.get("includeBlocked") === "true",
      maxPrice,
    });
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
