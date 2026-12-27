import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

const DEV_SECRET = "twiggy-dev-secret-do-not-use-in-production-0001";

export function authSecret(): Uint8Array {
  const s = process.env.AUTH_SECRET ?? (process.env.NODE_ENV === "production" ? "" : DEV_SECRET);
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export interface TokenClaims {
  sub: string;
  kind: "session" | "eval";
  email: string;
}

export async function signToken(claims: TokenClaims, days = 7): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer("twiggy")
    .setExpirationTime(`${days}d`)
    .sign(authSecret());
}

export async function verifyToken(token: string): Promise<TokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, authSecret(), { issuer: "twiggy" });
    if (typeof payload.sub !== "string") return null;
    return { sub: payload.sub, kind: (payload.kind as TokenClaims["kind"]) ?? "session", email: String(payload.email ?? "") };
  } catch {
    return null;
  }
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

export function cookieToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)twiggy_token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Bearer wins so an MCP client can never be silently upgraded to a browser session. */
export function requestToken(req: Request): string | null {
  return bearerToken(req) ?? cookieToken(req);
}

export function sessionCookie(token: string, maxAgeDays = 7): string {
  const maxAge = maxAgeDays * 24 * 60 * 60;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `twiggy_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearCookie(): string {
  return "twiggy_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
}
