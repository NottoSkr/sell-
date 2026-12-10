// Loads every pool for one coin. CoinGecko first (same onchain feed as the risk check);
// the public GeckoTerminal host if the pro key is missing or rate-limits; DexScreener if both come back empty.
// LP lock is a second call: the pool *list* doesn't include it, the multi-pool lookup does.
import { cg, num, poolAddr } from "./cg.js";
import {
  applyLocks, buildBreakdown, dexNameMap, isCurveDex, isCurveMarket, mergePools,
  pageIsTail, parseCgPool, parseDexScreenerPair, MAX_POOL_PAGES,
  type ParsedPool, type PoolReport,
} from "./poolBreakdown.js";

function isNotFound(err: unknown): boolean {
  return /(?:CoinGecko|GeckoTerminal) 404/.test((err as Error).message ?? "");
}

function fallbackStatus(err: unknown): boolean {
  if (!process.env.COINGECKO_API_KEY) return true;
  const m = /CoinGecko (\d+)/.exec((err as Error).message ?? "");
  if (!m) return true;
  const s = Number(m[1]);
  return s === 401 || s === 403 || s === 429 || s >= 500;
}

async function onchain(path: string): Promise<any> {
  if (process.env.COINGECKO_API_KEY) {
    try {
      return await cg(path);
    } catch (e) {
      if (!fallbackStatus(e)) throw e;
    }
  }
  const r = await fetch("https://api.geckoterminal.com/api/v2/networks/solana" + path, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) throw new Error(`GeckoTerminal ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return r.json();
}

function poolSum(data: any[]): number {
  return data.reduce((s, p) => s + (num(p?.attributes?.reserve_in_usd) ?? 0), 0);
}

async function fetchLocks(addresses: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const top = addresses.slice(0, 50);
  if (!top.length) return out;
  for (let i = 0; i < top.length; i += 20) {
    const chunk = top.slice(i, i + 20);
    try {
      const j: any = await onchain(`/pools/multi/${chunk.join(",")}`);
      for (const p of j?.data ?? []) {
        const addr = poolAddr(String(p?.id ?? p?.attributes?.address ?? ""));
        if (!addr) continue;
        const raw = p?.attributes?.locked_liquidity_percentage;
        out.set(addr, raw == null || raw === "" ? null : num(raw));
      }
    } catch { /* lock is optional; a failed chunk leaves those pools blank */ }
  }
  return out;
}

async function loadFromCoinGecko(mint: string): Promise<PoolReport> {
  const tokenJ: any = await onchain(`/tokens/${mint}?include=top_pools`);
  const symbol = String(tokenJ?.data?.attributes?.symbol ?? "");
  const mainAddress = poolAddr(String(tokenJ?.data?.relationships?.top_pools?.data?.[0]?.id ?? ""));
  const names = dexNameMap(tokenJ?.included);

  const first: any = await onchain(`/tokens/${mint}/pools?page=1&include=dex,base_token,quote_token`).catch((e) => {
    if (isNotFound(e)) return { data: [] };
    throw e;
  });
  const pages: any[] = [first];
  const firstData: any[] = first?.data ?? [];
  if (firstData.length >= 20 && !pageIsTail(firstData.length, poolSum(firstData))) {
    const rest = await Promise.all(
      [2, 3, 4, 5].map((page) =>
        onchain(`/tokens/${mint}/pools?page=${page}&include=dex,base_token,quote_token`).catch(() => null),
      ),
    );
    for (const j of rest) {
      const data: any[] = j?.data ?? [];
      if (!data.length) break;
      pages.push(j);
      if (pageIsTail(data.length, poolSum(data))) break;
    }
  }

  for (const j of pages) {
    for (const [id, name] of dexNameMap(j?.included)) names.set(id, name);
  }
  const lists: ParsedPool[][] = [(tokenJ?.included ?? []).map((p: any) => parseCgPool(p, names, mint)).filter(Boolean) as ParsedPool[]];
  for (const j of pages) lists.push((j?.data ?? []).map((p: any) => parseCgPool(p, names, mint)).filter(Boolean) as ParsedPool[]);
  let merged = mergePools(lists);
  const last = pages[pages.length - 1]?.data ?? [];
  const truncated = pages.length >= MAX_POOL_PAGES && !pageIsTail(last.length, poolSum(last));

  let progress: number | null = null;
  let graduated = false;
  if (isCurveMarket(merged, null, false, mint, symbol)) {
    const info: any = await onchain(`/tokens/${mint}/info`).catch(() => null);
    const lp = info?.data?.attributes?.launchpad_details;
    progress = num(lp?.graduation_percentage);
    graduated = lp?.completed === true;
  }
  // Lock figures are for DEX pools. A coin still on the bonding curve doesn't need the extra call.
  if (!isCurveMarket(merged, progress, graduated, mint, symbol)) {
    const amms = merged.filter((p) => !isCurveDex(p.dexId));
    const locks = await fetchLocks([...amms].sort((a, b) => b.reserveUsd - a.reserveUsd).map((p) => p.address));
    merged = applyLocks(merged, locks);
  }

  return buildBreakdown(merged, { symbol, mint, mainAddress: mainAddress || null, truncated, source: "coingecko", progress, graduated });
}

async function loadFromDexScreener(mint: string): Promise<PoolReport> {
  const r = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) throw new Error(`DexScreener ${r.status}`);
  const j: any = await r.json();
  const pools = ((j?.pairs ?? []) as any[]).map((p) => parseDexScreenerPair(mint, p)).filter(Boolean) as ParsedPool[];
  const symbol = pools.find((p) => p.baseMint === mint)?.pair.split("/")[0]?.trim()
    ?? String(j?.pairs?.[0]?.baseToken?.symbol ?? "");
  return buildBreakdown(pools, { symbol, mint, source: "dexscreener" });
}

export async function loadPools(mint: string): Promise<PoolReport> {
  let report: PoolReport | null = null;
  let err: Error | null = null;
  try {
    report = await loadFromCoinGecko(mint);
  } catch (e) {
    err = e as Error;
  }
  if (report && report.kind !== "none") return report;
  try {
    const ds = await loadFromDexScreener(mint);
    if (ds.kind !== "none") return ds;
  } catch { /* CoinGecko's answer stands, or we surface the error below */ }
  if (report) return report;
  if (err && isNotFound(err)) return buildBreakdown([]);
  if (err) throw err;
  return buildBreakdown([]);
}
