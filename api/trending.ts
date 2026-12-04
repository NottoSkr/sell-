// GET /api/trending — top 10 trending Solana tokens over the last 24h (CoinGecko onchain trending pools).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

// SOL and stablecoins aren't "trending tokens", skip them
const SKIP = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  try {
    const j: any = await cg(`/trending_pools?include=base_token&duration=24h`);
    const tokens = new Map<string, any>();
    for (const t of j.included ?? []) if (t.type === "token") tokens.set(t.id, t.attributes ?? {});
    const seen = new Set<string>();
    const out: { mint: string; symbol: string; image: string | null; price: number | null; change24: number | null }[] = [];
    for (const p of j.data ?? []) {
      const tok = tokens.get(p.relationships?.base_token?.data?.id);
      const mint: string | undefined = tok?.address;
      if (!mint || SKIP.has(mint) || seen.has(mint)) continue;
      seen.add(mint);
      const a = p.attributes ?? {};
      out.push({
        mint,
        symbol: tok.symbol ?? "?",
        image: tok.image_url && tok.image_url !== "missing.png" ? tok.image_url : null,
        price: num(a.base_token_price_usd),
        change24: num(a.price_change_percentage?.h24),
      });
      if (out.length === 10) break;
    }
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ tokens: out });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
