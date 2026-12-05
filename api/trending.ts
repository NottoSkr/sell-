// GET /api/trending?duration=1h|6h|24h — top 10 trending Solana tokens (CoinGecko onchain trending pools).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

// SOL and stablecoins aren't "trending tokens", skip them
const SKIP = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

const DURATIONS = new Set(["1h", "6h", "24h"]);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const d = String(req.query.duration ?? "24h");
  const duration = DURATIONS.has(d) ? d : "24h";
  try {
    const j: any = await cg(`/trending_pools?include=base_token&duration=${duration}`);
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
    // shorter windows change faster, so cache them for less time
    const ttl = duration === "1h" ? 60 : duration === "6h" ? 180 : 300;
    res.setHeader("Cache-Control", `s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`);
    return res.status(200).json({ duration, tokens: out });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
