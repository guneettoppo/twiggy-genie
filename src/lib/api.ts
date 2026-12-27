import { requestToken, verifyToken } from "@/lib/auth";
import { AppError } from "@/lib/core/errors";
import { getUserById } from "@/lib/core/users";
import type { Profile } from "@/lib/types";

export async function requireRequestUser(req: Request): Promise<Profile> {
  const token = requestToken(req);
  if (!token) throw new AppError("UNAUTHORIZED", "Sign in to continue");
  const claims = await verifyToken(token);
  if (!claims) throw new AppError("UNAUTHORIZED", "Session expired — sign in again");
  const user = await getUserById(claims.sub);
  if (!user) throw new AppError("UNAUTHORIZED", "Account not found");
  return user;
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, init);
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    return Response.json(err.toJSON(), { status: err.status });
  }
  console.error("[api]", err);
  return Response.json(
    { code: "UPSTREAM", message: err instanceof Error ? err.message : "Unexpected error" },
    { status: 500 },
  );
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object") throw new AppError("BAD_REQUEST", "Expected a JSON object body");
    return body as T;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("BAD_REQUEST", "Body must be valid JSON");
  }
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}
