// GET /api/cron/collect — runs every 15 minutes (vercel.json).
// Saves new trades for Solana's trending coins (CoinGecko onchain trending pools), so wallet track records
// cover more than the coins people happen to open. Usually 15–30 CoinGecko calls per run; busy coins can use up to 12 pages each.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num, poolAddr } from "../_lib/cg.js";
import { lastSaved, saveToken, saveTrades, sql } from "../_lib/db.js";
import { fetchTrades } from "../_lib/trades.js";
import { walletsToCheck } from "../_lib/db.js";
import { collectWallet } from "../_lib/walletSwaps.js";

export const maxDuration = 120;

const COINS = 10;          // trending coins per run
const FIRST_LOOK_H = 2;    // a coin we've never saved: start 2 hours back
const MAX_PAGES = 12;      // 300 trades each; enough to keep up with a very busy coin between runs
const WALLETS = 25;        // watched wallets per run (longest-unchecked first)

// Skip the stables and SOL itself: their "trades" say nothing about a wallet's skill.
const SKIP = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

function allowed(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return String(req.headers["user-agent"] ?? "").startsWith("vercel-cron");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!allowed(req)) return res.status(401).json({ error: "Not allowed." });
  if (!sql) return res.status(200).json({ skipped: "No database connected." });

  const j: any = await cg(`/trending_pools?include=base_token&page=1`);
  const tokens = new Map<string, any>(((j.included ?? []) as any[]).map((t) => [t.id, t.attributes ?? {}]));
  const seen = new Set<string>();
  const picks: { mint: string; pool: string; symbol: string | null; image: string | null; launched: number | null;
    vol24: number | null; mcap: number | null; change24: number | null }[] = [];
  for (const p of (j.data ?? []) as any[]) {
    const tid: string = p.relationships?.base_token?.data?.id ?? "";
    const mint = tid.replace(/^solana_/, "");
    if (!mint || SKIP.has(mint) || seen.has(mint)) continue;
    seen.add(mint);
    const t = tokens.get(tid) ?? {};
    const img = t.image_url && t.image_url !== "missing.png" ? t.image_url : null;
    const born = Date.parse(p.attributes?.pool_created_at ?? "");
    const a = p.attributes ?? {};
    picks.push({ mint, pool: poolAddr(p.id), symbol: t.symbol ?? null, image: img, launched: born > 0 ? born : null,
      vol24: num(a.volume_usd?.h24), mcap: num(a.market_cap_usd) ?? num(a.fdv_usd), change24: num(a.price_change_percentage?.h24) });
    if (picks.length >= COINS) break;
  }

  const done: { symbol: string | null; saved: number }[] = [];
  for (const c of picks) {
    try {
      const last = await lastSaved(c.mint);
      const stop = last ?? Date.now() - FIRST_LOOK_H * 3600_000;
      const { trades } = await fetchTrades(c.mint, c.pool, stop, MAX_PAGES);
      await saveToken(c.mint, c.symbol, c.image, c.launched);
      await saveTrades(c.mint, trades, c.launched);
      done.push({ symbol: c.symbol, saved: trades.length });
    } catch (e) {
      console.error("collect", c.mint, (e as Error).message);
    }
  }
  // watched wallets: their newest swaps on any coin (Helius, 10 credits each)
  let walletTrades = 0, walletsChecked = 0;
  for (const { wallet, last_sig } of await walletsToCheck(WALLETS)) {
    try { walletTrades += await collectWallet(wallet, last_sig); walletsChecked++; }
    catch (e) { console.error("collect wallet", wallet, (e as Error).message); }
  }
  return res.status(200).json({ coins: done.length, saved: done.reduce((s, d) => s + d.saved, 0), walletsChecked, walletTrades, done });
}
