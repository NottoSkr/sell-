// GET /api/flow?mint=<token>[&pool=<pool>][&since=<unix ms>]
// Every buy and sell on the token's main pool, in USD, with the wallet behind it (CoinGecko onchain trades).
// No `since`: pages back through the last 24h. With `since`: only trades newer than that (for live refresh).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { saveToken, saveTrades } from "./_lib/db.js";
import { fetchTrades, topPool } from "./_lib/trades.js";

export type { Trade } from "./_lib/trades.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY = 24 * 3600 * 1000;
const MAX_PAGES = 12; // 300 trades each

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
    const { trades: out, complete } = await fetchTrades(mint, pool, stop, since ? 1 : MAX_PAGES);
    const covered = out.length ? (Date.now() - out[out.length - 1].t) / 3600000 : 0;

    // save to trade history after responding, so lookups never slow down or fail because of it
    waitUntil(Promise.all([saveTrades(mint, out, meta.launched), saveToken(mint, meta.symbol, meta.image, meta.launched)]).catch((e) => console.error("saveTrades", e)));

    res.setHeader("Cache-Control", since ? "s-maxage=5, stale-while-revalidate=10" : "s-maxage=30, stale-while-revalidate=60");
    return res.status(200).json({ mint, pool, symbol: meta.symbol, name: meta.name, image: meta.image, price: meta.price, change24: meta.change24, base: meta.base, launched: meta.launched, mcap: meta.mcap, supply: meta.supply, trades: out, complete, coveredHours: Math.min(24, covered) });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
