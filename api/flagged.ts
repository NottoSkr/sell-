// GET /api/flagged — the "Flagged right now" home feed: Solana's trending coins with the facts the 15-minute
// collector found in their trades (wash-trading numbers, same-transaction buy+sell, dead volume).
// Reads saved rows only, so it costs no CoinGecko calls.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { loadFlagged } from "./_lib/db.js";

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  try {
    const rows = await loadFlagged();
    // coins with warnings first (most warnings on top), then the rest by trading volume
    rows.sort((a, b) => (b.facts?.flags?.length ?? 0) - (a.facts?.flags?.length ?? 0) || (b.facts?.vol24 ?? 0) - (a.facts?.vol24 ?? 0));
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({ coins: rows });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
