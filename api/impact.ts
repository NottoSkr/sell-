// GET /api/impact?mint=<token> — what selling $1K / $10K / $100K of this coin right now would get you, from
// Jupiter's real route quotes (they split across every pool, like a real swap would). Keyless lite API, cached 60s.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SIZES = [1_000, 10_000, 100_000];

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  if (!B58.test(mint) || mint === USDC) return res.status(400).json({ error: "Bad token" });
  try {
    const j: any = await cg(`/tokens/${mint}`);
    const a = j?.data?.attributes ?? {};
    const price = num(a.price_usd), dec = Number(a.decimals);
    if (!price || !Number.isFinite(dec)) return res.status(200).json({ sells: [] });
    const sells = await Promise.all(SIZES.map(async (usd) => {
      const raw = BigInt(Math.floor((usd / price) * 10 ** Math.min(dec, 9))) * 10n ** BigInt(Math.max(0, dec - 9));
      try {
        const r = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${mint}&outputMint=${USDC}&amount=${raw}&slippageBps=5000`, { signal: AbortSignal.timeout(6000) });
        if (!r.ok) return { usd, get: null, impact: null };
        const q: any = await r.json();
        const out = num(q.outAmount);
        return { usd, get: out != null ? out / 1e6 : null, impact: num(q.priceImpactPct) };
      } catch { return { usd, get: null, impact: null }; }
    }));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json({ price, sells });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
