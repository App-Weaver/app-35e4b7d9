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

  const { displayName, customDisplayName } = await getResolvedUserDisplayName(session);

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
    },
  });
}

export async function PUT(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Sign in to update your account display name." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { displayName?: unknown } | null;
  const sanitized = sanitizeDisplayName(body?.displayName);
  if (!sanitized) {
    return NextResponse.json(
      { error: "Display name must be 1 to 24 characters." },
      { status: 400 },
    );
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json(
      { error: "Database is not configured yet. Display name could not be saved." },
      { status: 503 },
    );
  }

  const userIds = getSessionUserIds(session);

  try {
    await sql`
      INSERT INTO player_profiles (user_id, display_name, updated_at)
      VALUES (${session.user.id}, ${sanitized}, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = NOW()
    `;

    // Reflect updated display name immediately across all leaderboard entries for linked accounts
    await sql`
      UPDATE leaderboard_scores
      SET display_name = ${sanitized}, updated_at = NOW()
      WHERE user_id = ANY(${userIds})
    `;

    return NextResponse.json({
      ok: true,
      displayName: sanitized,
    });
  } catch (err) {
    console.error("Failed to save display name:", err);
    return NextResponse.json({ error: "Could not save display name." }, { status: 500 });
  }
}
