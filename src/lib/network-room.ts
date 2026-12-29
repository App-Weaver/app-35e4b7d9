import type { BoardCell, Tile } from "./game-engine";

export interface NetworkPlayerInternal {
  playerKey: string;
  name: string;
  score: number;
  rack: Tile[];
}

export interface NetworkPlayedWord {
  word: string;
  score: number;
  playerName: string;
  playerIndex: number;
  turn: number;
}

export interface NetworkRoomState {
  board: BoardCell[][];
  bag: Tile[];
  players: NetworkPlayerInternal[];
  currentTurnIndex: number;
  turnNumber: number;
  consecutivePasses: number;
  lastAction: string;
  playedWords: NetworkPlayedWord[];
}

export interface NetworkRoomPublicPlayer {
  index: number;
  name: string;
  score: number;
  tileCount: number;
  isMe: boolean;
  isHost: boolean;
}

export interface NetworkRoomPublicView {
  code: string;
  status: "lobby" | "active" | "finished";
  maxPlayers: number;
  version: number;
  isHost: boolean;
  myIndex: number;
  myRack: Tile[];
  board: BoardCell[][];
  bagCount: number;
  players: NetworkRoomPublicPlayer[];
  currentTurnIndex: number;
  turnNumber: number;
  lastAction: string;
  playedWords: NetworkPlayedWord[];
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function sanitizeRoomForViewer(
  code: string,
  status: "lobby" | "active" | "finished",
  maxPlayers: number,
  version: number,
  hostPlayerKey: string,
  state: NetworkRoomState,
  viewerKey: string | null,
): NetworkRoomPublicView {
  const myIndex = viewerKey
    ? state.players.findIndex((p) => p.playerKey === viewerKey)
    : -1;
  const myRack = myIndex >= 0 ? state.players[myIndex].rack : [];

  return {
    code,
    status,
    maxPlayers,
    version,
    isHost: viewerKey !== null && hostPlayerKey === viewerKey,
    myIndex,
    myRack,
    board: state.board,
    bagCount: state.bag.length,
    players: state.players.map((p, idx) => ({
      index: idx,
      name: p.name,
      score: p.score,
      tileCount: p.rack.length,
      isMe: idx === myIndex,
      isHost: p.playerKey === hostPlayerKey,
    })),
    currentTurnIndex: state.currentTurnIndex,
    turnNumber: state.turnNumber,
    lastAction: state.lastAction,
    playedWords: state.playedWords.slice(-20),
  };
}
