import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import {
  evaluatePlacement,
  RACK_SIZE,
  type PlacedTile,
  type Tile,
} from "@/lib/game-engine";
import {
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

function normalizeCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return null;
  return code;
}

function drawTiles(bag: Tile[], count: number): { drawn: Tile[]; rest: Tile[] } {
  const n = Math.min(count, bag.length);
  return { drawn: bag.slice(0, n), rest: bag.slice(n) };
}

async function resolveCallerKey(
  guestIdParam: unknown,
  displayNameParam: unknown,
): Promise<{ playerKey: string | null; displayName: string }> {
  const session = await getServerSession();
  if (session) {
    const resolved = await getResolvedUserDisplayName(session);
    return {
      playerKey: `user:${session.user.id}`,
      displayName: sanitizeDisplayName(displayNameParam) ?? resolved.displayName,
    };
  }
  const guestId = sanitizeGuestId(guestIdParam);
  return {
    playerKey: guestId ? `guest:${guestId}` : null,
    displayName: sanitizeDisplayName(displayNameParam) ?? "Player",
  };
}

interface RoomRow {
  code: string;
  host_player_key: string;
  status: "lobby" | "active" | "finished";
  max_players: number;
  state_json: string;
  version: number;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await context.params;
  const code = normalizeCode(rawCode);
  if (!code) {
    return NextResponse.json({ error: "Invalid room code." }, { status: 400 });
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json(
      { error: "Network multiplayer database is not configured." },
      { status: 503 },
    );
  }

  const guestId = request.nextUrl.searchParams.get("guestId");
  const { playerKey } = await resolveCallerKey(guestId, null);

  const rows = await sql`
    SELECT code, host_player_key, status, max_players, state_json, version
    FROM multiplayer_rooms
    WHERE code = ${code}
    LIMIT 1
  `;
  const row = rows[0] as RoomRow | undefined;
  if (!row) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const state = JSON.parse(row.state_json) as NetworkRoomState;
  return NextResponse.json({
    ok: true,
    room: sanitizeRoomForViewer(
      row.code,
      row.status,
      row.max_players,
      row.version,
      row.host_player_key,
      state,
      playerKey,
    ),
  });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await context.params;
  const code = normalizeCode(rawCode);
  if (!code) {
    return NextResponse.json({ error: "Invalid room code." }, { status: 400 });
  }

  const sql = getSql();
  if (!sql || !(await ensureGameSchema())) {
    return NextResponse.json(
      { error: "Network multiplayer database is not configured." },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    guestId?: unknown;
    displayName?: unknown;
    placements?: unknown;
    swapIds?: unknown;
  } | null;

  const action = typeof body?.action === "string" ? body.action : "";
  const { playerKey, displayName } = await resolveCallerKey(body?.guestId, body?.displayName);
  if (!playerKey) {
    return NextResponse.json({ error: "Missing player identity." }, { status: 400 });
  }

  const rows = await sql`
    SELECT code, host_player_key, status, max_players, state_json, version
    FROM multiplayer_rooms
    WHERE code = ${code}
    LIMIT 1
  `;
  const row = rows[0] as RoomRow | undefined;
  if (!row) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const state = JSON.parse(row.state_json) as NetworkRoomState;
  let nextStatus: "lobby" | "active" | "finished" = row.status;

  if (action === "join") {
    const existingIdx = state.players.findIndex((p) => p.playerKey === playerKey);
    if (existingIdx >= 0) {
      if (sanitizeDisplayName(body?.displayName)) {
        state.players[existingIdx].name = displayName;
      }
    } else {
      if (row.status !== "lobby") {
        return NextResponse.json({ error: "Match has already started." }, { status: 409 });
      }
      if (state.players.length >= row.max_players) {
        return NextResponse.json(
          { error: `Room is full (max ${row.max_players} players).` },
          { status: 409 },
        );
      }
      state.players.push({
        playerKey,
        name: displayName,
        score: 0,
        rack: [],
      });
      state.lastAction = `${displayName} joined the room`;
    }
  } else if (action === "start") {
    if (row.host_player_key !== playerKey) {
      return NextResponse.json({ error: "Only the host can start the match." }, { status: 403 });
    }
    if (row.status !== "lobby") {
      return NextResponse.json({ error: "Match already started." }, { status: 409 });
    }
    if (state.players.length < 2) {
      return NextResponse.json(
        { error: "Wait for at least 1 other player to join." },
        { status: 400 },
      );
    }
    let remainingBag = [...state.bag];
    for (const p of state.players) {
      const { drawn, rest } = drawTiles(remainingBag, RACK_SIZE);
      p.rack = drawn;
      remainingBag = rest;
    }
    state.bag = remainingBag;
    state.currentTurnIndex = 0;
    state.turnNumber = 1;
    state.consecutivePasses = 0;
    state.lastAction = `Match started — ${state.players[0].name}'s turn`;
    nextStatus = "active";
  } else if (action === "play" || action === "swap" || action === "pass") {
    if (row.status !== "active") {
      return NextResponse.json({ error: "Match is not active." }, { status: 409 });
    }
    const playerIdx = state.players.findIndex((p) => p.playerKey === playerKey);
    if (playerIdx < 0 || playerIdx !== state.currentTurnIndex) {
      return NextResponse.json({ error: "It is not your turn." }, { status: 409 });
    }
    const player = state.players[playerIdx];

    if (action === "play") {
      const rawPlacements = Array.isArray(body?.placements) ? body.placements : [];
      const rackById = new Map(player.rack.map((t) => [t.id, t]));
      const verifiedPlacements: PlacedTile[] = [];
      const usedIds = new Set<string>();

      for (const item of rawPlacements) {
        if (!item || typeof item !== "object") {
          return NextResponse.json({ error: "Invalid placement." }, { status: 400 });
        }
        const rec = item as { row?: unknown; col?: unknown; tile?: { id?: unknown; assignedLetter?: unknown } };
        const r = typeof rec.row === "number" ? Math.floor(rec.row) : -1;
        const c = typeof rec.col === "number" ? Math.floor(rec.col) : -1;
        const tid = typeof rec.tile?.id === "string" ? rec.tile.id : "";
        const rackTile = rackById.get(tid);
        if (!rackTile || usedIds.has(tid)) {
          return NextResponse.json({ error: "Tile not in your rack." }, { status: 400 });
        }
        usedIds.add(tid);
        const assigned =
          rackTile.isBlank && typeof rec.tile?.assignedLetter === "string"
            ? rec.tile.assignedLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1)
            : undefined;
        verifiedPlacements.push({
          row: r,
          col: c,
          tile: rackTile.isBlank ? { ...rackTile, assignedLetter: assigned } : rackTile,
        });
      }

      const evaluation = evaluatePlacement(state.board, verifiedPlacements);
      if (!evaluation.valid) {
        return NextResponse.json(
          { error: evaluation.reason || "Invalid word placement." },
          { status: 400 },
        );
      }

      for (const p of verifiedPlacements) {
        state.board[p.row][p.col] = {
          ...state.board[p.row][p.col],
          tile: p.tile,
          owner: player.playerKey,
          ownerIndex: playerIdx,
          turnPlaced: state.turnNumber,
        };
      }

      const kept = player.rack.filter((t) => !usedIds.has(t.id));
      const { drawn, rest } = drawTiles(state.bag, RACK_SIZE - kept.length);
      player.rack = [...kept, ...drawn];
      state.bag = rest;
      player.score += evaluation.totalScore;
      state.consecutivePasses = 0;

      const mainWord = evaluation.words[0]?.word ?? "WORD";
      state.playedWords.push({
        word: mainWord,
        score: evaluation.totalScore,
        playerName: player.name,
        playerIndex: playerIdx,
        turn: state.turnNumber,
      });
      state.lastAction = `${player.name} played ${mainWord} (+${evaluation.totalScore})`;

      if (state.bag.length === 0 && player.rack.length === 0) {
        nextStatus = "finished";
        state.lastAction = `${player.name} went out with ${mainWord} (+${evaluation.totalScore})!`;
      } else {
        state.currentTurnIndex = (state.currentTurnIndex + 1) % state.players.length;
        if (state.currentTurnIndex === 0) state.turnNumber += 1;
      }
    } else if (action === "swap") {
      const ids = Array.isArray(body?.swapIds)
        ? body.swapIds.filter((x): x is string => typeof x === "string")
        : [];
      const swapSet = new Set(ids);
      const toReturn = player.rack.filter((t) => swapSet.has(t.id));
      if (toReturn.length === 0 || state.bag.length === 0) {
        return NextResponse.json({ error: "Select tiles to swap." }, { status: 400 });
      }
      const kept = player.rack.filter((t) => !swapSet.has(t.id));
      const { drawn, rest } = drawTiles(state.bag, toReturn.length);
      const newBag = [...rest, ...toReturn];
      for (let i = newBag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [newBag[i], newBag[j]] = [newBag[j], newBag[i]];
      }
      player.rack = [...kept, ...drawn];
      state.bag = newBag;
      state.consecutivePasses = 0;
      state.lastAction = `${player.name} swapped ${toReturn.length} tile${toReturn.length === 1 ? "" : "s"}`;
      state.currentTurnIndex = (state.currentTurnIndex + 1) % state.players.length;
      if (state.currentTurnIndex === 0) state.turnNumber += 1;
    } else if (action === "pass") {
      state.consecutivePasses += 1;
      state.lastAction = `${player.name} passed`;
      if (state.consecutivePasses >= state.players.length * 2) {
        nextStatus = "finished";
        state.lastAction = "All players passed twice — match complete!";
      } else {
        state.currentTurnIndex = (state.currentTurnIndex + 1) % state.players.length;
        if (state.currentTurnIndex === 0) state.turnNumber += 1;
      }
    }
  } else {
    return NextResponse.json({ error: "Unknown room action." }, { status: 400 });
  }

  const nextVersion = row.version + 1;
  const updated = await sql`
    UPDATE multiplayer_rooms
    SET
      status = ${nextStatus},
      state_json = ${JSON.stringify(state)},
      version = ${nextVersion},
      updated_at = NOW()
    WHERE code = ${code} AND version = ${row.version}
    RETURNING version
  `;

  if (updated.length === 0) {
    return NextResponse.json(
      { error: "Room state updated by another player. Please retry." },
      { status: 409 },
    );
  }

  return NextResponse.json({
    ok: true,
    room: sanitizeRoomForViewer(
      code,
      nextStatus,
      row.max_players,
      nextVersion,
      row.host_player_key,
      state,
      playerKey,
    ),
  });
}
