// GET /api/wallet?w=<wallet> — one wallet's track record, coin by coin.
// GET /api/wallet?ws=<wallet>,<wallet>,... — short records for badges (no coin list), up to 20 wallets.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "./_lib/db.js";
import { records } from "./_lib/records.js";
import { labelOf } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!sql) return res.status(200).json({ saving: false });
  try {
    if (req.query.ws) {
      const ws = [...new Set(String(req.query.ws).split(",").map((s) => s.trim()).filter((s) => B58.test(s)))].slice(0, 20);
      const m = await records(ws);
      const out: Record<string, unknown> = {};
      for (const [w, { rec }] of m) {
        const { best, worst, ...short } = rec;
        out[w] = short;
      }
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=600");
      return res.status(200).json({ records: out });
    }
    const w = String(req.query.w ?? "").trim();
    if (!B58.test(w)) return res.status(400).json({ error: "That doesn't look like a wallet address." });
    const [r, label] = await Promise.all([records([w]).then((m) => m.get(w) ?? null), labelOf(w)]);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({ wallet: w, label, record: r?.rec ?? null, coins: (r?.coins ?? []).slice(0, 50) });
  } catch (e) {
    const msg = (e as Error).message;
    if (/does not exist/.test(msg)) return res.status(200).json({ record: null, coins: [], records: {} });
    return res.status(502).json({ error: msg });
  }
}
