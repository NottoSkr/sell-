// Pattern check for coins whose displayed market cap can't be real.
// Pure: no network. api/risk.ts, api/check.ts, and the light pass in api/bags.ts all call this.
//
// Tuned against live CoinGecko / GeckoTerminal snapshots (10 Dec 2026):
//   AU79  — 8h old, ~$971M cap, ~$2.0M pool (~480×), identical top holders, drained side pool
//   trending Solana coins (TWO, QEPE, QNTS, …) — cap/liquidity about 4–52×
//   JUP / BONK / WIF / the sample pump.fun coin — old, organic holders, no banner
//
// A normal pump.fun coin sits well under 80× and its top holders are different sizes.
// Established coins can print a high cap/liquidity ratio because liquidity is split
// across many pools, so the ratio only counts while the oldest pool is under 30 days.

export type RiskLevel = "ok" | "warn" | "high" | "scam";

export type RiskReason = { id: string; text: string };

export type RiskHolder = {
  address: string;
  amount: number;
  pct: number; // share of supply, 0–100
  label: string | null;
  boughtTok: number | null;
  boughtUsd: number | null;
  soldUsd: number | null;
};

export type RiskPool = {
  address: string;
  reserveUsd: number;
  volume24h: number;
  buys24h: number;
  sells24h: number;
  createdAt: number | null;
};

export type RiskInput = {
  mint?: string;
  symbol?: string;
  /** Market cap, or fully diluted value when CoinGecko has no market cap. This is the number the UI shows as MC. */
  valuationUsd: number | null;
  priceUsd: number | null;
  /** Dollars in the deepest pool (bumped up when CoinGecko's total reserve is larger and sane). */
  liquidityUsd: number | null;
  /** Age of the oldest pool for this coin. Null when we don't know — the ratio check stays quiet. */
  ageMs: number | null;
  pools: RiskPool[];
  holders: RiskHolder[];
  mintAuthority: string | null;
  freezeAuthority: string | null;
  honeypot: boolean;
  /** Unknown counts as present so a partial read never claims "no socials". */
  hasSocials: boolean;
  holdersCount: number | null;
};

export type RiskReport = {
  level: RiskLevel;
  title: string;
  summary: string;
  reasons: RiskReason[];
};

const OK: RiskReport = { level: "ok", title: "", summary: "", reasons: [] };

// wSOL, USDC, USDT. Freeze authority on a stablecoin is the issuer, not a rug.
const MAJORS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

const DAY = 864e5;
const AGE_WINDOW = 30 * DAY; // ratio and bot checks ignore anything older
const AGE_FRESH = 2 * DAY;   // "only N hours old" line
const RATIO_WARN = 80;       // cap / pool cash. Trending coins observed at 4–52×.
const RATIO_HIGH = 200;      // alone this is "High risk" (3 points)
const VAL_WARN = 500_000;
const VAL_HIGH = 2_000_000;
const THIN_VAL = 100_000;    // cap with almost no cash in the pool
const THIN_LIQ = 1_000;
const SYBIL_TOL = 0.02;      // balances within 2% of each other
const SYBIL_MIN = 5;
const SYBIL_USD = 10_000;    // each lookalike bag, so a $50k bundle doesn't qualify
const TRANSFER_X = 25;       // tokens held vs tokens ever bought
const TRANSFER_USD = 5_000;
// A side pool that traded hard and now has almost nothing left. Shared with the pool list.
export const DRAIN_RESERVE = 500;
export const DRAIN_VOL = 100_000;
const SKEW_BUYS = 10_000;
const SKEW_MULT = 3;
const SKEW_AVG = 80;         // dollars per trade

const money = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e8) return `$${(a / 1e6).toFixed(0)}M`;
  if (a >= 1e6) return `$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e5) return `$${(a / 1e3).toFixed(0)}K`;
  if (a >= 1e3) return `$${(a / 1e3).toFixed(1)}K`;
  if (a >= 1) return `$${a.toFixed(0)}`;
  return `$${a.toFixed(2)}`;
};
const commas = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pct = (n: number) => (n < 1 ? `${n.toFixed(2)}%` : n < 10 ? `${n.toFixed(1)}%` : `${n.toFixed(0)}%`);
const ageText = (ms: number) => {
  if (ms < 3600e3) return `${Math.max(1, Math.round(ms / 60e3))} min`;
  if (ms < AGE_FRESH) return `${Math.max(1, Math.round(ms / 3600e3))} hours`;
  return `${Math.round(ms / DAY)} days`;
};

function equalHolders(holders: RiskHolder[], valuation: number): { n: number; pct: number; value: number } | null {
  const rows = holders.filter((h) => h.label !== "LP" && h.amount > 0 && h.pct > 0);
  if (rows.length < SYBIL_MIN) return null;
  const sorted = [...rows].sort((a, b) => a.amount - b.amount);
  let best: RiskHolder[] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + SYBIL_MIN - 1; j < sorted.length; j++) {
      const lo = sorted[i].amount, hi = sorted[j].amount;
      if (lo > 0 && (hi - lo) / lo <= SYBIL_TOL && j - i + 1 > best.length) best = sorted.slice(i, j + 1);
    }
  }
  if (best.length < SYBIL_MIN) return null;
  const mid = best[Math.floor(best.length / 2)];
  const value = (mid.pct / 100) * valuation;
  if (value < SYBIL_USD) return null;
  return { n: best.length, pct: mid.pct, value };
}

function transferred(holders: RiskHolder[], valuation: number) {
  const out: { value: number; boughtUsd: number | null; soldUsd: number | null }[] = [];
  for (const h of holders) {
    if (h.label === "LP" || h.boughtTok == null || h.boughtTok < 0) continue;
    const value = h.pct > 0 ? (h.pct / 100) * valuation : 0;
    if (value < TRANSFER_USD) continue;
    if (!(h.amount > h.boughtTok * TRANSFER_X)) continue;
    if (h.boughtUsd != null && value < h.boughtUsd * 20) continue;
    out.push({ value, boughtUsd: h.boughtUsd, soldUsd: h.soldUsd });
  }
  return out.sort((a, b) => b.value - a.value);
}

export function assessRisk(input: RiskInput): RiskReport {
  if (input.mint && MAJORS.has(input.mint)) return OK;

  const age = input.ageMs;
  const young = age != null && age >= 0 && age < AGE_WINDOW;
  const val = input.valuationUsd != null && input.valuationUsd > 0 ? input.valuationUsd : null;
  const liq = input.liquidityUsd != null && input.liquidityUsd > 0 ? input.liquidityUsd : null;
  const ratio = val != null && liq != null ? val / liq : 0;
  const reasons: RiskReason[] = [];
  let points = 0;

  if (input.honeypot) {
    points += 6;
    reasons.push({ id: "honeypot", text: "Flagged as a honeypot. Buys can go through while sells are blocked." });
  }

  if (young && val != null && val >= THIN_VAL && (liq == null || liq < THIN_LIQ)) {
    points += 3;
    reasons.push({
      id: "thin",
      text: `Market cap shows ${money(val)}, but the pool has ${liq == null ? "almost no money" : `only ${money(liq)}`} in it. There is nothing real to sell into.`,
    });
  } else if (young && val != null && liq != null && liq >= THIN_LIQ && val >= VAL_WARN && ratio >= RATIO_WARN) {
    const severe = ratio >= RATIO_HIGH && val >= VAL_HIGH;
    // A few days old and hundreds of times the pool cash is the fake-cap pattern on its own.
    const extreme = severe && ratio >= 300 && val >= 5_000_000 && age != null && age < 7 * DAY;
    points += extreme ? 5 : severe ? 3 : 2;
    const lpPct = (liq / 2 / val) * 100;
    const lp = lpPct < 2 ? ` The pool holds about ${pct(lpPct)} of the supply, so that price covers a thin slice of the tokens.` : "";
    const tail = severe
      ? " Selling any real size into it would crash the price."
      : " You may not get out at the price on screen.";
    reasons.push({
      id: "inflated",
      text: `Market cap shows ${money(val)}, but the main pool only has ${money(liq)} in it — about ${Math.round(ratio)}× more cap than cash.${lp}${tail}`,
    });
  }

  // Holder and trade signals only escalate a coin that is already thin versus its cap.
  // On a normal pool they are common (bundles, extra pools, a hot open) and stay quiet.
  const thinEnough = ratio >= RATIO_WARN && young;
  if (thinEnough && val != null) {
    const same = equalHolders(input.holders, val);
    if (same) {
      points += 2;
      reasons.push({
        id: "sybil",
        text: `${same.n} of the top wallets hold nearly the same amount, about ${pct(same.pct)} each (roughly ${money(same.value)}). The top 10 looks spread out because the supply was split evenly, not because that many people bought.`,
      });
    }
    const sent = transferred(input.holders, val);
    if (sent.length) {
      points += sent.length >= 2 ? 2 : 1;
      const h = sent[0];
      const bought = h.boughtUsd != null ? money(h.boughtUsd) : "almost nothing";
      const sold = h.soldUsd != null && h.soldUsd >= 1 ? `, and has sold ${money(h.soldUsd)}` : "";
      reasons.push({
        id: "transfer",
        text: sent.length === 1
          ? `One top holder has about ${money(h.value)} of this coin but only bought ${bought}${sold}. The rest was sent to that wallet, not bought.`
          : `${sent.length} top holders have far more of this coin than they ever bought. Those bags were sent in, not bought on the market.`,
      });
    }
  }

  const main = input.pools.reduce<RiskPool | null>((best, p) => (!best || p.reserveUsd > best.reserveUsd ? p : best), null);
  if (thinEnough && main) {
    const drained = input.pools
      .filter((p) => p.address !== main.address && p.reserveUsd < DRAIN_RESERVE && p.volume24h >= DRAIN_VOL)
      .sort((a, b) => b.volume24h - a.volume24h);
    if (drained.length) {
      points += 2;
      const d = drained[0];
      const left = d.reserveUsd < 10 ? "about $0" : money(d.reserveUsd);
      reasons.push({
        id: "drained",
        text: drained.length === 1
          ? `Another pool traded ${money(d.volume24h)} in the last day and now has ${left} left in it.`
          : `${drained.length} other pools traded ${money(drained.reduce((s, p) => s + p.volume24h, 0))} in the last day and now have almost nothing left.`,
      });
    }
    const n = main.buys24h + main.sells24h;
    const avg = n > 0 ? main.volume24h / n : Infinity;
    if (main.buys24h >= SKEW_BUYS && main.sells24h > 0 && main.buys24h >= SKEW_MULT * main.sells24h && avg < SKEW_AVG && age != null && age < 3 * DAY) {
      points += 1;
      reasons.push({
        id: "skew",
        text: `About ${commas(main.buys24h)} buys and ${commas(main.sells24h)} sells in the last day, around ${money(avg)} a trade. That many tiny buys is usually bots.`,
      });
    }
  }

  if (input.freezeAuthority === "yes") {
    points += 2;
    reasons.push({ id: "freeze", text: "Freeze authority is on. The creator can freeze your tokens so you can't move or sell them." });
  }

  if (points < 2 && !input.honeypot) return OK;

  if (age != null && age < AGE_FRESH && points >= 2) {
    reasons.push({ id: "age", text: `The main pool is only ${ageText(age)} old.` });
  }
  if (!input.hasSocials && val != null && val >= 1_000_000 && points >= 3) {
    reasons.push({ id: "socials", text: "No website, X, Telegram, or Discord is listed." });
  }
  if (input.mintAuthority === "yes" && points >= 2) {
    reasons.push({ id: "mint", text: "Mint authority is on. More tokens can be printed." });
  }

  const level: RiskLevel = points >= 5 || input.honeypot ? "scam" : points >= 3 ? "high" : "warn";
  const structural = reasons.some((r) => r.id === "inflated" || r.id === "thin" || r.id === "sybil" || r.id === "transfer" || r.id === "drained" || r.id === "skew");
  const manufactured = reasons.some((r) => r.id === "sybil" || r.id === "transfer" || r.id === "drained" || r.id === "skew");
  const headline = level === "scam" && manufactured
    ? { title: "Likely a scam", summary: "The market cap on screen doesn't match the money in the pool, and the holders or the trading look manufactured. Treat the price as fake." }
    : level === "scam" && structural
      ? { title: "Likely a scam", summary: "The market cap on screen is far above the cash in the pool. Treat that price as fake." }
    : level === "scam"
      ? { title: "Likely a scam", summary: "Selling may be blocked. Don't buy this, and don't count on getting out." }
      : level === "high"
        ? { title: "High risk", summary: "The market cap is far above the money actually in the pool. That price is easy to print and hard to sell into." }
        : { title: "Risk warning", summary: "Something here is off. Read this before you buy or try to sell." };

  return { level, title: headline.title, summary: headline.summary, reasons };
}
