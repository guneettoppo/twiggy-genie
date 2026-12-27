import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { chatState, confirmations } from "@/lib/db/schema";
import { errorResponse, json, requireRequestUser } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The preview that is still waiting for the user's yes (survives a page reload). */
export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const rows = await db.select().from(chatState).where(eq(chatState.userId, user.id)).limit(1);
    const state = rows[0];
    if (!state?.pendingConfirmationId) return json({ pending: null });

    const confRows = await db.select().from(confirmations).where(eq(confirmations.id, state.pendingConfirmationId)).limit(1);
    const conf = confRows[0];
    if (!conf || conf.consumedAt || conf.expiresAt < Date.now()) {
      return json({ pending: null });
    }
    return json({
      pending: {
        confirmationId: conf.id,
        total: conf.total,
        etaMinutes: null,
        expiresAt: conf.expiresAt,
        address: conf.address,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
