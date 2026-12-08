// GET /api/flow?mint=<token>[&pool=<pool>][&since=<unix ms>]
// Every buy and sell on the token's main pool, in USD, with the wallet behind it (CoinGecko onchain trades).
// No `since`: pages back through the last 24h. With `since`: only trades newer than that (for live refresh).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { savedTrades, saveToken, saveTrades } from "./_lib/db.js";
import { fetchTrades, topPool } from "./_lib/trades.js";

export type { Trade } from "./_lib/trades.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY = 24 * 3600 * 1000;
const MAX_PAGES = 30; // 300 trades each. Most coins stop long before this (they reach 24h); only very busy coins use it all

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  let pool = String(req.query.pool ?? "").trim();
  const since = Number(req.query.since ?? 0) || 0;
  if (!B58.test(mint)) return res.status(400).json({ error: "That doesn't look like a token address." });
  try {
    const meta = await topPool(mint);
    if (!B58.test(pool)) pool = meta.pool;
    if (!pool) return res.status(404).json({ error: "No trading pool found for this token." });

    const stop = since || Date.now() - DAY;
    const fetched = await fetchTrades(mint, pool, stop, since ? 1 : MAX_PAGES);
    let out = fetched.trades, complete = fetched.complete;

    // Busy coin: 12 pages didn't reach back 24h. Fill in older trades from our own database (saved by earlier
    // visits and the 15-minute collector), but only while they're continuous — stop at the first gap bigger
    // than 5 minutes, so a window is never counted as covered when we're missing trades in the middle.
    if (!since && !complete && out.length) {
      const oldest = out[out.length - 1].t;
      const older = await savedTrades(mint, stop, oldest, 12000).catch(() => []);
      const seen = new Set(out.map((x) => `${x.tx}|${x.w}|${x.k}`));
      let edge = oldest, added = 0;
      for (const x of older) {
        if (edge - x.t > 5 * 60_000) break;
        edge = x.t;
        const k = `${x.tx}|${x.w}|${x.k}`;
        if (!seen.has(k)) { seen.add(k); out.push(x); added++; }
      }
      if (added) {
        out = out.sort((a, b) => b.t - a.t);
        const reach = out[out.length - 1].t;
        if (reach - stop < 5 * 60_000 || (meta.launched && reach - meta.launched < 5 * 60_000)) complete = true;
      }
    }
    const covered = out.length ? (Date.now() - out[out.length - 1].t) / 3600000 : 0;

    // save to trade history after responding, so lookups never slow down or fail because of it
    waitUntil(Promise.all([saveTrades(mint, fetched.trades, meta.launched), saveToken(mint, meta.symbol, meta.image, meta.launched)]).catch((e) => console.error("saveTrades", e)));

    res.setHeader("Cache-Control", since ? "s-maxage=5, stale-while-revalidate=10" : "s-maxage=30, stale-while-revalidate=60");
    return res.status(200).json({ mint, pool, symbol: meta.symbol, name: meta.name, image: meta.image, price: meta.price, change24: meta.change24, base: meta.base, launched: meta.launched, mcap: meta.mcap, supply: meta.supply, vol24: meta.vol24, windows: meta.windows, trades: out, complete, coveredHours: Math.min(24, covered) });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
