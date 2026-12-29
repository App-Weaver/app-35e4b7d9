"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, LogIn, User, X } from "lucide-react";
import { SignOutButton } from "@/components/sign-out-button";

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  authenticated: boolean;
  authConfigured: boolean;
  email: string | null;
  displayName: string;
  eloRating: number;
  onDisplayNameChange: (newName: string) => Promise<{ ok: boolean; error?: string }>;
}

export function AccountModal(props: AccountModalProps) {
  if (!props.open) return null;
  return <AccountModalContent {...props} />;
}

function AccountModalContent({
  onClose,
  authenticated,
  authConfigured,
  email,
  displayName,
  eloRating,
  onDisplayNameChange,
}: AccountModalProps) {
  const [nameInput, setNameInput] = useState(displayName);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    const res = await onDisplayNameChange(nameInput);
    setSaving(false);
    if (res.ok) {
      setStatus({ type: "ok", text: "Display name saved and updated on the leaderboard." });
    } else {
      setStatus({ type: "err", text: res.error || "Could not save display name." });
    }
  }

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
            <User className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100">Player Profile</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95 dark:text-stone-400 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-stone-700 dark:bg-stone-800/80">
            <span className="text-xs font-semibold text-stone-600 dark:text-stone-300">
              Current Elo Rating
            </span>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-mono text-sm font-black text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
              {eloRating} Elo
            </span>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2.5">
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              {authenticated ? "Leaderboard Display Name" : "Guest Display Name"}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={24}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. WordWizard"
                className="min-h-[44px] flex-1 rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100"
              />
              <button
                type="submit"
                disabled={saving}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition hover:bg-teal-800 active:scale-95 disabled:opacity-60 dark:bg-teal-600"
              >
                <Check className="h-4 w-4" />
                Save
              </button>
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              {authenticated
                ? "Synced to your account and reflected immediately on leaderboards."
                : "Saved on this device so you can join leaderboards without signing in."}
            </p>
            {status && (
              <p
                className={`text-xs font-medium ${
                  status.type === "ok"
                    ? "text-teal-700 dark:text-teal-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {status.text}
              </p>
            )}
          </form>

          <div className="border-t border-stone-200 pt-4 dark:border-stone-700">
            {authenticated ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
                    Signed in as
                  </p>
                  <p className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                    {email || displayName}
                  </p>
                </div>
                <SignOutButton className="min-h-[40px] shrink-0 rounded-xl border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 active:scale-95 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700" />
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-stone-600 dark:text-stone-400">
                  Sign in with email or Google to sync your display name and Elo rating across devices, and unlock AI Word Coach tips.
                </p>
                {authConfigured ? (
                  <Link
                    href="/auth"
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white transition hover:bg-stone-800 active:scale-95 dark:bg-teal-600 dark:hover:bg-teal-500"
                  >
                    <LogIn className="h-4 w-4" />
                    Sign in / Create account
                  </Link>
                ) : (
                  <p className="rounded-lg bg-stone-100 p-2.5 text-xs text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                    Sign-in is available once Neon Auth is configured. Guest leaderboards work right away!
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
