import { NextRequest, NextResponse } from "next/server";
import { getServerSession, getSessionUserIds, isNeonAuthConfigured } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import {
  ensureGameSchema,
  getResolvedUserDisplayName,
  sanitizeDisplayName,
} from "@/lib/schema";

export async function GET() {
  const session = await getServerSession();
  const dbConfigured = Boolean(getSql());
  const authConfigured = isNeonAuthConfigured();

  if (!session) {
    return NextResponse.json({
      authenticated: false,
      authConfigured,
      dbConfigured,
      user: null,
    });
  }

  const { displayName, customDisplayName, eloRating } = await getResolvedUserDisplayName(session);

  return NextResponse.json({
    authenticated: true,
    authConfigured,
    dbConfigured,
    user: {
      id: session.user.id,
      email: session.user.email,
      accountName: session.user.name,
      displayName,
      customDisplayName,
      eloRating,
    },
  });
}

export async function PUT(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Sign in to update your profile." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    displayName?: unknown;
    eloRating?: unknown;
  } | null;

  const hasName = body?.displayName !== undefined;
  const hasElo = body?.eloRating !== undefined;
  if (!hasName && !hasElo) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  const sanitizedName = hasName ? sanitizeDisplayName(body?.displayName) : null;
  if (hasName && !sanitizedName) {
    return NextResponse.json(
      { error: "Display name must be 1 to 24 characters." },
      { status: 400 },
    );
  }

  const parsedElo =
    hasElo && typeof body?.eloRating === "number" && Number.isFinite(body.eloRating)
      ? Math.max(400, Math.min(3500, Math.round(body.eloRating)))
      : null;
  if (hasElo && parsedElo === null) {
    return NextResponse.json({ error: "Invalid Elo rating." }, { status: 400 });
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json(
      { error: "Database is not configured yet. Profile could not be saved." },
      { status: 503 },
    );
  }

  const userIds = getSessionUserIds(session);
  const current = await getResolvedUserDisplayName(session);
  const finalName = sanitizedName ?? current.displayName;
  const finalElo = parsedElo ?? current.eloRating;

  try {
    await sql`
      INSERT INTO player_profiles (user_id, display_name, elo_rating, updated_at)
      VALUES (${session.user.id}, ${finalName}, ${finalElo}, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET
        display_name = EXCLUDED.display_name,
        elo_rating = EXCLUDED.elo_rating,
        updated_at = NOW()
    `;

    if (sanitizedName) {
      await sql`
        UPDATE leaderboard_scores
        SET display_name = ${sanitizedName}, updated_at = NOW()
        WHERE user_id = ANY(${userIds})
      `;
    }

    return NextResponse.json({
      ok: true,
      displayName: finalName,
      eloRating: finalElo,
    });
  } catch (err) {
    console.error("Failed to save profile:", err);
    return NextResponse.json({ error: "Could not save profile." }, { status: 500 });
  }
}
