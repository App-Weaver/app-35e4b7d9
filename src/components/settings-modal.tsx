"use client";

import { Monitor, Moon, Settings, Sun, Volume2, VolumeX, X } from "lucide-react";
import type { ThemePreference } from "@/lib/theme";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  theme: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  muted: boolean;
  onToggleMute: () => void;
  eloRating: number;
}

export function SettingsModal({
  open,
  onClose,
  theme,
  onThemeChange,
  muted,
  onToggleMute,
  eloRating,
}: SettingsModalProps) {
  if (!open) return null;

  const themeOptions: Array<{
    id: ThemePreference;
    label: string;
    desc: string;
    icon: typeof Monitor;
  }> = [
    { id: "system", label: "System", desc: "Match OS", icon: Monitor },
    { id: "light", label: "Normal", desc: "Warm light", icon: Sun },
    { id: "dark", label: "Dark", desc: "Low-glare", icon: Moon },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/60 p-3 backdrop-blur-[2px] sm:items-center"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up w-full max-w-sm overflow-hidden rounded-2xl border border-stone-200 bg-[#FAF6F0] shadow-2xl dark:border-stone-700 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 dark:border-stone-800 dark:bg-stone-950/70">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95 dark:text-stone-400 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {/* Appearance / Theme */}
          <div>
            <p className="mb-2 text-xs font-bold tracking-wide text-stone-600 uppercase dark:text-stone-400">
              Appearance
            </p>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onThemeChange(opt.id)}
                    className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center transition active:scale-95 ${
                      active
                        ? "border-teal-600 bg-teal-50 text-teal-900 shadow-xs dark:border-teal-400 dark:bg-teal-950/60 dark:text-teal-100"
                        : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-300 dark:hover:bg-stone-800"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="text-xs font-bold">{opt.label}</span>
                    <span className="text-[10px] opacity-70">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sound Toggle */}
          <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-3 dark:border-stone-700 dark:bg-stone-800/80">
            <div className="flex items-center gap-2.5">
              {muted ? (
                <VolumeX className="h-4 w-4 text-stone-400" />
              ) : (
                <Volume2 className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              )}
              <div>
                <p className="text-sm font-bold text-stone-900 dark:text-stone-100">Sound Effects</p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Tile clicks, score chords & alerts
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleMute}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition active:scale-95 ${
                muted
                  ? "bg-stone-200 text-stone-700 dark:bg-stone-700 dark:text-stone-200"
                  : "bg-teal-700 text-white dark:bg-teal-600"
              }`}
            >
              {muted ? "Muted" : "On"}
            </button>
          </div>

          {/* Board & Elo Info */}
          <div className="rounded-xl border border-stone-200 bg-white p-3.5 text-xs dark:border-stone-700 dark:bg-stone-800/80">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-stone-600 dark:text-stone-300">Your Elo Rating</span>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                {eloRating} Elo
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
              Standard 15×15 Scrabble board • 100-tile bag • Add to iOS Home Screen via Safari Share → Add to Home Screen.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
