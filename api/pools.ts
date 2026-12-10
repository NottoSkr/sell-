// GET /api/pools?mint=<token>
// Total liquidity and every pool for the coin page: DEX, pair, size, volume, age, price, gap vs the main pool.
// LP lock is included only when CoinGecko publishes it. A pump.fun coin with no DEX pool yet comes back as kind "curve".
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { loadPools } from "./_lib/pools.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address." });
  try {
    const report = await loadPools(mint);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=180");
    return res.status(200).json(report);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
