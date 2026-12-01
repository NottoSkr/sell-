// GET /api/bags?wallet=<solana address>
// Lists the wallet's tokens (Helius) and prices + pool depth for each (CoinGecko onchain).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num, poolAddr, maxSellAtImpact, impactForSell } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// Stables and SOL aren't "bags" — skip them.
const SKIP = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

type Held = { mint: string; amount: number; symbol?: string };

async function holdings(wallet: string): Promise<Held[]> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "bags",
      method: "getAssetsByOwner",
      params: { ownerAddress: wallet, page: 1, limit: 1000, displayOptions: { showFungible: true } },
    }),
  });
  if (!r.ok) throw new Error(`Helius ${r.status}`);
  const j: any = await r.json();
  const items: any[] = j?.result?.items ?? [];
  const out: Held[] = [];
  for (const a of items) {
    const t = a?.token_info;
    if (!t || !t.balance || !t.decimals) continue; // NFTs / empty accounts
    if (SKIP.has(a.id)) continue;
    out.push({ mint: a.id, amount: Number(t.balance) / 10 ** t.decimals, symbol: t.symbol });
  }
  return out;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const wallet = String(req.query.wallet ?? "").trim();
  if (!B58.test(wallet)) return res.status(400).json({ error: "That doesn't look like a Solana wallet address." });
  try {
    const held = await holdings(wallet);
    const byMint = new Map(held.map((h) => [h.mint, h]));
    const mints = held.map((h) => h.mint);

    // CoinGecko multi-token lookup takes up to 30 addresses per call.
    const tokens: any[] = [];
    const pools = new Map<string, any>();
    for (let i = 0; i < mints.length && i < 90; i += 30) {
      const chunk = mints.slice(i, i + 30);
      const j: any = await cg(`/tokens/multi/${chunk.join(",")}?include=top_pools`);
      tokens.push(...(j.data ?? []));
      for (const p of j.included ?? []) if (p.type === "pool") pools.set(p.id, p.attributes);
    }

    const bags = tokens
      .map((t) => {
        const a = t.attributes ?? {};
        const h = byMint.get(a.address);
        const price = num(a.price_usd);
        const value = h && price != null ? h.amount * price : null;
        const topId: string | undefined = t.relationships?.top_pools?.data?.[0]?.id;
        const top = topId ? pools.get(topId) : undefined;
        const reserve = num(top?.reserve_in_usd) ?? num(a.total_reserve_in_usd) ?? 0;
        return {
          mint: a.address as string,
          name: a.name as string,
          symbol: (a.symbol ?? h?.symbol ?? "?") as string,
          image: (a.image_url && a.image_url !== "missing.png" ? a.image_url : null) as string | null,
          amount: h?.amount ?? 0,
          price,
          value,
          liquidityUsd: num(a.total_reserve_in_usd),
          volume24h: num(a.volume_usd?.h24),
          topPool: topId ? { address: poolAddr(topId), name: top?.name ?? null, reserveUsd: reserve } : null,
          exit: {
            maxAt5pct: reserve ? maxSellAtImpact(reserve, 0.05) : 0,
            impactFullBag: value != null && reserve ? impactForSell(reserve, value) : null,
          },
        };
      })
      .filter((b) => b.value == null || b.value >= 0.5) // hide dust
      .sort((x, y) => (y.value ?? 0) - (x.value ?? 0));

    const unpriced = held.length - tokens.length;
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json({ wallet, bags, unpriced });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
