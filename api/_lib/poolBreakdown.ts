// Pure pool math for the coin-page liquidity breakdown. No network.
// The loader lives in pools.ts. The risk check reads pools through toRiskPool / isBasePool.
// DRAIN_RESERVE and DRAIN_VOL match api/_lib/riskScore.ts. scripts/test-pools.ts locks that.

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
// Pool ids come back as "solana_<address>".
function poolAddr(id: string) { return id.replace(/^solana_/, ""); }

export const DRAIN_RESERVE = 500;
export const DRAIN_VOL = 100_000;

export type ParsedPool = {
  address: string;
  pair: string;
  dexId: string;
  dex: string;
  reserveUsd: number;
  volume24h: number;
  buys24h: number;
  sells24h: number;
  createdAt: number | null;
  /** This coin's price in the pool. Null when the source doesn't say. */
  priceUsd: number | null;
  /** Null when CoinGecko doesn't publish a figure. 0 means they published "not locked". */
  lockedPct: number | null;
  baseMint: string | null;
  quoteMint: string | null;
  /** False when the source didn't say. A real zero (empty pool) stays true. */
  liquidityKnown: boolean;
};

export type PoolGap = "main" | "ok" | "off" | "far";

export type PoolRow = {
  address: string;
  dex: string;
  pair: string;
  liquidityUsd: number;
  volume24h: number;
  createdAt: number | null;
  priceUsd: number | null;
  /** Fraction vs the main pool. +0.03 means 3% higher. Null on the main pool and when price is missing. */
  gapPct: number | null;
  gap: PoolGap;
  lockedPct: number | null;
  /** Traded hard in the last day and now has almost nothing left. Same bar as the risk check. */
  drained: boolean;
  main: boolean;
};

export type CurveInfo = {
  dex: string;
  pair: string;
  liquidityUsd: number;
  volume24h: number;
  createdAt: number | null;
  priceUsd: number | null;
  liquidityKnown: boolean;
};

export type PoolReport = {
  symbol: string;
  kind: "pools" | "curve" | "none";
  source: "coingecko" | "dexscreener";
  totalUsd: number;
  truncated: boolean;
  locksKnown: boolean;
  /** Bonding-curve fill, 0–100, when CoinGecko publishes it. */
  progress: number | null;
  graduated: boolean;
  /** Pump.fun curves of other coins that use this coin as the pair. Not exit liquidity, and not in the total. */
  otherCurves: number;
  rows: PoolRow[];
  curve: CurveInfo | null;
};

// A pool this size off the main pool is worth a flag, once it has enough size to trade.
export const GAP_OFF = 0.02;
export const GAP_FAR = 0.08;
export const GAP_MIN_LIQ = 1_000;
export const GAP_MIN_VOL = 20_000;
// Below this, an AMM next to a live bonding curve is dust, not a market.
const AMM_FLOOR = 50;
// Stop paging once a page is this small. The tail after that is dust.
export const PAGE_STOP_SUM = 8_000;
export const MAX_POOL_PAGES = 5;

const CURVE_DEX = new Set(["pump-fun", "pumpfun"]);

const DEX_NAMES: Record<string, string> = {
  meteora: "Meteora",
  "meteora-damm-v2": "Meteora",
  "meteora-dlmm": "Meteora",
  orca: "Orca",
  raydium: "Raydium",
  "raydium-clmm": "Raydium (CLMM)",
  "raydium-cp": "Raydium",
  "raydium-cpmm": "Raydium",
  pumpswap: "PumpSwap",
  "pump-fun": "Pump.fun",
  pumpfun: "Pump.fun",
  zerofi: "ZeroFi",
  phoenix: "Phoenix",
  lifinity: "Lifinity",
  fluxbeam: "Fluxbeam",
  openbook: "OpenBook",
  "fusion-amm": "Fusion",
};

export function prettyDex(id: string): string {
  if (!id) return "DEX";
  if (DEX_NAMES[id]) return DEX_NAMES[id];
  return id.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function isCurveDex(id: string): boolean {
  return CURVE_DEX.has(id);
}

// A pump.fun curve for THIS coin. A curve that only uses our coin as the quote
// (someone else's coin launching against BONK, for example) is a normal pool.
export function isOwnCurve(p: ParsedPool, mint = "", symbol = ""): boolean {
  if (!isCurveDex(p.dexId)) return false;
  if (mint && p.baseMint) return p.baseMint === mint;
  if (mint && p.quoteMint === mint) return false;
  const base = p.pair.split("/")[0]?.trim().replace(/^\$/, "") ?? "";
  const sym = symbol.trim().replace(/^\$/, "");
  if (base && sym) return base.toLowerCase() === sym.toLowerCase();
  return !p.quoteMint;
}

// "AU79 / SOL" → AU79 is the base. Quote-side pools (LTC / BTC) aren't this coin's market.
// Missing name stays included: dropping it would hide a pool the risk check should see.
export function isBasePool(name: string | undefined, symbol: string): boolean {
  if (!name || !symbol) return true;
  const base = name.split("/")[0]?.trim().replace(/^\$/, "") ?? "";
  const sym = symbol.trim().replace(/^\$/, "");
  if (!base || !sym) return true;
  return base.toLowerCase() === sym.toLowerCase();
}

export function dexNameMap(included: any[] | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const x of included ?? []) {
    if (x?.type === "dex" && x.id && x.attributes?.name) m.set(String(x.id), String(x.attributes.name));
  }
  return m;
}

/** Risk-check shape. Same numbers riskLoad used to read itself. */
export function toRiskPool(p: any): { address: string; reserveUsd: number; volume24h: number; buys24h: number; sells24h: number; createdAt: number | null } | null {
  const row = parseCgPool(p, new Map(), "");
  if (!row) return null;
  return {
    address: row.address,
    reserveUsd: row.reserveUsd,
    volume24h: row.volume24h,
    buys24h: row.buys24h,
    sells24h: row.sells24h,
    createdAt: row.createdAt,
  };
}

export function parseCgPool(p: any, dexNames: Map<string, string>, mint: string): ParsedPool | null {
  if (p?.type && p.type !== "pool") return null;
  const a = p?.attributes ?? {};
  const address = poolAddr(String(p?.id ?? a.address ?? ""));
  if (!address) return null;
  const tx = a.transactions?.h24 ?? {};
  const created = Date.parse(a.pool_created_at ?? "");
  const dexId = String(p?.relationships?.dex?.data?.id ?? "");
  const baseId = p?.relationships?.base_token?.data?.id as string | undefined;
  const quoteId = p?.relationships?.quote_token?.data?.id as string | undefined;
  const baseMint = baseId ? poolAddr(baseId) : null;
  const quoteMint = quoteId ? poolAddr(quoteId) : null;
  // Price the side we can prove is this coin. token_price_usd is the fallback when the
  // pool list didn't say which side is which — on some quote-side pools it is the other coin.
  let price: number | null = null;
  if (mint && baseMint === mint) price = num(a.base_token_price_usd);
  else if (mint && quoteMint === mint) price = num(a.quote_token_price_usd);
  if (price == null) price = num(a.token_price_usd);
  const lock = num(a.locked_liquidity_percentage);
  const pair = String(a.name ?? "").trim();
  return {
    address,
    pair: pair || "Pool",
    dexId,
    dex: (dexId && dexNames.get(dexId)) || prettyDex(dexId),
    reserveUsd: num(a.reserve_in_usd) ?? 0,
    volume24h: num(a.volume_usd?.h24) ?? 0,
    buys24h: Number(tx.buys) || 0,
    sells24h: Number(tx.sells) || 0,
    createdAt: Number.isFinite(created) && created > 0 ? created : null,
    priceUsd: price != null && price > 0 ? price : null,
    lockedPct: lock,
    baseMint,
    quoteMint,
    liquidityKnown: num(a.reserve_in_usd) != null,
  };
}

export function parseDexScreenerPair(mint: string, p: any): ParsedPool | null {
  const address = String(p?.pairAddress ?? "");
  if (!address) return null;
  if (p.chainId && p.chainId !== "solana") return null;
  const base = typeof p.baseToken?.address === "string" ? p.baseToken.address : null;
  const quote = typeof p.quoteToken?.address === "string" ? p.quoteToken.address : null;
  const bs = String(p.baseToken?.symbol ?? "?").trim() || "?";
  const qs = String(p.quoteToken?.symbol ?? "?").trim() || "?";
  // priceUsd is the base token. Using it when our coin is the quote would show the wrong price.
  const price = base === mint ? num(p.priceUsd) : null;
  const created = num(p.pairCreatedAt);
  const dexId = String(p.dexId ?? "");
  const liq = num(p.liquidity?.usd);
  return {
    address,
    pair: `${bs} / ${qs}`,
    dexId,
    dex: prettyDex(dexId),
    reserveUsd: liq ?? 0,
    liquidityKnown: liq != null,
    volume24h: num(p.volume?.h24) ?? 0,
    buys24h: Number(p.txns?.h24?.buys) || 0,
    sells24h: Number(p.txns?.h24?.sells) || 0,
    createdAt: created != null && created > 0 ? created : null,
    priceUsd: price != null && price > 0 ? price : null,
    lockedPct: null,
    baseMint: base,
    quoteMint: quote,
  };
}

function prefer(a: ParsedPool, b: ParsedPool): ParsedPool {
  const primary = a.reserveUsd > b.reserveUsd || (a.reserveUsd === b.reserveUsd && a.volume24h >= b.volume24h) ? a : b;
  const other = primary === a ? b : a;
  return {
    ...primary,
    dexId: primary.dexId || other.dexId,
    dex: primary.dex !== "DEX" ? primary.dex : other.dex,
    pair: primary.pair !== "Pool" ? primary.pair : other.pair,
    priceUsd: primary.priceUsd ?? other.priceUsd,
    lockedPct: primary.lockedPct ?? other.lockedPct,
    createdAt: primary.createdAt ?? other.createdAt,
    liquidityKnown: primary.liquidityKnown || other.liquidityKnown,
    baseMint: primary.baseMint ?? other.baseMint,
    quoteMint: primary.quoteMint ?? other.quoteMint,
    buys24h: primary.buys24h || other.buys24h,
    sells24h: primary.sells24h || other.sells24h,
  };
}

export function mergePools(lists: ParsedPool[][]): ParsedPool[] {
  const m = new Map<string, ParsedPool>();
  for (const list of lists) {
    for (const p of list) {
      const prev = m.get(p.address);
      m.set(p.address, prev ? prefer(prev, p) : p);
    }
  }
  return [...m.values()];
}

export function applyLocks(pools: ParsedPool[], locks: Map<string, number | null>): ParsedPool[] {
  if (!locks.size) return pools;
  return pools.map((p) => (locks.has(p.address) ? { ...p, lockedPct: locks.get(p.address) ?? null } : p));
}

export function pageIsTail(count: number, sumUsd: number): boolean {
  return count < 20 || sumUsd < PAGE_STOP_SUM;
}

function curveInfo(p: ParsedPool): CurveInfo {
  return {
    dex: p.dex === "DEX" ? "Pump.fun" : p.dex,
    pair: p.pair,
    liquidityUsd: p.reserveUsd,
    volume24h: p.volume24h,
    createdAt: p.createdAt,
    priceUsd: p.priceUsd,
    liquidityKnown: p.liquidityKnown,
  };
}

const empty = (over: Partial<PoolReport>): PoolReport => ({
  symbol: "",
  kind: "none",
  source: "coingecko",
  totalUsd: 0,
  truncated: false,
  locksKnown: false,
  progress: null,
  graduated: false,
  otherCurves: 0,
  rows: [],
  curve: null,
  ...over,
});


export function isCurveMarket(pools: ParsedPool[], progress: number | null, graduated: boolean, mint = "", symbol = ""): boolean {
  const real = pools.some((p) => !isCurveDex(p.dexId) && (p.reserveUsd >= AMM_FLOOR || p.volume24h >= 1_000));
  return !real && (pools.some((p) => isOwnCurve(p, mint, symbol)) || (progress != null && !graduated));
}

export function buildBreakdown(pools: ParsedPool[], opt: {
  symbol?: string;
  mint?: string;
  mainAddress?: string | null;
  truncated?: boolean;
  source?: "coingecko" | "dexscreener";
  progress?: number | null;
  graduated?: boolean;
} = {}): PoolReport {
  const symbol = opt.symbol ?? "";
  const mint = opt.mint ?? "";
  const source = opt.source ?? "coingecko";
  const progress = opt.progress ?? null;
  const graduated = opt.graduated === true;
  const truncated = opt.truncated === true;
  const own = (p: ParsedPool) => isOwnCurve(p, mint, symbol);
  const curves = pools.filter(own);
  // Another coin's pump.fun curve that merely quotes this coin isn't a market for it:
  // the reserve is mostly that other coin, and the price isn't one you can exit at.
  const otherCurves = pools.filter((p) => isCurveDex(p.dexId) && !own(p)).length;
  // A pool with no money and no trading is noise. A drained pool (no money, lots of volume) stays.
  const amms = pools.filter((p) => !isCurveDex(p.dexId) && (p.reserveUsd >= 1 || p.volume24h >= 1));
  const bestCurve = [...curves].sort((a, b) => b.reserveUsd - a.reserveUsd || b.volume24h - a.volume24h)[0] ?? null;
  const curveOnly = isCurveMarket(pools, progress, graduated, mint, symbol);

  if (curveOnly) {
    const total = curves.reduce((s, p) => s + p.reserveUsd, 0);
    return empty({
      symbol, source, kind: "curve", totalUsd: total, progress, graduated, truncated, otherCurves,
      curve: bestCurve ? curveInfo(bestCurve) : null,
    });
  }
  if (!amms.length) {
    return empty({ symbol, source, kind: "none", progress, graduated, truncated, otherCurves });
  }

  const sorted = [...amms].sort((a, b) => b.reserveUsd - a.reserveUsd || b.volume24h - a.volume24h);
  const main = (opt.mainAddress && sorted.find((p) => p.address === opt.mainAddress)) || sorted[0];
  const mainPrice = main.priceUsd != null && main.priceUsd > 0 ? main.priceUsd : null;
  const rows: PoolRow[] = sorted.map((p) => {
    const mainRow = p.address === main.address;
    const gapPct = !mainRow && mainPrice && p.priceUsd ? (p.priceUsd - mainPrice) / mainPrice : null;
    const drained = p.reserveUsd < DRAIN_RESERVE && p.volume24h >= DRAIN_VOL;
    const tradable = p.reserveUsd >= GAP_MIN_LIQ || p.volume24h >= GAP_MIN_VOL;
    let gap: PoolGap = "ok";
    if (mainRow) gap = "main";
    else if (!drained && tradable && gapPct != null && Math.abs(gapPct) >= GAP_FAR) gap = "far";
    else if (!drained && tradable && gapPct != null && Math.abs(gapPct) >= GAP_OFF) gap = "off";
    return {
      address: p.address,
      dex: p.dex,
      pair: p.pair,
      liquidityUsd: p.reserveUsd,
      volume24h: p.volume24h,
      createdAt: p.createdAt,
      priceUsd: p.priceUsd,
      gapPct: mainRow ? null : gapPct,
      gap,
      lockedPct: p.lockedPct,
      drained,
      main: mainRow,
    };
  });
  return empty({
    symbol, source, kind: "pools", truncated, progress, graduated, otherCurves,
    totalUsd: rows.reduce((s, r) => s + r.liquidityUsd, 0),
    locksKnown: rows.some((r) => r.lockedPct != null),
    rows,
    curve: bestCurve && bestCurve.reserveUsd >= 100 ? curveInfo(bestCurve) : null,
  });
}

