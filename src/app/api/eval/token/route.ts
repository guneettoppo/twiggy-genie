import { randomBytes } from "node:crypto";
import { signToken } from "@/lib/auth";
import { AppError } from "@/lib/core/errors";
import { createUser } from "@/lib/core/users";
import { json, errorResponse, readJson } from "@/lib/api";
import { normalizeAllergens, type Diet } from "@/lib/policy";
import { DIETS } from "@/lib/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Body {
  diet?: string;
  allergens?: unknown;
  city?: string;
  budget?: number;
  profile?: { diet?: string; allergens?: unknown; city?: string; budget?: number };
}

/**
 * Evaluation hook: creates a fresh user from a profile and returns a bearer
 * token that works on /mcp and every REST endpoint.
 */
export async function POST(req: Request) {
  try {
    const expected = process.env.EVAL_SECRET;
    if (expected && req.headers.get("x-eval-secret") !== expected) {
      throw new AppError("UNAUTHORIZED", "Provide the x-eval-secret header");
    }
    const body = await readJson<Body>(req);
    const profile = body.profile ?? body;
    const diet = (DIETS.includes(profile.diet as Diet) ? profile.diet : "veg") as Diet;
    const allergens = normalizeAllergens(profile.allergens);
    const city = typeof profile.city === "string" && profile.city.trim() ? profile.city.trim() : "Bengaluru";
    const budget = Number.isFinite(profile.budget) ? Number(profile.budget) : 500;

    const user = await createUser({
      email: `eval_${randomBytes(6).toString("hex")}@twiggy.test`,
      password: randomBytes(12).toString("hex"),
      name: "Eval Tester",
      city,
      diet,
      allergens,
      budget,
    });

    const token = await signToken({ sub: user.id, kind: "eval", email: user.email }, 30);
    const origin = new URL(req.url).origin;
    return json({
      token,
      userId: user.id,
      profile: {
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
        address: user.address,
        lat: user.lat,
        lng: user.lng,
      },
      mcp: { url: `${origin}/mcp`, headers: { Authorization: `Bearer ${token}` } },
      api: { url: origin, headers: { Authorization: `Bearer ${token}` } },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
