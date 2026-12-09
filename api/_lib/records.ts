// Wallet track records from the trades coinfyi has saved.
// Honest limits: only trades coinfyi has seen (main pool of coins people opened or that were trending,
// since Dec 3 2026). Coins still held are valued at the latest price coinfyi saw.
import { setup, sql } from "./db.js";

export type CoinResult = {
  mint: string; symbol: string | null; image: string | null;
  bought: number; sold: number; pnl: number; holdingUsd: number;
  matchedSold: number; earlierSold: number; // earlierSold = sales of tokens bought before coinfyi was watching
  full?: boolean; // lifetime numbers from CoinGecko's trader list (saved in wallet_coin)
  buys: number; sells: number; holdMin: number | null; early: boolean; lastAt: string;
};
export type WalletRecord = {
  wallet: string; coins: number; wins: number; losses: number; pnl: number;
  earlyBuys: number; medianHoldMin: number | null; flips: number; trades: number;
  best: CoinResult | null; worst: CoinResult | null; firstSeen: string | null;
};

// a result within $1 either way counts as breaking even, not a win or a loss
const EVEN = 1;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Per wallet, per coin results. `detail` keeps the coin list (wallet page); badges only need totals. */
export async function records(wallets: string[]): Promise<Map<string, { rec: WalletRecord; coins: CoinResult[] }>> {
  const out = new Map<string, { rec: WalletRecord; coins: CoinResult[] }>();
  if (!sql || !wallets.length) return out;
  await setup(); // make sure the tables exist before reading
  const rows: any[] = await sql.query(
    `WITH t AS (SELECT * FROM trades WHERE wallet = ANY($1::text[])),
     raw AS (
       SELECT wallet, mint,
         coalesce(sum(usd) FILTER (WHERE side = 'b'), 0) AS bought,
         coalesce(sum(usd) FILTER (WHERE side = 's'), 0) AS sold,
         coalesce(sum(usd / price) FILTER (WHERE side = 'b' AND price > 0), 0) AS tok_in,
         coalesce(sum(usd / price) FILTER (WHERE side = 's' AND price > 0), 0) AS tok_out,
         count(*) FILTER (WHERE side = 'b') AS buys,
         count(*) FILTER (WHERE side = 's') AS sells,
         min(at) FILTER (WHERE side = 'b') AS first_buy,
         min(at) FILTER (WHERE side = 's') AS first_sell,
         min(age_h) FILTER (WHERE side = 'b') AS entry_age,
         min(at) AS first_at, max(at) AS last_at
       FROM t GROUP BY wallet, mint),
     both_ AS (
       SELECT * FROM raw
       UNION ALL
       SELECT wallet, mint, bought, sold, tok_in, tok_out, buys, sells, first_buy, first_sell, entry_age, first_at, last_at
       FROM wallet_coin_seen WHERE wallet = ANY($1::text[])),
     per AS (
       SELECT wallet, mint, sum(bought) AS bought, sum(sold) AS sold, sum(tok_in) AS tok_in, sum(tok_out) AS tok_out,
         sum(buys) AS buys, sum(sells) AS sells, min(first_buy) AS first_buy, min(first_sell) AS first_sell,
         min(entry_age) AS entry_age, min(first_at) AS first_at, max(last_at) AS last_at
       FROM both_ GROUP BY wallet, mint),
     last AS (
       SELECT DISTINCT ON (mint) mint, price FROM trades
       WHERE mint IN (SELECT mint FROM per) AND price > 0 ORDER BY mint, at DESC)
     SELECT per.*, coalesce(last.price, tokens.last_price) AS last_price, tokens.symbol, tokens.image
     FROM per LEFT JOIN last USING (mint) LEFT JOIN tokens USING (mint)`,
    [wallets],
  );

  // lifetime numbers saved from CoinGecko's trader lists
  const life: any[] = await sql.query(
    `SELECT wc.*, tokens.symbol, tokens.image FROM wallet_coin wc LEFT JOIN tokens USING (mint) WHERE wc.wallet = ANY($1::text[])`,
    [wallets],
  ).catch(() => []);
  const lifeOf = new Map<string, any>();
  for (const l of life) lifeOf.set(`${l.wallet}|${l.mint}`, l);

  const byWallet = new Map<string, any[]>();
  for (const r of rows) byWallet.set(r.wallet, [...(byWallet.get(r.wallet) ?? []), r]);

  // wallets we only know from CoinGecko's lists still get a record
  for (const l of life) if (!byWallet.has(l.wallet)) byWallet.set(l.wallet, []);

  for (const [wallet, list] of byWallet) {
    const coins: CoinResult[] = [];
    for (const r of list) {
      const bought = Number(r.bought), sold = Number(r.sold), tin = Number(r.tok_in), tout = Number(r.tok_out);
      if (Number(r.buys) === 0) continue; // only sells seen: we didn't see the buy, so no result
      // Sold more than we saw bought? Only count the share of the sale that matches what we saw bought.
      const matchedSold = tout > tin && tout > 0 ? sold * (tin / tout) : sold;
      const left = Math.max(0, tin - tout);
      const holdingUsd = left * (Number(r.last_price) || 0);
      const pnl = matchedSold + holdingUsd - bought;
      const fb = r.first_buy ? Date.parse(r.first_buy) : 0, fs = r.first_sell ? Date.parse(r.first_sell) : 0;
      coins.push({
        mint: r.mint, symbol: r.symbol ?? null, image: r.image ?? null,
        bought, sold, pnl, holdingUsd, buys: Number(r.buys), sells: Number(r.sells),
        matchedSold, earlierSold: Math.max(0, sold - matchedSold),
        holdMin: fb && fs && fs >= fb ? (fs - fb) / 60000 : null,
        early: r.entry_age != null && Number(r.entry_age) < 1,
        lastAt: new Date(r.last_at).toISOString(),
      });
    }
    // swap in lifetime numbers where we have them; add coins we only know from CoinGecko's lists
    const seen = new Set<string>();
    for (const c of coins) {
      const l = lifeOf.get(`${wallet}|${c.mint}`);
      seen.add(c.mint);
      if (!l) continue;
      Object.assign(c, { full: true, bought: +l.bought, sold: +l.sold, matchedSold: +l.sold, earlierSold: 0,
        pnl: +l.realized + +l.unrealized, buys: +l.buys, sells: +l.sells, holdingUsd: l.balance > 0 ? c.holdingUsd : 0 });
    }
    for (const l of life) {
      if (l.wallet !== wallet || seen.has(l.mint)) continue;
      coins.push({ mint: l.mint, symbol: l.symbol ?? null, image: l.image ?? null, full: true,
        bought: +l.bought, sold: +l.sold, matchedSold: +l.sold, earlierSold: 0, pnl: +l.realized + +l.unrealized,
        holdingUsd: 0, buys: +l.buys, sells: +l.sells, holdMin: null, early: false, lastAt: new Date(l.fetched_at).toISOString() });
    }
    coins.sort((a, b) => b.pnl - a.pnl);
    const holds = coins.map((c) => c.holdMin).filter((x): x is number => x != null);
    const firstSeen = list.reduce((m: string | null, r) => (!m || r.first_at < m ? r.first_at : m), null);
    out.set(wallet, {
      coins,
      rec: {
        wallet,
        coins: coins.length,
        wins: coins.filter((c) => c.pnl >= EVEN).length,
        losses: coins.filter((c) => c.pnl <= -EVEN).length,
        pnl: coins.reduce((s, c) => s + c.pnl, 0),
        earlyBuys: coins.filter((c) => c.early).length,
        medianHoldMin: median(holds),
        flips: holds.length,
        trades: list.reduce((s, r) => s + Number(r.buys) + Number(r.sells), 0),
        best: coins.length && coins[0].pnl >= EVEN ? coins[0] : null,
        worst: coins.length && coins[coins.length - 1].pnl <= -EVEN ? coins[coins.length - 1] : null,
        firstSeen: firstSeen ? new Date(firstSeen).toISOString() : null,
      },
    });
  }
  return out;
}
