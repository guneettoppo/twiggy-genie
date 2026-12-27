import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { llmConfig } from "@/lib/agent/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const counts = await db.get<{ restaurants: number; dishes: number; users: number }>(sql`
      SELECT
        (SELECT COUNT(*) FROM restaurants) AS restaurants,
        (SELECT COUNT(*) FROM dishes) AS dishes,
        (SELECT COUNT(*) FROM users) AS users
    `);
    const cfg = llmConfig();
    return Response.json({
      ok: true,
      db: "up",
      counts,
      model: cfg.label,
      modelConfigured: Boolean(cfg.apiKey),
      time: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      { ok: false, db: "down", error: err instanceof Error ? err.message : "unknown" },
      { status: 500 },
    );
  }
}
