import { signToken, sessionCookie } from "@/lib/auth";
import { createUser } from "@/lib/core/users";
import { errorResponse, json, readJson } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await readJson<{
      email?: string;
      password?: string;
      name?: string;
      city?: string;
      address?: string;
      diet?: string;
      allergens?: unknown;
      budget?: number;
    }>(req);
    if (!body.email || !body.password) {
      return json({ code: "BAD_REQUEST", message: "Email and password are required" }, { status: 400 });
    }
    const user = await createUser({
      email: body.email,
      password: body.password,
      name: body.name ?? "Twiggy Diner",
      city: body.city,
      address: body.address,
      diet: body.diet,
      allergens: body.allergens,
      budget: body.budget,
    });
    const token = await signToken({ sub: user.id, kind: "session", email: user.email }, 7);
    const res = json({ user, token });
    res.headers.set("set-cookie", sessionCookie(token));
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
