import { NextRequest, NextResponse } from "next/server";
import { runAppAi } from "@/lib/app-ai";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    mode?: unknown;
    score?: unknown;
    words?: unknown;
    rack?: unknown;
    outcome?: unknown;
  } | null;

  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const mode = typeof body.mode === "string" ? body.mode.slice(0, 20) : "daily";
  const score = typeof body.score === "number" && Number.isFinite(body.score) ? Math.round(body.score) : 0;
  const outcome = typeof body.outcome === "string" ? body.outcome.slice(0, 40) : "completed";
  const words = Array.isArray(body.words)
    ? body.words
        .filter((w): w is string => typeof w === "string")
        .slice(0, 25)
        .map((w) => w.replace(/[^A-Za-z0-9+ ()]/g, "").slice(0, 32))
    : [];
  const rack = Array.isArray(body.rack)
    ? body.rack
        .filter((r): r is string => typeof r === "string")
        .slice(0, 7)
        .map((r) => r.replace(/[^A-Z*]/gi, "").slice(0, 2))
    : [];

  const summaryInput = [
    `Game mode: ${mode}`,
    `Outcome: ${outcome}`,
    `Total score: ${score} points`,
    words.length > 0 ? `Played words: ${words.join(", ")}` : "Played words: none yet",
    rack.length > 0 ? `Remaining rack letters: ${rack.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1500);

  const result = await runAppAi({
    operation: "summarize",
    input: summaryInput,
    instructions:
      "You are a concise, encouraging Scrabble word-board coach. In 2 short plain-text sentences, praise one specific strength from their played words and give one concrete tip for scoring higher next game (like multiplier placement, vowel/consonant balance, or parallel cross-words). No markdown, no bullet points.",
    maxOutputTokens: 160,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, code: result.code, message: result.message },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    tip: result.output.trim(),
  });
}
