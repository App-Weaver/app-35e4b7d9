import { getSql } from "@/lib/db";
import { getSessionUserIds, type VerifiedSession } from "@/lib/auth/server";

let schemaPromise: Promise<boolean> | null = null;

export function sanitizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 1 || cleaned.length > 24) return null;
  return cleaned;
}

export async function ensureGameSchema(): Promise<boolean> {
  const sql = getSql();
  if (!sql) return false;
  if (!schemaPromise) {
    schemaPromise = (async () => {
      try {
        await sql`
          CREATE TABLE IF NOT EXISTS player_profiles (
            user_id TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await sql`
          CREATE TABLE IF NOT EXISTS leaderboard_scores (
            id SERIAL PRIMARY KEY,
            mode TEXT NOT NULL,
            puzzle_date TEXT NOT NULL,
            player_key TEXT NOT NULL,
            user_id TEXT,
            guest_id TEXT,
            display_name TEXT NOT NULL,
            score INTEGER NOT NULL,
            best_word TEXT NOT NULL DEFAULT '',
            best_word_score INTEGER NOT NULL DEFAULT 0,
            words_played INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (mode, puzzle_date, player_key)
          )
        `;
        await sql`
          CREATE INDEX IF NOT EXISTS idx_leaderboard_mode_date_score
          ON leaderboard_scores (mode, puzzle_date, score DESC, updated_at ASC)
        `;
        await sql`
          CREATE TABLE IF NOT EXISTS user_progress (
            user_id TEXT NOT NULL,
            puzzle_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'solved',
            score INTEGER NOT NULL DEFAULT 0,
            moves INTEGER NOT NULL DEFAULT 0,
            best_word TEXT NOT NULL DEFAULT '',
            solve_seconds INTEGER NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (user_id, puzzle_date)
          )
        `;
        return true;
      } catch (err) {
        schemaPromise = null;
        console.error("Failed to ensure game schema:", err);
        return false;
      }
    })();
  }
  return schemaPromise;
}

export async function getResolvedUserDisplayName(
  session: VerifiedSession,
): Promise<{ displayName: string; customDisplayName: string | null }> {
  const fallback =
    sanitizeDisplayName(session.user.name) ??
    sanitizeDisplayName(session.user.email?.split("@")[0]) ??
    "Wordsmith";

  const sql = getSql();
  if (!sql) return { displayName: fallback, customDisplayName: null };

  const ready = await ensureGameSchema();
  if (!ready) return { displayName: fallback, customDisplayName: null };

  const userIds = getSessionUserIds(session);
  try {
    const rows = await sql`
      SELECT display_name
      FROM player_profiles
      WHERE user_id = ANY(${userIds})
      ORDER BY updated_at DESC
      LIMIT 1
    `;
    const row = rows[0] as { display_name?: string } | undefined;
    const custom = row?.display_name ? sanitizeDisplayName(row.display_name) : null;
    return {
      displayName: custom ?? fallback,
      customDisplayName: custom,
    };
  } catch {
    return { displayName: fallback, customDisplayName: null };
  }
}
