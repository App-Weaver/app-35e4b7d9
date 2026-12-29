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
            elo_rating INTEGER NOT NULL DEFAULT 1200,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await sql`
          ALTER TABLE player_profiles
          ADD COLUMN IF NOT EXISTS elo_rating INTEGER NOT NULL DEFAULT 1200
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
        await sql`
          CREATE TABLE IF NOT EXISTS multiplayer_rooms (
            code TEXT PRIMARY KEY,
            host_player_key TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'lobby',
            max_players INTEGER NOT NULL DEFAULT 5,
            state_json TEXT NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
): Promise<{ displayName: string; customDisplayName: string | null; eloRating: number }> {
  const fallback =
    sanitizeDisplayName(session.user.name) ??
    sanitizeDisplayName(session.user.email?.split("@")[0]) ??
    "Wordsmith";

  const sql = getSql();
  if (!sql) return { displayName: fallback, customDisplayName: null, eloRating: 1200 };

  const ready = await ensureGameSchema();
  if (!ready) return { displayName: fallback, customDisplayName: null, eloRating: 1200 };

  const userIds = getSessionUserIds(session);
  try {
    const rows = await sql`
      SELECT display_name, elo_rating
      FROM player_profiles
      WHERE user_id = ANY(${userIds})
      ORDER BY updated_at DESC
      LIMIT 1
    `;
    const row = rows[0] as { display_name?: string; elo_rating?: number } | undefined;
    const custom = row?.display_name ? sanitizeDisplayName(row.display_name) : null;
    const elo =
      typeof row?.elo_rating === "number" && Number.isFinite(row.elo_rating)
        ? Math.max(400, Math.min(3500, Math.round(row.elo_rating)))
        : 1200;
    return {
      displayName: custom ?? fallback,
      customDisplayName: custom,
      eloRating: elo,
    };
  } catch {
    return { displayName: fallback, customDisplayName: null, eloRating: 1200 };
  }
}
