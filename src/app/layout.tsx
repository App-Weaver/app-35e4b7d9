import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { UpdateNotice } from "@/components/update-notice";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TileForge — Scrabble Word Board Game",
  description:
    "Play TileForge: a fast, tactile Scrabble-inspired 9x9 word board game with local-midnight Daily puzzles, roguelike Perk Runs, LexiBot matches, and persistent leaderboards.",
};

export const viewport: Viewport = {
  themeColor: "#0F766E",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {children}
        <UpdateNotice />
        <Analytics />
      </body>
    </html>
  );
}
