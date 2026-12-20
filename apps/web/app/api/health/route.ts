import { db, sql } from "@repo/database";

export const dynamic = "force-dynamic";

/**
 * Health check for Docker / reverse proxies: 200 when the app can reach
 * Postgres, 503 when it can't. Returns no data beyond ok/not ok.
 */
export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[health] database check failed:", error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
