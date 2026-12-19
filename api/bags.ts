// GET /api/bags?wallet=<solana address>
// Token balances are a live RPC read (confirmed) on every request. Prices and
// pool depth come from CoinGecko and may be reused for a few seconds.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num, poolAddr, maxSellAtImpact, impactForSell } from "./_lib/cg.js";
import { WSOL, CASH, cashRows, splitHoldings, type ParsedTokenAccount } from "./_lib/holdings.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const COMMITMENT = "confirmed";
// Prices move slowly next to a swap. Balances are never stored here.
const PRICE_TTL_MS = 30_000;
// pools holding less than this can't take a real sell
const NO_MARKET_USD = 100;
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

export async function holdings(wallet: string) {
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

// Jupiter Lend deposits (jlUSDC, jlUSDGO, ...): CoinGecko has no price for these receipt tokens, so value them
// from Jupiter's own exchange rate (1 jlToken = convertToAssets underlying) and use what the vault can pay out
// right now as the "exit". Keyless lite API, cached 5 minutes.
type Lend = { address: string; decimals: number; rate: number; asset: { symbol: string; decimals: number; price: number; logo: string | null }; withdrawable: number; apy: number | null };
let lendCache: { at: number; map: Map<string, Lend> } | null = null;
async function lendTokens(): Promise<Map<string, Lend>> {
  if (lendCache && Date.now() - lendCache.at < 300_000) return lendCache.map;
  const map = new Map<string, Lend>();
  try {
    const r = await fetch("https://lite-api.jup.ag/lend/v1/earn/tokens", { signal: AbortSignal.timeout(6000) });
    const j: any[] = r.ok ? await r.json() : [];
    for (const t of j ?? []) {
      const dec = Number(t.decimals), adec = Number(t.asset?.decimals), price = num(t.asset?.price), conv = num(t.convertToAssets);
      if (!t.address || !Number.isFinite(dec) || !Number.isFinite(adec) || price == null || conv == null) continue;
      const wd = num(t.liquiditySupplyData?.withdrawable);
      const rate = num(t.totalRate);
      map.set(t.address, {
        address: t.address, decimals: dec, rate: conv / 10 ** dec,
        asset: { symbol: t.asset?.symbol ?? "?", decimals: adec, price, logo: t.asset?.logoUrl ?? null },
        withdrawable: wd != null ? (wd / 10 ** adec) * price : 0,
        apy: rate != null ? rate / 100 : null, // basis points → %
      });
    }
  } catch { /* Jupiter down: deposits just stay unpriced */ }
  lendCache = { at: Date.now(), map };
  return map;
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

    const [{ data: tokens, pools }, lend] = await Promise.all([pricesFor(mints), lendTokens()]);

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
        const topId: string | undefined = t.relationships?.top_pools?.data?.[0]?.id;
        const top = topId ? pools.get(topId) : undefined;
        const reserve = num(top?.reserve_in_usd) ?? num(a.total_reserve_in_usd) ?? 0;
        // a coin with (almost) no money in its pool can't be sold, so a "price" times the bag is a fake number:
        // it counts as $0 and is marked as having no market
        const noMarket = reserve < NO_MARKET_USD;
        const value = h && price != null ? (noMarket ? 0 : h.amount * price) : null;
        return {
          mint: a.address as string,
          name: a.name as string,
          symbol: (a.symbol ?? "?") as string,
          image: (a.image_url && a.image_url !== "missing.png" ? a.image_url : null) as string | null,
          amount: h?.amount ?? 0,
          price,
          value,
          liquidityUsd: num(a.total_reserve_in_usd),
          noMarket,
          volume24h: num(a.volume_usd?.h24),
          topPool: topId ? { address: poolAddr(topId), name: top?.name ?? null, reserveUsd: reserve } : null,
          exit: {
            maxAt5pct: reserve ? maxSellAtImpact(reserve, 0.05) : 0,
            impactFullBag: value != null && reserve ? impactForSell(reserve, value) : null,
          },
        };
      })
    // Jupiter Lend deposits: replace CoinGecko's empty row (or add one if CoinGecko skipped the token)
    const lendRows = held.filter((h) => lend.has(h.mint)).map((h) => {
      const L = lend.get(h.mint)!;
      const old = all.find((b) => b.mint === h.mint);
      const price = L.rate * L.asset.price;
      const value = h.amount * price;
      return {
        mint: h.mint, name: `Jupiter Lend deposit · ${L.asset.symbol}`, symbol: old?.symbol && old.symbol !== "?" ? old.symbol : `jl${L.asset.symbol}`,
        image: old?.image ?? L.asset.logo, amount: h.amount, price, value,
        liquidityUsd: L.withdrawable, volume24h: null,
        topPool: { address: "", name: "Jupiter Lend vault", reserveUsd: L.withdrawable },
        exit: { maxAt5pct: L.withdrawable, impactFullBag: value <= L.withdrawable ? 0 : 1 },
        lend: { asset: L.asset.symbol, withdrawableUsd: L.withdrawable, apy: L.apy },
      };
    });
    const merged = [...all.filter((b) => !lend.has(b.mint)), ...lendRows]
      .sort((x, y) => (y.value ?? 0) - (x.value ?? 0));
    // dust (under $0.50) is hidden from the list, but we say how much of it there is
    // coins with no market are left out and counted separately, so they never inflate the total
    const dead = merged.filter((b: any) => b.noMarket);
    const live = merged.filter((b: any) => !b.noMarket);
    const dust = live.filter((b) => b.value != null && b.value < 0.5);
    const bags = live.filter((b) => b.value == null || b.value >= 0.5);
    const small = { count: dust.length, usd: dust.reduce((s, b) => s + (b.value ?? 0), 0) };

    const unpriced = held.length - tokens.filter((t) => !CASH[t.attributes?.address]).length - lendRows.filter((r) => !all.some((b) => b.mint === r.mint)).length;
    // The whole body includes balances, so nothing in front of this route may keep a copy.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("CDN-Cache-Control", "no-store");
    return res.status(200).json({ wallet, bags, small, noMarket: dead.length, unpriced, asOf, cash: { usd: cashUsd, rows } });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("CDN-Cache-Control", "no-store");
    return res.status(502).json({ error: (e as Error).message });
  }
}
