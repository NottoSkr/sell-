// GET /api/holder-count?mint=<token> → { count, at, hourAgo } live from the chain.
// hourAgo = our own count from ~1 hour earlier (null until we have one), for "+N holders last hour".
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { countHolders } from "./_lib/holdercount.js";
import { saveHolderCount } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });
  try {
    const count = await countHolders(mint);
    if (count == null) { res.setHeader("Cache-Control", "s-maxage=3600"); return res.status(200).json({ count: null, at: Date.now(), hourAgo: null }); }
    const hourAgo = await saveHolderCount(mint, count).catch(() => null);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json({ count, at: Date.now(), hourAgo });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
