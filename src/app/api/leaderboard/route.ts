import { NextRequest, NextResponse } from "next/server";
import { getServerSession, getSessionUserIds } from "@/lib/auth/server";
import { isValidClientDateKey } from "@/lib/date-utils";
import { getSql } from "@/lib/db";
import {
  ensureGameSchema,
  getResolvedUserDisplayName,
  sanitizeDisplayName,
} from "@/lib/schema";

const VALID_MODES = new Set(["daily", "run", "bot"]);

function sanitizeGuestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(cleaned)) return null;
  return cleaned;
}

export async function GET(request: NextRequest) {
  const modeParam = request.nextUrl.searchParams.get("mode") ?? "daily";
  const mode = VALID_MODES.has(modeParam) ? modeParam : "daily";
  const dateParam = request.nextUrl.searchParams.get("date") ?? "";
  const guestId = sanitizeGuestId(request.nextUrl.searchParams.get("guestId"));

  let puzzleDate = "all-time";
  if (mode === "daily") {
    if (!dateParam || !isValidClientDateKey(dateParam)) {
      return NextResponse.json(
        { error: "Invalid or out-of-range local puzzle date." },
        { status: 400 },
      );
    }
    puzzleDate = dateParam;
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json({
      configured: false,
      mode,
      puzzleDate,
      entries: [],
      me: null,
    });
  }

  const session = await getServerSession();
  const userIds = session ? getSessionUserIds(session) : [];

  try {
    const rows = await sql`
      SELECT
        id,
        display_name,
        score,
        best_word,
        best_word_score,
        words_played,
        user_id,
        guest_id,
        updated_at
      FROM leaderboard_scores
      WHERE mode = ${mode}
        AND puzzle_date = ${puzzleDate}
      ORDER BY score DESC, best_word_score DESC, updated_at ASC
      LIMIT 25
    `;

    const entries = rows.map((r, index) => {
      const row = r as {
        id: number;
        display_name: string;
        score: number;
        best_word: string;
        best_word_score: number;
        words_played: number;
        user_id: string | null;
        guest_id: string | null;
        updated_at: string;
      };
      const isMe =
        (row.user_id !== null && userIds.includes(row.user_id)) ||
        (row.user_id === null && guestId !== null && row.guest_id === guestId);
      return {
        rank: index + 1,
        id: row.id,
        displayName: row.display_name,
        score: row.score,
        bestWord: row.best_word,
        bestWordScore: row.best_word_score,
        wordsPlayed: row.words_played,
        isVerifiedUser: row.user_id !== null,
        isMe,
      };
    });

    return NextResponse.json({
      configured: true,
      mode,
      puzzleDate,
      entries,
      me: entries.find((e) => e.isMe) ?? null,
    });
  } catch (err) {
    console.error("Leaderboard GET error:", err);
    return NextResponse.json({ error: "Could not load leaderboard." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    mode?: unknown;
    date?: unknown;
    score?: unknown;
    bestWord?: unknown;
    bestWordScore?: unknown;
    wordsPlayed?: unknown;
    solveSeconds?: unknown;
    guestId?: unknown;
    displayName?: unknown;
  } | null;

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const mode = typeof body.mode === "string" && VALID_MODES.has(body.mode) ? body.mode : null;
  if (!mode) {
    return NextResponse.json({ error: "Invalid game mode." }, { status: 400 });
  }

  const rawDate = typeof body.date === "string" ? body.date.trim() : "";
  if (mode === "daily" && !isValidClientDateKey(rawDate)) {
    return NextResponse.json(
      { error: "Daily date must be a valid local YYYY-MM-DD within +-1 day of UTC." },
      { status: 400 },
    );
  }
  const puzzleDate = mode === "daily" ? rawDate : "all-time";

  const score = typeof body.score === "number" ? Math.round(body.score) : -1;
  if (!Number.isFinite(score) || score < 0 || score > 5000) {
    return NextResponse.json({ error: "Invalid score." }, { status: 400 });
  }

  const bestWord =
    typeof body.bestWord === "string"
      ? body.bestWord.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 15)
      : "";
  const bestWordScore =
    typeof body.bestWordScore === "number" && Number.isFinite(body.bestWordScore)
      ? Math.max(0, Math.min(1000, Math.round(body.bestWordScore)))
      : 0;
  const wordsPlayed =
    typeof body.wordsPlayed === "number" && Number.isFinite(body.wordsPlayed)
      ? Math.max(0, Math.min(100, Math.round(body.wordsPlayed)))
      : 0;
  const solveSeconds =
    typeof body.solveSeconds === "number" && Number.isFinite(body.solveSeconds)
      ? Math.max(0, Math.min(7200, Math.round(body.solveSeconds)))
      : 0;

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: "Leaderboard database is not configured yet.",
    });
  }

  const session = await getServerSession();
  let playerKey: string;
  let userId: string | null = null;
  let guestId: string | null = null;
  let displayName: string;

  if (session) {
    userId = session.user.id;
    playerKey = `user:${userId}`;
    const resolved = await getResolvedUserDisplayName(session);
    const supplied = sanitizeDisplayName(body.displayName);
    displayName = supplied ?? resolved.displayName;
    if (supplied && supplied !== resolved.customDisplayName) {
      await sql`
        INSERT INTO player_profiles (user_id, display_name, updated_at)
        VALUES (${userId}, ${supplied}, NOW())
        ON CONFLICT (user_id)
        DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = NOW()
      `;
    }
  } else {
    guestId = sanitizeGuestId(body.guestId);
    const supplied = sanitizeDisplayName(body.displayName);
    if (!guestId || !supplied) {
      return NextResponse.json(
        { error: "Enter a display name (1-24 characters) to join the leaderboard." },
        { status: 400 },
      );
    }
    playerKey = `guest:${guestId}`;
    displayName = supplied;
  }

  try {
    await sql`
      INSERT INTO leaderboard_scores (
        mode,
        puzzle_date,
        player_key,
        user_id,
        guest_id,
        display_name,
        score,
        best_word,
        best_word_score,
        words_played,
        updated_at
      )
      VALUES (
        ${mode},
        ${puzzleDate},
        ${playerKey},
        ${userId},
        ${guestId},
        ${displayName},
        ${score},
        ${bestWord},
        ${bestWordScore},
        ${wordsPlayed},
        NOW()
      )
      ON CONFLICT (mode, puzzle_date, player_key)
      DO UPDATE SET
        display_name = EXCLUDED.display_name,
        score = GREATEST(leaderboard_scores.score, EXCLUDED.score),
        best_word = CASE
          WHEN EXCLUDED.best_word_score >= leaderboard_scores.best_word_score THEN EXCLUDED.best_word
          ELSE leaderboard_scores.best_word
        END,
        best_word_score = GREATEST(leaderboard_scores.best_word_score, EXCLUDED.best_word_score),
        words_played = CASE
          WHEN EXCLUDED.score >= leaderboard_scores.score THEN EXCLUDED.words_played
          ELSE leaderboard_scores.words_played
        END,
        updated_at = NOW()
    `;

    // Record daily progress for signed-in users so /api/hub-summary stays synced
    if (userId && mode === "daily" && isValidClientDateKey(rawDate)) {
      await sql`
        INSERT INTO user_progress (
          user_id,
          puzzle_date,
          status,
          score,
          moves,
          best_word,
          solve_seconds,
          updated_at
        )
        VALUES (
          ${userId},
          ${rawDate},
          'solved',
          ${score},
          ${wordsPlayed},
          ${bestWord},
          ${solveSeconds},
          NOW()
        )
        ON CONFLICT (user_id, puzzle_date)
        DO UPDATE SET
          status = 'solved',
          score = GREATEST(user_progress.score, EXCLUDED.score),
          moves = EXCLUDED.moves,
          best_word = CASE
            WHEN EXCLUDED.score >= user_progress.score THEN EXCLUDED.best_word
            ELSE user_progress.best_word
          END,
          solve_seconds = EXCLUDED.solve_seconds,
          updated_at = NOW()
      `;
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      displayName,
      score,
    });
  } catch (err) {
    console.error("Leaderboard POST error:", err);
    return NextResponse.json({ error: "Could not submit score." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    guestId?: unknown;
    displayName?: unknown;
  } | null;

  const guestId = sanitizeGuestId(body?.guestId);
  const displayName = sanitizeDisplayName(body?.displayName);
  if (!guestId || !displayName) {
    return NextResponse.json(
      { error: "Provide a valid guest ID and display name (1-24 characters)." },
      { status: 400 },
    );
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json({ ok: true, configured: false, displayName });
  }

  try {
    await sql`
      UPDATE leaderboard_scores
      SET display_name = ${displayName}, updated_at = NOW()
      WHERE guest_id = ${guestId} AND user_id IS NULL
    `;
    return NextResponse.json({ ok: true, configured: true, displayName });
  } catch (err) {
    console.error("Leaderboard PATCH error:", err);
    return NextResponse.json({ error: "Could not update guest display name." }, { status: 500 });
  }
}
