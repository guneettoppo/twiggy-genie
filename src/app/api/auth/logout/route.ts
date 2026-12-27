import { clearCookie } from "@/lib/auth";
import { json } from "@/lib/api";

export const runtime = "nodejs";

export async function POST() {
  const res = json({ ok: true });
  res.headers.set("set-cookie", clearCookie());
  return res;
}
