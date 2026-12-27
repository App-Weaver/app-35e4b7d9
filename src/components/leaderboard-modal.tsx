"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Award, Check, Crown, Medal, Pencil, Trophy, X } from "lucide-react";
import { formatDateKeyShort } from "@/lib/date-utils";
import type { GameMode } from "@/lib/game-engine";
import {
  getCurrentRank,
  getMilestones,
  type MetaProgress,
} from "@/lib/meta";

export interface LeaderboardEntry {
  rank: number;
  id: number;
  displayName: string;
  score: number;
  bestWord: string;
  bestWordScore: number;
  wordsPlayed: number;
  isVerifiedUser: boolean;
  isMe: boolean;
}

interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
  initialTab: GameMode | "mastery";
  localDateKey: string;
  guestId: string;
  displayName: string;
  isAuthenticated: boolean;
  meta: MetaProgress;
  onDisplayNameChange: (newName: string) => Promise<{ ok: boolean; error?: string }>;
}

export function LeaderboardModal(props: LeaderboardModalProps) {
  if (!props.open) return null;
  return <LeaderboardModalContent {...props} />;
}

function LeaderboardModalContent({
  onClose,
  initialTab,
  localDateKey,
  guestId,
  displayName,
  isAuthenticated,
  meta,
  onDisplayNameChange,
}: LeaderboardModalProps) {
  const [tab, setTab] = useState<GameMode | "mastery">(initialTab);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(initialTab !== "mastery");
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(displayName);
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMsg, setNameMsg] = useState<string | null>(null);

  useEffect(() => {
    if (tab === "mastery") return;
    let active = true;
    const params = new URLSearchParams({ mode: tab });
    if (tab === "daily") params.set("date", localDateKey);
    if (guestId) params.set("guestId", guestId);

    void fetch(`/api/leaderboard?${params.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as {
          configured?: boolean;
          entries?: LeaderboardEntry[];
          error?: string;
        };
        if (!active) return;
        if (!res.ok) {
          setError(data.error || "Could not load leaderboard.");
          setEntries([]);
        } else {
          setError(null);
          setConfigured(data.configured !== false);
          setEntries(Array.isArray(data.entries) ? data.entries : []);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError("Could not reach leaderboard server.");
        setEntries([]);
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tab, localDateKey, guestId, reloadNonce]);

  const handleSelectTab = useCallback((nextTab: GameMode | "mastery") => {
    setTab(nextTab);
    if (nextTab !== "mastery") {
      setLoading(true);
      setError(null);
    }
  }, []);

  async function handleSaveName(e: FormEvent) {
    e.preventDefault();
    setNameSaving(true);
    setNameMsg(null);
    const res = await onDisplayNameChange(nameInput);
    setNameSaving(false);
    if (res.ok) {
      setEditingName(false);
      setNameMsg("Name updated!");
      if (tab !== "mastery") {
        setLoading(true);
        setReloadNonce((n) => n + 1);
      }
    } else {
      setNameMsg(res.error || "Could not update name.");
    }
  }

  const rankInfo = getCurrentRank(meta.totalXp);
  const milestones = getMilestones(meta);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/55 p-3 backdrop-blur-[2px] sm:items-center"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF6F0] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200/80 bg-white/80 px-4 py-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-bold text-stone-900">
              {tab === "mastery"
                ? "Mastery & Trophies"
                : tab === "daily"
                  ? `Daily Board • ${formatDateKeyShort(localDateKey)}`
                  : tab === "run"
                    ? "Perk Run Leaders"
                    : "vs Bot Leaders"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close leaderboard"
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-4 gap-1 bg-stone-200/60 p-1.5 text-xs font-semibold">
          {(
            [
              { id: "daily", label: "Daily" },
              { id: "run", label: "Run" },
              { id: "bot", label: "vs Bot" },
              { id: "mastery", label: "Mastery" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`min-h-[36px] rounded-lg px-2 py-1.5 transition active:scale-95 ${
                tab === item.id
                  ? "bg-white text-teal-800 shadow-xs"
                  : "text-stone-600 hover:text-stone-900"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Display Name Bar */}
        {tab !== "mastery" && (
          <div className="border-b border-stone-200/80 bg-white/70 px-4 py-2.5">
            {editingName ? (
              <form onSubmit={(e) => void handleSaveName(e)} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={24}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Enter display name"
                  className="min-h-[38px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 text-sm text-stone-900 focus:border-teal-600 focus:outline-none"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={nameSaving}
                  className="flex min-h-[38px] items-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white transition hover:bg-teal-800 active:scale-95 disabled:opacity-60"
                >
                  <Check className="h-3.5 w-3.5" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingName(false)}
                  className="min-h-[38px] rounded-lg px-2 text-xs font-medium text-stone-500 hover:bg-stone-100"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-stone-600">
                  Playing as{" "}
                  <strong className="font-semibold text-stone-900">
                    {displayName || "Guest (unnamed)"}
                  </strong>
                  {isAuthenticated && (
                    <span className="ml-1.5 rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                      Signed in
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNameInput(displayName);
                    setEditingName(true);
                    setNameMsg(null);
                  }}
                  className="flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-teal-700 transition hover:bg-teal-50"
                >
                  <Pencil className="h-3 w-3" />
                  {displayName ? "Edit name" : "Set name"}
                </button>
              </div>
            )}
            {nameMsg && (
              <p className="mt-1 text-[11px] font-medium text-teal-700">{nameMsg}</p>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === "mastery" ? (
            <div className="space-y-4">
              {/* Rank card */}
              <div className="rounded-xl border border-stone-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Crown className="h-5 w-5 text-amber-500" />
                    <div>
                      <p className="text-xs font-medium text-stone-500">Current Rank</p>
                      <p className="text-base font-bold text-stone-900">{rankInfo.current.name}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-medium text-stone-500">Cumulative Score</p>
                    <p className="font-mono text-base font-bold text-teal-700">
                      {meta.totalXp.toLocaleString()} pts
                    </p>
                  </div>
                </div>
                {rankInfo.next && (
                  <div className="mt-3">
                    <div className="mb-1 flex justify-between text-[11px] font-medium text-stone-500">
                      <span>Next: {rankInfo.next.name}</span>
                      <span>{rankInfo.progressPct}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-stone-200">
                      <div
                        className="h-full rounded-full bg-teal-600 transition-all duration-500"
                        style={{ width: `${rankInfo.progressPct}%` }}
                      />
                    </div>
                  </div>
                )}
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-stone-100 pt-3 text-center text-xs">
                  <div>
                    <p className="font-mono text-sm font-bold text-stone-900">{meta.gamesPlayed}</p>
                    <p className="text-[11px] text-stone-500">Games</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-bold text-stone-900">
                      {meta.dailyCompletedDates.length}
                    </p>
                    <p className="text-[11px] text-stone-500">Daily Days</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-bold text-stone-900">
                      {meta.bestWord ? `${meta.bestWord} (${meta.bestWordScore})` : "—"}
                    </p>
                    <p className="text-[11px] text-stone-500">Best Word</p>
                  </div>
                </div>
              </div>

              {/* Milestones */}
              <div className="space-y-2">
                {milestones.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl border p-3 ${
                      m.unlocked
                        ? "border-amber-300/80 bg-amber-50/70"
                        : "border-stone-200 bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Award
                          className={`h-4 w-4 ${
                            m.unlocked ? "text-amber-600" : "text-stone-400"
                          }`}
                        />
                        <div>
                          <p className="text-xs font-bold text-stone-900">{m.label}</p>
                          <p className="text-[11px] text-stone-500">{m.description}</p>
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                          m.unlocked
                            ? "bg-amber-200/80 text-amber-900"
                            : "bg-stone-100 text-stone-600"
                        }`}
                      >
                        {m.unlocked ? "Done" : `${m.current}/${m.target}`}
                      </span>
                    </div>
                    {!m.unlocked && (
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100">
                        <div
                          className="h-full rounded-full bg-teal-600 transition-all duration-300"
                          style={{ width: `${m.pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : loading ? (
            <div className="py-10 text-center text-sm text-stone-500">Loading rankings…</div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-sm text-rose-700">
              {error}
            </div>
          ) : !configured ? (
            <div className="rounded-xl border border-stone-200 bg-white p-4 text-center text-sm text-stone-600">
              Leaderboard connects automatically when <code className="font-mono text-xs">DATABASE_URL</code> is configured.
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-xl border border-stone-200 bg-white p-6 text-center">
              <Medal className="mx-auto mb-2 h-7 w-7 text-amber-500" />
              <p className="text-sm font-semibold text-stone-800">No scores yet</p>
              <p className="mt-1 text-xs text-stone-500">
                Finish a game to claim the #1 spot on this board!
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm ${
                    entry.isMe
                      ? "border-teal-400 bg-teal-50/80 shadow-xs"
                      : "border-stone-200/80 bg-white"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                        entry.rank === 1
                          ? "bg-amber-400 text-amber-950"
                          : entry.rank === 2
                            ? "bg-stone-300 text-stone-800"
                            : entry.rank === 3
                              ? "bg-orange-300 text-orange-950"
                              : "bg-stone-100 text-stone-600"
                      }`}
                    >
                      {entry.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-stone-900">
                        {entry.displayName}
                        {entry.isMe && (
                          <span className="ml-1.5 text-[11px] font-bold text-teal-700">(You)</span>
                        )}
                      </p>
                      {entry.bestWord && (
                        <p className="text-[11px] text-stone-500">
                          Best: <span className="font-mono font-semibold">{entry.bestWord}</span> (+
                          {entry.bestWordScore})
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-base font-bold text-teal-800">{entry.score}</p>
                    <p className="text-[10px] text-stone-400">pts</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
