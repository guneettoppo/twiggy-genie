import { sessionCookie, signToken, verifyPassword } from "@/lib/auth";
import { getUserByEmail, toProfile } from "@/lib/core/users";
import { errorResponse, json, readJson } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await readJson<{ email?: string; password?: string }>(req);
    if (!body.email || !body.password) {
      return json({ code: "BAD_REQUEST", message: "Email and password are required" }, { status: 400 });
    }
    const row = await getUserByEmail(body.email);
    if (!row || !verifyPassword(body.password, row.passwordHash)) {
      return json({ code: "UNAUTHORIZED", message: "Email or password is incorrect" }, { status: 401 });
    }
    const profile = toProfile(row);
    const token = await signToken({ sub: profile.id, kind: "session", email: profile.email }, 7);
    const res = json({ user: profile, token });
    res.headers.set("set-cookie", sessionCookie(token));
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
