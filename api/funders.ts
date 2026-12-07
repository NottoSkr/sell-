// GET /api/funders?w=a,b,c (up to 40) → { funders: { wallet: { funder, name, kind, at } } }
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { fundersFor } from "./_lib/funders.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const ws = String(req.query.w ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 40);
  if (!ws.length) return res.status(400).json({ error: "No wallets" });
  try {
    const funders = await fundersFor(ws);
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json({ funders });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
