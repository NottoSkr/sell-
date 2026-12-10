// Pool breakdown: sorting, totals, price gaps, drained pools, bonding curves. Run: npm run test:pools
import { DRAIN_RESERVE as RISK_RESERVE, DRAIN_VOL as RISK_VOL } from "../api/_lib/riskScore.ts";
import {
  DRAIN_RESERVE, DRAIN_VOL, applyLocks, buildBreakdown, isBasePool, mergePools,
  pageIsTail, parseCgPool, parseDexScreenerPair, toRiskPool, type ParsedPool,
} from "../api/_lib/poolBreakdown.ts";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failed++; console.error(`FAIL ${name}\n  got  ${a}\n  want ${b}`); }
  else console.log(`ok   ${name}`);
};
const near = (name: string, got: number | null, want: number) => {
  if (got == null || Math.abs(got - want) > 1e-9) { failed++; console.error(`FAIL ${name}\n  got  ${got}\n  want ${want}`); }
  else console.log(`ok   ${name}`);
};

eq("drain bar matches the risk check", [DRAIN_RESERVE, DRAIN_VOL], [RISK_RESERVE, RISK_VOL]);
eq("base pool", isBasePool("AU79 / SOL", "AU79"), true);
eq("base pool ignores a leading $", isBasePool("$BONK / SOL", "BONK"), true);
eq("fee tier still counts as this coin", isBasePool("Bonk / SOL 0.25%", "Bonk"), true);
eq("quote-side pool is not the base", isBasePool("LTC / BTC", "BTC"), false);
eq("unnamed pool stays in", isBasePool(undefined, "BTC"), true);

const cg = (over: Record<string, unknown> = {}) => ({
  id: "solana_POOL",
  type: "pool",
  attributes: {
    address: "POOL",
    name: "JUP / SOL",
    reserve_in_usd: "1000",
    pool_created_at: "2024-03-19T03:11:43Z",
    base_token_price_usd: "0.20",
    quote_token_price_usd: "150",
    token_price_usd: "0.20",
    volume_usd: { h24: "500" },
    transactions: { h24: { buys: 4, sells: 3 } },
    ...over,
  },
  relationships: {
    dex: { data: { id: "meteora", type: "dex" } },
    base_token: { data: { id: "solana_JUPMINT", type: "token" } },
    quote_token: { data: { id: "solana_SOLMINT", type: "token" } },
  },
});

const names = new Map([["meteora", "Meteora"], ["pumpswap", "PumpSwap"]]);
const parsed = parseCgPool(cg(), names, "JUPMINT");
eq("parse address and dex", parsed && [parsed.address, parsed.dex, parsed.pair], ["POOL", "Meteora", "JUP / SOL"]);
near("parse reserve", parsed?.reserveUsd ?? null, 1000);
eq("parse buys", parsed?.buys24h, 4);
eq("skip non-pools", parseCgPool({ type: "token", id: "solana_X", attributes: { address: "X" } }, names, "X"), null);

const quoteSide = parseCgPool({
  id: "solana_Q",
  type: "pool",
  attributes: {
    address: "Q", name: "LTC / BTC", reserve_in_usd: "87144",
    base_token_price_usd: "0.000197", quote_token_price_usd: "0.00155", token_price_usd: "0.00155",
    volume_usd: { h24: "3000" }, transactions: { h24: { buys: 1, sells: 1 } },
  },
  relationships: {
    dex: { data: { id: "pumpswap", type: "dex" } },
    base_token: { data: { id: "solana_LTC", type: "token" } },
    quote_token: { data: { id: "solana_BTC", type: "token" } },
  },
}, names, "BTC");
near("quote-side price is this coin, not the base", quoteSide?.priceUsd ?? null, 0.00155);

const noTokenPrice = parseCgPool({
  id: "solana_Q2",
  type: "pool",
  attributes: {
    address: "Q2", name: "LTC / BTC", reserve_in_usd: "10",
    base_token_price_usd: "0.000197", quote_token_price_usd: "0.00155",
    volume_usd: { h24: "1" },
  },
  relationships: {
    base_token: { data: { id: "solana_LTC", type: "token" } },
    quote_token: { data: { id: "solana_BTC", type: "token" } },
  },
}, names, "BTC");
near("quote price falls back to the quote side", noTokenPrice?.priceUsd ?? null, 0.00155);

const wrongTokenPrice = parseCgPool({
  id: "solana_Q3",
  type: "pool",
  attributes: {
    address: "Q3", name: "titcoin / BTC", reserve_in_usd: "49000",
    base_token_price_usd: "0.00925", quote_token_price_usd: "0.00156", token_price_usd: "0.00925",
    volume_usd: { h24: "1000" },
  },
  relationships: {
    dex: { data: { id: "pumpswap", type: "dex" } },
    base_token: { data: { id: "solana_TIT", type: "token" } },
    quote_token: { data: { id: "solana_BTC", type: "token" } },
  },
}, names, "BTC");
near("quote-side ignores a token price that is actually the other coin", wrongTokenPrice?.priceUsd ?? null, 0.00156);

const locked = parseCgPool(cg({ locked_liquidity_percentage: "100.0" }), names, "JUPMINT");
const unlocked = parseCgPool(cg({ locked_liquidity_percentage: "0.0" }), names, "JUPMINT");
const unknown = parseCgPool(cg({ locked_liquidity_percentage: null }), names, "JUPMINT");
near("lock 100", locked?.lockedPct ?? null, 100);
near("lock 0 is published, not missing", unlocked?.lockedPct ?? null, 0);
eq("lock null stays unknown", unknown != null && unknown.lockedPct === null, true);

const risk = toRiskPool(cg({ reserve_in_usd: "2010000", volume_usd: { h24: "1024000" } }));
eq("risk pool shape", risk, {
  address: "POOL", reserveUsd: 2010000, volume24h: 1024000, buys24h: 4, sells24h: 3, createdAt: Date.parse("2024-03-19T03:11:43Z"),
});

const row = (over: Partial<ParsedPool> & { address: string }): ParsedPool => ({
  pair: "JUP / SOL", dexId: "orca", dex: "Orca", reserveUsd: 0, volume24h: 0,
  buys24h: 0, sells24h: 0, createdAt: 1, priceUsd: 1, lockedPct: null, baseMint: null, quoteMint: null, liquidityKnown: true, ...over,
});

const merged = mergePools([
  [row({ address: "A", reserveUsd: 10, dex: "DEX", dexId: "", priceUsd: null })],
  [row({ address: "A", reserveUsd: 50, dex: "Meteora", dexId: "meteora", priceUsd: 0.2, volume24h: 5 })],
]);
eq("merge keeps the deeper pool and fills in the dex", merged.map((p) => [p.address, p.reserveUsd, p.dex, p.priceUsd]), [["A", 50, "Meteora", 0.2]]);

const withLock = applyLocks(merged, new Map([["A", 57.5]]));
near("lock overlay", withLock[0].lockedPct, 57.5);
eq("page tail", [pageIsTail(20, 9000), pageIsTail(20, 1000), pageIsTail(7, 9000)], [false, true, true]);

const one = buildBreakdown([row({ address: "only", reserveUsd: 4_000, priceUsd: 0.2 })]);
eq("one pool", [one.kind, one.rows.length, one.totalUsd, one.rows[0].gap, one.rows[0].main], ["pools", 1, 4000, "main", true]);

const many = buildBreakdown([
  row({ address: "main", reserveUsd: 1_000_000, priceUsd: 1, dex: "Meteora" }),
  row({ address: "close", reserveUsd: 200_000, priceUsd: 1.005 }),
  row({ address: "off", reserveUsd: 50_000, priceUsd: 0.96 }),
  row({ address: "far", reserveUsd: 20_000, priceUsd: 1.12 }),
  row({ address: "thin", reserveUsd: 40, volume24h: 10, priceUsd: 2 }),
  row({ address: "drained", reserveUsd: 12, volume24h: 200_000, priceUsd: 3 }),
], { mainAddress: "main", symbol: "JUP" });
eq("sorted by liquidity", many.rows.map((r) => r.address), ["main", "close", "off", "far", "thin", "drained"]);
eq("total is the sum of the DEX pools", many.totalUsd, 1_000_000 + 200_000 + 50_000 + 20_000 + 40 + 12);
eq("gap labels", many.rows.map((r) => r.gap), ["main", "ok", "off", "far", "ok", "ok"]);
eq("drained is flagged, and its wild price is not a second alarm", many.rows.find((r) => r.address === "drained")?.drained, true);
near("4% under", many.rows.find((r) => r.address === "off")?.gapPct ?? null, -0.04);
eq("locks known only when a figure exists", many.locksKnown, false);

const lockedReport = buildBreakdown([
  row({ address: "a", reserveUsd: 100, lockedPct: 100 }),
  row({ address: "b", reserveUsd: 50, lockedPct: null }),
]);
eq("any published lock turns the column on", lockedReport.locksKnown, true);

// The page's main pool can be the busy one, not the deepest. Gaps follow that price.
const ref = buildBreakdown([
  row({ address: "deep", reserveUsd: 500_000, priceUsd: 1.1 }),
  row({ address: "tape", reserveUsd: 80_000, priceUsd: 1 }),
], { mainAddress: "tape" });
eq("main badge follows the tape pool", ref.rows.find((r) => r.main)?.address, "tape");
eq("deep pool is far from the tape price", ref.rows.find((r) => r.address === "deep")?.gap, "far");

const curve = buildBreakdown([
  row({ address: "curve", dexId: "pump-fun", dex: "Pump.fun", pair: "SOLmas / SOL", reserveUsd: 1_396, volume24h: 74_000, priceUsd: 0.000002 }),
], { symbol: "SOLmas", progress: 4.18 });
eq("bonding curve is not a DEX table", [curve.kind, curve.rows.length, curve.totalUsd, curve.curve?.pair, curve.progress], ["curve", 0, 1396, "SOLmas / SOL", 4.18]);

const dustAndCurve = buildBreakdown([
  row({ address: "dust", reserveUsd: 10, volume24h: 0 }),
  row({ address: "curve", dexId: "pumpfun", dex: "Pump.fun", reserveUsd: 800 }),
]);
eq("a dust AMM next to a live curve stays a curve", dustAndCurve.kind, "curve");

const graduated = buildBreakdown([
  row({ address: "amm", dexId: "pumpswap", dex: "PumpSwap", pair: "BTC / SOL", reserveUsd: 32_000, priceUsd: 0.0015 }),
  row({ address: "curve", dexId: "pump-fun", dex: "Pump.fun", pair: "BTC / SOL", baseMint: "BTC", reserveUsd: 4_000, priceUsd: 0.0015 }),
], { symbol: "BTC", mint: "BTC" });
eq("graduated coin lists the DEX and keeps the curve cash beside it", [
  graduated.kind, graduated.rows.map((r) => r.address), graduated.totalUsd, graduated.curve?.liquidityUsd,
], ["pools", ["amm"], 32_000, 4_000]);

const emptyCurve = buildBreakdown([
  row({ address: "amm", dexId: "pumpswap", dex: "PumpSwap", reserveUsd: 32_000, priceUsd: 1 }),
  row({ address: "gone", dexId: "pump-fun", dex: "Pump.fun", reserveUsd: 0, volume24h: 50_000 }),
]);
eq("an emptied curve doesn't get a second card", emptyCurve.curve, null);

const quotedCurve = buildBreakdown([
  row({ address: "amm", dexId: "meteora", dex: "Meteora", pair: "Bonk / SOL", reserveUsd: 180_000, priceUsd: 0.000002 }),
  row({ address: "other", dexId: "pump-fun", dex: "Pump.fun", pair: "BONK / Bonk", baseMint: "OTHER", quoteMint: "BONK", reserveUsd: 2_600, priceUsd: 0.000002 }),
], { symbol: "Bonk", mint: "BONK" });
eq("someone else's curve is left out of the total", [quotedCurve.kind, quotedCurve.curve, quotedCurve.totalUsd, quotedCurve.otherCurves, quotedCurve.rows.map((r) => r.address)], ["pools", null, 180_000, 1, ["amm"]]);

eq("nothing at all", buildBreakdown([]).kind, "none");
eq("dead empty pool is left out", buildBreakdown([
  row({ address: "live", reserveUsd: 1_000, priceUsd: 1 }),
  row({ address: "zero", reserveUsd: 0, volume24h: 0, priceUsd: 5 }),
]).rows.map((r) => r.address), ["live"]);

const dsQuote = parseDexScreenerPair("BTC", {
  chainId: "solana", pairAddress: "P", dexId: "pumpswap",
  baseToken: { address: "LTC", symbol: "LTC" },
  quoteToken: { address: "BTC", symbol: "BTC" },
  priceUsd: "0.00019", liquidity: { usd: 100 }, volume: { h24: 5 }, pairCreatedAt: 1_700_000_000_000,
});
eq("dexscreener won't use the base price when our coin is the quote", dsQuote && [dsQuote.dex, dsQuote.pair, dsQuote.priceUsd, dsQuote.lockedPct], ["PumpSwap", "LTC / BTC", null, null]);

const dsBase = parseDexScreenerPair("JUP", {
  chainId: "solana", pairAddress: "P2", dexId: "raydium",
  baseToken: { address: "JUP", symbol: "JUP" }, quoteToken: { address: "SOL", symbol: "SOL" },
  priceUsd: "0.2", liquidity: { usd: 1500 }, volume: { h24: 80 },
});
const dsReport = buildBreakdown(dsBase ? [dsBase] : [], { source: "dexscreener" });
eq("dexscreener one pool, no lock claim", [dsReport.kind, dsReport.source, dsReport.locksKnown, dsReport.rows[0]?.priceUsd], ["pools", "dexscreener", false, 0.2]);

const dsCurve = parseDexScreenerPair("CURVE", {
  chainId: "solana", pairAddress: "C", dexId: "pumpfun",
  baseToken: { address: "CURVE", symbol: "SOLmas" }, quoteToken: { address: "SOL", symbol: "SOL" },
  priceUsd: "0.000002", volume: { h24: 74000 },
});
const dsCurveReport = buildBreakdown(dsCurve ? [dsCurve] : [], { symbol: "SOLmas" });
eq("missing curve size is not reported as zero", [dsCurveReport.kind, dsCurveReport.curve?.liquidityKnown, dsCurveReport.curve?.volume24h], ["curve", false, 74000]);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
