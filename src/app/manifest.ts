import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TileForge — Scrabble Word Board Game",
    short_name: "TileForge",
    description:
      "Play TileForge: a full 15×15, 100-tile Scrabble word board game with Daily puzzles, Perk Runs, Elo-rated CPUs, and local & network multiplayer.",
    start_url: "/",
    display: "standalone",
    background_color: "#FAF6F0",
    theme_color: "#0F766E",
    icons: [
      {
        src: "/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
