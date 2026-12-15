// GET /api/cron/flag — runs every 5 minutes (vercel.json). Refreshes the "Flagged right now" home feed:
// 1 CoinGecko call for the trending list, then each coin's facts from trades already saved.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "../_lib/db.js";
import { flagCoin, trendingPicks } from "../_lib/flagged.js";

export const maxDuration = 60;

function allowed(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return String(req.headers["user-agent"] ?? "").startsWith("vercel-cron");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!allowed(req)) return res.status(401).json({ error: "Not allowed." });
  if (!sql) return res.status(200).json({ skipped: "No database connected." });
  const picks = await trendingPicks(10);
  let done = 0;
  for (const c of picks) {
    try { await flagCoin(c); done++; } catch (e) { console.error("flag", c.mint, (e as Error).message); }
  }
  return res.status(200).json({ flagged: done });
}
