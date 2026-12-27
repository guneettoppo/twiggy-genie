import { searchRestaurants } from "@/lib/core/catalog";
import { errorResponse, json, requireRequestUser } from "@/lib/api";
import type { Diet } from "@/lib/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const url = new URL(req.url);
    const num = (k: string) => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : undefined);
    const result = await searchRestaurants(user, {
      query: url.searchParams.get("query") ?? undefined,
      city: url.searchParams.get("city") ?? undefined,
      cuisine: url.searchParams.get("cuisine") ?? undefined,
      maxDishPrice: num("maxDishPrice") ?? num("maxPrice"),
      maxEtaMinutes: num("maxEtaMinutes") ?? num("maxEta"),
      minRating: num("minRating"),
      spiceMin: num("spiceMin"),
      spiceMax: num("spiceMax"),
      diet: (url.searchParams.get("diet") as Diet | null) ?? undefined,
      sort: (url.searchParams.get("sort") as "relevance" | "rating" | "eta" | "price" | null) ?? undefined,
      includeClosed: url.searchParams.get("includeClosed") === "true",
      limit: num("limit"),
      dishesPerRestaurant: num("dishesPerRestaurant"),
    });
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
