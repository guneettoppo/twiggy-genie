import { cookies } from "next/headers";
import { verifyToken } from "@/lib/auth";
import { getUserById } from "@/lib/core/users";
import { AuthPanel } from "@/components/AuthPanel";
import { GenieApp } from "@/components/GenieApp";
import type { Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Page() {
  const jar = await cookies();
  const token = jar.get("twiggy_token")?.value;
  let user: Profile | null = null;

  if (token) {
    const claims = await verifyToken(token);
    if (claims) user = await getUserById(claims.sub);
  }

  if (!user) return <AuthPanel />;
  return <GenieApp initialUser={user} />;
}
