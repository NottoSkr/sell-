// "Flagged right now" home feed: pick Solana's trending coins and save each one's facts.
// Uses CoinGecko's trending list (1 call) for live volume and market cap, plus the trades already saved
// by the 15-minute collector, so it can run every 5 minutes without fetching or storing more trades.
import { cg, num, poolAddr } from "./cg.js";
import { saveFlagged, sql } from "./db.js";
import { washFlags } from "../../src/edge.js";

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
  if (!sql) return;
  const now = Date.now();
  const ageMs = c.launched ? now - c.launched : null;
  // Add up the last 24h of saved trades inside the database: one small row comes back instead of every trade
  // (downloading up to 20,000 trades per coin every 5 minutes used up Neon's monthly data transfer).
  const rows: any[] = await sql.query(
    `WITH t AS (SELECT tx, wallet, side, usd, at FROM trades WHERE mint = $1 AND at > now() - interval '24 hours'),
          w AS (SELECT coalesce(sum(usd) FILTER (WHERE side = 'b'), 0) AS b, coalesce(sum(usd) FILTER (WHERE side = 's'), 0) AS s FROM t GROUP BY wallet),
          p AS (SELECT tx, wallet FROM t GROUP BY tx, wallet HAVING count(DISTINCT side) = 2)
     SELECT (SELECT count(*) FROM t)::int AS n,
            (SELECT coalesce(sum(usd), 0) FROM t)::float8 AS total,
            (SELECT coalesce(sum(v), 0) FROM (SELECT b + s AS v FROM w ORDER BY v DESC LIMIT 5) x)::float8 AS top5,
            (SELECT coalesce(sum(b + s), 0) FROM w WHERE b > 0 AND s > 0 AND abs(b - s) <= 0.15 * (b + s))::float8 AS round_trip,
            (SELECT count(*) FROM t JOIN p USING (tx, wallet))::int AS same_tx,
            (SELECT extract(epoch FROM now() - min(at)) / 3600 FROM t)::float8 AS covered_h`,
    [c.mint],
  );
  const r = rows[0] ?? {};
  const n = Number(r.n) || 0, total = Number(r.total) || 0, top5 = Number(r.top5) || 0;
  const roundTrip = Number(r.round_trip) || 0, sameTx = Number(r.same_tx) || 0;
  // pool volume, not token-wide: a little lower, so the volume check errs toward not flagging
  const flags = washFlags({ n, total, top5, roundTrip, sameTx, vol24: c.vol24, mcap: c.mcap });
  if (c.vol24 != null && c.vol24 < 1000 && (ageMs == null || ageMs > 30 * 60e3)) flags.push(`Only $${Math.round(c.vol24)} traded in 24h.`);
  await saveFlagged(c.mint, c.symbol, c.image, {
    flags, vol24: c.vol24, mcap: c.mcap, change24: c.change24, ageMs,
    volToMc: c.vol24 != null && c.mcap ? c.vol24 / c.mcap : null,
    sameTx: n >= 100 ? sameTx / n : null, top5: n >= 200 && total ? top5 / total : null,
    trades: n, coveredH: Math.min(24, Number(r.covered_h) || 0),
  });
}
