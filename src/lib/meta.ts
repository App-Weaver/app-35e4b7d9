export interface MetaProgress {
  totalXp: number;
  eloRating: number;
  gamesPlayed: number;
  dailyCompletedDates: string[]; // cumulative local YYYY-MM-DD check-ins (never punishing!)
  bestDailyScore: number;
  bestRunScore: number;
  bestWord: string;
  bestWordScore: number;
  botWins: number;
  bingos: number;
  qOrZWords: number;
  tripleWordPlays: number;
}

export interface RankTier {
  id: string;
  name: string;
  minXp: number;
  color: string;
}

export const RANK_TIERS: RankTier[] = [
  { id: "novice", name: "Novice", minXp: 0, color: "#64748b" },
  { id: "apprentice", name: "Apprentice", minXp: 180, color: "#0d9488" },
  { id: "scribe", name: "Scribe", minXp: 500, color: "#2563eb" },
  { id: "wordsmith", name: "Wordsmith", minXp: 1200, color: "#b45309" },
  { id: "lexicographer", name: "Lexicographer", minXp: 2500, color: "#9333ea" },
  { id: "grandmaster", name: "Grandmaster", minXp: 5000, color: "#be123c" },
];

export interface MilestoneInfo {
  id: string;
  label: string;
  description: string;
  current: number;
  target: number;
  pct: number;
  unlocked: boolean;
}

const META_KEY = "tileforge_meta_v1";
const GUEST_KEY = "tileforge_guest_v1";

export function defaultMetaProgress(): MetaProgress {
  return {
    totalXp: 0,
    eloRating: 1200,
    gamesPlayed: 0,
    dailyCompletedDates: [],
    bestDailyScore: 0,
    bestRunScore: 0,
    bestWord: "",
    bestWordScore: 0,
    botWins: 0,
    bingos: 0,
    qOrZWords: 0,
    tripleWordPlays: 0,
  };
}

export function loadMetaProgress(): MetaProgress {
  if (typeof window === "undefined") return defaultMetaProgress();
  try {
    const raw = window.localStorage.getItem(META_KEY);
    if (!raw) return defaultMetaProgress();
    const parsed = JSON.parse(raw) as Partial<MetaProgress>;
    return {
      ...defaultMetaProgress(),
      ...parsed,
      dailyCompletedDates: Array.isArray(parsed.dailyCompletedDates)
        ? parsed.dailyCompletedDates.filter((d): d is string => typeof d === "string")
        : [],
    };
  } catch {
    return defaultMetaProgress();
  }
}

export function saveMetaProgress(meta: MetaProgress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

export function getCurrentRank(totalXp: number): {
  current: RankTier;
  next: RankTier | null;
  progressPct: number;
} {
  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (totalXp >= RANK_TIERS[i].minXp) idx = i;
  }
  const current = RANK_TIERS[idx];
  const next = RANK_TIERS[idx + 1] ?? null;
  if (!next) return { current, next: null, progressPct: 100 };
  const span = next.minXp - current.minXp;
  const pct = Math.min(100, Math.max(0, Math.round(((totalXp - current.minXp) / span) * 100)));
  return { current, next, progressPct: pct };
}

export function getMilestones(meta: MetaProgress): MilestoneInfo[] {
  const rank = getCurrentRank(meta.totalXp);
  const items: MilestoneInfo[] = [
    {
      id: "daily_3",
      label: "Daily Regular",
      description: "Complete 3 daily boards (any days)",
      current: Math.min(3, meta.dailyCompletedDates.length),
      target: 3,
      pct: Math.min(100, Math.round((meta.dailyCompletedDates.length / 3) * 100)),
      unlocked: meta.dailyCompletedDates.length >= 3,
    },
    {
      id: "high_word",
      label: "Power Word",
      description: "Score 35+ points in a single word",
      current: Math.min(35, meta.bestWordScore),
      target: 35,
      pct: Math.min(100, Math.round((meta.bestWordScore / 35) * 100)),
      unlocked: meta.bestWordScore >= 35,
    },
    {
      id: "qz_master",
      label: "Q / Z Tactician",
      description: "Play 3 words with Q, Z, X, or J",
      current: Math.min(3, meta.qOrZWords),
      target: 3,
      pct: Math.min(100, Math.round((meta.qOrZWords / 3) * 100)),
      unlocked: meta.qOrZWords >= 3,
    },
    {
      id: "tw_hunter",
      label: "Triple Word Hunter",
      description: "Land on 5 Triple Word squares",
      current: Math.min(5, meta.tripleWordPlays),
      target: 5,
      pct: Math.min(100, Math.round((meta.tripleWordPlays / 5) * 100)),
      unlocked: meta.tripleWordPlays >= 5,
    },
    {
      id: "bot_victor",
      label: "Bot Slayer",
      description: "Defeat LexiBot in vs Bot mode",
      current: Math.min(1, meta.botWins),
      target: 1,
      pct: meta.botWins >= 1 ? 100 : 0,
      unlocked: meta.botWins >= 1,
    },
    {
      id: "bingo_legend",
      label: "Full Rack Bingo",
      description: "Play all 7 tiles in one turn (+50 pts)",
      current: Math.min(1, meta.bingos),
      target: 1,
      pct: meta.bingos >= 1 ? 100 : 0,
      unlocked: meta.bingos >= 1,
    },
  ];

  if (rank.next) {
    items.unshift({
      id: `rank_${rank.next.id}`,
      label: `Rank: ${rank.next.name}`,
      description: `Reach ${rank.next.minXp.toLocaleString()} cumulative score`,
      current: meta.totalXp,
      target: rank.next.minXp,
      pct: rank.progressPct,
      unlocked: false,
    });
  }

  return items;
}

/**
 * Returns the single closest upcoming unlock/milestone for "unfinished momentum".
 */
export function getClosestUpcomingMilestone(meta: MetaProgress): MilestoneInfo {
  const all = getMilestones(meta);
  const locked = all.filter((m) => !m.unlocked);
  if (locked.length === 0) {
    return all[0];
  }
  locked.sort((a, b) => b.pct - a.pct);
  return locked[0];
}

export interface GuestIdentity {
  guestId: string;
  displayName: string;
}

function generateGuestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function loadGuestIdentity(): GuestIdentity {
  if (typeof window === "undefined") {
    return { guestId: "ssr-guest", displayName: "" };
  }
  try {
    const raw = window.localStorage.getItem(GUEST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GuestIdentity>;
      if (typeof parsed.guestId === "string" && parsed.guestId.trim()) {
        return {
          guestId: parsed.guestId.trim(),
          displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
        };
      }
    }
  } catch {
    // fall through
  }
  const fresh: GuestIdentity = { guestId: generateGuestId(), displayName: "" };
  saveGuestIdentity(fresh);
  return fresh;
}

export function saveGuestIdentity(identity: GuestIdentity): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GUEST_KEY, JSON.stringify(identity));
  } catch {
    // ignore
  }
}
