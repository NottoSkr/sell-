// GET /api/risk?mint=<token>
// Plain-language scam / risk warning for a Solana coin: market cap vs pool cash, identical holders,
// bags that were transferred in, drained side pools, bot-like buys, freeze authority, honeypot.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { loadRisk } from "./_lib/riskLoad.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address." });
  try {
    const risk = await loadRisk(mint);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=180");
    return res.status(200).json(risk);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
