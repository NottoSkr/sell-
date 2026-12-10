// GET /api/bags?wallet=<solana address>
// Token balances are a live RPC read (confirmed) on every request. Prices and
// pool depth come from CoinGecko and may be reused for a few seconds.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num, poolAddr, maxSellAtImpact, impactForSell } from "./_lib/cg.js";
import { assessRisk, type RiskReport } from "./_lib/riskScore.js";
import { WSOL, CASH, cashRows, splitHoldings, type ParsedTokenAccount } from "./_lib/holdings.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const COMMITMENT = "confirmed";
// Prices move slowly next to a swap. Balances are never stored here.
const PRICE_TTL_MS = 30_000;
const priceCache = new Map<string, { at: number; data: any[]; pools: Map<string, any> }>();

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`Helius ${r.status}`);
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result as T;
}

async function holdings(wallet: string) {
  const opts = { encoding: "jsonParsed", commitment: COMMITMENT };
  const [bal, spl, t22] = await Promise.all([
    rpc<{ value?: number }>("getBalance", [wallet, { commitment: COMMITMENT }]),
    rpc<{ value?: ParsedTokenAccount[] }>("getTokenAccountsByOwner", [wallet, { programId: TOKEN_PROGRAM }, opts]),
    rpc<{ value?: ParsedTokenAccount[] }>("getTokenAccountsByOwner", [wallet, { programId: TOKEN_2022 }, opts]),
  ]);
  return splitHoldings(bal?.value ?? 0, [...(spl?.value ?? []), ...(t22?.value ?? [])]);
}

async function pricesFor(mints: string[]): Promise<{ data: any[]; pools: Map<string, any> }> {
  const data: any[] = [];
  const pools = new Map<string, any>();
  for (let i = 0; i < mints.length && i < 93; i += 30) {
    const part = await cachedPrices(mints.slice(i, i + 30));
    data.push(...part.data);
    for (const [id, attrs] of part.pools) pools.set(id, attrs);
  }
  return { data, pools };
}

async function cachedPrices(chunk: string[]) {
  const key = chunk.join(",");
  const hit = priceCache.get(key);
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit;
  const j: any = await cg(`/tokens/multi/${chunk.join(",")}?include=top_pools`);
  const pools = new Map<string, any>();
  for (const p of j.included ?? []) if (p.type === "pool") pools.set(p.id, p.attributes);
  const row = { at: Date.now(), data: j.data ?? [], pools };
  priceCache.set(key, row);
  if (priceCache.size > 100) priceCache.delete(priceCache.keys().next().value!);
  return row;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const wallet = String(req.query.wallet ?? "").trim();
  if (!B58.test(wallet)) return res.status(400).json({ error: "That doesn't look like a Solana wallet address." });
  try {
    const { tokens: held, cash, nativeSol } = await holdings(wallet);
    const asOf = Date.now();
    const byMint = new Map(held.map((h) => [h.mint, h]));
    // price the cash too (SOL via the wSOL mint), but keep it out of the bag list
    const cashMints = [...new Set([WSOL, ...cash.map((c) => c.mint)])];
    const mints = [...cashMints, ...held.map((h) => h.mint).sort()];

    const { data: tokens, pools } = await pricesFor(mints);

    const priceOf = (m: string) => num(tokens.find((t) => t.attributes?.address === m)?.attributes?.price_usd);
    const solPrice = priceOf(WSOL);
    const rows = cashRows(nativeSol, cash, priceOf, solPrice);
    const cashUsd = rows.reduce((s, c) => s + (c.usd ?? 0), 0);

    const all = tokens
      .filter((t) => !CASH[t.attributes?.address])
      .map((t) => {
        const a = t.attributes ?? {};
        const h = byMint.get(a.address);
        const price = num(a.price_usd);
        const value = h && price != null ? h.amount * price : null;
        const topId: string | undefined = t.relationships?.top_pools?.data?.[0]?.id;
        const top = topId ? pools.get(topId) : undefined;
        const reserve = num(top?.reserve_in_usd) ?? num(a.total_reserve_in_usd) ?? 0;
        const created = Date.parse(top?.pool_created_at ?? "");
        const tx = top?.transactions?.h24 ?? {};
        const poolReserve = num(top?.reserve_in_usd);
        const totalReserve = num(a.total_reserve_in_usd);
        let liquidity = poolReserve ?? 0;
        if (totalReserve && totalReserve > liquidity && (poolReserve == null || totalReserve < poolReserve * 50)) liquidity = totalReserve;
        const valuation = num(a.market_cap_usd) ?? num(a.fdv_usd) ?? (price != null && num(a.normalized_total_supply) ? price * (num(a.normalized_total_supply) as number) : null);
        const risk: RiskReport = assessRisk({
          mint: a.address,
          symbol: a.symbol,
          valuationUsd: valuation,
          priceUsd: price,
          liquidityUsd: liquidity > 0 ? liquidity : null,
          // Only the top pool's age is in this payload. Unknown age stays quiet (an old coin must not look brand new).
          ageMs: created > 0 ? Date.now() - created : null,
          pools: topId ? [{
            address: poolAddr(topId),
            reserveUsd: poolReserve ?? 0,
            volume24h: num(top?.volume_usd?.h24) ?? num(a.volume_usd?.h24) ?? 0,
            buys24h: Number(tx.buys) || 0,
            sells24h: Number(tx.sells) || 0,
            createdAt: created > 0 ? created : null,
          }] : [],
          holders: [],
          mintAuthority: null,
          freezeAuthority: null,
          honeypot: false,
          hasSocials: true,
          holdersCount: null,
        });
        return {
          mint: a.address as string,
          name: a.name as string,
          symbol: (a.symbol ?? "?") as string,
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
          risk,
        };
      })
      .sort((x, y) => (y.value ?? 0) - (x.value ?? 0));
    // dust (under $0.50) is hidden from the list, but we say how much of it there is
    const dust = all.filter((b) => b.value != null && b.value < 0.5);
    const bags = all.filter((b) => b.value == null || b.value >= 0.5);
    const small = { count: dust.length, usd: dust.reduce((s, b) => s + (b.value ?? 0), 0) };

    const unpriced = held.length - tokens.filter((t) => !CASH[t.attributes?.address]).length;
    // The whole body includes balances, so nothing in front of this route may keep a copy.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("CDN-Cache-Control", "no-store");
    return res.status(200).json({ wallet, bags, small, unpriced, asOf, cash: { usd: cashUsd, rows } });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("CDN-Cache-Control", "no-store");
    return res.status(502).json({ error: (e as Error).message });
  }
}
