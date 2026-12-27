import { NextRequest, NextResponse } from "next/server";
import { getServerSession, getSessionUserIds } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import type { GameProgressReport } from "@/lib/hub-bridge";
import { ensureGameSchema } from "@/lib/schema";

export async function GET(req: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json(
      { synced: false, reason: "unauthorized", reports: [] as GameProgressReport[] },
      { status: 401 },
    );
  }

  const rawDays = Number(req.nextUrl.searchParams.get("days") ?? 14);
  const days = Number.isFinite(rawDays) ? Math.min(60, Math.max(1, Math.floor(rawDays))) : 14;

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json({
      synced: true,
      days,
      reports: [] as GameProgressReport[],
    });
  }

  const userIds = getSessionUserIds(session);
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  try {
    const rows = await sql`
      SELECT
        puzzle_date,
        status,
        MAX(score) AS score,
        MAX(moves) AS moves,
        MAX(best_word) AS best_word,
        MAX(solve_seconds) AS solve_seconds,
        MAX(updated_at) AS updated_at
      FROM user_progress
      WHERE user_id = ANY(${userIds})
        AND puzzle_date >= ${cutoff}
      GROUP BY puzzle_date, status
      ORDER BY puzzle_date DESC
    `;

    const reports: GameProgressReport[] = rows.map((r) => {
      const row = r as {
        puzzle_date: string;
        status: string;
        score: number;
        moves: number;
        best_word: string;
        solve_seconds: number;
        updated_at: string | Date;
      };
      const status =
        row.status === "solved"
          ? "solved"
          : row.status === "in-progress"
            ? "in-progress"
            : "unplayed";
      return {
        date: row.puzzle_date,
        status,
        summaryNote: row.best_word
          ? `Scored ${row.score} pts (Best: ${row.best_word})`
          : `Scored ${row.score} pts`,
        metrics: {
          score: Number(row.score) || 0,
          moves: Number(row.moves) || 0,
          solveSeconds: Number(row.solve_seconds) || 0,
        },
        updatedAt:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : String(row.updated_at),
      };
    });

    return NextResponse.json({
      synced: true,
      days,
      reports,
    });
  } catch (err) {
    console.error("hub-summary query error:", err);
    return NextResponse.json({
      synced: true,
      days,
      reports: [] as GameProgressReport[],
    });
  }
}
