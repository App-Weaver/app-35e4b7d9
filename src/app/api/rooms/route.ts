import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { createBoard, createTileBag } from "@/lib/game-engine";
import {
  generateRoomCode,
  sanitizeRoomForViewer,
  type NetworkRoomState,
} from "@/lib/network-room";
import {
  ensureGameSchema,
  getResolvedUserDisplayName,
  sanitizeDisplayName,
} from "@/lib/schema";

function sanitizeGuestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(cleaned)) return null;
  return cleaned;
}

export async function POST(request: NextRequest) {
  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json(
      {
        error:
          "Network multiplayer requires DATABASE_URL to be configured. Use Local Pass & Play or vs CPU in the meantime.",
      },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    guestId?: unknown;
    displayName?: unknown;
    maxPlayers?: unknown;
  } | null;

  const session = await getServerSession();
  let playerKey: string;
  let playerName: string;

  if (session) {
    playerKey = `user:${session.user.id}`;
    const resolved = await getResolvedUserDisplayName(session);
    playerName = sanitizeDisplayName(body?.displayName) ?? resolved.displayName;
  } else {
    const guestId = sanitizeGuestId(body?.guestId);
    if (!guestId) {
      return NextResponse.json({ error: "Missing player identity." }, { status: 400 });
    }
    playerKey = `guest:${guestId}`;
    playerName = sanitizeDisplayName(body?.displayName) ?? "Host";
  }

  const rawMax = typeof body?.maxPlayers === "number" ? Math.round(body.maxPlayers) : 5;
  const maxPlayers = Math.min(5, Math.max(2, Number.isFinite(rawMax) ? rawMax : 5));

  const state: NetworkRoomState = {
    board: createBoard(),
    bag: createTileBag(),
    players: [
      {
        playerKey,
        name: playerName,
        score: 0,
        rack: [],
      },
    ],
    currentTurnIndex: 0,
    turnNumber: 1,
    consecutivePasses: 0,
    lastAction: `${playerName} created the room`,
    playedWords: [],
  };

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode();
    try {
      await sql`
        INSERT INTO multiplayer_rooms (code, host_player_key, status, max_players, state_json, version)
        VALUES (${code}, ${playerKey}, 'lobby', ${maxPlayers}, ${JSON.stringify(state)}, 1)
      `;
      return NextResponse.json({
        ok: true,
        room: sanitizeRoomForViewer(code, "lobby", maxPlayers, 1, playerKey, state, playerKey),
      });
    } catch {
      // retry on code collision
    }
  }

  return NextResponse.json({ error: "Could not create room. Please try again." }, { status: 500 });
}
