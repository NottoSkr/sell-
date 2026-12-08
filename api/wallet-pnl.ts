// GET /api/wallet-pnl?w=<wallet> → { realized, unrealized, tokens } across all Solana coins (CoinGecko wallet PnL).
// Nulls when CoinGecko has nothing for the wallet.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cgOnchain, num } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const w = String(req.query.w ?? "");
  if (!B58.test(w)) return res.status(400).json({ error: "Bad wallet address" });
  try {
    const j: any = await cgOnchain(`/wallets/${w}/pnl?networks=solana&per_page=1`);
    const a = j?.data?.attributes ?? {};
    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
    return res.status(200).json({ realized: num(a.total_realized_pnl_usd), unrealized: num(a.total_unrealized_pnl_usd), tokens: num(a.total_tokens) });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
