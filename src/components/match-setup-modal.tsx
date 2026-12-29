"use client";

import { useState, type FormEvent } from "react";
import { Bot, Check, Copy, Globe, Play, Users, X } from "lucide-react";
import {
  CPU_DIFFICULTIES,
  type CpuDifficultyId,
} from "@/lib/game-engine";
import type { NetworkRoomPublicView } from "@/lib/network-room";

export interface CpuSetupConfig {
  name: string;
  difficulty: CpuDifficultyId;
}

interface MatchSetupModalProps {
  open: boolean;
  onClose: () => void;
  initialTab: "cpu" | "local" | "network";
  playerElo: number;
  defaultPlayerName: string;
  initialRoomCode?: string;
  activeNetworkRoom: NetworkRoomPublicView | null;
  networkLoading: boolean;
  networkError: string | null;
  onStartCpuMatch: (cpus: CpuSetupConfig[]) => void;
  onStartLocalMatch: (playerNames: string[]) => void;
  onCreateNetworkRoom: (maxPlayers: number) => Promise<void>;
  onJoinNetworkRoom: (code: string) => Promise<void>;
  onStartNetworkRoom: () => Promise<void>;
  onLeaveNetworkRoom: () => void;
}

export function MatchSetupModal(props: MatchSetupModalProps) {
  if (!props.open) return null;
  return <MatchSetupModalContent {...props} />;
}

function MatchSetupModalContent({
  onClose,
  initialTab,
  playerElo,
  defaultPlayerName,
  initialRoomCode = "",
  activeNetworkRoom,
  networkLoading,
  networkError,
  onStartCpuMatch,
  onStartLocalMatch,
  onCreateNetworkRoom,
  onJoinNetworkRoom,
  onStartNetworkRoom,
  onLeaveNetworkRoom,
}: MatchSetupModalProps) {
  const [tab, setTab] = useState<"cpu" | "local" | "network">(initialTab);

  // CPU setup: 1 to 3 CPUs, each with independent Elo difficulty
  const [cpuCount, setCpuCount] = useState<number>(1);
  const [cpuDiffs, setCpuDiffs] = useState<CpuDifficultyId[]>([
    "club",
    "novice",
    "expert",
  ]);

  // Local Pass & Play setup: 1 to 4 other players (2 to 5 total)
  const [localOthers, setLocalOthers] = useState<number>(1);
  const [localNames, setLocalNames] = useState<string[]>([
    defaultPlayerName || "Player 1",
    "Player 2",
    "Player 3",
    "Player 4",
    "Player 5",
  ]);

  // Network setup
  const [networkMaxPlayers, setNetworkMaxPlayers] = useState<number>(5);
  const [joinCode, setJoinCode] = useState<string>(initialRoomCode);
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCpuSubmit = () => {
    const cpus: CpuSetupConfig[] = Array.from({ length: cpuCount }, (_, i) => ({
      name: `CPU ${i + 1}`,
      difficulty: cpuDiffs[i] ?? "club",
    }));
    onStartCpuMatch(cpus);
    onClose();
  };

  const handleLocalSubmit = (e: FormEvent) => {
    e.preventDefault();
    const total = localOthers + 1;
    const names = Array.from({ length: total }, (_, i) => {
      const raw = (localNames[i] ?? "").trim();
      return raw || `Player ${i + 1}`;
    });
    onStartLocalMatch(names);
    onClose();
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = joinCode.trim().toUpperCase();
    if (!trimmed) return;
    await onJoinNetworkRoom(trimmed);
  };

  const handleCopyInvite = async () => {
    if (!activeNetworkRoom) return;
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/?room=${activeNetworkRoom.code}`
        : activeNetworkRoom.code;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/60 p-3 backdrop-blur-[2px] sm:items-center"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF6F0] shadow-2xl dark:border-stone-700 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 dark:border-stone-800 dark:bg-stone-950/70">
          <div className="flex items-center gap-2">
            {tab === "cpu" ? (
              <Bot className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            ) : tab === "local" ? (
              <Users className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            ) : (
              <Globe className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            )}
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100">
              Match Setup
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close match setup"
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95 dark:text-stone-400 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-3 gap-1 bg-stone-200/70 p-1.5 text-xs font-bold dark:bg-stone-800/80">
          {(
            [
              { id: "cpu", label: "vs CPU (Elo)" },
              { id: "local", label: "Local (2-5P)" },
              { id: "network", label: "Network" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] rounded-lg px-2 py-1.5 transition active:scale-95 ${
                tab === item.id
                  ? "bg-white text-teal-800 shadow-xs dark:bg-stone-950 dark:text-teal-300"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === "cpu" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-stone-700 dark:bg-stone-800/80">
                <div>
                  <p className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                    Your Rating
                  </p>
                  <p className="font-mono text-lg font-black text-teal-800 dark:text-teal-300">
                    {playerElo} Elo
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                    CPU Opponents
                  </p>
                  <div className="mt-1 flex gap-1">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCpuCount(n)}
                        className={`h-8 w-9 rounded-lg font-mono text-xs font-extrabold transition active:scale-95 ${
                          cpuCount === n
                            ? "bg-teal-700 text-white dark:bg-teal-600"
                            : "bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-700 dark:text-stone-200"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Per-CPU Elo difficulty controls */}
              <div className="space-y-2.5">
                {Array.from({ length: cpuCount }, (_, idx) => {
                  const selected = cpuDiffs[idx] ?? "club";
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-700 dark:bg-stone-800/80"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-extrabold text-stone-900 dark:text-stone-100">
                          CPU {idx + 1} Difficulty
                        </span>
                        <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          {CPU_DIFFICULTIES.find((d) => d.id === selected)?.elo ?? 1200} Elo
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                        {CPU_DIFFICULTIES.map((diff) => {
                          const isPicked = selected === diff.id;
                          return (
                            <button
                              key={diff.id}
                              type="button"
                              onClick={() =>
                                setCpuDiffs((prev) => {
                                  const next = [...prev];
                                  next[idx] = diff.id;
                                  return next;
                                })
                              }
                              className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition active:scale-95 ${
                                isPicked
                                  ? "border-teal-600 bg-teal-50 text-teal-900 dark:border-teal-400 dark:bg-teal-950/70 dark:text-teal-100"
                                  : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900/60 dark:text-stone-300"
                              }`}
                            >
                              <span className="text-[11px] font-extrabold leading-tight">
                                {diff.name}
                              </span>
                              <span className="font-mono text-[10px] opacity-80">
                                {diff.elo}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleCpuSubmit}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-extrabold text-white shadow-md transition hover:bg-teal-800 active:scale-95 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Play className="h-4 w-4" />
                Start Rated Match ({cpuCount} CPU{cpuCount > 1 ? "s" : ""})
              </button>
            </div>
          )}

          {tab === "local" && (
            <form onSubmit={handleLocalSubmit} className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-stone-700 dark:bg-stone-800/80">
                <div>
                  <p className="text-xs font-bold text-stone-900 dark:text-stone-100">
                    Other Local Players
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Up to 4 others ({localOthers + 1} total players)
                  </p>
                </div>
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setLocalOthers(n)}
                      className={`h-8 w-8 rounded-lg font-mono text-xs font-extrabold transition active:scale-95 ${
                        localOthers === n
                          ? "bg-teal-700 text-white dark:bg-teal-600"
                          : "bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-700 dark:text-stone-200"
                      }`}
                    >
                      +{n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {Array.from({ length: localOthers + 1 }, (_, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-700 font-mono text-xs font-bold text-white">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      maxLength={20}
                      value={localNames[idx] ?? ""}
                      onChange={(e) =>
                        setLocalNames((prev) => {
                          const next = [...prev];
                          next[idx] = e.target.value;
                          return next;
                        })
                      }
                      placeholder={`Player ${idx + 1}`}
                      className="min-h-[42px] flex-1 rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-900 focus:border-teal-600 focus:outline-none dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
                    />
                  </div>
                ))}
              </div>

              <button
                type="submit"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-extrabold text-white shadow-md transition hover:bg-teal-800 active:scale-95 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Users className="h-4 w-4" />
                Start Pass & Play ({localOthers + 1} Players)
              </button>
            </form>
          )}

          {tab === "network" && (
            <div className="space-y-4">
              {activeNetworkRoom ? (
                <div className="space-y-3 rounded-xl border border-teal-300 bg-white p-4 dark:border-teal-700 dark:bg-stone-800/80">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-semibold text-stone-500 uppercase dark:text-stone-400">
                        Room Code
                      </p>
                      <p className="font-mono text-2xl font-black tracking-widest text-teal-800 dark:text-teal-300">
                        {activeNetworkRoom.code}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyInvite()}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-stone-300 bg-stone-50 px-3 text-xs font-bold text-stone-800 transition hover:bg-stone-100 active:scale-95 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-teal-600" />
                          Copied Link
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Link
                        </>
                      )}
                    </button>
                  </div>

                  <div className="space-y-1.5 border-t border-stone-200 pt-3 dark:border-stone-700">
                    <p className="text-xs font-bold text-stone-600 dark:text-stone-300">
                      Players ({activeNetworkRoom.players.length}/{activeNetworkRoom.maxPlayers})
                    </p>
                    {activeNetworkRoom.players.map((p) => (
                      <div
                        key={p.index}
                        className="flex items-center justify-between rounded-lg bg-stone-100 px-3 py-1.5 text-xs dark:bg-stone-900/70"
                      >
                        <span className="font-semibold text-stone-900 dark:text-stone-100">
                          {p.name} {p.isMe && "(You)"}
                        </span>
                        {p.isHost && (
                          <span className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                            Host
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  {activeNetworkRoom.status === "lobby" ? (
                    activeNetworkRoom.isHost ? (
                      <button
                        type="button"
                        disabled={networkLoading || activeNetworkRoom.players.length < 2}
                        onClick={() => void onStartNetworkRoom()}
                        className="min-h-[46px] w-full rounded-xl bg-teal-700 text-sm font-extrabold text-white transition hover:bg-teal-800 active:scale-95 disabled:opacity-50"
                      >
                        {activeNetworkRoom.players.length < 2
                          ? "Waiting for at least 1 other player…"
                          : "Start Network Match"}
                      </button>
                    ) : (
                      <p className="text-center text-xs font-medium text-stone-500 dark:text-stone-400">
                        Waiting for host to start the match…
                      </p>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[46px] w-full rounded-xl bg-teal-700 text-sm font-extrabold text-white transition hover:bg-teal-800 active:scale-95"
                    >
                      Return to Active Board
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onLeaveNetworkRoom}
                    className="w-full py-1 text-center text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Leave Room
                  </button>
                </div>
              ) : (
                <>
                  {/* Create Room */}
                  <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-3.5 dark:border-stone-700 dark:bg-stone-800/80">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-extrabold text-stone-900 dark:text-stone-100">
                          Host a Network Room
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400">
                          Play with up to 4 friends online (2–5 players)
                        </p>
                      </div>
                      <select
                        aria-label="Max players"
                        value={networkMaxPlayers}
                        onChange={(e) => setNetworkMaxPlayers(Number(e.target.value))}
                        className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-bold text-stone-800 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100"
                      >
                        {[2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            Max {n}P
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={networkLoading}
                      onClick={() => void onCreateNetworkRoom(networkMaxPlayers)}
                      className="min-h-[46px] w-full rounded-xl bg-teal-700 text-sm font-extrabold text-white shadow-sm transition hover:bg-teal-800 active:scale-95 disabled:opacity-50 dark:bg-teal-600"
                    >
                      {networkLoading ? "Creating Room…" : "Create Room & Get Code"}
                    </button>
                  </div>

                  {/* Join Room */}
                  <form
                    onSubmit={(e) => void handleJoinSubmit(e)}
                    className="space-y-2.5 rounded-xl border border-stone-200 bg-white p-3.5 dark:border-stone-700 dark:bg-stone-800/80"
                  >
                    <p className="text-sm font-extrabold text-stone-900 dark:text-stone-100">
                      Join with Room Code
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={8}
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        placeholder="e.g. FORGE7"
                        className="min-h-[44px] flex-1 rounded-xl border border-stone-300 bg-white px-3 font-mono text-sm font-bold tracking-widest text-stone-900 uppercase focus:border-teal-600 focus:outline-none dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100"
                      />
                      <button
                        type="submit"
                        disabled={networkLoading || !joinCode.trim()}
                        className="min-h-[44px] rounded-xl bg-stone-900 px-4 text-sm font-extrabold text-white transition hover:bg-stone-800 active:scale-95 disabled:opacity-50 dark:bg-amber-500 dark:text-stone-950"
                      >
                        Join
                      </button>
                    </div>
                  </form>
                </>
              )}

              {networkError && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  {networkError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
