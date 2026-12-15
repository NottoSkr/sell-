// "Flagged right now" home feed: pick Solana's trending coins and save each one's facts.
// Uses CoinGecko's trending list (1 call) for live volume and market cap, plus the trades already saved
// by the 15-minute collector, so it can run every 5 minutes without fetching or storing more trades.
import { cg, num, poolAddr } from "./cg.js";
import { saveFlagged, savedTrades } from "./db.js";
import { redFlags, sameTxRoundTrips } from "../../src/edge.js";

const SKIP = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export type Pick = { mint: string; pool: string; symbol: string | null; image: string | null; launched: number | null;
  vol24: number | null; mcap: number | null; change24: number | null };

export async function trendingPicks(n = 10): Promise<Pick[]> {
  const j: any = await cg(`/trending_pools?include=base_token&page=1`);
  const tokens = new Map<string, any>(((j.included ?? []) as any[]).map((t) => [t.id, t.attributes ?? {}]));
  const seen = new Set<string>();
  const picks: Pick[] = [];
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
    if (picks.length >= n) break;
  }
  return picks;
}

/**
 * The home feed's facts for one coin, from the last 24h of trades we've saved for it. Same checks as the
 * coin page's Quick read (src/edge.ts), plus the raw numbers so coins without a warning still show something.
 */
export async function flagCoin(c: Pick) {
  const now = Date.now();
  const trades = await savedTrades(c.mint, now - 24 * 3600_000, now + 60_000);
  const ageMs = c.launched ? now - c.launched : null;
  // pool volume, not token-wide: a little lower, so the volume check errs toward not flagging
  const flags = redFlags({ trades, vol24: c.vol24, mcap: c.mcap, ageMs, holders: null, fromLaunch: false });
  const sameTx = trades.length >= 100 ? sameTxRoundTrips(trades) / trades.length : null;
  let top5: number | null = null;
  if (trades.length >= 200) {
    const by = new Map<string, number>();
    let total = 0;
    for (const t of trades) { by.set(t.w, (by.get(t.w) ?? 0) + t.usd); total += t.usd; }
    top5 = total ? [...by.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, v) => s + v, 0) / total : null;
  }
  const covered = trades.length ? Math.min(24, (now - trades[trades.length - 1].t) / 3600_000) : 0;
  await saveFlagged(c.mint, c.symbol, c.image, {
    flags, vol24: c.vol24, mcap: c.mcap, change24: c.change24, ageMs,
    volToMc: c.vol24 != null && c.mcap ? c.vol24 / c.mcap : null,
    sameTx, top5, trades: trades.length, coveredH: covered,
  });
}
