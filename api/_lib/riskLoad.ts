// Gather the inputs for assessRisk from CoinGecko (pools, cap, authorities) and Helius (top holders).
// Holder or side-pool failures degrade to a thinner check — a huge cap on a young pool still warns.
import { cg, num } from "./cg.js";
import { isBasePool, toRiskPool } from "./poolBreakdown.js";
import { assessRisk, type RiskHolder, type RiskPool, type RiskReport } from "./riskScore.js";

async function rpc(method: string, params: unknown[]): Promise<any | null> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) return null;
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

async function topHolders(mint: string, poolAddrs: Set<string>): Promise<RiskHolder[]> {
  const [largest, supply, flowsJ] = await Promise.all([
    rpc("getTokenLargestAccounts", [mint, { commitment: "confirmed" }]),
    rpc("getTokenSupply", [mint, { commitment: "confirmed" }]),
    cg<any>(`/tokens/${mint}/top_traders?traders=50&sort=token_balance_desc`).catch(() => null),
  ]);
  const total = Number(supply?.value?.uiAmountString ?? supply?.value?.uiAmount);
  const accts: { address: string; amount: number }[] = (largest?.value ?? [])
    .map((a: any) => ({ address: a.address, amount: Number(a.uiAmountString ?? a.uiAmount) }))
    .filter((a: { amount: number }) => a.amount > 0);
  if (!accts.length || !(total > 0)) return [];

  const info = await rpc("getMultipleAccounts", [accts.map((a) => a.address), { encoding: "jsonParsed", commitment: "confirmed" }]);
  const byOwner = new Map<string, number>();
  accts.forEach((a, i) => {
    const owner = info?.value?.[i]?.data?.parsed?.info?.owner ?? a.address;
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + a.amount);
  });

  const flows = new Map<string, { boughtTok: number | null; boughtUsd: number | null; soldUsd: number | null }>();
  for (const t of flowsJ?.data?.attributes?.traders ?? []) {
    flows.set(t.address, {
      boughtTok: num(t.total_buy_token_amount),
      boughtUsd: num(t.total_buy_usd),
      soldUsd: num(t.total_sell_usd),
    });
  }

  return [...byOwner.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([address, amount]) => {
      const f = flows.get(address);
      return {
        address,
        amount,
        pct: (amount / total) * 100,
        label: poolAddrs.has(address) ? "LP" : null,
        boughtTok: f?.boughtTok ?? null,
        boughtUsd: f?.boughtUsd ?? null,
        soldUsd: f?.soldUsd ?? null,
      };
    });
}

export async function loadRisk(mint: string): Promise<RiskReport> {
  const [tokenJ, infoJ, poolsJ] = await Promise.all([
    cg<any>(`/tokens/${mint}?include=top_pools`),
    cg<any>(`/tokens/${mint}/info`).catch(() => null),
    cg<any>(`/tokens/${mint}/pools?page=1`).catch(() => null),
  ]);
  const a = tokenJ?.data?.attributes ?? {};
  const symbol = String(a.symbol ?? "");
  const price = num(a.price_usd);
  const supply = num(a.normalized_total_supply);
  const valuation = num(a.market_cap_usd) ?? num(a.fdv_usd) ?? (price != null && supply ? price * supply : null);

  const merged = new Map<string, RiskPool & { name?: string }>();
  const raw = [...(tokenJ?.included ?? []), ...(poolsJ?.data ?? [])];
  for (const p of raw) {
    if (p?.type && p.type !== "pool") continue;
    const row = toRiskPool(p);
    if (!row) continue;
    const prev = merged.get(row.address);
    const name = p?.attributes?.name as string | undefined;
    if (!prev || row.reserveUsd > prev.reserveUsd || (row.reserveUsd === prev.reserveUsd && row.volume24h > prev.volume24h)) {
      merged.set(row.address, { ...row, name });
    }
  }
  let pools = [...merged.values()];
  const base = pools.filter((p) => isBasePool(p.name, symbol));
  if (base.length) pools = base;

  const deepest = pools.reduce<RiskPool | null>((best, p) => (!best || p.reserveUsd > best.reserveUsd ? p : best), null);
  const totalReserve = num(a.total_reserve_in_usd);
  let liquidity = deepest?.reserveUsd ?? 0;
  if (totalReserve && totalReserve > liquidity && (deepest == null || totalReserve < deepest.reserveUsd * 50)) liquidity = totalReserve;

  const born = pools.map((p) => p.createdAt).filter((t): t is number => t != null);
  const ageMs = born.length ? Date.now() - Math.min(...born) : null;

  const info = infoJ?.data?.attributes ?? {};
  const websites = Array.isArray(info.websites) ? info.websites.filter((u: unknown) => typeof u === "string" && u.trim()) : [];
  const hasSocials = websites.length > 0 || !!info.twitter_handle || !!info.telegram_handle || !!info.discord_url;

  const poolAddrs = new Set(pools.map((p) => p.address));
  const holders = await topHolders(mint, poolAddrs).catch(() => [] as RiskHolder[]);

  return assessRisk({
    mint,
    symbol,
    valuationUsd: valuation,
    priceUsd: price,
    liquidityUsd: liquidity > 0 ? liquidity : null,
    ageMs,
    pools,
    holders,
    mintAuthority: typeof info.mint_authority === "string" ? info.mint_authority : null,
    freezeAuthority: typeof info.freeze_authority === "string" ? info.freeze_authority : null,
    honeypot: info.is_honeypot === true || info.is_honeypot === "yes",
    hasSocials,
    holdersCount: num(info.holders?.count),
  });
}
