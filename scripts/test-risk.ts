// Threshold lock for the scam warning. Run: npm run test:risk
import { assessRisk, type RiskHolder, type RiskInput, type RiskPool } from "../api/_lib/riskScore.ts";

const HOUR = 3600e3;
let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failed++; console.error(`FAIL ${name}\n  got  ${a}\n  want ${b}`); }
  else console.log(`ok   ${name}`);
};
const ids = (r: { reasons: { id: string }[] }) => r.reasons.map((x) => x.id);

const pool = (over: Partial<RiskPool> & { address: string }): RiskPool => ({
  reserveUsd: 0, volume24h: 0, buys24h: 0, sells24h: 0, createdAt: Date.now() - 8 * HOUR, ...over,
});
const holder = (over: Partial<RiskHolder> & { address: string; amount: number; pct: number }): RiskHolder => ({
  label: null, boughtTok: null, boughtUsd: null, soldUsd: null, ...over,
});

function base(over: Partial<RiskInput>): RiskInput {
  return {
    valuationUsd: null, priceUsd: null, liquidityUsd: null, ageMs: null,
    pools: [], holders: [], mintAuthority: "no", freezeAuthority: "no",
    honeypot: false, hasSocials: true, holdersCount: null, ...over,
  };
}

// AU79, 10 Dec 2026: ~$971M cap, ~$2.01M pool, 8h old, identical holders, one proved transfer, drained pool, bot buys.
const au79 = assessRisk(base({
  mint: "dzs7u3RWCYPg9d5qM9CaJsKso5c4nkKaT95P6Hspump",
  symbol: "AU79",
  valuationUsd: 971_000_000,
  priceUsd: 0.971,
  liquidityUsd: 2_010_000,
  ageMs: 8 * HOUR,
  hasSocials: false,
  pools: [
    pool({ address: "main", reserveUsd: 2_010_000, volume24h: 1_024_000, buys24h: 34187, sells24h: 10119 }),
    pool({ address: "drained", reserveUsd: 0.01, volume24h: 2_830_000, buys24h: 2950, sells24h: 2994 }),
    pool({ address: "dust", reserveUsd: 2.15, volume24h: 0, buys24h: 1, sells24h: 0 }),
  ],
  holders: [
    holder({ address: "lp", amount: 1_039_517, pct: 0.104, label: "LP" }),
    holder({ address: "h2", amount: 446_224, pct: 0.0446, boughtTok: 9.25, boughtUsd: 7.61, soldUsd: 860.67 }),
    ...Array.from({ length: 8 }, (_, i) => holder({ address: "s" + i, amount: 442_668.8 - i * 0.003, pct: 0.0443 })),
  ],
}));
eq("AU79 level", au79.level, "scam");
eq("AU79 title", au79.title, "Likely a scam");
eq("AU79 reasons", ids(au79), ["inflated", "sybil", "transfer", "drained", "skew", "age", "socials"]);
const inflated = au79.reasons.find((r) => r.id === "inflated")?.text ?? "";
if (!inflated.includes("483×")) { failed++; console.error("FAIL AU79 inflated multiple\n  " + inflated); }
else console.log("ok   AU79 inflated multiple");
const transfer = au79.reasons.find((r) => r.id === "transfer")?.text ?? "";
if (!transfer.includes("$8") || !transfer.includes("$861")) { failed++; console.error("FAIL AU79 transfer copy\n  " + transfer); }
else console.log("ok   AU79 transfer copy");

// Same cap, but we only know the pool (bag list, before the holder read). Still a loud warning, not yet "scam".
const au79Light = assessRisk(base({
  valuationUsd: 971_000_000, liquidityUsd: 2_010_000, ageMs: 8 * HOUR,
  pools: [pool({ address: "main", reserveUsd: 2_010_000, volume24h: 1_024_000, buys24h: 34187, sells24h: 10119 })],
}));
eq("AU79 light level", au79Light.level, "scam");
eq("AU79 light reasons", ids(au79Light), ["inflated", "skew", "age"]);

eq("JUP stays quiet", assessRisk(base({
  mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  symbol: "JUP",
  valuationUsd: 666_000_000,
  liquidityUsd: 1_380_000,
  ageMs: 600 * 24 * HOUR,
  hasSocials: true,
  holders: [
    holder({ address: "a", amount: 1.7e9, pct: 24.8 }),
    holder({ address: "b", amount: 1.68e9, pct: 24.5 }),
    holder({ address: "c", amount: 2.01e8, pct: 2.9 }),
    holder({ address: "d", amount: 1.73e8, pct: 2.5 }),
    holder({ address: "e", amount: 1.60e8, pct: 2.3 }),
  ],
})).level, "ok");

eq("BONK high ratio but old", assessRisk(base({
  symbol: "Bonk", valuationUsd: 166_000_000, liquidityUsd: 190_000, ageMs: 400 * 24 * HOUR,
})).level, "ok");

eq("WIF old", assessRisk(base({
  symbol: "WIF", valuationUsd: 118_000_000, liquidityUsd: 3_350_000, ageMs: 1000 * 24 * HOUR,
})).level, "ok");

eq("sample pump.fun coin", assessRisk(base({
  mint: "C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump",
  symbol: "BTC",
  valuationUsd: 1_553_000,
  liquidityUsd: 132_000,
  ageMs: 88 * 24 * HOUR,
  hasSocials: true,
  holders: [
    holder({ address: "a", amount: 85e6, pct: 8.7 }),
    holder({ address: "b", amount: 43e6, pct: 4.3 }),
    holder({ address: "c", amount: 33e6, pct: 3.3 }),
    holder({ address: "d", amount: 30e6, pct: 3.0 }),
    holder({ address: "e", amount: 29e6, pct: 3.0 }),
  ],
})).level, "ok");

eq("trending TWO", assessRisk(base({
  symbol: "TWO", valuationUsd: 1_750_000, liquidityUsd: 173_000, ageMs: 27 * HOUR, hasSocials: false,
  pools: [pool({ address: "main", reserveUsd: 173_000, volume24h: 400_000, buys24h: 4800, sells24h: 4356, createdAt: Date.now() - 27 * HOUR })],
  holders: [4.2, 3.0, 2.1, 1.9, 1.9, 1.6, 1.5, 1.3, 1.3, 1.1].map((pct, i) => holder({ address: "t" + i, amount: pct * 1e7, pct })),
})).level, "ok");

// Side pool with a lot of volume and no cash — common on a busy new meme. Ratio is healthy, so no banner.
eq("QNTS drained side pool ignored", assessRisk(base({
  symbol: "QNTS", valuationUsd: 541_000, liquidityUsd: 49_000, ageMs: 20 * HOUR,
  pools: [
    pool({ address: "main", reserveUsd: 49_000, volume24h: 1_700_000, buys24h: 13188, sells24h: 10702 }),
    pool({ address: "side", reserveUsd: 54, volume24h: 684_000, buys24h: 330, sells24h: 299 }),
  ],
})).level, "ok");

const thinRunner = assessRisk(base({
  symbol: "RUN", valuationUsd: 2_000_000, liquidityUsd: 20_000, ageMs: 20 * HOUR, hasSocials: false,
  pools: [pool({ address: "main", reserveUsd: 20_000, volume24h: 80_000, buys24h: 400, sells24h: 350 })],
}));
eq("young 100× is a warning, not a scam", thinRunner.level, "warn");
eq("young 100× reasons", ids(thinRunner), ["inflated", "age"]);

// 250× is a loud warning. It is not the word "scam" until the ratio is extreme or the holders confirm it.
const highOnly = assessRisk(base({
  symbol: "THIN", valuationUsd: 4_000_000, liquidityUsd: 16_000, ageMs: 10 * 24 * HOUR,
  pools: [pool({ address: "main", reserveUsd: 16_000, volume24h: 50_000, buys24h: 200, sells24h: 180, createdAt: Date.now() - 10 * 24 * HOUR })],
}));
eq("10-day 250× is high, not scam", highOnly.level, "high");

eq("bundle of equal bags on a healthy pool", assessRisk(base({
  symbol: "BUNDLE", valuationUsd: 400_000, liquidityUsd: 40_000, ageMs: 5 * HOUR,
  holders: Array.from({ length: 8 }, (_, i) => holder({ address: "b" + i, amount: 2_000_000, pct: 2 })),
})).level, "ok");

eq("honeypot", assessRisk(base({ honeypot: true, valuationUsd: 50_000, liquidityUsd: 20_000, ageMs: 10 * 24 * HOUR })).level, "scam");
eq("freeze only", assessRisk(base({ freezeAuthority: "yes", valuationUsd: 80_000, liquidityUsd: 20_000, ageMs: 3 * 24 * HOUR })).level, "warn");
eq("USDC freeze is not a warning", assessRisk(base({
  mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", freezeAuthority: "yes", valuationUsd: 1e11, ageMs: 1,
})).level, "ok");
eq("SOL never warns", assessRisk(base({
  mint: "So11111111111111111111111111111111111111112", valuationUsd: 8e8, liquidityUsd: 1e6, ageMs: HOUR,
})).level, "ok");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
