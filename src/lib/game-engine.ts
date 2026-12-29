import { getWordSet, isValidWord } from "./dictionary";

export const BOARD_SIZE = 15;
export const CENTER = 7;
export const RACK_SIZE = 7;

export type GameMode = "daily" | "run" | "bot" | "local" | "network";
export type BonusType = "NM" | "DL" | "TL" | "DW" | "TW" | "ST";

export type CpuDifficultyId = "novice" | "club" | "expert" | "grandmaster";

export interface CpuDifficultyDef {
  id: CpuDifficultyId;
  name: string;
  elo: number;
  tagline: string;
}

export const CPU_DIFFICULTIES: CpuDifficultyDef[] = [
  { id: "novice", name: "Novice", elo: 800, tagline: "Short, casual words" },
  { id: "club", name: "Club", elo: 1200, tagline: "Balanced everyday play" },
  { id: "expert", name: "Expert", elo: 1600, tagline: "Strong hooks & bonuses" },
  { id: "grandmaster", name: "Grandmaster", elo: 2000, tagline: "Optimal high-score play" },
];

export function getCpuDifficulty(id: CpuDifficultyId): CpuDifficultyDef {
  return CPU_DIFFICULTIES.find((d) => d.id === id) ?? CPU_DIFFICULTIES[1];
}

export interface Tile {
  id: string;
  letter: string; // "A".."Z" or "" for blank wildcard
  points: number;
  isBlank?: boolean;
  assignedLetter?: string; // chosen letter when blank is placed
}

export interface PlacedTile {
  row: number;
  col: number;
  tile: Tile;
}

export interface BoardCell {
  bonus: BonusType;
  tile: Tile | null;
  owner?: string; // "player" | "bot" | player id like "p0", "cpu1", etc.
  ownerIndex?: number; // 0..4 for color-coded player tints
  turnPlaced?: number;
}

export type PerkId =
  | "vowel_cascade"
  | "cross_fire"
  | "heavyweight"
  | "longshot"
  | "cornerstone"
  | "edge_runner"
  | "momentum"
  | "wild_alchemy";

export interface PerkDef {
  id: PerkId;
  name: string;
  shortDesc: string;
  badge: string;
}

export const PERK_CATALOG: PerkDef[] = [
  {
    id: "vowel_cascade",
    name: "Vowel Cascade",
    shortDesc: "+2 pts for every vowel in your main word",
    badge: "AEIOU",
  },
  {
    id: "cross_fire",
    name: "Cross-Fire",
    shortDesc: "Cross-words score 2x points",
    badge: "2x CROSS",
  },
  {
    id: "heavyweight",
    name: "Heavyweight",
    shortDesc: "Tiles worth 4+ pts gain +3 bonus each",
    badge: "4+ PTS",
  },
  {
    id: "longshot",
    name: "Longshot",
    shortDesc: "Words of 5+ letters earn +12 bonus pts",
    badge: "5+ LEN",
  },
  {
    id: "cornerstone",
    name: "Cornerstone",
    shortDesc: "Triggering any DL or TL adds +5 bonus pts",
    badge: "DL / TL",
  },
  {
    id: "edge_runner",
    name: "Edge Runner",
    shortDesc: "Playing on any outer border adds +7 bonus pts",
    badge: "BORDER",
  },
  {
    id: "momentum",
    name: "Momentum",
    shortDesc: "Consecutive scoring turns add +3/+6/+9/+12",
    badge: "STREAK",
  },
  {
    id: "wild_alchemy",
    name: "Wild Alchemy",
    shortDesc: "Turns 1 rack tile into a Wildcard & +6 on use",
    badge: "WILD",
  },
];

export const LETTER_VALUES: Record<string, number> = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1,
  J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1,
  S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10, "": 0,
};

// Official standard 100-tile English Scrabble distribution
const TILE_DISTRIBUTION: Array<[string, number]> = [
  ["A", 9], ["B", 2], ["C", 2], ["D", 4], ["E", 12], ["F", 2],
  ["G", 3], ["H", 2], ["I", 9], ["J", 1], ["K", 1], ["L", 4],
  ["M", 2], ["N", 6], ["O", 8], ["P", 2], ["Q", 1], ["R", 6],
  ["S", 4], ["T", 6], ["U", 4], ["V", 2], ["W", 2], ["X", 1],
  ["Y", 2], ["Z", 1], ["", 2],
];

const VOWELS = new Set(["A", "E", "I", "O", "U"]);

export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Official 15x15 Scrabble premium square layout.
 */
export function createBoard(): BoardCell[][] {
  const layout: BonusType[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => "NM" as BonusType),
  );

  // Center Star (Double Word)
  layout[CENTER][CENTER] = "ST";

  // 8 Triple Word squares
  const twCoords: Array<[number, number]> = [
    [0, 0], [0, 7], [0, 14],
    [7, 0], [7, 14],
    [14, 0], [14, 7], [14, 14],
  ];
  for (const [r, c] of twCoords) layout[r][c] = "TW";

  // 16 Double Word squares (diagonals)
  const dwCoords: Array<[number, number]> = [
    [1, 1], [2, 2], [3, 3], [4, 4],
    [1, 13], [2, 12], [3, 11], [4, 10],
    [13, 1], [12, 2], [11, 3], [10, 4],
    [13, 13], [12, 12], [11, 11], [10, 10],
  ];
  for (const [r, c] of dwCoords) layout[r][c] = "DW";

  // 12 Triple Letter squares
  const tlCoords: Array<[number, number]> = [
    [1, 5], [1, 9],
    [5, 1], [5, 5], [5, 9], [5, 13],
    [9, 1], [9, 5], [9, 9], [9, 13],
    [13, 5], [13, 9],
  ];
  for (const [r, c] of tlCoords) layout[r][c] = "TL";

  // 24 Double Letter squares
  const dlCoords: Array<[number, number]> = [
    [0, 3], [0, 11],
    [2, 6], [2, 8],
    [3, 0], [3, 7], [3, 14],
    [6, 2], [6, 6], [6, 8], [6, 12],
    [7, 3], [7, 11],
    [8, 2], [8, 6], [8, 8], [8, 12],
    [11, 0], [11, 7], [11, 14],
    [12, 6], [12, 8],
    [14, 3], [14, 11],
  ];
  for (const [r, c] of dlCoords) layout[r][c] = "DL";

  return layout.map((row) =>
    row.map((bonus) => ({
      bonus,
      tile: null,
    })),
  );
}

export function createTileBag(seedStr?: string): Tile[] {
  const rng = seedStr ? mulberry32(hashString(seedStr)) : Math.random;
  const bag: Tile[] = [];
  let idx = 0;
  for (const [letter, count] of TILE_DISTRIBUTION) {
    for (let i = 0; i < count; i++) {
      bag.push({
        id: `t_${idx++}_${letter || "BLANK"}`,
        letter,
        points: LETTER_VALUES[letter] ?? 0,
        isBlank: letter === "",
      });
    }
  }
  // Fisher-Yates shuffle
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  // Guarantee playable opening rack (at least 2 vowels in top 7)
  let vowelsInTop7 = 0;
  for (let i = 0; i < Math.min(7, bag.length); i++) {
    if (VOWELS.has(bag[i].letter) || bag[i].isBlank) vowelsInTop7++;
  }
  if (vowelsInTop7 < 2) {
    for (let i = 7; i < bag.length && vowelsInTop7 < 2; i++) {
      if (VOWELS.has(bag[i].letter)) {
        const swapIdx = bag.slice(0, 7).findIndex((t) => !VOWELS.has(t.letter) && !t.isBlank);
        if (swapIdx >= 0) {
          [bag[swapIdx], bag[i]] = [bag[i], bag[swapIdx]];
          vowelsInTop7++;
        }
      }
    }
  }
  return bag;
}

export function getEffectiveLetter(tile: Tile): string {
  if (tile.isBlank) {
    return (tile.assignedLetter || "").toUpperCase();
  }
  return tile.letter.toUpperCase();
}

export function isBoardEmpty(board: BoardCell[][]): boolean {
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c].tile !== null) return false;
    }
  }
  return true;
}

export interface FormedWord {
  word: string;
  score: number;
  cells: Array<{ row: number; col: number }>;
  isCross: boolean;
}

export interface MoveEvaluation {
  valid: boolean;
  reason?: string;
  words: FormedWord[];
  baseScore: number;
  perkBonus: number;
  bingoBonus: number;
  totalScore: number;
  perkNotes: string[];
  hitTripleWord: boolean;
  usedHighValueQZ: boolean;
}

export function evaluatePlacement(
  board: BoardCell[][],
  placements: PlacedTile[],
  activePerks: PerkId[] = [],
  comboStreak = 0,
): MoveEvaluation {
  const emptyResult = (reason: string): MoveEvaluation => ({
    valid: false,
    reason,
    words: [],
    baseScore: 0,
    perkBonus: 0,
    bingoBonus: 0,
    totalScore: 0,
    perkNotes: [],
    hitTripleWord: false,
    usedHighValueQZ: false,
  });

  if (placements.length === 0) {
    return emptyResult("Place tiles on the board");
  }

  const placedMap = new Map<string, PlacedTile>();
  for (const p of placements) {
    if (p.row < 0 || p.row >= BOARD_SIZE || p.col < 0 || p.col >= BOARD_SIZE) {
      return emptyResult("Out of bounds");
    }
    if (board[p.row][p.col].tile !== null) {
      return emptyResult("Square already occupied");
    }
    const key = `${p.row},${p.col}`;
    if (placedMap.has(key)) {
      return emptyResult("Duplicate square");
    }
    if (p.tile.isBlank && !getEffectiveLetter(p.tile)) {
      return emptyResult("Choose a letter for the wildcard");
    }
    placedMap.set(key, p);
  }

  const sameRow = placements.every((p) => p.row === placements[0].row);
  const sameCol = placements.every((p) => p.col === placements[0].col);
  if (!sameRow && !sameCol) {
    return emptyResult("Tiles must be in a single row or column");
  }

  const getTileAt = (r: number, c: number): Tile | null => {
    if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return null;
    const placed = placedMap.get(`${r},${c}`);
    return placed ? placed.tile : board[r][c].tile;
  };

  const boardEmpty = isBoardEmpty(board);
  if (boardEmpty) {
    if (!placedMap.has(`${CENTER},${CENTER}`)) {
      return emptyResult("First word must cover the center star ★");
    }
    if (placements.length < 2) {
      return emptyResult("First word must be at least 2 letters");
    }
  } else {
    let touches = false;
    for (const p of placements) {
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (const [dr, dc] of dirs) {
        const nr = p.row + dr;
        const nc = p.col + dc;
        if (
          nr >= 0 &&
          nr < BOARD_SIZE &&
          nc >= 0 &&
          nc < BOARD_SIZE &&
          board[nr][nc].tile !== null
        ) {
          touches = true;
          break;
        }
      }
      if (touches) break;
    }
    if (!touches) {
      return emptyResult("Word must connect to existing tiles");
    }
  }

  let horizontal = sameRow;
  if (placements.length === 1) {
    const p = placements[0];
    const hasHorizNeighbor =
      getTileAt(p.row, p.col - 1) !== null || getTileAt(p.row, p.col + 1) !== null;
    horizontal = hasHorizNeighbor;
  }

  if (horizontal) {
    const r = placements[0].row;
    const cols = placements.map((p) => p.col);
    const minC = Math.min(...cols);
    const maxC = Math.max(...cols);
    for (let c = minC; c <= maxC; c++) {
      if (!getTileAt(r, c)) {
        return emptyResult("Tiles must be contiguous (no gaps)");
      }
    }
  } else {
    const c = placements[0].col;
    const rows = placements.map((p) => p.row);
    const minR = Math.min(...rows);
    const maxR = Math.max(...rows);
    for (let r = minR; r <= maxR; r++) {
      if (!getTileAt(r, c)) {
        return emptyResult("Tiles must be contiguous (no gaps)");
      }
    }
  }

  const scoreWordAlong = (
    startR: number,
    startC: number,
    dr: number,
    dc: number,
    isCross: boolean,
  ): FormedWord | null => {
    let r = startR;
    let c = startC;
    while (getTileAt(r - dr, c - dc) !== null) {
      r -= dr;
      c -= dc;
    }
    const cells: Array<{ row: number; col: number }> = [];
    let word = "";
    let wordSum = 0;
    let wordMult = 1;

    while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE) {
      const tile = getTileAt(r, c);
      if (!tile) break;
      const letter = getEffectiveLetter(tile);
      word += letter;
      cells.push({ row: r, col: c });

      const isNew = placedMap.has(`${r},${c}`);
      let letterPts = tile.isBlank ? 0 : tile.points;
      if (isNew) {
        const bonus = board[r][c].bonus;
        if (bonus === "DL") letterPts *= 2;
        else if (bonus === "TL") letterPts *= 3;
        else if (bonus === "DW" || bonus === "ST") wordMult *= 2;
        else if (bonus === "TW") wordMult *= 3;
      }
      wordSum += letterPts;
      r += dr;
      c += dc;
    }

    if (word.length < 2) return null;
    return {
      word,
      score: wordSum * wordMult,
      cells,
      isCross,
    };
  };

  const words: FormedWord[] = [];
  const mainWord = scoreWordAlong(
    placements[0].row,
    placements[0].col,
    horizontal ? 0 : 1,
    horizontal ? 1 : 0,
    false,
  );
  if (mainWord) {
    words.push(mainWord);
  }

  for (const p of placements) {
    const cross = scoreWordAlong(
      p.row,
      p.col,
      horizontal ? 1 : 0,
      horizontal ? 0 : 1,
      true,
    );
    if (cross) {
      words.push(cross);
    }
  }

  if (words.length === 0) {
    return emptyResult("Form a word of at least 2 letters");
  }

  const invalidWords = words.filter((w) => !isValidWord(w.word));
  if (invalidWords.length > 0) {
    return emptyResult(`Not in dictionary: ${invalidWords.map((w) => w.word).join(", ")}`);
  }

  const baseScore = words.reduce((acc, w) => acc + w.score, 0);
  const bingoBonus = placements.length === RACK_SIZE ? 50 : 0;

  let perkBonus = 0;
  const perkNotes: string[] = [];
  const perkSet = new Set(activePerks);

  if (perkSet.has("vowel_cascade") && words[0]) {
    const vowelCount = words[0].word.split("").filter((ch) => VOWELS.has(ch)).length;
    if (vowelCount > 0) {
      const b = vowelCount * 2;
      perkBonus += b;
      perkNotes.push(`Vowel Cascade +${b}`);
    }
  }
  if (perkSet.has("cross_fire")) {
    const crossScore = words.filter((w) => w.isCross).reduce((a, w) => a + w.score, 0);
    if (crossScore > 0) {
      perkBonus += crossScore;
      perkNotes.push(`Cross-Fire +${crossScore}`);
    }
  }
  if (perkSet.has("heavyweight")) {
    const heavyCount = placements.filter((p) => !p.tile.isBlank && p.tile.points >= 4).length;
    if (heavyCount > 0) {
      const b = heavyCount * 3;
      perkBonus += b;
      perkNotes.push(`Heavyweight +${b}`);
    }
  }
  if (perkSet.has("longshot") && words.some((w) => w.word.length >= 5)) {
    perkBonus += 12;
    perkNotes.push("Longshot +12");
  }
  if (perkSet.has("cornerstone")) {
    const hitLetterBonus = placements.some(
      (p) => board[p.row][p.col].bonus === "DL" || board[p.row][p.col].bonus === "TL",
    );
    if (hitLetterBonus) {
      perkBonus += 5;
      perkNotes.push("Cornerstone +5");
    }
  }
  if (perkSet.has("edge_runner")) {
    const hitEdge = placements.some(
      (p) => p.row === 0 || p.row === BOARD_SIZE - 1 || p.col === 0 || p.col === BOARD_SIZE - 1,
    );
    if (hitEdge) {
      perkBonus += 7;
      perkNotes.push("Edge Runner +7");
    }
  }
  if (perkSet.has("momentum") && comboStreak > 0) {
    const b = Math.min(12, comboStreak * 3);
    perkBonus += b;
    perkNotes.push(`Momentum +${b}`);
  }
  if (perkSet.has("wild_alchemy") && placements.some((p) => p.tile.isBlank)) {
    perkBonus += 6;
    perkNotes.push("Wild Alchemy +6");
  }

  const hitTripleWord = placements.some((p) => board[p.row][p.col].bonus === "TW");
  const usedHighValueQZ = placements.some((p) => {
    const ch = getEffectiveLetter(p.tile);
    return ch === "Q" || ch === "Z" || ch === "X" || ch === "J";
  });

  return {
    valid: true,
    words,
    baseScore,
    perkBonus,
    bingoBonus,
    totalScore: baseScore + perkBonus + bingoBonus,
    perkNotes,
    hitTripleWord,
    usedHighValueQZ,
  };
}

/**
 * Standard Elo rating update for a human player against 1 to 3 CPU opponents.
 */
export function calculateEloUpdate(
  playerElo: number,
  playerScore: number,
  opponents: Array<{ elo: number; score: number }>,
): { newElo: number; delta: number } {
  if (opponents.length === 0) {
    return { newElo: playerElo, delta: 0 };
  }
  const K = 32;
  let totalDiff = 0;
  for (const opp of opponents) {
    const expected = 1 / (1 + Math.pow(10, (opp.elo - playerElo) / 400));
    const actual = playerScore > opp.score ? 1 : playerScore === opp.score ? 0.5 : 0;
    totalDiff += actual - expected;
  }
  // Scale cleanly for multi-CPU games so 2-3 opponents feel meaningful without extreme swings
  const scale = (K / opponents.length) * (1 + 0.15 * (opponents.length - 1));
  const delta = Math.round(scale * totalDiff);
  const newElo = Math.max(400, playerElo + delta);
  return { newElo, delta: newElo - playerElo };
}

export interface BotMoveCandidate {
  placements: PlacedTile[];
  evaluation: MoveEvaluation;
}

/**
 * Fast active-region anchor Scrabble solver for 15x15 boards.
 * Supports 4 Elo-calibrated CPU difficulty levels:
 *   novice (800), club (1200), expert (1600), grandmaster (2000).
 */
export function findBestMove(
  board: BoardCell[][],
  rack: Tile[],
  options?: {
    difficulty?: CpuDifficultyId;
    maxCandidates?: number;
  },
): BotMoveCandidate | null {
  if (rack.length === 0) return null;
  const difficulty = options?.difficulty ?? "grandmaster";
  const wordSet = getWordSet();
  const empty = isBoardEmpty(board);
  const candidates: BotMoveCandidate[] = [];

  const maxWordLen =
    difficulty === "novice" ? 4 : difficulty === "club" ? 5 : difficulty === "expert" ? 7 : 8;
  const maxCands =
    options?.maxCandidates ??
    (difficulty === "grandmaster" ? 150 : difficulty === "expert" ? 100 : 70);

  const rackTiles = rack.map((t) => ({ ...t }));
  const blankChoices = ["E", "A", "S", "R", "T", "O", "N"];

  const tryPattern = (
    word: string,
    startR: number,
    startC: number,
    dr: number,
    dc: number,
  ): PlacedTile[] | null => {
    const usedIds = new Set<string>();
    const placements: PlacedTile[] = [];
    for (let i = 0; i < word.length; i++) {
      const r = startR + dr * i;
      const c = startC + dc * i;
      const existing = board[r][c].tile;
      const ch = word[i];
      if (existing) {
        if (getEffectiveLetter(existing) !== ch) return null;
      } else {
        let match = rackTiles.find((t) => !t.isBlank && !usedIds.has(t.id) && t.letter === ch);
        if (!match) {
          match = rackTiles.find((t) => t.isBlank && !usedIds.has(t.id));
          if (!match) return null;
          usedIds.add(match.id);
          placements.push({ row: r, col: c, tile: { ...match, assignedLetter: ch } });
        } else {
          usedIds.add(match.id);
          placements.push({ row: r, col: c, tile: match });
        }
      }
    }
    return placements.length > 0 ? placements : null;
  };

  const rackCounts: Record<string, number> = {};
  let blankCount = 0;
  for (const t of rackTiles) {
    if (t.isBlank) blankCount++;
    else rackCounts[t.letter] = (rackCounts[t.letter] ?? 0) + 1;
  }

  interface LineSlot {
    startR: number;
    startC: number;
    dr: number;
    dc: number;
    len: number;
    fixed: Array<string | null>;
    fixedCount: number;
  }

  const slots: LineSlot[] = [];
  const boardLetters = new Set<string>();

  if (empty) {
    for (let len = 2; len <= Math.min(maxWordLen, RACK_SIZE); len++) {
      const startC = Math.max(0, CENTER - Math.floor(len / 2));
      if (startC + len <= BOARD_SIZE) {
        slots.push({
          startR: CENTER,
          startC,
          dr: 0,
          dc: 1,
          len,
          fixed: Array(len).fill(null),
          fixedCount: 0,
        });
      }
    }
  } else {
    // Compute active bounding box of placed tiles + 1-cell margin for speed on 15x15
    let minRow = BOARD_SIZE - 1;
    let maxRow = 0;
    let minCol = BOARD_SIZE - 1;
    let maxCol = 0;
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const t = board[r][c].tile;
        if (t) {
          boardLetters.add(getEffectiveLetter(t));
          if (r < minRow) minRow = r;
          if (r > maxRow) maxRow = r;
          if (c < minCol) minCol = c;
          if (c > maxCol) maxCol = c;
        }
      }
    }
    const rLow = Math.max(0, minRow - 1);
    const rHigh = Math.min(BOARD_SIZE - 1, maxRow + 1);
    const cLow = Math.max(0, minCol - 1);
    const cHigh = Math.min(BOARD_SIZE - 1, maxCol + 1);

    const addLineSlots = (dr: number, dc: number) => {
      const lineLow = dr === 0 ? rLow : cLow;
      const lineHigh = dr === 0 ? rHigh : cHigh;
      const posLow = Math.max(0, (dr === 0 ? cLow : rLow) - 4);
      const posHigh = Math.min(BOARD_SIZE - 1, (dr === 0 ? cHigh : rHigh) + 4);

      for (let line = lineLow; line <= lineHigh; line++) {
        for (let start = posLow; start <= posHigh; start++) {
          const prevR = dr === 0 ? line : start - 1;
          const prevC = dc === 0 ? line : start - 1;
          if (
            prevR >= 0 &&
            prevR < BOARD_SIZE &&
            prevC >= 0 &&
            prevC < BOARD_SIZE &&
            board[prevR][prevC].tile !== null
          ) {
            continue;
          }

          for (let len = 2; len <= maxWordLen && start + len <= BOARD_SIZE; len++) {
            const nextR = dr === 0 ? line : start + len;
            const nextC = dc === 0 ? line : start + len;
            if (
              nextR >= 0 &&
              nextR < BOARD_SIZE &&
              nextC >= 0 &&
              nextC < BOARD_SIZE &&
              board[nextR][nextC].tile !== null
            ) {
              continue;
            }

            const fixed: Array<string | null> = [];
            let fixedCount = 0;
            let touchesBoard = false;
            for (let i = 0; i < len; i++) {
              const r = dr === 0 ? line : start + i;
              const c = dc === 0 ? line : start + i;
              const t = board[r][c].tile;
              if (t) {
                fixed.push(getEffectiveLetter(t));
                fixedCount++;
                touchesBoard = true;
              } else {
                fixed.push(null);
                const p1r = r + (dr === 0 ? -1 : 0);
                const p1c = c + (dc === 0 ? -1 : 0);
                const p2r = r + (dr === 0 ? 1 : 0);
                const p2c = c + (dc === 0 ? 1 : 0);
                if (
                  (p1r >= 0 && p1c >= 0 && board[p1r][p1c].tile !== null) ||
                  (p2r < BOARD_SIZE && p2c < BOARD_SIZE && board[p2r][p2c].tile !== null)
                ) {
                  touchesBoard = true;
                }
              }
            }
            const emptyNeeded = len - fixedCount;
            if (touchesBoard && emptyNeeded >= 1 && emptyNeeded <= rackTiles.length) {
              slots.push({
                startR: dr === 0 ? line : start,
                startC: dc === 0 ? line : start,
                dr,
                dc,
                len,
                fixed,
                fixedCount,
              });
            }
          }
        }
      }
    };

    addLineSlots(0, 1);
    addLineSlots(1, 0);
  }

  slots.sort((a, b) => b.fixedCount - a.fixedCount || b.len - a.len);
  const limitedSlots = slots.slice(0, difficulty === "grandmaster" ? 130 : 85);

  const rackLetters = new Set<string>(Object.keys(rackCounts));
  if (blankCount > 0) {
    for (const ch of blankChoices) rackLetters.add(ch);
  }

  const wordsByLen: Record<number, string[]> = {
    2: [], 3: [], 4: [], 5: [], 6: [], 7: [], 8: [],
  };
  for (const word of wordSet) {
    const l = word.length;
    if (l < 2 || l > maxWordLen) continue;
    let missing = 0;
    const temp: Record<string, number> = {};
    let ok = true;
    for (let i = 0; i < l; i++) {
      const ch = word[i];
      const have = rackCounts[ch] ?? 0;
      const used = temp[ch] ?? 0;
      if (used < have) {
        temp[ch] = used + 1;
      } else {
        missing++;
        if (missing > blankCount + 2) {
          ok = false;
          break;
        }
        if (missing > blankCount && !boardLetters.has(ch)) {
          ok = false;
          break;
        }
      }
    }
    if (ok) {
      wordsByLen[l].push(word);
    }
  }

  for (const slot of limitedSlots) {
    const list = wordsByLen[slot.len];
    if (!list || list.length === 0) continue;
    for (let i = 0; i < list.length; i++) {
      const word = list[i];
      let match = true;
      for (let k = 0; k < slot.len; k++) {
        if (slot.fixed[k] !== null && slot.fixed[k] !== word[k]) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      const placements = tryPattern(word, slot.startR, slot.startC, slot.dr, slot.dc);
      if (!placements) continue;
      const evaluation = evaluatePlacement(board, placements);
      if (evaluation.valid) {
        candidates.push({ placements, evaluation });
        if (candidates.length >= maxCands) break;
      }
    }
    if (candidates.length >= maxCands) break;
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.evaluation.totalScore - a.evaluation.totalScore);

  const n = candidates.length;
  if (difficulty === "grandmaster" || n === 1) {
    return candidates[0];
  }
  if (difficulty === "expert") {
    const idx = Math.min(n - 1, Math.floor(Math.random() * Math.min(4, Math.max(1, Math.floor(n * 0.2)))));
    return candidates[idx];
  }
  if (difficulty === "club") {
    const low = Math.floor(n * 0.35);
    const high = Math.max(low, Math.floor(n * 0.65));
    const idx = low + Math.floor(Math.random() * (high - low + 1));
    return candidates[Math.min(n - 1, idx)];
  }
  // novice (800 Elo): lower-scoring valid words
  const low = Math.floor(n * 0.65);
  const high = n - 1;
  const idx = low + Math.floor(Math.random() * (high - low + 1));
  return candidates[Math.min(n - 1, idx)];
}

export function buildDailyShareText(
  dateKey: string,
  score: number,
  bestWord: string,
  bestWordScore: number,
  turnScores: number[],
): string {
  const blocks = turnScores
    .map((s) => (s >= 28 ? "🟧" : s >= 18 ? "🟨" : s >= 10 ? "🟩" : s > 0 ? "🟦" : "⬜"))
    .join("");
  return [
    `TileForge Daily ${dateKey}`,
    `Score: ${score} pts`,
    bestWord ? `Best: ${bestWord.length}-letter word (+${bestWordScore})` : "",
    blocks,
  ]
    .filter(Boolean)
    .join("\n");
}
