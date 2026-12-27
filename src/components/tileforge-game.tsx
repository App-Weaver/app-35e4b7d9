"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  Check,
  Copy,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { AccountModal } from "@/components/account-modal";
import { LeaderboardModal } from "@/components/leaderboard-modal";
import {
  formatDateKeyShort,
  getLocalDateKey,
  msUntilLocalMidnight,
} from "@/lib/date-utils";
import {
  BOARD_SIZE,
  buildDailyShareText,
  CENTER,
  createBoard,
  createTileBag,
  evaluatePlacement,
  findBestMove,
  getEffectiveLetter,
  isBoardEmpty,
  PERK_CATALOG,
  RACK_SIZE,
  type BoardCell,
  type BonusType,
  type GameMode,
  type PerkDef,
  type PerkId,
  type PlacedTile,
  type Tile,
} from "@/lib/game-engine";
import { createHubBridge } from "@/lib/hub-bridge";
import {
  getClosestUpcomingMilestone,
  loadGuestIdentity,
  loadMetaProgress,
  saveGuestIdentity,
  saveMetaProgress,
  type MetaProgress,
} from "@/lib/meta";
import {
  isMuted,
  playBingo,
  playError,
  playGameEnd,
  playPerkSelect,
  playShuffle,
  playTilePickup,
  playTilePlace,
  playTileRecall,
  playWordScore,
  setMuted,
} from "@/lib/sound";

interface Particle {
  id: string;
  xPct: number;
  yPct: number;
  dx: number;
  dy: number;
  color: string;
}

interface ScoreBurst {
  id: string;
  xPct: number;
  yPct: number;
  text: string;
  subtext?: string;
}

interface PlayedWordRecord {
  word: string;
  score: number;
  by: "player" | "bot";
  turn: number;
}

interface RunEndState {
  outcome: "complete" | "checkpoint_failed" | "bot_win" | "bot_loss" | "bot_tie";
  headline: string;
  detail: string;
  missedHint?: { word: string; score: number } | null;
}

interface ProfileState {
  authenticated: boolean;
  authConfigured: boolean;
  email: string | null;
  displayName: string;
}

const DAILY_MAX_TURNS = 8;
const RUN_MAX_TURNS = 10;
const BOT_MAX_TURNS = 10;

const RUN_CHECKPOINTS = [
  { turn: 4, target: 55 },
  { turn: 8, target: 130 },
];

const BONUS_STYLES: Record<BonusType, { bg: string; label: string }> = {
  NM: { bg: "bg-[#EFE7D8] text-stone-400", label: "" },
  DL: { bg: "bg-sky-200/90 text-sky-900 border-sky-300", label: "DL" },
  TL: { bg: "bg-teal-600 text-white border-teal-700", label: "TL" },
  DW: { bg: "bg-orange-300/95 text-orange-950 border-orange-400", label: "DW" },
  TW: { bg: "bg-rose-600 text-white border-rose-700", label: "TW" },
  ST: { bg: "bg-amber-500 text-white border-amber-600", label: "★" },
};

function drawFromBag(bag: Tile[], count: number): { drawn: Tile[]; rest: Tile[] } {
  const n = Math.min(count, bag.length);
  return {
    drawn: bag.slice(0, n),
    rest: bag.slice(n),
  };
}

function pickRandomPerks(owned: PerkId[], count = 3): PerkDef[] {
  const pool = PERK_CATALOG.filter((p) => !owned.includes(p.id));
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

export function TileForgeGame() {
  const [localDateKey, setLocalDateKey] = useState<string>(() => getLocalDateKey());
  const [mode, setMode] = useState<GameMode>("daily");

  // Core board & tile state (seeded deterministically for today's local Daily board)
  const initialDaily = useMemo(() => {
    const seed = `daily:${localDateKey}`;
    const freshBag = createTileBag(seed);
    const { drawn, rest } = drawFromBag(freshBag, RACK_SIZE);
    return {
      board: createBoard(seed),
      rack: drawn,
      bag: rest,
    };
  }, [localDateKey]);

  const [board, setBoard] = useState<BoardCell[][]>(() => initialDaily.board);
  const [bag, setBag] = useState<Tile[]>(() => initialDaily.bag);
  const [rack, setRack] = useState<Tile[]>(() => initialDaily.rack);
  const [botRack, setBotRack] = useState<Tile[]>([]);
  const [placements, setPlacements] = useState<PlacedTile[]>([]);

  // Interaction state
  const [selectedRackId, setSelectedRackId] = useState<string | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number; dir: "H" | "V" } | null>(null);
  const [pendingBlankCell, setPendingBlankCell] = useState<{ row: number; col: number; tile: Tile } | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapSelectedIds, setSwapSelectedIds] = useState<string[]>([]);

  // Scoring, turns & perks
  const [score, setScore] = useState(0);
  const [botScore, setBotScore] = useState(0);
  const [turn, setTurn] = useState(1);
  const [comboStreak, setComboStreak] = useState(0);
  const [turnScores, setTurnScores] = useState<number[]>([]);
  const [playedWords, setPlayedWords] = useState<PlayedWordRecord[]>([]);
  const [activePerks, setActivePerks] = useState<PerkId[]>([]);
  const [perkDraftOptions, setPerkDraftOptions] = useState<PerkDef[] | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [lastBotMessage, setLastBotMessage] = useState<string | null>(null);
  const [runEnd, setRunEnd] = useState<RunEndState | null>(null);
  const [runStartedAt, setRunStartedAt] = useState<number>(() => Date.now());

  // Juice & feedback state
  const [muted, setMutedState] = useState(false);
  const [boardShake, setBoardShake] = useState(false);
  const [hitStop, setHitStop] = useState(false);
  const [scoredCells, setScoredCells] = useState<Set<string>>(new Set());
  const [particles, setParticles] = useState<Particle[]>([]);
  const [scoreBursts, setScoreBursts] = useState<ScoreBurst[]>([]);
  const [copiedShare, setCopiedShare] = useState(false);
  const [midnightNotice, setMidnightNotice] = useState<string | null>(null);

  // Meta, Profile, Leaderboard & AI Coach
  const [meta, setMeta] = useState<MetaProgress>(() => loadMetaProgress());
  const [guestId, setGuestId] = useState("");
  const [guestName, setGuestName] = useState("");
  const [profile, setProfile] = useState<ProfileState>({
    authenticated: false,
    authConfigured: true,
    email: null,
    displayName: "",
  });

  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [leaderboardTab, setLeaderboardTab] = useState<GameMode | "mastery">("daily");
  const [accountOpen, setAccountOpen] = useState(false);

  // End-of-run leaderboard submission state
  const [guestNamePrompt, setGuestNamePrompt] = useState("");
  const [submitState, setSubmitState] = useState<"idle" | "submitting" | "saved" | "error">("idle");
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  // AI Word Coach state
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachTip, setCoachTip] = useState<string | null>(null);
  const [coachError, setCoachError] = useState<{ code?: string; message: string } | null>(null);

  const hubBridgeRef = useRef<ReturnType<typeof createHubBridge> | null>(null);

  const maxTurns =
    mode === "daily" ? DAILY_MAX_TURNS : mode === "run" ? RUN_MAX_TURNS : BOT_MAX_TURNS;

  const activeDisplayName = profile.authenticated ? profile.displayName : guestName;

  // Initialize fresh game for any mode & local date
  const startNewGame = useCallback(
    (targetMode: GameMode, dateKey: string) => {
      const seed =
        targetMode === "daily"
          ? `daily:${dateKey}`
          : `${targetMode}:${Date.now()}:${Math.random()}`;
      const newBoard = createBoard(targetMode === "daily" ? seed : undefined);
      const freshBag = createTileBag(seed);
      const { drawn: playerTiles, rest: afterPlayer } = drawFromBag(freshBag, RACK_SIZE);
      let remainingBag = afterPlayer;
      let initialBotRack: Tile[] = [];
      if (targetMode === "bot") {
        const botDraw = drawFromBag(afterPlayer, RACK_SIZE);
        initialBotRack = botDraw.drawn;
        remainingBag = botDraw.rest;
      }

      setMode(targetMode);
      setBoard(newBoard);
      setRack(playerTiles);
      setBotRack(initialBotRack);
      setBag(remainingBag);
      setPlacements([]);
      setSelectedRackId(null);
      setFocusedCell(null);
      setPendingBlankCell(null);
      setSwapMode(false);
      setSwapSelectedIds([]);
      setScore(0);
      setBotScore(0);
      setTurn(1);
      setComboStreak(0);
      setTurnScores([]);
      setPlayedWords([]);
      setActivePerks([]);
      setPerkDraftOptions(null);
      setBotThinking(false);
      setLastBotMessage(null);
      setRunEnd(null);
      setRunStartedAt(Date.now());
      setCopiedShare(false);
      setSubmitState("idle");
      setSubmitMessage(null);
      setCoachTip(null);
      setCoachError(null);
      setScoredCells(new Set());
    },
    [],
  );

  // Initial mount: hydrate client-only storage, profile, and hub bridge
  useEffect(() => {
    let active = true;
    const bridge = createHubBridge();
    hubBridgeRef.current = bridge;

    void Promise.resolve().then(() => {
      if (!active) return;
      setMutedState(isMuted());
      const guest = loadGuestIdentity();
      setGuestId(guest.guestId);
      setGuestName(guest.displayName);
      setGuestNamePrompt(guest.displayName);
      setMeta(loadMetaProgress());
    });

    void fetch("/api/profile", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            authenticated?: boolean;
            authConfigured?: boolean;
            user?: { email?: string; displayName?: string } | null;
          } | null,
        ) => {
          if (!active || !data) return;
          setProfile({
            authenticated: Boolean(data.authenticated),
            authConfigured: data.authConfigured !== false,
            email: data.user?.email ?? null,
            displayName: data.user?.displayName ?? "",
          });
        },
      )
      .catch(() => {});

    return () => {
      active = false;
      bridge.destroy();
      hubBridgeRef.current = null;
    };
  }, []);

  // Local-midnight daily rollover detection (focus, visibility, and local-midnight timer)
  useEffect(() => {
    const checkRollover = () => {
      const nowKey = getLocalDateKey();
      if (nowKey !== localDateKey) {
        setLocalDateKey(nowKey);
        if (mode === "daily") {
          setMidnightNotice(`New Daily board unlocked for ${formatDateKeyShort(nowKey)}!`);
          startNewGame("daily", nowKey);
          setTimeout(() => setMidnightNotice(null), 4000);
        }
      }
    };

    const timer = window.setTimeout(checkRollover, msUntilLocalMidnight());
    const onFocus = () => checkRollover();
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkRollover();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [localDateKey, mode, startNewGame]);

  // Live evaluation of current unsubmitted placements
  const liveEval = useMemo(
    () => evaluatePlacement(board, placements, activePerks, comboStreak),
    [board, placements, activePerks, comboStreak],
  );

  // Spawn directional particles + floating score popup
  const triggerScoreJuice = useCallback(
    (cells: Array<{ row: number; col: number }>, pts: number, subtext?: string, bigImpact = false) => {
      if (cells.length === 0) return;
      const avgRow = cells.reduce((a, c) => a + c.row, 0) / cells.length;
      const avgCol = cells.reduce((a, c) => a + c.col, 0) / cells.length;
      const xPct = ((avgCol + 0.5) / BOARD_SIZE) * 100;
      const yPct = ((avgRow + 0.5) / BOARD_SIZE) * 100;

      const burstId = `b_${Date.now()}_${Math.random()}`;
      setScoreBursts((prev) => [...prev, { id: burstId, xPct, yPct, text: `+${pts}`, subtext }]);
      window.setTimeout(() => {
        setScoreBursts((prev) => prev.filter((b) => b.id !== burstId));
      }, 980);

      const palette = bigImpact
        ? ["#F59E0B", "#E11D48", "#0D9488", "#FB923C"]
        : ["#0D9488", "#F59E0B", "#38BDF8"];
      const count = bigImpact ? 14 : 8;
      const newParticles: Particle[] = Array.from({ length: count }, (_, i) => {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const dist = (bigImpact ? 46 : 30) + Math.random() * 24;
        return {
          id: `p_${Date.now()}_${i}_${Math.random()}`,
          xPct,
          yPct,
          dx: Math.cos(angle) * dist,
          dy: Math.sin(angle) * dist,
          color: palette[i % palette.length],
        };
      });
      setParticles((prev) => [...prev, ...newParticles]);
      window.setTimeout(() => {
        const ids = new Set(newParticles.map((p) => p.id));
        setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
      }, 600);

      const flashSet = new Set(cells.map((c) => `${c.row},${c.col}`));
      setScoredCells(flashSet);
      window.setTimeout(() => setScoredCells(new Set()), 480);

      if (bigImpact) {
        // Brief hit-stop (45ms) + clamped micro screen-shake
        setHitStop(true);
        window.setTimeout(() => {
          setHitStop(false);
          setBoardShake(true);
          window.setTimeout(() => setBoardShake(false), 260);
        }, 45);
      }
    },
    [],
  );

  // Submit score to Neon Postgres leaderboard
  const submitScoreToLeaderboard = useCallback(
    async (
      finalMode: GameMode,
      finalScore: number,
      words: PlayedWordRecord[],
      nameOverride?: string,
    ) => {
      const playerWords = words.filter((w) => w.by === "player");
      const best = playerWords.reduce<{ word: string; score: number }>(
        (acc, w) => (w.score > acc.score ? { word: w.word, score: w.score } : acc),
        { word: "", score: 0 },
      );
      const chosenName = (nameOverride ?? activeDisplayName).trim();

      if (!profile.authenticated && !chosenName) {
        return; // Guest will be prompted inline on summary sheet
      }

      setSubmitState("submitting");
      setSubmitMessage(null);
      try {
        const solveSeconds = Math.max(1, Math.round((Date.now() - runStartedAt) / 1000));
        const res = await fetch("/api/leaderboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: finalMode,
            date: localDateKey,
            score: finalScore,
            bestWord: best.word,
            bestWordScore: best.score,
            wordsPlayed: playerWords.length,
            solveSeconds,
            guestId: profile.authenticated ? undefined : guestId,
            displayName: chosenName || undefined,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; configured?: boolean; error?: string; message?: string };
        if (res.ok && data.ok) {
          setSubmitState("saved");
          setSubmitMessage("Score posted to leaderboard!");
        } else if (data.configured === false) {
          setSubmitState("idle");
          setSubmitMessage(data.message || "Leaderboard offline.");
        } else {
          setSubmitState("error");
          setSubmitMessage(data.error || "Could not submit score.");
        }
      } catch {
        setSubmitState("error");
        setSubmitMessage("Network error submitting score.");
      }
    },
    [activeDisplayName, guestId, localDateKey, profile.authenticated, runStartedAt],
  );

  // Finalize game, update Meta Loop progression & report to Hub Bridge
  const finishGame = useCallback(
    (
      endState: RunEndState,
      finalScore: number,
      words: PlayedWordRecord[],
      hitTWCount: number,
      qzCount: number,
      bingoCount: number,
    ) => {
      setRunEnd(endState);
      playGameEnd(endState.outcome !== "checkpoint_failed" && endState.outcome !== "bot_loss");

      const playerWords = words.filter((w) => w.by === "player");
      const best = playerWords.reduce<{ word: string; score: number }>(
        (acc, w) => (w.score > acc.score ? { word: w.word, score: w.score } : acc),
        { word: "", score: 0 },
      );

      setMeta((prev) => {
        const nextDailyDates =
          mode === "daily" && !prev.dailyCompletedDates.includes(localDateKey)
            ? [...prev.dailyCompletedDates, localDateKey]
            : prev.dailyCompletedDates;
        const updated: MetaProgress = {
          ...prev,
          totalXp: prev.totalXp + finalScore,
          gamesPlayed: prev.gamesPlayed + 1,
          dailyCompletedDates: nextDailyDates,
          bestDailyScore: mode === "daily" ? Math.max(prev.bestDailyScore, finalScore) : prev.bestDailyScore,
          bestRunScore: mode === "run" ? Math.max(prev.bestRunScore, finalScore) : prev.bestRunScore,
          bestWord: best.score > prev.bestWordScore ? best.word : prev.bestWord,
          bestWordScore: Math.max(prev.bestWordScore, best.score),
          botWins: endState.outcome === "bot_win" ? prev.botWins + 1 : prev.botWins,
          bingos: prev.bingos + bingoCount,
          qOrZWords: prev.qOrZWords + qzCount,
          tripleWordPlays: prev.tripleWordPlays + hitTWCount,
        };
        saveMetaProgress(updated);
        return updated;
      });

      if (mode === "daily") {
        const solveSeconds = Math.max(1, Math.round((Date.now() - runStartedAt) / 1000));
        void hubBridgeRef.current?.reportProgress({
          date: localDateKey,
          status: "solved",
          summaryNote: best.word
            ? `Scored ${finalScore} pts (Best: ${best.word})`
            : `Scored ${finalScore} pts`,
          metrics: {
            score: finalScore,
            moves: playerWords.length,
            solveSeconds,
          },
          updatedAt: new Date().toISOString(),
        });
      }

      if (profile.authenticated || guestName.trim()) {
        void submitScoreToLeaderboard(mode, finalScore, words);
      }
    },
    [guestName, localDateKey, mode, profile.authenticated, runStartedAt, submitScoreToLeaderboard],
  );

  // Place a tile from rack onto board cell
  const placeTileAt = useCallback(
    (tile: Tile, row: number, col: number) => {
      if (runEnd || perkDraftOptions || botThinking) return;
      if (board[row][col].tile !== null) return;
      if (placements.some((p) => p.row === row && p.col === col)) return;

      if (tile.isBlank && !tile.assignedLetter) {
        setPendingBlankCell({ row, col, tile });
        setSelectedRackId(null);
        return;
      }

      setRack((prev) => prev.filter((t) => t.id !== tile.id));
      setPlacements((prev) => [...prev, { row, col, tile }]);
      setSelectedRackId(null);
      playTilePlace(board[row][col].bonus);
    },
    [board, botThinking, perkDraftOptions, placements, runEnd],
  );

  const handleAssignBlankLetter = (letter: string) => {
    if (!pendingBlankCell) return;
    const { row, col, tile } = pendingBlankCell;
    const assigned: Tile = { ...tile, assignedLetter: letter };
    setRack((prev) => prev.filter((t) => t.id !== tile.id));
    setPlacements((prev) => [...prev, { row, col, tile: assigned }]);
    setPendingBlankCell(null);
    playTilePlace(board[row][col].bonus);
  };

  const recallTileAt = useCallback((row: number, col: number) => {
    setPlacements((prev) => {
      const target = prev.find((p) => p.row === row && p.col === col);
      if (!target) return prev;
      const restored: Tile = target.tile.isBlank
        ? { ...target.tile, assignedLetter: undefined }
        : target.tile;
      setRack((r) => [...r, restored]);
      playTileRecall();
      return prev.filter((p) => !(p.row === row && p.col === col));
    });
  }, []);

  const recallAll = useCallback(() => {
    if (placements.length === 0) return;
    const restored = placements.map((p) =>
      p.tile.isBlank ? { ...p.tile, assignedLetter: undefined } : p.tile,
    );
    setRack((prev) => [...prev, ...restored]);
    setPlacements([]);
    setSelectedRackId(null);
    playTileRecall();
  }, [placements]);

  const shuffleRack = useCallback(() => {
    setRack((prev) => {
      const copy = [...prev];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
    playShuffle();
  }, []);

  // Run LexiBot's turn in vs Bot mode
  const executeBotTurn = useCallback(
    (
      nextBoard: BoardCell[][],
      nextBag: Tile[],
      currentBotRack: Tile[],
      nextTurn: number,
      playerTotalScore: number,
      currentBotScore: number,
      currentWords: PlayedWordRecord[],
      twCount: number,
      qzCount: number,
      bingoCount: number,
    ) => {
      setBotThinking(true);
      window.setTimeout(() => {
        const move = findBestMove(nextBoard, currentBotRack, { competitive: true });
        let updatedBoard = nextBoard;
        let updatedBag = nextBag;
        let updatedBotRack = currentBotRack;
        let updatedBotScore = currentBotScore;
        let updatedWords = currentWords;

        if (move && move.evaluation.valid) {
          updatedBoard = nextBoard.map((r) => r.map((c) => ({ ...c })));
          const usedIds = new Set(move.placements.map((p) => p.tile.id));
          for (const p of move.placements) {
            updatedBoard[p.row][p.col] = {
              ...updatedBoard[p.row][p.col],
              tile: p.tile,
              owner: "bot",
              turnPlaced: nextTurn,
            };
          }
          const remainingBot = currentBotRack.filter((t) => !usedIds.has(t.id));
          const drawn = drawFromBag(nextBag, RACK_SIZE - remainingBot.length);
          updatedBotRack = [...remainingBot, ...drawn.drawn];
          updatedBag = drawn.rest;
          updatedBotScore = currentBotScore + move.evaluation.totalScore;
          const mainWord = move.evaluation.words[0]?.word ?? "WORD";
          updatedWords = [
            ...currentWords,
            { word: mainWord, score: move.evaluation.totalScore, by: "bot", turn: nextTurn },
          ];
          setLastBotMessage(`LexiBot played ${mainWord} (+${move.evaluation.totalScore})`);
          triggerScoreJuice(
            move.placements.map((p) => ({ row: p.row, col: p.col })),
            move.evaluation.totalScore,
            `Bot: ${mainWord}`,
            false,
          );
          playTilePlace("DW");
        } else {
          setLastBotMessage("LexiBot passed");
        }

        setBoard(updatedBoard);
        setBag(updatedBag);
        setBotRack(updatedBotRack);
        setBotScore(updatedBotScore);
        setPlayedWords(updatedWords);
        setBotThinking(false);

        const done = nextTurn >= BOT_MAX_TURNS || (updatedBag.length === 0 && updatedBotRack.length === 0);
        if (done) {
          const outcome =
            playerTotalScore > updatedBotScore
              ? "bot_win"
              : playerTotalScore < updatedBotScore
                ? "bot_loss"
                : "bot_tie";
          finishGame(
            {
              outcome,
              headline:
                outcome === "bot_win"
                  ? "Victory over LexiBot!"
                  : outcome === "bot_tie"
                    ? "Dead Heat!"
                    : "LexiBot Took This Round",
              detail: `Final score: You ${playerTotalScore} — LexiBot ${updatedBotScore}`,
            },
            playerTotalScore,
            updatedWords,
            twCount,
            qzCount,
            bingoCount,
          );
        } else {
          setTurn(nextTurn + 1);
        }
      }, 420);
    },
    [finishGame, triggerScoreJuice],
  );

  // Advance turn after player plays, swaps, or passes
  const advanceAfterPlayerAction = useCallback(
    (
      nextBoard: BoardCell[][],
      nextBag: Tile[],
      nextRack: Tile[],
      nextScore: number,
      nextWords: PlayedWordRecord[],
      twCount: number,
      qzCount: number,
      bingoCount: number,
    ) => {
      // Check Run Mode checkpoints
      if (mode === "run") {
        const cp = RUN_CHECKPOINTS.find((c) => c.turn === turn);
        if (cp && nextScore < cp.target) {
          const missed = findBestMove(nextBoard, nextRack, { competitive: false, maxCandidates: 40 });
          finishGame(
            {
              outcome: "checkpoint_failed",
              headline: `Turn ${cp.turn} Checkpoint Missed`,
              detail: `Needed ${cp.target} pts by Turn ${cp.turn} — you finished ${cp.target - nextScore} pts short (${nextScore}/${cp.target}).`,
              missedHint: missed
                ? {
                    word: missed.evaluation.words[0]?.word ?? "",
                    score: missed.evaluation.totalScore,
                  }
                : null,
            },
            nextScore,
            nextWords,
            twCount,
            qzCount,
            bingoCount,
          );
          return;
        }
      }

      // vs Bot mode hands turn to LexiBot
      if (mode === "bot") {
        if (nextBag.length === 0 && nextRack.length === 0) {
          const outcome =
            nextScore > botScore ? "bot_win" : nextScore < botScore ? "bot_loss" : "bot_tie";
          finishGame(
            {
              outcome,
              headline: outcome === "bot_win" ? "Victory over LexiBot!" : "Match Complete",
              detail: `Final score: You ${nextScore} — LexiBot ${botScore}`,
            },
            nextScore,
            nextWords,
            twCount,
            qzCount,
            bingoCount,
          );
          return;
        }
        executeBotTurn(
          nextBoard,
          nextBag,
          botRack,
          turn,
          nextScore,
          botScore,
          nextWords,
          twCount,
          qzCount,
          bingoCount,
        );
        return;
      }

      // Daily or Run completion check
      if (turn >= maxTurns || (nextBag.length === 0 && nextRack.length === 0)) {
        finishGame(
          {
            outcome: "complete",
            headline: mode === "daily" ? "Daily Board Complete!" : "Perk Run Cleared!",
            detail:
              mode === "daily"
                ? `Finished today's seeded board (${formatDateKeyShort(localDateKey)}) with ${nextScore} pts.`
                : `Conquered all ${RUN_MAX_TURNS} turns with ${nextScore} pts!`,
          },
          nextScore,
          nextWords,
          twCount,
          qzCount,
          bingoCount,
        );
        return;
      }

      // Trigger Perk Draft in Run mode at Turn 3 and Turn 6
      if (mode === "run" && (turn === 3 || turn === 6)) {
        setPerkDraftOptions(pickRandomPerks(activePerks, 3));
      }

      setTurn((t) => t + 1);
    },
    [
      activePerks,
      botRack,
      botScore,
      executeBotTurn,
      finishGame,
      localDateKey,
      maxTurns,
      mode,
      turn,
    ],
  );

  // Play currently placed word
  const handlePlayWord = useCallback(() => {
    if (runEnd || perkDraftOptions || botThinking) return;
    if (!liveEval.valid) {
      playError();
      setBoardShake(true);
      window.setTimeout(() => setBoardShake(false), 240);
      return;
    }

    const nextBoard = board.map((r) => r.map((c) => ({ ...c })));
    for (const p of placements) {
      nextBoard[p.row][p.col] = {
        ...nextBoard[p.row][p.col],
        tile: p.tile,
        owner: "player",
        turnPlaced: turn,
      };
    }

    const needed = RACK_SIZE - rack.length;
    const { drawn, rest } = drawFromBag(bag, needed);
    const nextRack = [...rack, ...drawn];
    const nextScore = score + liveEval.totalScore;
    const mainWord = liveEval.words[0]?.word ?? "WORD";
    const nextWords: PlayedWordRecord[] = [
      ...playedWords,
      { word: mainWord, score: liveEval.totalScore, by: "player", turn },
    ];

    setBoard(nextBoard);
    setBag(rest);
    setRack(nextRack);
    setPlacements([]);
    setSelectedRackId(null);
    setFocusedCell(null);
    setScore(nextScore);
    setTurnScores((prev) => [...prev, liveEval.totalScore]);
    setPlayedWords(nextWords);
    const nextCombo = comboStreak + 1;
    setComboStreak(nextCombo);

    if (liveEval.bingoBonus > 0) {
      playBingo();
    } else {
      playWordScore(liveEval.totalScore, liveEval.words.length, nextCombo - 1);
    }

    triggerScoreJuice(
      placements.map((p) => ({ row: p.row, col: p.col })),
      liveEval.totalScore,
      liveEval.bingoBonus > 0 ? "BINGO! +50" : liveEval.perkNotes[0],
      liveEval.totalScore >= 20 || liveEval.bingoBonus > 0,
    );

    advanceAfterPlayerAction(
      nextBoard,
      rest,
      nextRack,
      nextScore,
      nextWords,
      liveEval.hitTripleWord ? 1 : 0,
      liveEval.usedHighValueQZ ? 1 : 0,
      liveEval.bingoBonus > 0 ? 1 : 0,
    );
  }, [
    advanceAfterPlayerAction,
    bag,
    board,
    botThinking,
    comboStreak,
    liveEval,
    perkDraftOptions,
    placements,
    playedWords,
    rack,
    runEnd,
    score,
    triggerScoreJuice,
    turn,
  ]);

  // Swap selected rack tiles with bag (costs 1 turn)
  const handleConfirmSwap = () => {
    if (swapSelectedIds.length === 0 || bag.length === 0) {
      setSwapMode(false);
      setSwapSelectedIds([]);
      return;
    }
    const swapSet = new Set(swapSelectedIds);
    const toReturn = rack.filter((t) => swapSet.has(t.id));
    const kept = rack.filter((t) => !swapSet.has(t.id));
    const { drawn, rest } = drawFromBag(bag, toReturn.length);
    const newBag = [...rest, ...toReturn];
    // Shuffle bag lightly
    for (let i = newBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newBag[i], newBag[j]] = [newBag[j], newBag[i]];
    }
    const nextRack = [...kept, ...drawn];
    setRack(nextRack);
    setBag(newBag);
    setSwapMode(false);
    setSwapSelectedIds([]);
    setComboStreak(0);
    setTurnScores((prev) => [...prev, 0]);
    playShuffle();

    advanceAfterPlayerAction(board, newBag, nextRack, score, playedWords, 0, 0, 0);
  };

  // Pass turn
  const handlePassTurn = () => {
    if (runEnd || perkDraftOptions || botThinking) return;
    recallAll();
    setComboStreak(0);
    setTurnScores((prev) => [...prev, 0]);
    advanceAfterPlayerAction(board, bag, rack, score, playedWords, 0, 0, 0);
  };

  // Select a perk in Run Mode
  const handlePickPerk = (perk: PerkDef) => {
    playPerkSelect();
    setActivePerks((prev) => [...prev, perk.id]);
    if (perk.id === "wild_alchemy") {
      setRack((prev) => {
        const idx = prev.findIndex((t) => !t.isBlank);
        if (idx === -1) return prev;
        const copy = [...prev];
        copy[idx] = {
          id: `wild_${Date.now()}`,
          letter: "",
          points: 0,
          isBlank: true,
        };
        return copy;
      });
    }
    setPerkDraftOptions(null);
  };

  // Keyboard support for desktop players
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        runEnd ||
        perkDraftOptions ||
        pendingBlankCell ||
        leaderboardOpen ||
        accountOpen ||
        swapMode
      ) {
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (e.key === "Enter" && placements.length > 0) {
        e.preventDefault();
        handlePlayWord();
        return;
      }
      if (e.key === "Escape") {
        recallAll();
        setFocusedCell(null);
        return;
      }
      if (e.key === "Backspace" && placements.length > 0) {
        e.preventDefault();
        const last = placements[placements.length - 1];
        recallTileAt(last.row, last.col);
        setFocusedCell((prev) =>
          prev ? { ...prev, row: last.row, col: last.col } : { row: last.row, col: last.col, dir: "H" },
        );
        return;
      }
      if (/^[a-zA-Z]$/.test(e.key) && focusedCell) {
        const ch = e.key.toUpperCase();
        const match =
          rack.find((t) => !t.isBlank && t.letter === ch) ?? rack.find((t) => t.isBlank);
        if (!match) return;
        let { row, col } = focusedCell;
        const { dir } = focusedCell;
        // Skip occupied cells along direction
        while (
          row < BOARD_SIZE &&
          col < BOARD_SIZE &&
          (board[row][col].tile !== null ||
            placements.some((p) => p.row === row && p.col === col))
        ) {
          if (dir === "H") col++;
          else row++;
        }
        if (row < BOARD_SIZE && col < BOARD_SIZE) {
          const tileToPlace = match.isBlank ? { ...match, assignedLetter: ch } : match;
          placeTileAt(tileToPlace, row, col);
          const nextR = dir === "H" ? row : Math.min(BOARD_SIZE - 1, row + 1);
          const nextC = dir === "H" ? Math.min(BOARD_SIZE - 1, col + 1) : col;
          setFocusedCell({ row: nextR, col: nextC, dir });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    accountOpen,
    board,
    focusedCell,
    handlePlayWord,
    leaderboardOpen,
    pendingBlankCell,
    perkDraftOptions,
    placeTileAt,
    placements,
    rack,
    recallAll,
    recallTileAt,
    runEnd,
    swapMode,
  ]);

  // Display name update handler (for both guests and signed-in users)
  const handleDisplayNameChange = async (
    rawName: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = rawName.trim();
    if (trimmed.length < 1 || trimmed.length > 24) {
      return { ok: false, error: "Name must be 1 to 24 characters." };
    }

    if (profile.authenticated) {
      try {
        const res = await fetch("/api/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ displayName: trimmed }),
        });
        const data = (await res.json()) as { ok?: boolean; displayName?: string; error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error || "Could not update name." };
        }
        setProfile((prev) => ({ ...prev, displayName: data.displayName || trimmed }));
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error saving display name." };
      }
    } else {
      setGuestName(trimmed);
      setGuestNamePrompt(trimmed);
      saveGuestIdentity({ guestId, displayName: trimmed });
      try {
        await fetch("/api/leaderboard", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ guestId, displayName: trimmed }),
        });
      } catch {
        // local save still succeeded
      }
      return { ok: true };
    }
  };

  // Guest inline leaderboard submit on summary screen
  const handleGuestSummarySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = guestNamePrompt.trim();
    if (!trimmed) return;
    setGuestName(trimmed);
    saveGuestIdentity({ guestId, displayName: trimmed });
    await submitScoreToLeaderboard(mode, score, playedWords, trimmed);
  };

  // Request optional AI Word Coach tip
  const handleAskAiCoach = async () => {
    setCoachLoading(true);
    setCoachTip(null);
    setCoachError(null);
    try {
      const res = await fetch("/api/ai-coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          score,
          outcome: runEnd?.outcome ?? "in_progress",
          words: playedWords
            .filter((w) => w.by === "player")
            .map((w) => `${w.word} (+${w.score})`),
          rack: rack.map((t) => (t.isBlank ? "*" : t.letter)),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        tip?: string;
        code?: string;
        message?: string;
      };
      if (res.ok && data.ok && data.tip) {
        setCoachTip(data.tip);
      } else {
        setCoachError({
          code: data.code,
          message: data.message || "AI Coach is unavailable right now.",
        });
      }
    } catch {
      setCoachError({ message: "Could not reach AI Coach." });
    } finally {
      setCoachLoading(false);
    }
  };

  // Copy Daily spoiler-free share grid
  const handleShareDaily = async () => {
    const playerWords = playedWords.filter((w) => w.by === "player");
    const best = playerWords.reduce<{ word: string; score: number }>(
      (acc, w) => (w.score > acc.score ? { word: w.word, score: w.score } : acc),
      { word: "", score: 0 },
    );
    const text = buildDailyShareText(localDateKey, score, best.word, best.score, turnScores);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  // Board square tap handler
  const handleCellClick = (row: number, col: number) => {
    if (runEnd || perkDraftOptions || botThinking) return;

    // If unsubmitted tile is here, recall it
    if (placements.some((p) => p.row === row && p.col === col)) {
      recallTileAt(row, col);
      return;
    }

    // If a rack tile is selected, place it here
    if (selectedRackId) {
      const tile = rack.find((t) => t.id === selectedRackId);
      if (tile && board[row][col].tile === null) {
        placeTileAt(tile, row, col);
        return;
      }
    }

    // Otherwise focus cell for optional keyboard entry
    if (board[row][col].tile === null) {
      setFocusedCell((prev) =>
        prev && prev.row === row && prev.col === col
          ? { row, col, dir: prev.dir === "H" ? "V" : "H" }
          : { row, col, dir: "H" },
      );
    }
  };

  // Drag-and-drop handlers
  const handleDragStart = (e: DragEvent<HTMLButtonElement>, tileId: string) => {
    e.dataTransfer.setData("text/plain", tileId);
    setSelectedRackId(tileId);
    playTilePickup();
  };

  const handleDropOnCell = (e: DragEvent<HTMLButtonElement>, row: number, col: number) => {
    e.preventDefault();
    const tileId = e.dataTransfer.getData("text/plain") || selectedRackId;
    if (!tileId) return;
    const tile = rack.find((t) => t.id === tileId);
    if (tile) {
      placeTileAt(tile, row, col);
    }
  };

  const boardIsEmpty = isBoardEmpty(board);
  const nextCheckpoint =
    mode === "run" ? RUN_CHECKPOINTS.find((cp) => turn <= cp.turn) ?? null : null;
  const closestMilestone = useMemo(() => getClosestUpcomingMilestone(meta), [meta]);

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-between bg-[#FAF6F0] px-2.5 pt-2 pb-3 text-stone-900 select-none sm:px-4">
      {/* Top HUD */}
      <header className="flex w-full max-w-[440px] flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-700 font-serif text-sm font-black text-amber-200 shadow-xs">
              T
            </span>
            <span className="text-base font-extrabold tracking-tight text-stone-900">
              TileForge
            </span>
          </div>

          {/* Mode Pills */}
          <div className="flex items-center rounded-xl bg-stone-200/80 p-0.5 text-xs font-bold">
            {(
              [
                { id: "daily", label: "Daily" },
                { id: "run", label: "Run" },
                { id: "bot", label: "vs Bot" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => startNewGame(m.id, localDateKey)}
                className={`min-h-[32px] rounded-lg px-2.5 transition active:scale-95 ${
                  mode === m.id
                    ? "bg-white text-teal-800 shadow-xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Utility Icon Buttons */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setLeaderboardTab(mode);
                setLeaderboardOpen(true);
              }}
              aria-label="Leaderboard and Mastery"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-amber-600 shadow-2xs transition hover:bg-amber-50 active:scale-95"
            >
              <Trophy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Profile and Account"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95"
            >
              <User className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMutedState(next);
                setMuted(next);
              }}
              aria-label={muted ? "Unmute sound" : "Mute sound"}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-stone-600 shadow-2xs transition hover:bg-stone-50 active:scale-95"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Score / Turn / Mode Status Strip */}
        <div className="flex items-center justify-between rounded-xl border border-stone-200/80 bg-white/90 px-3 py-1.5 text-xs shadow-2xs">
          <div className="flex items-center gap-3">
            <div>
              <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                {mode === "bot" ? "You" : "Score"}
              </span>
              <p className="font-mono text-base leading-tight font-extrabold text-teal-800">
                {score}
              </p>
            </div>
            {mode === "bot" && (
              <div className="border-l border-stone-200 pl-3">
                <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                  LexiBot
                </span>
                <p className="font-mono text-base leading-tight font-extrabold text-slate-700">
                  {botScore}
                </p>
              </div>
            )}
            {nextCheckpoint && (
              <div className="border-l border-stone-200 pl-3">
                <span className="text-[10px] font-semibold tracking-wider text-amber-600 uppercase">
                  Goal T{nextCheckpoint.turn}
                </span>
                <p className="font-mono text-sm leading-tight font-bold text-stone-800">
                  {score}/{nextCheckpoint.target}
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-right">
            {mode === "daily" && (
              <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                {formatDateKeyShort(localDateKey)}
              </span>
            )}
            <div>
              <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                Turn
              </span>
              <p className="font-mono text-sm leading-tight font-bold text-stone-800">
                {Math.min(turn, maxTurns)}/{maxTurns}
              </p>
            </div>
            <div>
              <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                Bag
              </span>
              <p className="font-mono text-sm leading-tight font-bold text-stone-600">
                {bag.length}
              </p>
            </div>
          </div>
        </div>

        {/* Active Perks strip in Run mode */}
        {mode === "run" && activePerks.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {activePerks.map((pid) => {
              const def = PERK_CATALOG.find((p) => p.id === pid);
              if (!def) return null;
              return (
                <span
                  key={pid}
                  title={def.shortDesc}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900"
                >
                  <Zap className="h-2.5 w-2.5 text-amber-600" />
                  {def.name}
                </span>
              );
            })}
          </div>
        )}

        {midnightNotice && (
          <div className="animate-notice-in rounded-lg bg-teal-700 px-3 py-1.5 text-center text-xs font-semibold text-white">
            {midnightNotice}
          </div>
        )}
      </header>

      {/* Center 9x9 Scrabble Board */}
      <main className="relative my-1.5 flex w-full max-w-[432px] flex-1 items-center justify-center">
        <div
          className={`relative aspect-square w-full max-w-[min(94vw,432px)] rounded-2xl bg-[#16302B] p-1.5 shadow-lg ring-1 ring-stone-900/15 transition-transform ${
            boardShake ? "animate-board-shake" : ""
          } ${hitStop ? "scale-[1.015]" : ""}`}
        >
          <div className="grid h-full w-full grid-cols-9 grid-rows-9 gap-[3px]">
            {board.map((rowArr, r) =>
              rowArr.map((cell, c) => {
                const draft = placements.find((p) => p.row === r && p.col === c);
                const tile = draft ? draft.tile : cell.tile;
                const isBotTile = !draft && cell.owner === "bot";
                const isFocused = focusedCell?.row === r && focusedCell?.col === c;
                const isFlashing = scoredCells.has(`${r},${c}`);
                const bonusMeta = BONUS_STYLES[cell.bonus];
                const pulseCenter = boardIsEmpty && placements.length === 0 && r === CENTER && c === CENTER;

                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    onClick={() => handleCellClick(r, c)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleDropOnCell(e, r, c)}
                    aria-label={
                      tile
                        ? `Row ${r + 1} Column ${c + 1}: ${getEffectiveLetter(tile)}`
                        : `Row ${r + 1} Column ${c + 1}: ${bonusMeta.label || "empty"}`
                    }
                    className={`relative flex items-center justify-center rounded-[5px] border text-center transition-transform duration-100 ${
                      tile
                        ? "border-transparent bg-transparent p-0"
                        : `${bonusMeta.bg} ${
                            cell.bonus === "NM" ? "border-[#E3D8C5]" : ""
                          } ${selectedRackId ? "hover:brightness-95 active:scale-95" : ""}`
                    } ${pulseCenter ? "animate-pulse-star" : ""} ${
                      isFocused && !tile ? "ring-2 ring-teal-400" : ""
                    }`}
                  >
                    {tile ? (
                      <span
                        className={`animate-tile-pop relative flex h-full w-full items-center justify-center rounded-[5px] font-bold shadow-[0_2px_0_0_rgba(0,0,0,0.22)] ${
                          draft
                            ? "bg-[#FFFBEB] text-teal-950 ring-2 ring-teal-400"
                            : isBotTile
                              ? "bg-[#E6F0F5] text-slate-800"
                              : "bg-[#FFF8E7] text-stone-900"
                        } ${isFlashing ? "animate-tile-score" : ""}`}
                      >
                        <span className="text-[clamp(14px,4.2vw,20px)] leading-none font-extrabold">
                          {getEffectiveLetter(tile)}
                        </span>
                        <span
                          className={`absolute right-[2px] bottom-[1px] font-mono text-[clamp(7px,1.9vw,9px)] leading-none font-bold ${
                            tile.isBlank ? "text-teal-600" : "text-stone-500"
                          }`}
                        >
                          {tile.isBlank ? "★" : tile.points}
                        </span>
                      </span>
                    ) : (
                      <span
                        className={`font-extrabold tracking-tight ${
                          cell.bonus === "ST"
                            ? "text-base sm:text-lg"
                            : "text-[clamp(8px,2.2vw,10px)]"
                        }`}
                      >
                        {bonusMeta.label}
                      </span>
                    )}
                  </button>
                );
              }),
            )}
          </div>

          {/* Directional Particle Overlay */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
            {particles.map((p) => (
              <span
                key={p.id}
                className="animate-particle absolute h-2 w-2 rounded-full"
                style={
                  {
                    left: `${p.xPct}%`,
                    top: `${p.yPct}%`,
                    backgroundColor: p.color,
                    "--dx": `${p.dx}px`,
                    "--dy": `${p.dy}px`,
                  } as CSSProperties
                }
              />
            ))}
            {scoreBursts.map((b) => (
              <div
                key={b.id}
                className="animate-score-float absolute flex flex-col items-center whitespace-nowrap"
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
              >
                <span className="rounded-full bg-amber-400 px-2.5 py-0.5 font-mono text-sm font-black text-stone-950 shadow-md">
                  {b.text}
                </span>
                {b.subtext && (
                  <span className="mt-0.5 rounded bg-stone-900/90 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                    {b.subtext}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Lower 40% Thumb Zone: Live Preview + Rack + Action Controls */}
      <section className="flex w-full max-w-[440px] flex-col gap-2">
        {/* Live Word Preview / Diegetic Status Bar */}
        <div className="flex min-h-[34px] items-center justify-between gap-2 rounded-xl bg-white/90 px-3 py-1.5 text-xs shadow-2xs ring-1 ring-stone-200/80">
          {swapMode ? (
            <span className="font-semibold text-amber-800">
              Tap rack tiles to swap ({swapSelectedIds.length} selected)
            </span>
          ) : botThinking ? (
            <span className="font-semibold text-slate-600">LexiBot is thinking…</span>
          ) : placements.length > 0 ? (
            liveEval.valid ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-bold text-teal-800">
                  {liveEval.words.map((w) => w.word).join(" + ")}
                </span>
                {liveEval.perkNotes.length > 0 && (
                  <span className="hidden truncate rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 sm:inline">
                    {liveEval.perkNotes[0]}
                  </span>
                )}
              </div>
            ) : (
              <span className="truncate font-semibold text-rose-600">{liveEval.reason}</span>
            )
          ) : boardIsEmpty ? (
            <span className="font-medium text-stone-600">
              Tap a tile, then tap <strong className="text-amber-600">★</strong> to start
            </span>
          ) : lastBotMessage && mode === "bot" ? (
            <span className="truncate font-medium text-slate-600">{lastBotMessage}</span>
          ) : (
            <span className="font-medium text-stone-500">
              Build off existing tiles • Hit <strong className="text-rose-600">TW</strong> &{" "}
              <strong className="text-teal-700">TL</strong>
            </span>
          )}

          {placements.length > 0 && liveEval.valid && (
            <span className="shrink-0 rounded-full bg-teal-700 px-2 py-0.5 font-mono text-xs font-extrabold text-white">
              +{liveEval.totalScore}
            </span>
          )}
        </div>

        {/* 7-Tile Wooden Rack */}
        <div className="rounded-2xl bg-[#3D2B1F] p-2 shadow-inner ring-1 ring-stone-900/20">
          <div className="flex items-center justify-center gap-1.5">
            {rack.map((tile) => {
              const isSelected = selectedRackId === tile.id;
              const isSwapPicked = swapSelectedIds.includes(tile.id);
              return (
                <button
                  key={tile.id}
                  type="button"
                  draggable={!swapMode && !runEnd}
                  onDragStart={(e) => handleDragStart(e, tile.id)}
                  onClick={() => {
                    if (runEnd || perkDraftOptions || botThinking) return;
                    if (swapMode) {
                      setSwapSelectedIds((prev) =>
                        prev.includes(tile.id)
                          ? prev.filter((id) => id !== tile.id)
                          : [...prev, tile.id],
                      );
                      playTilePickup();
                      return;
                    }
                    setSelectedRackId((prev) => (prev === tile.id ? null : tile.id));
                    playTilePickup();
                  }}
                  aria-label={tile.isBlank ? "Wildcard blank tile" : `Tile ${tile.letter}, ${tile.points} points`}
                  className={`relative flex h-12 min-w-[42px] flex-1 max-w-[54px] items-center justify-center rounded-xl font-extrabold transition-all duration-150 ease-out active:scale-95 ${
                    isSwapPicked
                      ? "-translate-y-1.5 bg-amber-200 text-amber-950 ring-2 ring-amber-400 shadow-md"
                      : isSelected
                        ? "-translate-y-2 bg-[#FFFBEB] text-teal-900 ring-2 ring-teal-400 shadow-lg"
                        : "bg-[#FFF8E7] text-stone-900 shadow-[0_3px_0_0_#C9B48E] hover:-translate-y-0.5"
                  }`}
                >
                  <span className="text-xl leading-none">
                    {tile.isBlank ? "★" : tile.letter}
                  </span>
                  <span
                    className={`absolute right-1.5 bottom-1 font-mono text-[10px] leading-none font-bold ${
                      tile.isBlank ? "text-teal-600" : "text-stone-500"
                    }`}
                  >
                    {tile.isBlank ? "0" : tile.points}
                  </span>
                </button>
              );
            })}
            {rack.length === 0 && (
              <div className="flex h-12 items-center text-xs font-medium text-amber-100/70">
                All tiles placed — tap Play!
              </div>
            )}
          </div>
        </div>

        {/* Primary Thumb-Zone Action Controls (>= 44x44px) */}
        {swapMode ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setSwapMode(false);
                setSwapSelectedIds([]);
              }}
              className="min-h-[48px] rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 transition hover:bg-stone-50 active:scale-95"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={swapSelectedIds.length === 0}
              onClick={handleConfirmSwap}
              className="min-h-[48px] rounded-xl bg-amber-500 text-sm font-extrabold text-stone-950 shadow-sm transition hover:bg-amber-600 active:scale-95 disabled:opacity-50"
            >
              Swap {swapSelectedIds.length} Tile{swapSelectedIds.length === 1 ? "" : "s"}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-5 gap-1.5">
            <button
              type="button"
              onClick={recallAll}
              disabled={placements.length === 0}
              aria-label="Recall tiles"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40"
            >
              <RotateCcw className="mb-0.5 h-4 w-4" />
              Recall
            </button>
            <button
              type="button"
              onClick={shuffleRack}
              aria-label="Shuffle rack"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95"
            >
              <Shuffle className="mb-0.5 h-4 w-4" />
              Shuffle
            </button>
            <button
              type="button"
              disabled={bag.length === 0 || Boolean(runEnd) || botThinking}
              onClick={() => {
                recallAll();
                setSwapMode(true);
                setSwapSelectedIds([]);
              }}
              aria-label="Swap tiles"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40"
            >
              <ArrowLeftRight className="mb-0.5 h-4 w-4" />
              Swap
            </button>
            <button
              type="button"
              disabled={Boolean(runEnd) || botThinking}
              onClick={handlePassTurn}
              aria-label="Pass turn"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-600 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40"
            >
              Pass
            </button>
            <button
              type="button"
              disabled={placements.length === 0 || Boolean(runEnd) || botThinking}
              onClick={handlePlayWord}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl px-2 text-sm font-extrabold shadow-sm transition active:scale-95 disabled:opacity-45 ${
                placements.length > 0 && liveEval.valid
                  ? "bg-teal-700 text-white hover:bg-teal-800"
                  : "bg-stone-300 text-stone-700"
              }`}
            >
              <span>Play</span>
              {placements.length > 0 && liveEval.valid && (
                <span className="font-mono text-[10px] leading-none text-amber-200">
                  +{liveEval.totalScore}
                </span>
              )}
            </button>
          </div>
        )}
      </section>

      {/* Wildcard Blank Letter Picker Modal */}
      {pendingBlankCell && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-[2px]"
          onClick={() => setPendingBlankCell(null)}
        >
          <div
            className="animate-sheet-up w-full max-w-xs rounded-2xl bg-[#FAF6F0] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-3 text-center text-sm font-extrabold text-stone-900">
              Choose Wildcard Letter
            </h3>
            <div className="grid grid-cols-7 gap-1.5">
              {"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => handleAssignBlankLetter(ch)}
                  className="flex h-10 items-center justify-center rounded-lg bg-[#FFF8E7] font-bold text-stone-900 shadow-[0_2px_0_0_#C9B48E] transition hover:bg-amber-100 active:scale-95"
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Run Mode Perk Draft Modal */}
      {perkDraftOptions && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/60 p-3 backdrop-blur-[2px] sm:items-center">
          <div className="animate-sheet-up w-full max-w-sm rounded-2xl border border-amber-300/60 bg-[#FAF6F0] p-4 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400 text-stone-950">
                <Zap className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-extrabold text-stone-900">Draft a Run Perk</h3>
                <p className="text-xs text-stone-500">Pick 1 synergy for the rest of this run</p>
              </div>
            </div>
            <div className="space-y-2">
              {perkDraftOptions.map((perk) => (
                <button
                  key={perk.id}
                  type="button"
                  onClick={() => handlePickPerk(perk)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3 text-left shadow-2xs transition hover:border-teal-500 hover:bg-teal-50/40 active:scale-[0.98]"
                >
                  <div>
                    <p className="text-sm font-extrabold text-stone-900">{perk.name}</p>
                    <p className="text-xs text-stone-600">{perk.shortDesc}</p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-amber-100 px-2 py-1 font-mono text-[10px] font-extrabold text-amber-900">
                    {perk.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* End-of-Run Summary Sheet */}
      {runEnd && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-stone-950/60 p-3 backdrop-blur-[2px] sm:items-center">
          <div className="animate-sheet-up max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-stone-200 bg-[#FAF6F0] p-4 shadow-2xl">
            <div className="text-center">
              <span
                className={`inline-flex rounded-full px-3 py-1 text-xs font-extrabold ${
                  runEnd.outcome === "checkpoint_failed" || runEnd.outcome === "bot_loss"
                    ? "bg-rose-100 text-rose-800"
                    : "bg-teal-100 text-teal-800"
                }`}
              >
                {mode === "daily"
                  ? `Daily • ${formatDateKeyShort(localDateKey)}`
                  : mode === "run"
                    ? "Perk Run"
                    : "vs LexiBot"}
              </span>
              <h2 className="mt-2 text-xl font-extrabold text-stone-900">{runEnd.headline}</h2>
              <p className="mt-1 text-xs text-stone-600">{runEnd.detail}</p>
            </div>

            {/* Readable Failure Counter-Strategy Hint */}
            {runEnd.missedHint && runEnd.missedHint.word && (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950">
                <strong>Counter-strategy:</strong> Your rack could have played{" "}
                <span className="font-mono font-extrabold">{runEnd.missedHint.word}</span> for{" "}
                <span className="font-mono font-bold">+{runEnd.missedHint.score} pts</span>.
              </div>
            )}

            {/* Score & Stats Grid */}
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-stone-200 bg-white p-3 text-center">
              <div>
                <p className="font-mono text-xl font-black text-teal-800">{score}</p>
                <p className="text-[11px] font-medium text-stone-500">Total Pts</p>
              </div>
              <div>
                <p className="font-mono text-xl font-black text-stone-900">
                  {playedWords.filter((w) => w.by === "player").length}
                </p>
                <p className="text-[11px] font-medium text-stone-500">Words</p>
              </div>
              <div>
                <p className="truncate font-mono text-base leading-7 font-black text-amber-700">
                  {playedWords
                    .filter((w) => w.by === "player")
                    .reduce((best, w) => (w.score > best.score ? w : best), {
                      word: "—",
                      score: 0,
                    }).word}
                </p>
                <p className="text-[11px] font-medium text-stone-500">Best Word</p>
              </div>
            </div>

            {/* Unfinished Momentum: Single Closest Upcoming Milestone */}
            <div className="mt-3 rounded-xl border border-stone-200 bg-white p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-stone-800">Next Unlock: {closestMilestone.label}</span>
                <span className="font-mono font-bold text-teal-700">{closestMilestone.pct}%</span>
              </div>
              <p className="mt-0.5 text-[11px] text-stone-500">{closestMilestone.description}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-500"
                  style={{ width: `${closestMilestone.pct}%` }}
                />
              </div>
            </div>

            {/* Guest Display Name & Leaderboard Submit */}
            {!profile.authenticated && submitState !== "saved" && (
              <form
                onSubmit={(e) => void handleGuestSummarySubmit(e)}
                className="mt-3 rounded-xl border border-stone-200 bg-white p-3"
              >
                <label className="block text-xs font-bold text-stone-800">
                  Post to Leaderboard (no sign-in needed)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    required
                    value={guestNamePrompt}
                    onChange={(e) => setGuestNamePrompt(e.target.value)}
                    placeholder="Your display name"
                    className="min-h-[40px] flex-1 rounded-lg border border-stone-300 px-2.5 text-sm text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={submitState === "submitting"}
                    className="min-h-[40px] rounded-lg bg-amber-500 px-3 text-xs font-extrabold text-stone-950 transition hover:bg-amber-600 active:scale-95 disabled:opacity-60"
                  >
                    {submitState === "submitting" ? "Saving…" : "Post"}
                  </button>
                </div>
              </form>
            )}

            {submitMessage && (
              <p
                className={`mt-2 text-center text-xs font-semibold ${
                  submitState === "error" ? "text-rose-600" : "text-teal-700"
                }`}
              >
                {submitMessage}
              </p>
            )}

            {/* Optional AI Word Coach */}
            <div className="mt-3 rounded-xl border border-stone-200 bg-white p-3">
              {coachTip ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-teal-800">
                    <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                    AI Word Coach
                  </div>
                  <p className="text-xs leading-relaxed text-stone-700">{coachTip}</p>
                </div>
              ) : coachError ? (
                <div className="space-y-1.5 text-xs">
                  <p className="font-medium text-stone-700">{coachError.message}</p>
                  {coachError.code === "unauthenticated" && (
                    <Link
                      href="/auth"
                      className="inline-flex font-bold text-teal-700 underline"
                    >
                      Sign in to unlock AI Word Coach
                    </Link>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={coachLoading}
                  onClick={() => void handleAskAiCoach()}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-stone-100 text-xs font-bold text-stone-800 transition hover:bg-stone-200/80 active:scale-95 disabled:opacity-60"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  {coachLoading ? "Analyzing your words…" : "Get AI Word Coach Tip"}
                </button>
              )}
            </div>

            {/* Action Buttons: Share, Leaderboard & 1-Tap Instant Play Again */}
            <div className="mt-4 flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                {mode === "daily" ? (
                  <button
                    type="button"
                    onClick={() => void handleShareDaily()}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95"
                  >
                    {copiedShare ? (
                      <>
                        <Check className="h-4 w-4 text-teal-700" />
                        Copied Grid!
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Share Result
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => startNewGame("daily", localDateKey)}
                    className="min-h-[44px] rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95"
                  >
                    Play Daily
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setLeaderboardTab(mode);
                    setLeaderboardOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95"
                >
                  <Trophy className="h-4 w-4 text-amber-600" />
                  Leaderboard
                </button>
              </div>

              <button
                type="button"
                onClick={() => startNewGame(mode, localDateKey)}
                className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-extrabold text-white shadow-md transition hover:bg-teal-800 active:scale-95"
              >
                Play Again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard & Mastery Modal */}
      <LeaderboardModal
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        initialTab={leaderboardTab}
        localDateKey={localDateKey}
        guestId={guestId}
        displayName={activeDisplayName}
        isAuthenticated={profile.authenticated}
        meta={meta}
        onDisplayNameChange={handleDisplayNameChange}
      />

      {/* Account / Profile Modal */}
      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        authenticated={profile.authenticated}
        authConfigured={profile.authConfigured}
        email={profile.email}
        displayName={activeDisplayName}
        onDisplayNameChange={handleDisplayNameChange}
      />
    </div>
  );
}
