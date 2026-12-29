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
  Settings,
  Shuffle,
  Sparkles,
  Trophy,
  User,
  Users,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AccountModal } from "@/components/account-modal";
import {
  LeaderboardModal,
  type LeaderboardTabId,
} from "@/components/leaderboard-modal";
import {
  MatchSetupModal,
  type CpuSetupConfig,
} from "@/components/match-setup-modal";
import { SettingsModal } from "@/components/settings-modal";
import {
  formatDateKeyShort,
  getLocalDateKey,
  msUntilLocalMidnight,
} from "@/lib/date-utils";
import {
  BOARD_SIZE,
  buildDailyShareText,
  calculateEloUpdate,
  CENTER,
  createBoard,
  createTileBag,
  evaluatePlacement,
  findBestMove,
  getCpuDifficulty,
  getEffectiveLetter,
  isBoardEmpty,
  PERK_CATALOG,
  RACK_SIZE,
  type BoardCell,
  type BonusType,
  type CpuDifficultyId,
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
import type { NetworkRoomPublicView } from "@/lib/network-room";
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
import {
  applyThemePreference,
  loadThemePreference,
  saveThemePreference,
  subscribeSystemTheme,
  type ThemePreference,
} from "@/lib/theme";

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
  by: string;
  isHumanPrimary: boolean;
  turn: number;
}

interface MatchPlayer {
  id: string;
  name: string;
  isCpu: boolean;
  difficulty?: CpuDifficultyId;
  elo?: number;
  score: number;
  rack: Tile[];
  colorIndex: number;
}

interface RunEndState {
  outcome: "complete" | "checkpoint_failed" | "win" | "loss" | "tie";
  headline: string;
  detail: string;
  missedHint?: { word: string; score: number } | null;
  eloChange?: { before: number; after: number; delta: number } | null;
  standings?: Array<{ name: string; score: number; badge?: string; isMe?: boolean }>;
}

interface ProfileState {
  authenticated: boolean;
  authConfigured: boolean;
  email: string | null;
  displayName: string;
}

const DAILY_MAX_TURNS = 8;
const RUN_MAX_TURNS = 10;
const CPU_MAX_ROUNDS = 10;
const LOCAL_MAX_ROUNDS = 12;

const RUN_CHECKPOINTS = [
  { turn: 4, target: 55 },
  { turn: 8, target: 130 },
];

const BONUS_STYLES: Record<BonusType, { bg: string; label: string }> = {
  NM: {
    bg: "bg-[#EFE7D8] text-stone-400 dark:bg-stone-800/90 dark:text-stone-600",
    label: "",
  },
  DL: {
    bg: "bg-sky-200/90 text-sky-900 border-sky-300 dark:bg-sky-900/70 dark:text-sky-200 dark:border-sky-700",
    label: "DL",
  },
  TL: {
    bg: "bg-teal-600 text-white border-teal-700 dark:bg-teal-700 dark:border-teal-600",
    label: "TL",
  },
  DW: {
    bg: "bg-orange-300/95 text-orange-950 border-orange-400 dark:bg-orange-800/80 dark:text-orange-100 dark:border-orange-700",
    label: "DW",
  },
  TW: {
    bg: "bg-rose-600 text-white border-rose-700 dark:bg-rose-700 dark:border-rose-600",
    label: "TW",
  },
  ST: {
    bg: "bg-amber-500 text-white border-amber-600 dark:bg-amber-600 dark:border-amber-500",
    label: "★",
  },
};

const PLAYER_TILE_TINTS = [
  "bg-[#FFF8E7] text-stone-900", // Player 0 (Primary ivory)
  "bg-[#E3F2FD] text-slate-900", // Player 1 / CPU 1 (Ice blue)
  "bg-[#FCE7F3] text-rose-950", // Player 2 / CPU 2 (Blush)
  "bg-[#ECFCCB] text-lime-950", // Player 3 / CPU 3 (Sage)
  "bg-[#EDE9FE] text-violet-950", // Player 4 (Lavender)
];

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

  // Deterministic initial 15x15 Daily board & 100-tile bag
  const initialDaily = useMemo(() => {
    const seed = `daily:${localDateKey}`;
    const freshBag = createTileBag(seed);
    const { drawn, rest } = drawFromBag(freshBag, RACK_SIZE);
    return {
      board: createBoard(),
      rack: drawn,
      bag: rest,
    };
  }, [localDateKey]);

  // Core board & solo/run state
  const [board, setBoard] = useState<BoardCell[][]>(() => initialDaily.board);
  const [bag, setBag] = useState<Tile[]>(() => initialDaily.bag);
  const [rack, setRack] = useState<Tile[]>(() => initialDaily.rack);
  const [placements, setPlacements] = useState<PlacedTile[]>([]);

  // Multi-player state (shared by vs CPU 1-3 & Local Pass-and-Play 2-5)
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [currentPlayerIdx, setCurrentPlayerIdx] = useState(0);
  const [consecutivePasses, setConsecutivePasses] = useState(0);
  const [passCurtainPlayer, setPassCurtainPlayer] = useState<string | null>(null);
  const [lastCpuConfig, setLastCpuConfig] = useState<CpuSetupConfig[]>([
    { name: "CPU 1", difficulty: "club" },
  ]);
  const [lastLocalNames, setLastLocalNames] = useState<string[]>(["Player 1", "Player 2"]);

  // Network multiplayer state
  const [networkRoom, setNetworkRoom] = useState<NetworkRoomPublicView | null>(null);
  const [networkLoading, setNetworkLoading] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [urlRoomCode, setUrlRoomCode] = useState("");
  const [copiedRoomCode, setCopiedRoomCode] = useState(false);

  // Interaction & Zoom state
  const [zoomed, setZoomed] = useState(false);
  const [selectedRackId, setSelectedRackId] = useState<string | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number; dir: "H" | "V" } | null>(null);
  const [pendingBlankCell, setPendingBlankCell] = useState<{ row: number; col: number; tile: Tile } | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapSelectedIds, setSwapSelectedIds] = useState<string[]>([]);

  // Scoring, turns & perks
  const [score, setScore] = useState(0);
  const [turn, setTurn] = useState(1);
  const [comboStreak, setComboStreak] = useState(0);
  const [turnScores, setTurnScores] = useState<number[]>([]);
  const [playedWords, setPlayedWords] = useState<PlayedWordRecord[]>([]);
  const [activePerks, setActivePerks] = useState<PerkId[]>([]);
  const [perkDraftOptions, setPerkDraftOptions] = useState<PerkDef[] | null>(null);
  const [cpuThinkingName, setCpuThinkingName] = useState<string | null>(null);
  const [lastActivityMsg, setLastActivityMsg] = useState<string | null>(null);
  const [runEnd, setRunEnd] = useState<RunEndState | null>(null);
  const [runStartedAt, setRunStartedAt] = useState<number>(() => Date.now());

  // Juice, theme & audio state
  const [theme, setTheme] = useState<ThemePreference>("system");
  const [muted, setMutedState] = useState(false);
  const [boardShake, setBoardShake] = useState(false);
  const [hitStop, setHitStop] = useState(false);
  const [scoredCells, setScoredCells] = useState<Set<string>>(new Set());
  const [particles, setParticles] = useState<Particle[]>([]);
  const [scoreBursts, setScoreBursts] = useState<ScoreBurst[]>([]);
  const [copiedShare, setCopiedShare] = useState(false);
  const [midnightNotice, setMidnightNotice] = useState<string | null>(null);

  // Meta, Profile, Modals & AI Coach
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
  const [leaderboardTab, setLeaderboardTab] = useState<LeaderboardTabId>("daily");
  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupInitialTab, setSetupInitialTab] = useState<"cpu" | "local" | "network">("cpu");

  // End-of-run leaderboard submission state
  const [guestNamePrompt, setGuestNamePrompt] = useState("");
  const [submitState, setSubmitState] = useState<"idle" | "submitting" | "saved" | "error">("idle");
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  // AI Word Coach state
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachTip, setCoachTip] = useState<string | null>(null);
  const [coachError, setCoachError] = useState<{ code?: string; message: string } | null>(null);

  const hubBridgeRef = useRef<ReturnType<typeof createHubBridge> | null>(null);
  const cpuTimerRef = useRef<number | null>(null);

  const activeDisplayName = profile.authenticated ? profile.displayName : guestName;

  // Derived active board, bag count, and active rack depending on mode
  const displayedBoard = mode === "network" && networkRoom ? networkRoom.board : board;
  const displayedBagCount = mode === "network" && networkRoom ? networkRoom.bagCount : bag.length;

  const isMyNetworkTurn =
    mode === "network" &&
    networkRoom !== null &&
    networkRoom.status === "active" &&
    networkRoom.myIndex >= 0 &&
    networkRoom.currentTurnIndex === networkRoom.myIndex;

  const displayedRack: Tile[] = useMemo(() => {
    if (mode === "network" && networkRoom) {
      const placedIds = new Set(placements.map((p) => p.tile.id));
      return networkRoom.myRack.filter((t) => !placedIds.has(t.id));
    }
    if ((mode === "bot" || mode === "local") && players.length > 0) {
      if (mode === "bot") {
        // Human is always player 0
        return players[0]?.rack ?? [];
      }
      return players[currentPlayerIdx]?.rack ?? [];
    }
    return rack;
  }, [currentPlayerIdx, mode, networkRoom, placements, players, rack]);

  const canInteract = useMemo(() => {
    if (runEnd || perkDraftOptions || passCurtainPlayer) return false;
    if (mode === "bot") return !cpuThinkingName && currentPlayerIdx === 0;
    if (mode === "network") return isMyNetworkTurn && !networkLoading;
    return true;
  }, [
    cpuThinkingName,
    currentPlayerIdx,
    isMyNetworkTurn,
    mode,
    networkLoading,
    passCurtainPlayer,
    perkDraftOptions,
    runEnd,
  ]);

  const maxTurns =
    mode === "daily"
      ? DAILY_MAX_TURNS
      : mode === "run"
        ? RUN_MAX_TURNS
        : mode === "bot"
          ? CPU_MAX_ROUNDS
          : LOCAL_MAX_ROUNDS;

  const resetCommonUi = useCallback(() => {
    if (cpuTimerRef.current !== null) {
      window.clearTimeout(cpuTimerRef.current);
      cpuTimerRef.current = null;
    }
    setPlacements([]);
    setSelectedRackId(null);
    setFocusedCell(null);
    setPendingBlankCell(null);
    setSwapMode(false);
    setSwapSelectedIds([]);
    setComboStreak(0);
    setTurnScores([]);
    setPlayedWords([]);
    setActivePerks([]);
    setPerkDraftOptions(null);
    setCpuThinkingName(null);
    setLastActivityMsg(null);
    setPassCurtainPlayer(null);
    setRunEnd(null);
    setRunStartedAt(Date.now());
    setCopiedShare(false);
    setSubmitState("idle");
    setSubmitMessage(null);
    setCoachTip(null);
    setCoachError(null);
    setScoredCells(new Set());
    setConsecutivePasses(0);
  }, []);

  // Start Solo Daily or Perk Run
  const startSoloGame = useCallback(
    (targetMode: "daily" | "run", dateKey: string) => {
      resetCommonUi();
      const seed =
        targetMode === "daily"
          ? `daily:${dateKey}`
          : `run:${Date.now()}:${Math.random()}`;
      const freshBag = createTileBag(seed);
      const { drawn, rest } = drawFromBag(freshBag, RACK_SIZE);
      setMode(targetMode);
      setBoard(createBoard());
      setRack(drawn);
      setBag(rest);
      setPlayers([]);
      setCurrentPlayerIdx(0);
      setScore(0);
      setTurn(1);
    },
    [resetCommonUi],
  );

  // Start Multi-CPU Rated Match (1 to 3 CPUs with independent Elo difficulties)
  const startCpuMatch = useCallback(
    (cpus: CpuSetupConfig[]) => {
      resetCommonUi();
      setLastCpuConfig(cpus);
      let remainingBag = createTileBag(`cpu:${Date.now()}:${Math.random()}`);
      const humanDraw = drawFromBag(remainingBag, RACK_SIZE);
      remainingBag = humanDraw.rest;

      const matchPlayers: MatchPlayer[] = [
        {
          id: "human",
          name: activeDisplayName || "You",
          isCpu: false,
          elo: meta.eloRating,
          score: 0,
          rack: humanDraw.drawn,
          colorIndex: 0,
        },
      ];

      cpus.slice(0, 3).forEach((cpu, idx) => {
        const diff = getCpuDifficulty(cpu.difficulty);
        const draw = drawFromBag(remainingBag, RACK_SIZE);
        remainingBag = draw.rest;
        matchPlayers.push({
          id: `cpu_${idx + 1}`,
          name: `${cpu.name} (${diff.name})`,
          isCpu: true,
          difficulty: diff.id,
          elo: diff.elo,
          score: 0,
          rack: draw.drawn,
          colorIndex: idx + 1,
        });
      });

      setMode("bot");
      setBoard(createBoard());
      setBag(remainingBag);
      setPlayers(matchPlayers);
      setCurrentPlayerIdx(0);
      setScore(0);
      setTurn(1);
    },
    [activeDisplayName, meta.eloRating, resetCommonUi],
  );

  // Start Local Pass-and-Play Match (2 to 5 human players)
  const startLocalMatch = useCallback(
    (names: string[]) => {
      resetCommonUi();
      setLastLocalNames(names);
      let remainingBag = createTileBag(`local:${Date.now()}:${Math.random()}`);
      const matchPlayers: MatchPlayer[] = names.slice(0, 5).map((name, idx) => {
        const draw = drawFromBag(remainingBag, RACK_SIZE);
        remainingBag = draw.rest;
        return {
          id: `local_${idx}`,
          name,
          isCpu: false,
          score: 0,
          rack: draw.drawn,
          colorIndex: idx,
        };
      });

      setMode("local");
      setBoard(createBoard());
      setBag(remainingBag);
      setPlayers(matchPlayers);
      setCurrentPlayerIdx(0);
      setScore(0);
      setTurn(1);
    },
    [resetCommonUi],
  );

  // Theme application & OS system theme subscription
  const handleThemeChange = useCallback((pref: ThemePreference) => {
    setTheme(pref);
    saveThemePreference(pref);
    applyThemePreference(pref);
  }, []);

  useEffect(() => {
    return subscribeSystemTheme(() => {
      const pref = loadThemePreference();
      if (pref === "system") {
        applyThemePreference("system");
      }
    });
  }, []);

  // Initial mount: hydrate client storage, theme, profile, hub bridge, and optional ?room=CODE
  useEffect(() => {
    let active = true;
    const bridge = createHubBridge();
    hubBridgeRef.current = bridge;

    void Promise.resolve().then(() => {
      if (!active) return;
      const savedTheme = loadThemePreference();
      setTheme(savedTheme);
      applyThemePreference(savedTheme);
      setMutedState(isMuted());
      const guest = loadGuestIdentity();
      setGuestId(guest.guestId);
      setGuestName(guest.displayName);
      setGuestNamePrompt(guest.displayName);
      setMeta(loadMetaProgress());

      if (typeof window !== "undefined") {
        const roomParam = new URLSearchParams(window.location.search).get("room");
        if (roomParam && /^[A-Za-z0-9]{4,8}$/.test(roomParam.trim())) {
          setUrlRoomCode(roomParam.trim().toUpperCase());
          setSetupInitialTab("network");
          setSetupOpen(true);
        }
      }
    });

    void fetch("/api/profile", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            authenticated?: boolean;
            authConfigured?: boolean;
            user?: { email?: string; displayName?: string; eloRating?: number } | null;
          } | null,
        ) => {
          if (!active || !data) return;
          setProfile({
            authenticated: Boolean(data.authenticated),
            authConfigured: data.authConfigured !== false,
            email: data.user?.email ?? null,
            displayName: data.user?.displayName ?? "",
          });
          if (typeof data.user?.eloRating === "number" && Number.isFinite(data.user.eloRating)) {
            setMeta((prev) => {
              const updated = { ...prev, eloRating: data.user!.eloRating! };
              saveMetaProgress(updated);
              return updated;
            });
          }
        },
      )
      .catch(() => {});

    return () => {
      active = false;
      bridge.destroy();
      hubBridgeRef.current = null;
      if (cpuTimerRef.current !== null) {
        window.clearTimeout(cpuTimerRef.current);
      }
    };
  }, []);

  // Local-midnight daily rollover detection
  useEffect(() => {
    const checkRollover = () => {
      const nowKey = getLocalDateKey();
      if (nowKey !== localDateKey) {
        setLocalDateKey(nowKey);
        if (mode === "daily") {
          setMidnightNotice(`New Daily board unlocked for ${formatDateKeyShort(nowKey)}!`);
          startSoloGame("daily", nowKey);
          window.setTimeout(() => setMidnightNotice(null), 4000);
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
  }, [localDateKey, mode, startSoloGame]);

  // Poll network room state every 2.5s when connected to a room
  useEffect(() => {
    if (!networkRoom || networkRoom.status === "finished") return;
    let active = true;
    const poll = () => {
      const params = new URLSearchParams();
      if (guestId) params.set("guestId", guestId);
      void fetch(`/api/rooms/${networkRoom.code}?${params.toString()}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { ok?: boolean; room?: NetworkRoomPublicView } | null) => {
          if (!active || !data?.ok || !data.room) return;
          setNetworkRoom((prev) => {
            if (prev && prev.version === data.room!.version) return prev;
            if (data.room!.status === "active" && prev?.status === "lobby") {
              setSetupOpen(false);
              setMode("network");
            }
            return data.room!;
          });
        })
        .catch(() => {});
    };

    const interval = window.setInterval(poll, 2500);
    window.addEventListener("focus", poll);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", poll);
    };
  }, [guestId, networkRoom]);

  // Live evaluation of current placements
  const liveEval = useMemo(
    () =>
      evaluatePlacement(
        displayedBoard,
        placements,
        mode === "run" ? activePerks : [],
        mode === "run" ? comboStreak : 0,
      ),
    [activePerks, comboStreak, displayedBoard, mode, placements],
  );

  // Tactile particles + score burst + hit-stop/shake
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
        const dist = (bigImpact ? 48 : 30) + Math.random() * 22;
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

  // Submit score to Neon Postgres leaderboard (for daily, run, and vs CPU)
  const submitScoreToLeaderboard = useCallback(
    async (
      finalMode: "daily" | "run" | "bot",
      finalScore: number,
      words: PlayedWordRecord[],
      nameOverride?: string,
    ) => {
      const myWords = words.filter((w) => w.isHumanPrimary);
      const best = myWords.reduce<{ word: string; score: number }>(
        (acc, w) => (w.score > acc.score ? { word: w.word, score: w.score } : acc),
        { word: "", score: 0 },
      );
      const chosenName = (nameOverride ?? activeDisplayName).trim();
      if (!profile.authenticated && !chosenName) return;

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
            wordsPlayed: myWords.length,
            solveSeconds,
            guestId: profile.authenticated ? undefined : guestId,
            displayName: chosenName || undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          configured?: boolean;
          error?: string;
          message?: string;
        };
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

  // Finalize game, update Meta Loop & Elo Rating
  const finishGame = useCallback(
    (
      endState: RunEndState,
      finalScore: number,
      words: PlayedWordRecord[],
      hitTWCount: number,
      qzCount: number,
      bingoCount: number,
      newEloOverride?: number,
    ) => {
      setRunEnd(endState);
      playGameEnd(endState.outcome !== "checkpoint_failed" && endState.outcome !== "loss");

      const myWords = words.filter((w) => w.isHumanPrimary);
      const best = myWords.reduce<{ word: string; score: number }>(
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
          eloRating: newEloOverride ?? prev.eloRating,
          gamesPlayed: prev.gamesPlayed + 1,
          dailyCompletedDates: nextDailyDates,
          bestDailyScore: mode === "daily" ? Math.max(prev.bestDailyScore, finalScore) : prev.bestDailyScore,
          bestRunScore: mode === "run" ? Math.max(prev.bestRunScore, finalScore) : prev.bestRunScore,
          bestWord: best.score > prev.bestWordScore ? best.word : prev.bestWord,
          bestWordScore: Math.max(prev.bestWordScore, best.score),
          botWins: mode === "bot" && endState.outcome === "win" ? prev.botWins + 1 : prev.botWins,
          bingos: prev.bingos + bingoCount,
          qOrZWords: prev.qOrZWords + qzCount,
          tripleWordPlays: prev.tripleWordPlays + hitTWCount,
        };
        saveMetaProgress(updated);
        return updated;
      });

      if (newEloOverride !== undefined && profile.authenticated) {
        void fetch("/api/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eloRating: newEloOverride }),
        }).catch(() => {});
      }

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
            moves: myWords.length,
            solveSeconds,
          },
          updatedAt: new Date().toISOString(),
        });
      }

      if ((mode === "daily" || mode === "run" || mode === "bot") && (profile.authenticated || guestName.trim())) {
        void submitScoreToLeaderboard(mode, finalScore, words);
      }
    },
    [guestName, localDateKey, mode, profile.authenticated, runStartedAt, submitScoreToLeaderboard],
  );

  // Finalize vs CPU match with Elo rating calculation
  const finalizeCpuMatch = useCallback(
    (
      finalPlayers: MatchPlayer[],
      words: PlayedWordRecord[],
      twCount: number,
      qzCount: number,
      bingoCount: number,
    ) => {
      const human = finalPlayers[0];
      const cpus = finalPlayers.slice(1);
      const sorted = [...finalPlayers].sort((a, b) => b.score - a.score);
      const topScore = sorted[0]?.score ?? 0;
      const humanRank = sorted.findIndex((p) => p.id === human.id) + 1;
      const tiedForFirst = sorted.filter((p) => p.score === topScore).length > 1 && human.score === topScore;

      const outcome: RunEndState["outcome"] = tiedForFirst
        ? "tie"
        : humanRank === 1
          ? "win"
          : "loss";

      const beforeElo = meta.eloRating;
      const { newElo, delta } = calculateEloUpdate(
        beforeElo,
        human.score,
        cpus.map((c) => ({ elo: c.elo ?? 1200, score: c.score })),
      );

      finishGame(
        {
          outcome,
          headline:
            outcome === "win"
              ? "Victory!"
              : outcome === "tie"
                ? "Tied for 1st!"
                : `Finished #${humanRank} of ${finalPlayers.length}`,
          detail: `${sorted[0].name} led with ${sorted[0].score} pts.`,
          eloChange: { before: beforeElo, after: newElo, delta },
          standings: sorted.map((p) => ({
            name: p.name,
            score: p.score,
            badge: p.isCpu ? `${p.elo} Elo` : "You",
            isMe: !p.isCpu,
          })),
        },
        human.score,
        words,
        twCount,
        qzCount,
        bingoCount,
        newElo,
      );
    },
    [finishGame, meta.eloRating],
  );

  // Finalize Local Pass-and-Play match
  const finalizeLocalMatch = useCallback(
    (finalPlayers: MatchPlayer[], words: PlayedWordRecord[]) => {
      const sorted = [...finalPlayers].sort((a, b) => b.score - a.score);
      const topScore = sorted[0]?.score ?? 0;
      const winners = sorted.filter((p) => p.score === topScore);
      finishGame(
        {
          outcome: winners.length > 1 ? "tie" : "win",
          headline:
            winners.length > 1
              ? `Tie: ${winners.map((w) => w.name).join(" & ")}!`
              : `${winners[0].name} Wins!`,
          detail: `Finished with ${topScore} pts on the 15×15 board.`,
          standings: sorted.map((p) => ({
            name: p.name,
            score: p.score,
          })),
        },
        sorted[0]?.score ?? 0,
        words,
        0,
        0,
        0,
      );
    },
    [finishGame],
  );

  // Run sequential CPU turns for all CPU opponents in vs CPU mode
  const runCpuTurnSequence = useCallback(
    (
      startCpuIdx: number,
      curBoard: BoardCell[][],
      curBag: Tile[],
      curPlayers: MatchPlayer[],
      curRound: number,
      curPasses: number,
      curWords: PlayedWordRecord[],
      twCount: number,
      qzCount: number,
      bingoCount: number,
    ) => {
      const runStep = (
        stepCpuIdx: number,
        stepBoard: BoardCell[][],
        stepBag: Tile[],
        stepPlayers: MatchPlayer[],
        stepRound: number,
        stepPasses: number,
        stepWords: PlayedWordRecord[],
      ) => {
        const cpu = stepPlayers[stepCpuIdx];
        if (!cpu || !cpu.isCpu) {
          setCpuThinkingName(null);
          setCurrentPlayerIdx(0);
          if (stepRound >= CPU_MAX_ROUNDS) {
            finalizeCpuMatch(stepPlayers, stepWords, twCount, qzCount, bingoCount);
          } else {
            setTurn(stepRound + 1);
          }
          return;
        }

        setCurrentPlayerIdx(stepCpuIdx);
        setCpuThinkingName(cpu.name);

        cpuTimerRef.current = window.setTimeout(() => {
          const move = findBestMove(stepBoard, cpu.rack, {
            difficulty: cpu.difficulty ?? "club",
          });

          let nextBoard = stepBoard;
          let nextBag = stepBag;
          const nextPlayers = stepPlayers.map((p) => ({ ...p }));
          let nextPasses = stepPasses;
          let nextWords = stepWords;

          if (move && move.evaluation.valid) {
            nextBoard = stepBoard.map((r) => r.map((c) => ({ ...c })));
            const usedIds = new Set(move.placements.map((p) => p.tile.id));
            for (const p of move.placements) {
              nextBoard[p.row][p.col] = {
                ...nextBoard[p.row][p.col],
                tile: p.tile,
                owner: cpu.id,
                ownerIndex: cpu.colorIndex,
                turnPlaced: stepRound,
              };
            }
            const kept = cpu.rack.filter((t) => !usedIds.has(t.id));
            const drawn = drawFromBag(stepBag, RACK_SIZE - kept.length);
            nextPlayers[stepCpuIdx] = {
              ...cpu,
              score: cpu.score + move.evaluation.totalScore,
              rack: [...kept, ...drawn.drawn],
            };
            nextBag = drawn.rest;
            nextPasses = 0;
            const mainWord = move.evaluation.words[0]?.word ?? "WORD";
            nextWords = [
              ...stepWords,
              {
                word: mainWord,
                score: move.evaluation.totalScore,
                by: cpu.name,
                isHumanPrimary: false,
                turn: stepRound,
              },
            ];
            setLastActivityMsg(`${cpu.name} played ${mainWord} (+${move.evaluation.totalScore})`);
            triggerScoreJuice(
              move.placements.map((p) => ({ row: p.row, col: p.col })),
              move.evaluation.totalScore,
              `${cpu.name.split(" ")[0]}: ${mainWord}`,
              false,
            );
            playTilePlace("DW");
          } else {
            nextPasses += 1;
            setLastActivityMsg(`${cpu.name} passed`);
          }

          setBoard(nextBoard);
          setBag(nextBag);
          setPlayers(nextPlayers);
          setConsecutivePasses(nextPasses);
          setPlayedWords(nextWords);

          const cpuWentOut = nextBag.length === 0 && nextPlayers[stepCpuIdx].rack.length === 0;
          const allPassedOut = nextPasses >= nextPlayers.length * 2;
          if (cpuWentOut || allPassedOut) {
            setCpuThinkingName(null);
            finalizeCpuMatch(nextPlayers, nextWords, twCount, qzCount, bingoCount);
            return;
          }

          const nextIdx = stepCpuIdx + 1;
          if (nextIdx < nextPlayers.length) {
            runStep(nextIdx, nextBoard, nextBag, nextPlayers, stepRound, nextPasses, nextWords);
          } else {
            setCpuThinkingName(null);
            setCurrentPlayerIdx(0);
            if (stepRound >= CPU_MAX_ROUNDS) {
              finalizeCpuMatch(nextPlayers, nextWords, twCount, qzCount, bingoCount);
            } else {
              setTurn(stepRound + 1);
            }
          }
        }, 420);
      };

      runStep(startCpuIdx, curBoard, curBag, curPlayers, curRound, curPasses, curWords);
    },
    [finalizeCpuMatch, triggerScoreJuice],
  );

  // Place a tile from active rack onto board
  const placeTileAt = useCallback(
    (tile: Tile, row: number, col: number) => {
      if (!canInteract) return;
      if (displayedBoard[row][col].tile !== null) return;
      if (placements.some((p) => p.row === row && p.col === col)) return;

      if (tile.isBlank && !tile.assignedLetter) {
        setPendingBlankCell({ row, col, tile });
        setSelectedRackId(null);
        return;
      }

      if (mode === "bot" || mode === "local") {
        const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
        setPlayers((prev) =>
          prev.map((pl, i) =>
            i === pIdx ? { ...pl, rack: pl.rack.filter((t) => t.id !== tile.id) } : pl,
          ),
        );
      } else if (mode !== "network") {
        setRack((prev) => prev.filter((t) => t.id !== tile.id));
      }

      setPlacements((prev) => [...prev, { row, col, tile }]);
      setSelectedRackId(null);
      playTilePlace(displayedBoard[row][col].bonus);
    },
    [canInteract, currentPlayerIdx, displayedBoard, mode, placements],
  );

  const handleAssignBlankLetter = (letter: string) => {
    if (!pendingBlankCell) return;
    const { row, col, tile } = pendingBlankCell;
    const assigned: Tile = { ...tile, assignedLetter: letter };
    if (mode === "bot" || mode === "local") {
      const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
      setPlayers((prev) =>
        prev.map((pl, i) =>
          i === pIdx ? { ...pl, rack: pl.rack.filter((t) => t.id !== tile.id) } : pl,
        ),
      );
    } else if (mode !== "network") {
      setRack((prev) => prev.filter((t) => t.id !== tile.id));
    }
    setPlacements((prev) => [...prev, { row, col, tile: assigned }]);
    setPendingBlankCell(null);
    playTilePlace(displayedBoard[row][col].bonus);
  };

  const recallTileAt = useCallback(
    (row: number, col: number) => {
      setPlacements((prev) => {
        const target = prev.find((p) => p.row === row && p.col === col);
        if (!target) return prev;
        const restored: Tile = target.tile.isBlank
          ? { ...target.tile, assignedLetter: undefined }
          : target.tile;
        if (mode === "bot" || mode === "local") {
          const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
          setPlayers((pls) =>
            pls.map((pl, i) => (i === pIdx ? { ...pl, rack: [...pl.rack, restored] } : pl)),
          );
        } else if (mode !== "network") {
          setRack((r) => [...r, restored]);
        }
        playTileRecall();
        return prev.filter((p) => !(p.row === row && p.col === col));
      });
    },
    [currentPlayerIdx, mode],
  );

  const recallAll = useCallback(() => {
    if (placements.length === 0) return;
    const restored = placements.map((p) =>
      p.tile.isBlank ? { ...p.tile, assignedLetter: undefined } : p.tile,
    );
    if (mode === "bot" || mode === "local") {
      const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
      setPlayers((pls) =>
        pls.map((pl, i) => (i === pIdx ? { ...pl, rack: [...pl.rack, ...restored] } : pl)),
      );
    } else if (mode !== "network") {
      setRack((prev) => [...prev, ...restored]);
    }
    setPlacements([]);
    setSelectedRackId(null);
    playTileRecall();
  }, [currentPlayerIdx, mode, placements]);

  const shuffleRack = useCallback(() => {
    const shuffleArr = (arr: Tile[]) => {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };
    if (mode === "bot" || mode === "local") {
      const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
      setPlayers((pls) =>
        pls.map((pl, i) => (i === pIdx ? { ...pl, rack: shuffleArr(pl.rack) } : pl)),
      );
    } else if (mode === "network" && networkRoom) {
      setNetworkRoom((prev) =>
        prev ? { ...prev, myRack: shuffleArr(prev.myRack) } : prev,
      );
    } else {
      setRack((prev) => shuffleArr(prev));
    }
    playShuffle();
  }, [currentPlayerIdx, mode, networkRoom]);

  // Network room actions
  const handleCreateNetworkRoom = async (maxPlayers: number) => {
    setNetworkLoading(true);
    setNetworkError(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestId: profile.authenticated ? undefined : guestId,
          displayName: activeDisplayName || "Host",
          maxPlayers,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; room?: NetworkRoomPublicView; error?: string };
      if (!res.ok || !data.ok || !data.room) {
        setNetworkError(data.error || "Could not create room.");
      } else {
        setNetworkRoom(data.room);
      }
    } catch {
      setNetworkError("Network error creating room.");
    } finally {
      setNetworkLoading(false);
    }
  };

  const handleJoinNetworkRoom = async (code: string) => {
    setNetworkLoading(true);
    setNetworkError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join",
          guestId: profile.authenticated ? undefined : guestId,
          displayName: activeDisplayName || "Player",
        }),
      });
      const data = (await res.json()) as { ok?: boolean; room?: NetworkRoomPublicView; error?: string };
      if (!res.ok || !data.ok || !data.room) {
        setNetworkError(data.error || "Could not join room.");
      } else {
        setNetworkRoom(data.room);
        if (data.room.status === "active") {
          setMode("network");
          setSetupOpen(false);
        }
      }
    } catch {
      setNetworkError("Network error joining room.");
    } finally {
      setNetworkLoading(false);
    }
  };

  const handleStartNetworkRoom = async () => {
    if (!networkRoom) return;
    setNetworkLoading(true);
    setNetworkError(null);
    try {
      const res = await fetch(`/api/rooms/${networkRoom.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          guestId: profile.authenticated ? undefined : guestId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; room?: NetworkRoomPublicView; error?: string };
      if (!res.ok || !data.ok || !data.room) {
        setNetworkError(data.error || "Could not start room.");
      } else {
        resetCommonUi();
        setNetworkRoom(data.room);
        setMode("network");
        setSetupOpen(false);
      }
    } catch {
      setNetworkError("Network error starting room.");
    } finally {
      setNetworkLoading(false);
    }
  };

  const sendNetworkMove = useCallback(
    async (
      action: "play" | "swap" | "pass",
      payload?: { placements?: PlacedTile[]; swapIds?: string[] },
    ) => {
      if (!networkRoom) return;
      setNetworkLoading(true);
      setNetworkError(null);
      try {
        const res = await fetch(`/api/rooms/${networkRoom.code}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            guestId: profile.authenticated ? undefined : guestId,
            placements: payload?.placements,
            swapIds: payload?.swapIds,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          room?: NetworkRoomPublicView;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.room) {
          playError();
          setLastActivityMsg(data.error || "Move rejected by room.");
        } else {
          setPlacements([]);
          setSelectedRackId(null);
          setSwapMode(false);
          setSwapSelectedIds([]);
          setNetworkRoom(data.room);
          if (action === "play" && liveEval.valid) {
            playWordScore(liveEval.totalScore, liveEval.words.length, 0);
            triggerScoreJuice(
              (payload?.placements ?? []).map((p) => ({ row: p.row, col: p.col })),
              liveEval.totalScore,
              liveEval.bingoBonus > 0 ? "BINGO! +50" : undefined,
              liveEval.totalScore >= 20,
            );
          } else if (action === "swap") {
            playShuffle();
          }
        }
      } catch {
        setLastActivityMsg("Network error submitting move.");
      } finally {
        setNetworkLoading(false);
      }
    },
    [guestId, liveEval, networkRoom, profile.authenticated, triggerScoreJuice],
  );

  // Advance Solo (Daily/Run) after player action
  const advanceSolo = useCallback(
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
      if (mode === "run") {
        const cp = RUN_CHECKPOINTS.find((c) => c.turn === turn);
        if (cp && nextScore < cp.target) {
          const missed = findBestMove(nextBoard, nextRack, {
            difficulty: "grandmaster",
            maxCandidates: 45,
          });
          finishGame(
            {
              outcome: "checkpoint_failed",
              headline: `Turn ${cp.turn} Checkpoint Missed`,
              detail: `Needed ${cp.target} pts by Turn ${cp.turn} — finished ${cp.target - nextScore} pts short (${nextScore}/${cp.target}).`,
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

      if (turn >= maxTurns || (nextBag.length === 0 && nextRack.length === 0)) {
        finishGame(
          {
            outcome: "complete",
            headline: mode === "daily" ? "Daily Board Complete!" : "Perk Run Cleared!",
            detail:
              mode === "daily"
                ? `Finished today's 15×15 board (${formatDateKeyShort(localDateKey)}) with ${nextScore} pts.`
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

      if (mode === "run" && (turn === 3 || turn === 6)) {
        setPerkDraftOptions(pickRandomPerks(activePerks, 3));
      }

      setTurn((t) => t + 1);
    },
    [activePerks, finishGame, localDateKey, maxTurns, mode, turn],
  );

  // Play currently placed word across ALL modes
  const handlePlayWord = useCallback(() => {
    if (!canInteract) return;
    if (!liveEval.valid) {
      playError();
      setBoardShake(true);
      window.setTimeout(() => setBoardShake(false), 240);
      return;
    }

    if (mode === "network") {
      void sendNetworkMove("play", { placements });
      return;
    }

    const nextBoard = board.map((r) => r.map((c) => ({ ...c })));
    const pIdx = mode === "local" ? currentPlayerIdx : 0;
    const activePlayer = players[pIdx];

    for (const p of placements) {
      nextBoard[p.row][p.col] = {
        ...nextBoard[p.row][p.col],
        tile: p.tile,
        owner: activePlayer?.id ?? "player",
        ownerIndex: activePlayer?.colorIndex ?? 0,
        turnPlaced: turn,
      };
    }

    const mainWord = liveEval.words[0]?.word ?? "WORD";
    const nextCombo = comboStreak + 1;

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

    if (mode === "daily" || mode === "run") {
      const needed = RACK_SIZE - rack.length;
      const { drawn, rest } = drawFromBag(bag, needed);
      const nextRack = [...rack, ...drawn];
      const nextScore = score + liveEval.totalScore;
      const nextWords: PlayedWordRecord[] = [
        ...playedWords,
        { word: mainWord, score: liveEval.totalScore, by: "You", isHumanPrimary: true, turn },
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
      setComboStreak(nextCombo);

      advanceSolo(
        nextBoard,
        rest,
        nextRack,
        nextScore,
        nextWords,
        liveEval.hitTripleWord ? 1 : 0,
        liveEval.usedHighValueQZ ? 1 : 0,
        liveEval.bingoBonus > 0 ? 1 : 0,
      );
      return;
    }

    // vs CPU or Local Pass-and-Play
    const needed = RACK_SIZE - activePlayer.rack.length;
    const { drawn, rest } = drawFromBag(bag, needed);
    const nextPlayers = players.map((pl, idx) =>
      idx === pIdx
        ? { ...pl, score: pl.score + liveEval.totalScore, rack: [...pl.rack, ...drawn] }
        : pl,
    );
    const nextWords: PlayedWordRecord[] = [
      ...playedWords,
      {
        word: mainWord,
        score: liveEval.totalScore,
        by: activePlayer.name,
        isHumanPrimary: pIdx === 0,
        turn,
      },
    ];

    setBoard(nextBoard);
    setBag(rest);
    setPlayers(nextPlayers);
    setPlacements([]);
    setSelectedRackId(null);
    setFocusedCell(null);
    setConsecutivePasses(0);
    setPlayedWords(nextWords);
    setScore(nextPlayers[0].score);
    setLastActivityMsg(`${activePlayer.name} played ${mainWord} (+${liveEval.totalScore})`);

    const wentOut = rest.length === 0 && nextPlayers[pIdx].rack.length === 0;
    if (mode === "bot") {
      if (wentOut) {
        finalizeCpuMatch(
          nextPlayers,
          nextWords,
          liveEval.hitTripleWord ? 1 : 0,
          liveEval.usedHighValueQZ ? 1 : 0,
          liveEval.bingoBonus > 0 ? 1 : 0,
        );
      } else {
        runCpuTurnSequence(
          1,
          nextBoard,
          rest,
          nextPlayers,
          turn,
          0,
          nextWords,
          liveEval.hitTripleWord ? 1 : 0,
          liveEval.usedHighValueQZ ? 1 : 0,
          liveEval.bingoBonus > 0 ? 1 : 0,
        );
      }
    } else if (mode === "local") {
      const nextIdx = (pIdx + 1) % nextPlayers.length;
      const nextRound = nextIdx === 0 ? turn + 1 : turn;
      if (wentOut || nextRound > LOCAL_MAX_ROUNDS) {
        finalizeLocalMatch(nextPlayers, nextWords);
      } else {
        setCurrentPlayerIdx(nextIdx);
        setTurn(nextRound);
        setPassCurtainPlayer(nextPlayers[nextIdx].name);
      }
    }
  }, [
    advanceSolo,
    bag,
    board,
    canInteract,
    comboStreak,
    currentPlayerIdx,
    finalizeCpuMatch,
    finalizeLocalMatch,
    liveEval,
    mode,
    placements,
    playedWords,
    players,
    rack,
    runCpuTurnSequence,
    score,
    sendNetworkMove,
    triggerScoreJuice,
    turn,
  ]);

  // Swap selected tiles
  const handleConfirmSwap = () => {
    if (swapSelectedIds.length === 0 || displayedBagCount === 0) {
      setSwapMode(false);
      setSwapSelectedIds([]);
      return;
    }

    if (mode === "network") {
      void sendNetworkMove("swap", { swapIds: swapSelectedIds });
      return;
    }

    const swapSet = new Set(swapSelectedIds);
    const currentRack =
      mode === "bot" || mode === "local"
        ? players[mode === "bot" ? 0 : currentPlayerIdx].rack
        : rack;
    const toReturn = currentRack.filter((t) => swapSet.has(t.id));
    const kept = currentRack.filter((t) => !swapSet.has(t.id));
    const { drawn, rest } = drawFromBag(bag, toReturn.length);
    const newBag = [...rest, ...toReturn];
    for (let i = newBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newBag[i], newBag[j]] = [newBag[j], newBag[i]];
    }
    const nextRack = [...kept, ...drawn];
    setBag(newBag);
    setSwapMode(false);
    setSwapSelectedIds([]);
    setComboStreak(0);
    playShuffle();

    if (mode === "daily" || mode === "run") {
      setRack(nextRack);
      setTurnScores((prev) => [...prev, 0]);
      advanceSolo(board, newBag, nextRack, score, playedWords, 0, 0, 0);
      return;
    }

    const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
    const nextPlayers = players.map((pl, i) => (i === pIdx ? { ...pl, rack: nextRack } : pl));
    setPlayers(nextPlayers);
    setConsecutivePasses(0);
    setLastActivityMsg(`${nextPlayers[pIdx].name} swapped ${toReturn.length} tile${toReturn.length === 1 ? "" : "s"}`);

    if (mode === "bot") {
      runCpuTurnSequence(1, board, newBag, nextPlayers, turn, 0, playedWords, 0, 0, 0);
    } else if (mode === "local") {
      const nextIdx = (pIdx + 1) % nextPlayers.length;
      const nextRound = nextIdx === 0 ? turn + 1 : turn;
      if (nextRound > LOCAL_MAX_ROUNDS) {
        finalizeLocalMatch(nextPlayers, playedWords);
      } else {
        setCurrentPlayerIdx(nextIdx);
        setTurn(nextRound);
        setPassCurtainPlayer(nextPlayers[nextIdx].name);
      }
    }
  };

  // Pass turn
  const handlePassTurn = () => {
    if (!canInteract) return;
    recallAll();

    if (mode === "network") {
      void sendNetworkMove("pass");
      return;
    }

    setComboStreak(0);
    if (mode === "daily" || mode === "run") {
      setTurnScores((prev) => [...prev, 0]);
      advanceSolo(board, bag, rack, score, playedWords, 0, 0, 0);
      return;
    }

    const nextPasses = consecutivePasses + 1;
    setConsecutivePasses(nextPasses);
    const pIdx = mode === "bot" ? 0 : currentPlayerIdx;
    setLastActivityMsg(`${players[pIdx].name} passed`);

    if (nextPasses >= players.length * 2) {
      if (mode === "bot") finalizeCpuMatch(players, playedWords, 0, 0, 0);
      else finalizeLocalMatch(players, playedWords);
      return;
    }

    if (mode === "bot") {
      runCpuTurnSequence(1, board, bag, players, turn, nextPasses, playedWords, 0, 0, 0);
    } else if (mode === "local") {
      const nextIdx = (pIdx + 1) % players.length;
      const nextRound = nextIdx === 0 ? turn + 1 : turn;
      if (nextRound > LOCAL_MAX_ROUNDS) {
        finalizeLocalMatch(players, playedWords);
      } else {
        setCurrentPlayerIdx(nextIdx);
        setTurn(nextRound);
        setPassCurtainPlayer(players[nextIdx].name);
      }
    }
  };

  // Select a perk in Run mode
  const handlePickPerk = (perk: PerkDef) => {
    playPerkSelect();
    setActivePerks((prev) => [...prev, perk.id]);
    if (perk.id === "wild_alchemy") {
      setRack((prev) => {
        const idx = prev.findIndex((t) => !t.isBlank);
        if (idx === -1) return prev;
        const copy = [...prev];
        copy[idx] = { id: `wild_${Date.now()}`, letter: "", points: 0, isBlank: true };
        return copy;
      });
    }
    setPerkDraftOptions(null);
  };

  // Keyboard controls for desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        !canInteract ||
        pendingBlankCell ||
        leaderboardOpen ||
        accountOpen ||
        settingsOpen ||
        setupOpen ||
        swapMode
      ) {
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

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
          displayedRack.find((t) => !t.isBlank && t.letter === ch) ??
          displayedRack.find((t) => t.isBlank);
        if (!match) return;
        let { row, col } = focusedCell;
        const { dir } = focusedCell;
        while (
          row < BOARD_SIZE &&
          col < BOARD_SIZE &&
          (displayedBoard[row][col].tile !== null ||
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
    canInteract,
    displayedBoard,
    displayedRack,
    focusedCell,
    handlePlayWord,
    leaderboardOpen,
    pendingBlankCell,
    placeTileAt,
    placements,
    recallAll,
    recallTileAt,
    settingsOpen,
    setupOpen,
    swapMode,
  ]);

  // Display name update handler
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
        if (!res.ok) return { ok: false, error: data.error || "Could not update name." };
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
        // local save succeeded
      }
      return { ok: true };
    }
  };

  const handleGuestSummarySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = guestNamePrompt.trim();
    if (!trimmed) return;
    setGuestName(trimmed);
    saveGuestIdentity({ guestId, displayName: trimmed });
    if (mode === "daily" || mode === "run" || mode === "bot") {
      await submitScoreToLeaderboard(mode, score, playedWords, trimmed);
    }
  };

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
            .filter((w) => w.isHumanPrimary)
            .map((w) => `${w.word} (+${w.score})`),
          rack: displayedRack.map((t) => (t.isBlank ? "*" : t.letter)),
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

  const handleShareDaily = async () => {
    const myWords = playedWords.filter((w) => w.isHumanPrimary);
    const best = myWords.reduce<{ word: string; score: number }>(
      (acc, w) => (w.score > acc.score ? { word: w.word, score: w.score } : acc),
      { word: "", score: 0 },
    );
    const text = buildDailyShareText(localDateKey, score, best.word, best.score, turnScores);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleCellClick = (row: number, col: number) => {
    if (!canInteract) return;
    if (placements.some((p) => p.row === row && p.col === col)) {
      recallTileAt(row, col);
      return;
    }
    if (selectedRackId) {
      const tile = displayedRack.find((t) => t.id === selectedRackId);
      if (tile && displayedBoard[row][col].tile === null) {
        placeTileAt(tile, row, col);
        return;
      }
    }
    if (displayedBoard[row][col].tile === null) {
      setFocusedCell((prev) =>
        prev && prev.row === row && prev.col === col
          ? { row, col, dir: prev.dir === "H" ? "V" : "H" }
          : { row, col, dir: "H" },
      );
    }
  };

  const handleDragStart = (e: DragEvent<HTMLButtonElement>, tileId: string) => {
    e.dataTransfer.setData("text/plain", tileId);
    setSelectedRackId(tileId);
    playTilePickup();
  };

  const handleDropOnCell = (e: DragEvent<HTMLButtonElement>, row: number, col: number) => {
    e.preventDefault();
    const tileId = e.dataTransfer.getData("text/plain") || selectedRackId;
    if (!tileId) return;
    const tile = displayedRack.find((t) => t.id === tileId);
    if (tile) placeTileAt(tile, row, col);
  };

  const boardIsEmpty = isBoardEmpty(displayedBoard);
  const nextCheckpoint =
    mode === "run" ? RUN_CHECKPOINTS.find((cp) => turn <= cp.turn) ?? null : null;
  const closestMilestone = useMemo(() => getClosestUpcomingMilestone(meta), [meta]);

  const handlePlayAgain = () => {
    if (mode === "daily" || mode === "run") {
      startSoloGame(mode, localDateKey);
    } else if (mode === "bot") {
      startCpuMatch(lastCpuConfig);
    } else if (mode === "local") {
      startLocalMatch(lastLocalNames);
    } else {
      setSetupInitialTab("network");
      setSetupOpen(true);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-between bg-[#FAF6F0] px-2 pt-2 pb-2.5 text-stone-900 select-none dark:bg-[#0F1419] dark:text-stone-100 sm:px-4">
      {/* Top HUD */}
      <header className="flex w-full max-w-[540px] flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-700 font-serif text-sm font-black text-amber-200 shadow-xs">
              T
            </span>
            <span className="hidden text-base font-extrabold tracking-tight text-stone-900 dark:text-stone-100 sm:inline">
              TileForge
            </span>
          </div>

          {/* Mode Pills */}
          <div className="flex items-center rounded-xl bg-stone-200/80 p-0.5 text-[11px] font-bold dark:bg-stone-800">
            <button
              type="button"
              onClick={() => startSoloGame("daily", localDateKey)}
              className={`min-h-[32px] rounded-lg px-2 transition active:scale-95 ${
                mode === "daily"
                  ? "bg-white text-teal-800 shadow-xs dark:bg-stone-950 dark:text-teal-300"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              }`}
            >
              Daily
            </button>
            <button
              type="button"
              onClick={() => startSoloGame("run", localDateKey)}
              className={`min-h-[32px] rounded-lg px-2 transition active:scale-95 ${
                mode === "run"
                  ? "bg-white text-teal-800 shadow-xs dark:bg-stone-950 dark:text-teal-300"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              }`}
            >
              Run
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupInitialTab("cpu");
                setSetupOpen(true);
              }}
              className={`min-h-[32px] rounded-lg px-2 transition active:scale-95 ${
                mode === "bot"
                  ? "bg-white text-teal-800 shadow-xs dark:bg-stone-950 dark:text-teal-300"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              }`}
            >
              vs CPU
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupInitialTab(mode === "network" ? "network" : "local");
                setSetupOpen(true);
              }}
              className={`flex min-h-[32px] items-center gap-1 rounded-lg px-2 transition active:scale-95 ${
                mode === "local" || mode === "network"
                  ? "bg-white text-teal-800 shadow-xs dark:bg-stone-950 dark:text-teal-300"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              }`}
            >
              <Users className="h-3 w-3" />
              {mode === "network" ? "Online" : "Multi"}
            </button>
          </div>

          {/* Utility Icon Buttons */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setLeaderboardTab(mode === "local" || mode === "network" ? "daily" : mode);
                setLeaderboardOpen(true);
              }}
              aria-label="Leaderboard and Mastery"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-amber-600 shadow-2xs transition hover:bg-amber-50 active:scale-95 dark:border-stone-700 dark:bg-stone-800 dark:text-amber-400 dark:hover:bg-stone-700"
            >
              <Trophy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Profile and Account"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700"
            >
              <User className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings and Theme"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200/90 bg-white text-stone-600 shadow-2xs transition hover:bg-stone-50 active:scale-95 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Score / Players / Turn / Zoom Strip */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white/90 px-2.5 py-1.5 text-xs shadow-2xs dark:border-stone-800 dark:bg-stone-900/90">
          {mode === "bot" || mode === "local" ? (
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
              {players.map((pl, idx) => {
                const isTurn = idx === currentPlayerIdx;
                return (
                  <div
                    key={pl.id}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 ${
                      isTurn
                        ? "border-teal-500 bg-teal-50 dark:border-teal-400 dark:bg-teal-950/60"
                        : "border-stone-200 bg-stone-50 dark:border-stone-700 dark:bg-stone-800/70"
                    }`}
                  >
                    <span className="max-w-[72px] truncate text-[11px] font-bold text-stone-800 dark:text-stone-100">
                      {pl.name.split(" ")[0]}
                    </span>
                    <span className="font-mono text-xs font-black text-teal-800 dark:text-teal-300">
                      {pl.score}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : mode === "network" && networkRoom ? (
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `${window.location.origin}/?room=${networkRoom.code}`,
                    );
                    setCopiedRoomCode(true);
                    window.setTimeout(() => setCopiedRoomCode(false), 1800);
                  } catch {
                    // ignore
                  }
                }}
                className="shrink-0 rounded-lg bg-teal-700 px-2 py-1 font-mono text-[11px] font-extrabold text-white"
              >
                {copiedRoomCode ? "Copied!" : networkRoom.code}
              </button>
              {networkRoom.players.map((pl) => {
                const isTurn = pl.index === networkRoom.currentTurnIndex;
                return (
                  <div
                    key={pl.index}
                    className={`flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 ${
                      isTurn
                        ? "border-teal-500 bg-teal-50 dark:border-teal-400 dark:bg-teal-950/60"
                        : "border-stone-200 bg-stone-50 dark:border-stone-700 dark:bg-stone-800/70"
                    }`}
                  >
                    <span className="max-w-[60px] truncate text-[11px] font-bold">
                      {pl.name}
                    </span>
                    <span className="font-mono text-xs font-black text-teal-800 dark:text-teal-300">
                      {pl.score}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div>
                <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                  Score
                </span>
                <p className="font-mono text-base leading-tight font-extrabold text-teal-800 dark:text-teal-300">
                  {score}
                </p>
              </div>
              {nextCheckpoint && (
                <div className="border-l border-stone-200 pl-3 dark:border-stone-700">
                  <span className="text-[10px] font-semibold tracking-wider text-amber-600 uppercase dark:text-amber-400">
                    Goal T{nextCheckpoint.turn}
                  </span>
                  <p className="font-mono text-sm leading-tight font-bold text-stone-800 dark:text-stone-100">
                    {score}/{nextCheckpoint.target}
                  </p>
                </div>
              )}
              {mode === "daily" && (
                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 dark:bg-teal-950/70 dark:text-teal-200">
                  {formatDateKeyShort(localDateKey)}
                </span>
              )}
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2 text-right">
            <div>
              <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                Bag
              </span>
              <p className="font-mono text-xs leading-tight font-bold text-stone-700 dark:text-stone-300">
                {displayedBagCount}
              </p>
            </div>
            {mode !== "network" && (
              <div>
                <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase">
                  Turn
                </span>
                <p className="font-mono text-xs leading-tight font-bold text-stone-800 dark:text-stone-200">
                  {Math.min(turn, maxTurns)}/{maxTurns}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? "Zoom out board" : "Zoom in board"}
              title={zoomed ? "Fit full 15×15 board" : "Zoom in for larger tiles"}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition active:scale-95 ${
                zoomed
                  ? "border-teal-500 bg-teal-600 text-white"
                  : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300"
              }`}
            >
              {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            </button>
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
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200"
                >
                  <Zap className="h-2.5 w-2.5 text-amber-600 dark:text-amber-400" />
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

      {/* Center 15×15 Scrabble Board (with optional 1.65x zoom pan-scroll for mobile precision) */}
      <main className="relative my-1 flex w-full max-w-[540px] flex-1 items-center justify-center overflow-hidden">
        <div
          className={`w-full max-w-[min(96vw,540px)] rounded-2xl bg-[#16302B] p-1 shadow-lg ring-1 ring-stone-900/20 dark:bg-[#0D1E1B] dark:ring-stone-700/60 ${
            zoomed ? "max-h-[54dvh] overflow-auto" : "aspect-square"
          } ${boardShake ? "animate-board-shake" : ""} ${hitStop ? "scale-[1.01]" : ""}`}
        >
          <div
            className={`relative aspect-square ${zoomed ? "w-[165%] min-w-[560px]" : "h-full w-full"}`}
          >
            <div className="grid h-full w-full grid-cols-15 grid-rows-15 gap-[1.5px] sm:gap-[2px]">
              {displayedBoard.map((rowArr, r) =>
                rowArr.map((cell, c) => {
                  const draft = placements.find((p) => p.row === r && p.col === c);
                  const tile = draft ? draft.tile : cell.tile;
                  const isFocused = focusedCell?.row === r && focusedCell?.col === c;
                  const isFlashing = scoredCells.has(`${r},${c}`);
                  const bonusMeta = BONUS_STYLES[cell.bonus];
                  const pulseCenter =
                    boardIsEmpty && placements.length === 0 && r === CENTER && c === CENTER;
                  const tintClass =
                    PLAYER_TILE_TINTS[(cell.ownerIndex ?? 0) % PLAYER_TILE_TINTS.length];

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
                      className={`relative flex items-center justify-center rounded-[3px] border text-center transition-transform duration-100 ${
                        tile
                          ? "border-transparent bg-transparent p-0"
                          : `${bonusMeta.bg} ${
                              cell.bonus === "NM" ? "border-[#E3D8C5] dark:border-stone-700/80" : ""
                            } ${selectedRackId ? "hover:brightness-95 active:scale-95" : ""}`
                      } ${pulseCenter ? "animate-pulse-star" : ""} ${
                        isFocused && !tile ? "ring-2 ring-teal-400" : ""
                      }`}
                    >
                      {tile ? (
                        <span
                          className={`animate-tile-pop relative flex h-full w-full items-center justify-center rounded-[3px] font-bold shadow-[0_1.5px_0_0_rgba(0,0,0,0.28)] ${
                            draft
                              ? "bg-[#FFFBEB] text-teal-950 ring-2 ring-teal-400"
                              : tintClass
                          } ${isFlashing ? "animate-tile-score" : ""}`}
                        >
                          <span
                            className={`leading-none font-extrabold ${
                              zoomed
                                ? "text-[16px]"
                                : "text-[clamp(10px,2.7vw,16px)]"
                            }`}
                          >
                            {getEffectiveLetter(tile)}
                          </span>
                          <span
                            className={`absolute right-[1px] bottom-[0.5px] font-mono leading-none font-bold ${
                              zoomed ? "text-[8px]" : "text-[clamp(5.5px,1.3vw,8px)]"
                            } ${tile.isBlank ? "text-teal-600" : "text-stone-500"}`}
                          >
                            {tile.isBlank ? "★" : tile.points}
                          </span>
                        </span>
                      ) : (
                        <span
                          className={`font-extrabold tracking-tight ${
                            cell.bonus === "ST"
                              ? zoomed
                                ? "text-base"
                                : "text-[clamp(10px,2.6vw,14px)]"
                              : zoomed
                                ? "text-[10px]"
                                : "text-[clamp(6px,1.5vw,9px)]"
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

            {/* Directional Particle & Score Burst Overlay */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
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
        </div>
      </main>

      {/* Lower 40% Thumb Zone: Live Preview + Rack + Action Controls */}
      <section className="flex w-full max-w-[540px] flex-col gap-1.5">
        {/* Live Word Preview / Diegetic Status Bar */}
        <div className="flex min-h-[34px] items-center justify-between gap-2 rounded-xl bg-white/90 px-3 py-1.5 text-xs shadow-2xs ring-1 ring-stone-200/80 dark:bg-stone-900/90 dark:ring-stone-800">
          {swapMode ? (
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              Tap rack tiles to swap ({swapSelectedIds.length} selected)
            </span>
          ) : cpuThinkingName ? (
            <span className="font-semibold text-teal-700 dark:text-teal-300">
              {cpuThinkingName} is thinking…
            </span>
          ) : mode === "network" && networkRoom && !isMyNetworkTurn ? (
            <span className="truncate font-semibold text-stone-600 dark:text-stone-300">
              {networkRoom.status === "finished"
                ? networkRoom.lastAction
                : `Waiting for ${networkRoom.players[networkRoom.currentTurnIndex]?.name ?? "opponent"}…`}
            </span>
          ) : placements.length > 0 ? (
            liveEval.valid ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-bold text-teal-800 dark:text-teal-300">
                  {liveEval.words.map((w) => w.word).join(" + ")}
                </span>
                {liveEval.perkNotes.length > 0 && (
                  <span className="hidden truncate rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200 sm:inline">
                    {liveEval.perkNotes[0]}
                  </span>
                )}
              </div>
            ) : (
              <span className="truncate font-semibold text-rose-600 dark:text-rose-400">
                {liveEval.reason}
              </span>
            )
          ) : boardIsEmpty ? (
            <span className="font-medium text-stone-600 dark:text-stone-300">
              Tap a tile, then tap <strong className="text-amber-600 dark:text-amber-400">★</strong>{" "}
              (or <strong className="text-teal-700 dark:text-teal-400">Zoom</strong>) to start
            </span>
          ) : mode === "network" && networkRoom ? (
            <span className="truncate font-medium text-stone-600 dark:text-stone-300">
              Your turn • {networkRoom.lastAction}
            </span>
          ) : lastActivityMsg ? (
            <span className="truncate font-medium text-stone-600 dark:text-stone-300">
              {lastActivityMsg}
            </span>
          ) : (
            <span className="font-medium text-stone-500 dark:text-stone-400">
              15×15 Official Board • 100 Tiles • Hit <strong className="text-rose-600">TW</strong> &{" "}
              <strong className="text-teal-700 dark:text-teal-400">TL</strong>
            </span>
          )}

          {placements.length > 0 && liveEval.valid && (
            <span className="shrink-0 rounded-full bg-teal-700 px-2 py-0.5 font-mono text-xs font-extrabold text-white">
              +{liveEval.totalScore}
            </span>
          )}
        </div>

        {/* 7-Tile Wooden Rack */}
        <div className="rounded-2xl bg-[#3D2B1F] p-2 shadow-inner ring-1 ring-stone-900/25 dark:bg-[#231912] dark:ring-stone-700/60">
          <div className="flex items-center justify-center gap-1.5">
            {displayedRack.map((tile) => {
              const isSelected = selectedRackId === tile.id;
              const isSwapPicked = swapSelectedIds.includes(tile.id);
              return (
                <button
                  key={tile.id}
                  type="button"
                  draggable={!swapMode && canInteract}
                  onDragStart={(e) => handleDragStart(e, tile.id)}
                  onClick={() => {
                    if (!canInteract) return;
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
                  aria-label={
                    tile.isBlank ? "Wildcard blank tile" : `Tile ${tile.letter}, ${tile.points} points`
                  }
                  className={`relative flex h-12 min-w-[42px] flex-1 max-w-[56px] items-center justify-center rounded-xl font-extrabold transition-all duration-150 ease-out active:scale-95 ${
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
            {displayedRack.length === 0 && (
              <div className="flex h-12 items-center text-xs font-medium text-amber-100/75">
                {placements.length > 0 ? "All tiles placed — tap Play!" : "Waiting for tiles…"}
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
              className="min-h-[48px] rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 transition hover:bg-stone-50 active:scale-95 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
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
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
            >
              <RotateCcw className="mb-0.5 h-4 w-4" />
              Recall
            </button>
            <button
              type="button"
              onClick={shuffleRack}
              aria-label="Shuffle rack"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
            >
              <Shuffle className="mb-0.5 h-4 w-4" />
              Shuffle
            </button>
            <button
              type="button"
              disabled={displayedBagCount === 0 || !canInteract}
              onClick={() => {
                recallAll();
                setSwapMode(true);
                setSwapSelectedIds([]);
              }}
              aria-label="Swap tiles"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-700 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
            >
              <ArrowLeftRight className="mb-0.5 h-4 w-4" />
              Swap
            </button>
            <button
              type="button"
              disabled={!canInteract}
              onClick={handlePassTurn}
              aria-label="Pass turn"
              className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-stone-200 bg-white text-[11px] font-bold text-stone-600 shadow-2xs transition hover:bg-stone-50 active:scale-95 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300"
            >
              Pass
            </button>
            <button
              type="button"
              disabled={placements.length === 0 || !canInteract}
              onClick={handlePlayWord}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl px-2 text-sm font-extrabold shadow-sm transition active:scale-95 disabled:opacity-45 ${
                placements.length > 0 && liveEval.valid
                  ? "bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
                  : "bg-stone-300 text-stone-700 dark:bg-stone-700 dark:text-stone-300"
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

      {/* Local Pass-and-Play Privacy Curtain (1-tap reveal) */}
      {passCurtainPlayer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/80 p-4 backdrop-blur-sm"
          onClick={() => setPassCurtainPlayer(null)}
        >
          <div className="animate-sheet-up w-full max-w-xs rounded-2xl border border-stone-700 bg-stone-900 p-6 text-center text-white shadow-2xl">
            <p className="text-xs font-semibold tracking-wider text-teal-400 uppercase">
              Pass Device
            </p>
            <h3 className="mt-1 text-2xl font-black">{passCurtainPlayer}&apos;s Turn</h3>
            <p className="mt-2 text-xs text-stone-400">
              Hand the screen over so other players don&apos;t see your rack.
            </p>
            <button
              type="button"
              onClick={() => setPassCurtainPlayer(null)}
              className="mt-5 min-h-[48px] w-full rounded-xl bg-teal-600 text-sm font-extrabold text-white transition hover:bg-teal-500 active:scale-95"
            >
              Tap to Reveal Rack
            </button>
          </div>
        </div>
      )}

      {/* Wildcard Blank Letter Picker Modal */}
      {pendingBlankCell && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-[2px]"
          onClick={() => setPendingBlankCell(null)}
        >
          <div
            className="animate-sheet-up w-full max-w-xs rounded-2xl bg-[#FAF6F0] p-4 shadow-2xl dark:bg-stone-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-3 text-center text-sm font-extrabold text-stone-900 dark:text-stone-100">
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
          <div className="animate-sheet-up w-full max-w-sm rounded-2xl border border-amber-300/60 bg-[#FAF6F0] p-4 shadow-2xl dark:border-amber-700/60 dark:bg-stone-900">
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400 text-stone-950">
                <Zap className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-extrabold text-stone-900 dark:text-stone-100">
                  Draft a Run Perk
                </h3>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Pick 1 synergy for the rest of this run
                </p>
              </div>
            </div>
            <div className="space-y-2">
              {perkDraftOptions.map((perk) => (
                <button
                  key={perk.id}
                  type="button"
                  onClick={() => handlePickPerk(perk)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3 text-left shadow-2xs transition hover:border-teal-500 hover:bg-teal-50/40 active:scale-[0.98] dark:border-stone-700 dark:bg-stone-800 dark:hover:border-teal-400"
                >
                  <div>
                    <p className="text-sm font-extrabold text-stone-900 dark:text-stone-100">
                      {perk.name}
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-400">{perk.shortDesc}</p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-amber-100 px-2 py-1 font-mono text-[10px] font-extrabold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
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
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-stone-950/65 p-3 backdrop-blur-[2px] sm:items-center">
          <div className="animate-sheet-up max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-stone-200 bg-[#FAF6F0] p-4 shadow-2xl dark:border-stone-700 dark:bg-stone-900">
            <div className="text-center">
              <span
                className={`inline-flex rounded-full px-3 py-1 text-xs font-extrabold ${
                  runEnd.outcome === "checkpoint_failed" || runEnd.outcome === "loss"
                    ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                    : "bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
                }`}
              >
                {mode === "daily"
                  ? `Daily • ${formatDateKeyShort(localDateKey)}`
                  : mode === "run"
                    ? "Perk Run"
                    : mode === "bot"
                      ? "Rated CPU Match"
                      : "Local Match"}
              </span>
              <h2 className="mt-2 text-xl font-extrabold text-stone-900 dark:text-stone-100">
                {runEnd.headline}
              </h2>
              <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">{runEnd.detail}</p>
            </div>

            {/* Elo Rating Change Banner (vs CPU mode) */}
            {runEnd.eloChange && (
              <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 dark:border-amber-700/70 dark:bg-amber-950/40">
                <span className="text-xs font-bold text-amber-950 dark:text-amber-200">
                  Elo Rating Update
                </span>
                <div className="flex items-center gap-2 font-mono text-sm font-black">
                  <span className="text-stone-500 dark:text-stone-400">
                    {runEnd.eloChange.before} →
                  </span>
                  <span className="text-stone-900 dark:text-stone-100">
                    {runEnd.eloChange.after}
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-xs ${
                      runEnd.eloChange.delta >= 0
                        ? "bg-teal-600 text-white"
                        : "bg-rose-600 text-white"
                    }`}
                  >
                    {runEnd.eloChange.delta >= 0
                      ? `+${runEnd.eloChange.delta}`
                      : runEnd.eloChange.delta}
                  </span>
                </div>
              </div>
            )}

            {/* Multi-player Standings */}
            {runEnd.standings && runEnd.standings.length > 0 && (
              <div className="mt-3 space-y-1.5 rounded-xl border border-stone-200 bg-white p-2.5 dark:border-stone-700 dark:bg-stone-800/80">
                {runEnd.standings.map((st, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                      st.isMe
                        ? "bg-teal-50 font-bold text-teal-900 dark:bg-teal-950/60 dark:text-teal-200"
                        : "text-stone-700 dark:text-stone-200"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-mono font-extrabold text-stone-400">#{idx + 1}</span>
                      <span>{st.name}</span>
                      {st.badge && (
                        <span className="rounded bg-stone-200/80 px-1.5 py-0.5 font-mono text-[10px] text-stone-700 dark:bg-stone-700 dark:text-stone-200">
                          {st.badge}
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-sm font-black">{st.score}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Readable Failure Counter-Strategy Hint */}
            {runEnd.missedHint && runEnd.missedHint.word && (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                <strong>Counter-strategy:</strong> Your rack could have played{" "}
                <span className="font-mono font-extrabold">{runEnd.missedHint.word}</span> for{" "}
                <span className="font-mono font-bold">+{runEnd.missedHint.score} pts</span>.
              </div>
            )}

            {/* Score & Stats Grid */}
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-stone-200 bg-white p-3 text-center dark:border-stone-700 dark:bg-stone-800/80">
              <div>
                <p className="font-mono text-xl font-black text-teal-800 dark:text-teal-300">
                  {score}
                </p>
                <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  Your Pts
                </p>
              </div>
              <div>
                <p className="font-mono text-xl font-black text-stone-900 dark:text-stone-100">
                  {playedWords.filter((w) => w.isHumanPrimary).length}
                </p>
                <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Words</p>
              </div>
              <div>
                <p className="truncate font-mono text-base leading-7 font-black text-amber-700 dark:text-amber-300">
                  {playedWords
                    .filter((w) => w.isHumanPrimary)
                    .reduce((best, w) => (w.score > best.score ? w : best), {
                      word: "—",
                      score: 0,
                    }).word}
                </p>
                <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  Best Word
                </p>
              </div>
            </div>

            {/* Unfinished Momentum: Single Closest Upcoming Milestone */}
            <div className="mt-3 rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-700 dark:bg-stone-800/80">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-stone-800 dark:text-stone-100">
                  Next Unlock: {closestMilestone.label}
                </span>
                <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                  {closestMilestone.pct}%
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                {closestMilestone.description}
              </p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100 dark:bg-stone-700">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-500"
                  style={{ width: `${closestMilestone.pct}%` }}
                />
              </div>
            </div>

            {/* Guest Display Name & Leaderboard Submit */}
            {(mode === "daily" || mode === "run" || mode === "bot") &&
              !profile.authenticated &&
              submitState !== "saved" && (
                <form
                  onSubmit={(e) => void handleGuestSummarySubmit(e)}
                  className="mt-3 rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-700 dark:bg-stone-800/80"
                >
                  <label className="block text-xs font-bold text-stone-800 dark:text-stone-100">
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
                      className="min-h-[40px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 text-sm text-stone-900 focus:border-teal-600 focus:outline-none dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100"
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
                  submitState === "error"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-teal-700 dark:text-teal-400"
                }`}
              >
                {submitMessage}
              </p>
            )}

            {/* Optional AI Word Coach */}
            <div className="mt-3 rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-700 dark:bg-stone-800/80">
              {coachTip ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-300">
                    <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                    AI Word Coach
                  </div>
                  <p className="text-xs leading-relaxed text-stone-700 dark:text-stone-300">
                    {coachTip}
                  </p>
                </div>
              ) : coachError ? (
                <div className="space-y-1.5 text-xs">
                  <p className="font-medium text-stone-700 dark:text-stone-300">
                    {coachError.message}
                  </p>
                  {coachError.code === "unauthenticated" && (
                    <Link
                      href="/auth"
                      className="inline-flex font-bold text-teal-700 underline dark:text-teal-400"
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
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-stone-100 text-xs font-bold text-stone-800 transition hover:bg-stone-200/80 active:scale-95 disabled:opacity-60 dark:bg-stone-700 dark:text-stone-100 dark:hover:bg-stone-600"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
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
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
                  >
                    {copiedShare ? (
                      <>
                        <Check className="h-4 w-4 text-teal-600" />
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
                    onClick={() => startSoloGame("daily", localDateKey)}
                    className="min-h-[44px] rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
                  >
                    Play Daily
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setLeaderboardTab(mode === "local" || mode === "network" ? "daily" : mode);
                    setLeaderboardOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50 active:scale-95 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
                >
                  <Trophy className="h-4 w-4 text-amber-600" />
                  Leaderboard
                </button>
              </div>

              <button
                type="button"
                onClick={handlePlayAgain}
                className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-extrabold text-white shadow-md transition hover:bg-teal-800 active:scale-95 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                Play Again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Match Setup Modal (vs CPU, Local Pass & Play, Network) */}
      <MatchSetupModal
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        initialTab={setupInitialTab}
        playerElo={meta.eloRating}
        defaultPlayerName={activeDisplayName || "Player 1"}
        initialRoomCode={urlRoomCode}
        activeNetworkRoom={networkRoom}
        networkLoading={networkLoading}
        networkError={networkError}
        onStartCpuMatch={startCpuMatch}
        onStartLocalMatch={startLocalMatch}
        onCreateNetworkRoom={handleCreateNetworkRoom}
        onJoinNetworkRoom={handleJoinNetworkRoom}
        onStartNetworkRoom={handleStartNetworkRoom}
        onLeaveNetworkRoom={() => {
          setNetworkRoom(null);
          setNetworkError(null);
          if (mode === "network") startSoloGame("daily", localDateKey);
        }}
      />

      {/* Settings & Theme Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onThemeChange={handleThemeChange}
        muted={muted}
        onToggleMute={() => {
          const next = !muted;
          setMutedState(next);
          setMuted(next);
        }}
        eloRating={meta.eloRating}
      />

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
        eloRating={meta.eloRating}
        onDisplayNameChange={handleDisplayNameChange}
      />
    </div>
  );
}
