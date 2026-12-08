// GET /api/chart?pool=<pool>&mint=<token>&tf=1m|5m|15m|1h|4h|1d[&since=<launch ms>][&before=<unix s>]
// Up to 1000 candles (CoinGecko's max) for the coin's main pool, priced in USD for this coin (CoinGecko onchain OHLCV).
// Returns { candles: [time(s), open, high, low, close, volumeUsd][] } oldest first.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TF: Record<string, { path: string; agg: number; cache: number }> = {
  "1m": { path: "minute", agg: 1, cache: 15 },
  "5m": { path: "minute", agg: 5, cache: 30 },
  "15m": { path: "minute", agg: 15, cache: 60 },
  "1h": { path: "hour", agg: 1, cache: 120 },
  "4h": { path: "hour", agg: 4, cache: 300 },
  "1d": { path: "day", agg: 1, cache: 900 },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const pool = String(req.query.pool ?? ""), mint = String(req.query.mint ?? "");
  const tf = TF[String(req.query.tf ?? "15m")];
  if (!B58.test(pool) || !B58.test(mint) || !tf) return res.status(400).json({ error: "Bad request" });
  try {
    // `since` = when the coin launched (ms). For a young coin, keep paging back (up to 4 × 1000 candles)
    // so the chart reaches its very first candle.
    const since = Math.floor((Number(req.query.since) || 0) / 1000);
    // `before` (s): one page of older candles, for when someone scrolls back past what's loaded
    const older = Math.floor(Number(req.query.before) || 0);
    const base = `/pools/${pool}/ohlcv/${tf.path}?aggregate=${tf.agg}&limit=1000&currency=usd&token=${mint}`;
    let list: unknown[][] = [];
    let before = older;
    for (let page = 0; page < (older ? 1 : 4); page++) {
      const j: any = await cg(base + (before ? `&before_timestamp=${before}` : ""));
      const got: unknown[][] = j?.data?.attributes?.ohlcv_list ?? [];
      list = list.concat(got);
      if (got.length < 1000 || !since) break;
      const oldest = Math.min(...got.map((r) => Number(r[0])));
      if (!(oldest > since) || oldest === before) break;
      before = oldest;
    }
    const rows: number[][] = list
      .map((r: unknown[]) => r.map(Number))
      .filter((r: number[]) => r.length >= 6 && r.every(Number.isFinite))
      .sort((a: number[], b: number[]) => a[0] - b[0]);
    // unique times only (the chart needs strictly increasing time)
    const candles = rows.filter((r, i) => i === 0 || r[0] !== rows[i - 1][0]);
    res.setHeader("Cache-Control", `s-maxage=${tf.cache}, stale-while-revalidate=${tf.cache * 2}`);
    return res.status(200).json({ candles });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
