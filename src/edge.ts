// The "quick read" on a coin: a one-line verdict and a possibly-linked-wallets check.
// Pure functions (no React) so they can be tested with plain data.

export type Trade = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };
type Win = { k: string; net: number; buyers: number; sellers: number; n: number; change: number | null };

const money = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `$${(a / 1e3).toFixed(1)}K` : `$${a.toFixed(0)}`;
  return n < 0 ? `−\u2060${s}` : s; // word joiner: never split "−" from the amount
};
const ago = (ms: number) => (ms < 60e3 ? "just now" : ms < 3600e3 ? `${Math.round(ms / 60e3)} min ago` : `${(ms / 3600e3).toFixed(1)}h ago`);

// ---------- possibly linked wallets ----------

export type Linked = {
  wallets: string[];
  bursts: number;            // separate times they bought together
  bought: number; sold: number; holding: number;
  status: "buying" | "selling" | "holding" | "sold";
  lastSellAgo: number | null; // ms since their latest sell
};

const BURST_MS = 2000;   // bought within 2 seconds of each other
const MIN_WALLETS = 3;   // at least 3 different wallets
const SAME_SIZE = 0.25;  // and similar bag sizes (within 25% of the group's middle size)

/**
 * Wallets that bought similar-size bags within the same couple of seconds. On busy coins plenty of
 * wallets buy in the same second by chance, so we also require the sizes to match, which bots and
 * one person splitting across wallets tend to do. It's a "may be linked" flag, not proof.
 */
export function findLinked(trades: Trade[], priceNow: number | null, now = Date.now()): Linked | null {
  const buys = trades.filter((x) => x.k === "b").sort((a, b) => a.t - b.t);
  const members = new Set<string>();
  let bursts = 0;
  for (let i = 0; i < buys.length; ) {
    let j = i;
    while (j + 1 < buys.length && buys[j + 1].t - buys[i].t <= BURST_MS) j++;
    const group = buys.slice(i, j + 1);
    i = j + 1;
    // one buy per wallet (its biggest) so a single wallet spamming doesn't count
    const per = new Map<string, number>();
    for (const g of group) per.set(g.w, Math.max(per.get(g.w) ?? 0, g.usd));
    if (per.size < MIN_WALLETS) continue;
    const sizes = [...per.values()].sort((a, b) => a - b);
    const mid = sizes[Math.floor(sizes.length / 2)];
    const alike = [...per].filter(([, v]) => mid > 0 && Math.abs(v - mid) / mid <= SAME_SIZE);
    if (alike.length < MIN_WALLETS || mid < 5) continue; // ignore dust-sized buys
    bursts++;
    for (const [w] of alike) members.add(w);
  }
  if (!members.size) return null;

  const wallets = [...members].slice(0, 30);
  const set = new Set(wallets);
  let bought = 0, sold = 0, tokens = 0, recentBuy = 0, recentSell = 0, lastSell = 0;
  for (const x of trades) {
    if (!set.has(x.w)) continue;
    const tok = x.p ? x.usd / x.p : 0;
    if (x.k === "b") { bought += x.usd; tokens += tok; if (now - x.t < 10 * 60e3) recentBuy += x.usd; }
    else { sold += x.usd; tokens -= tok; lastSell = Math.max(lastSell, x.t); if (now - x.t < 10 * 60e3) recentSell += x.usd; }
  }
  const holding = priceNow != null ? Math.max(0, tokens) * priceNow : 0;
  const status: Linked["status"] =
    recentSell > recentBuy && recentSell > 0 ? "selling"
    : recentBuy > 0 ? "buying"
    : holding < bought * 0.1 ? "sold"
    : "holding";
  return { wallets, bursts, bought, sold, holding, status, lastSellAgo: lastSell ? now - lastSell : null };
}

export function linkedText(l: Linked) {
  const head = `${l.wallets.length} wallets bought same-size bags within 2 seconds of each other${l.bursts > 1 ? ` (${l.bursts} times)` : ""}.`;
  const money3 = `Together: in ${money(l.bought)} · out ${money(l.sold)} · still holding about ${money(l.holding)}.`;
  const now =
    l.status === "selling" ? `They're selling now (last sell ${ago(l.lastSellAgo ?? 0)}).`
    : l.status === "buying" ? "They're still buying."
    : l.status === "sold" ? "They've mostly sold out."
    : "They're holding, not trading right now.";
  return { head, money: money3, now };
}

// ---------- one-line verdict ----------

export type Verdict = { tone: "good" | "warn" | "bad" | "neutral"; lines: string[] };

// ---------- same-transaction round trips ----------

/**
 * A wallet that buys AND sells the same coin inside one transaction. pump.fun's own site can't do that
 * (it needs a custom contract), and arbitrage can't happen inside one bonding curve, so it's trade-count
 * padding with near-zero false positives ("atomic wash trades", WT1 in Szwajcok et al., "Meme Coin
 * Factories", arXiv 2609.10246). Returns how many trades (legs) in the feed are part of one.
 */
export function sameTxRoundTrips(trades: Trade[]): number {
  const sides = new Map<string, number>(); // tx|wallet -> bit 1 = buy, bit 2 = sell
  for (const t of trades) { const k = `${t.tx}|${t.w}`; sides.set(k, (sides.get(k) ?? 0) | (t.k === "b" ? 1 : 2)); }
  let n = 0;
  for (const t of trades) if (sides.get(`${t.tx}|${t.w}`) === 3) n++;
  return n;
}

// ---------- red flags: wash trading, no real trading, airdropped holders ----------

/**
 * The wash-trading and same-transaction warnings from summed numbers, so the home feed can have the database
 * add them up instead of downloading every trade. n = trades, total/top5/roundTrip = USD volume (all, top 5
 * wallets, wallets ending within 15% of flat), sameTx = trades whose wallet also traded the other side in that tx.
 */
export function washFlags(o: { n: number; total: number; top5: number; roundTrip: number; sameTx: number; vol24: number | null; mcap: number | null }): string[] {
  const out: string[] = [];
  const ratio = o.vol24 != null && o.mcap ? o.vol24 / o.mcap : 0;
  let top5Share = o.n >= 200 && o.total > 0 ? o.top5 / o.total : 0;
  let roundTripShare = o.n >= 200 && o.total > 0 ? o.roundTrip / o.total : 0;
  const why: string[] = [];
  if (ratio >= 20) why.push(`24h volume is ${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(0)}× its market cap`);
  // market makers on big healthy coins also trade back and forth, so the wallet signals only count
  // when volume is already outsized for the coin's size (wash trading's whole point is fake volume)
  if (ratio < 3) { top5Share = 0; roundTripShare = 0; }
  if (top5Share >= 0.5) why.push(`5 wallets did ${Math.round(top5Share * 100)}% of the trading`);
  if (roundTripShare >= 0.5) why.push(`${Math.round(roundTripShare * 100)}% of volume is wallets buying and selling back and forth`);
  if (ratio >= 50 || why.length >= 2) { const t = why.join(". "); out.push(`${t[0].toUpperCase()}${t.slice(1)}.`); }
  // same-transaction buy+sell padding (a fact, counted straight from the trades)
  if (o.n >= 100 && o.sameTx / o.n >= 0.3)
    out.push(`${Math.round((o.sameTx / o.n) * 100)}% of trades are a wallet buying and selling in the same transaction (${o.sameTx.toLocaleString()} of ${o.n.toLocaleString()}). pump.fun's site can't do that.`);
  return out;
}

/**
 * Hard warnings that go at the top of the Quick read. Each needs a clear, explainable signal:
 *  - wash trading: 24h volume many times the market cap, and/or a handful of wallets doing most of the volume
 *    while buying and selling back and forth (round-trips) so they end up holding about the same.
 *  - dead: almost no money has changed hands, so there may be no one to sell to.
 *  - airdropped: far more holders than wallets that ever bought (we have every trade since launch),
 *    so most holders got tokens sent to them. Often used to fake "big names" in the top 10.
 */
export function redFlags(o: {
  trades: Trade[]; vol24: number | null; mcap: number | null; ageMs: number | null;
  holders: number | null; fromLaunch: boolean;
}): string[] {
  const out: string[] = [];
  const { trades, vol24, mcap, ageMs, holders } = o;

  // wash-trading inputs from the trades (same numbers the database can compute itself, see washFlags)
  let total = 0, top5 = 0, rt = 0;
  if (trades.length >= 200) {
    const by = new Map<string, { b: number; s: number }>();
    for (const t of trades) {
      const x = by.get(t.w) ?? { b: 0, s: 0 };
      if (t.k === "b") x.b += t.usd; else x.s += t.usd;
      by.set(t.w, x); total += t.usd;
    }
    top5 = [...by.values()].map((x) => x.b + x.s).sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + b, 0);
    // wallets that both bought and sold, ending within 15% of flat
    for (const x of by.values()) if (x.b > 0 && x.s > 0 && Math.abs(x.b - x.s) <= 0.15 * (x.b + x.s)) rt += x.b + x.s;
  }
  out.push(...washFlags({ n: trades.length, total, top5, roundTrip: rt, sameTx: trades.length >= 100 ? sameTxRoundTrips(trades) : 0, vol24, mcap }));

  // dead coin
  if (vol24 != null && vol24 < 1000 && (ageMs == null || ageMs > 30 * 60e3))
    out.push(`Only ${money(vol24)} traded in 24h.`);

  // airdropped holders
  if (o.fromLaunch && holders != null && holders >= 50) {
    const buyers = new Set(trades.filter((t) => t.k === "b").map((t) => t.w)).size;
    if (holders >= 3 * Math.max(1, buyers))
      out.push(`${holders.toLocaleString()} holders but only ${buyers} wallet${buyers === 1 ? "" : "s"} ever bought. The rest were sent their tokens.`);
  }
  return out;
}

export function verdict(o: {
  windows: Win[];              // 5m, 1h, 6h, 24h
  ageMs: number | null;        // how old the coin is
  top10Pct: number | null;     // % of supply held by the top 10 wallets
  holders7d: number | null;    // holder count change over 7 days (0.05 = +5%)
  linked: Linked | null;
  red?: string[];              // hard warnings from redFlags(), always shown first
}): Verdict {
  const bad: string[] = [], good: string[] = [], info: string[] = [];
  const red = o.red ?? [];
  const { ageMs, top10Pct, holders7d, linked } = o;

  if (ageMs != null && ageMs < 864e5) {
    const age = ageMs < 3600e3 ? `${Math.max(1, Math.round(ageMs / 60e3))} min` : `${Math.round(ageMs / 3600e3)}h`;
    bad.push(`Brand new (${age} old).`);
  }
  if (linked?.status === "selling") bad.push(`Possibly linked wallets are selling (${ago(linked.lastSellAgo ?? 0)}).`);
  if (top10Pct != null) {
    if (top10Pct >= 50) bad.push(`Top 10 wallets hold ${top10Pct.toFixed(1)}%.`);
    else if (top10Pct >= 30) info.push(`Top 10 wallets hold ${top10Pct.toFixed(1)}%.`);
    else good.push(`Top 10 wallets hold ${top10Pct.toFixed(1)}%.`);
  }
  const span = ageMs != null && ageMs < 7 * 864e5 ? "since launch" : "this week";
  if (holders7d != null) {
    if (holders7d >= 0.05) good.push(`Holders growing (+${(holders7d * 100).toFixed(0)}% ${span}).`);
    else if (holders7d <= -0.03) bad.push(`Holders leaving (${(holders7d * 100).toFixed(0)}% ${span}).`);
  }
  const h1 = o.windows.find((w) => w.k === "1h");
  if (h1 && h1.n >= 10) {
    if (h1.net > 0 && h1.buyers >= h1.sellers) good.push(`More buying than selling in the last hour (+\u2060${money(h1.net)}).`);
    else if (h1.net < 0) bad.push(`Sellers outweigh buyers in the last hour (${money(h1.net)}).`);
    else info.push(`Buying and selling about even in the last hour.`);
  }
  if (linked?.status === "buying") info.push(`Possibly linked wallets are still buying.`);

  const tone = red.length || bad.length >= 2 ? "bad" : bad.length === 1 ? "warn" : good.length ? "good" : "neutral";
  // most important first: red flags, warnings, then good news, then neutral facts
  return { tone, lines: [...red, ...[...bad, ...good, ...info].slice(0, red.length ? 2 : 3)] };
}
