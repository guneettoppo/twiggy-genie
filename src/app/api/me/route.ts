import { updateProfile } from "@/lib/core/users";
import { errorResponse, json, readJson, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    return json({ user });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const body = await readJson<Record<string, unknown>>(req);
    const updated = await updateProfile(user.id, {
      name: typeof body.name === "string" ? body.name : undefined,
      city: typeof body.city === "string" ? body.city : undefined,
      address: typeof body.address === "string" ? body.address : undefined,
      diet: typeof body.diet === "string" ? (body.diet as typeof user.diet) : undefined,
      allergens: body.allergens as string[] | undefined,
      budget: typeof body.budget === "number" ? body.budget : undefined,
    });
    return json({ user: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
