/**
 * Compute YYYY-MM-DD in the user's LOCAL timezone (never UTC toISOString).
 */
export function getLocalDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Milliseconds until 12:00:00.250 AM in the user's local timezone.
 */
export function msUntilLocalMidnight(now: Date = new Date()): number {
  const next = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    250,
  );
  return Math.max(1000, next.getTime() - now.getTime());
}

/**
 * Format YYYY-MM-DD as a compact human-readable local date (e.g. "Dec 26").
 */
export function formatDateKeyShort(dateKey: string): string {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateKey;
  }
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Server-side validation: checks that a client-supplied YYYY-MM-DD date key
 * is valid and within +-1 day of UTC (supporting UTC-12 to UTC+14 while
 * preventing future-date spoofing).
 */
export function isValidClientDateKey(dateKey: string, now: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const [y, m, d] = dateKey.split("-").map(Number);
  const parsed = Date.UTC(y, m - 1, d);
  if (!Number.isFinite(parsed)) return false;
  const check = new Date(parsed);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    return false;
  }
  const utcToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffDays = Math.abs(parsed - utcToday) / (24 * 60 * 60 * 1000);
  return diffDays <= 1.01;
}
