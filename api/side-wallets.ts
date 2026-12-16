// GET /api/side-wallets?w=<wallet> — the "side wallet check" (the pattern Bubblemaps exposes by hand):
// a KOL's public wallet buys, other wallets the KOL controls buy in the SAME block or the block before,
// the KOL posts the callout, and the side wallets sell into the pump before the public wallet does.
//
// 1. The wallet's last 1000 transactions (Helius): every coin it bought, with the block (slot) of the buy.
// 2. For its 12 most recent coins: every transaction on that coin in the buy's block and the block before.
//    A wallet counts as a co-buyer only if it signed and paid for its own buy (so pools and programs don't count),
//    and not if it also sold in those same blocks (that's a sandwich bot, not a side wallet).
// 3. Wallets that co-bought on 2+ different coins are suspects. For the top 6: did they sell before the main
//    wallet did, and who funded them (the main wallet, or the same unnamed funder)?
// Copy-trade bots react to the main wallet's buy, so they land in LATER blocks and aren't counted.
// Costs ~10 Helius credits per call (~150-300 per check). Results are cached 6 hours.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { savedSideCheck, saveSideCheck } from "./_lib/db.js";
import { fundersFor } from "./_lib/funders.js";

export const maxDuration = 60;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// base currencies: getting these isn't "buying a coin"
const BASE = new Set([
  "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB",
]);

async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}
const history = async (addr: string, opts: Record<string, unknown>) => {
  const r = await rpc("getTransactionsForAddress", [addr, { transactionDetails: "full", encoding: "jsonParsed",
    maxSupportedTransactionVersion: 1, ...opts, filters: { status: "succeeded", ...(opts.filters as object ?? {}) } }]);
  return (Array.isArray(r) ? r : r?.data ?? []) as any[];
};
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");
const payer = (tx: any): string => keyOf(tx?.transaction?.message?.accountKeys?.[0]);
const when = (tx: any): number => (tx?.blockTime ?? 0) * 1000;

// per owner, per mint: how many tokens they gained (+) or lost (-) in this transaction
function deltas(tx: any): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmountString ?? b?.uiTokenAmount?.uiAmount ?? 0) || 0;
  const pre = new Map<number, { mint: string; owner: string; v: number }>();
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.owner) pre.set(b.accountIndex, { mint: b.mint, owner: b.owner, v: amt(b) });
  const add = (owner: string, mint: string, d: number) => {
    if (!d) return;
    const m = out.get(owner) ?? new Map<string, number>(); m.set(mint, (m.get(mint) ?? 0) + d); out.set(owner, m);
  };
  const seen = new Set<number>();
  for (const b of tx?.meta?.postTokenBalances ?? []) {
    if (!b.owner) continue;
    seen.add(b.accountIndex);
    add(b.owner, b.mint, amt(b) - (pre.get(b.accountIndex)?.v ?? 0));
  }
  for (const [i, p] of pre) if (!seen.has(i)) add(p.owner, p.mint, -p.v); // account closed: everything left
  return out;
}

type Buy = { mint: string; slot: number; at: number };
async function check(w: string) {
  const mine = await history(w, { sortOrder: "desc", limit: 1000 });
  const buys = new Map<string, Buy>();           // mint -> its most recent buy in this window
  const sells = new Map<string, number[]>();     // mint -> times this wallet sold it
  for (const tx of mine) {
    if (payer(tx) !== w) continue;
    for (const [mint, d] of deltas(tx).get(w) ?? []) {
      if (BASE.has(mint)) continue;
      if (d > 0 && !buys.has(mint)) buys.set(mint, { mint, slot: tx.slot, at: when(tx) });
      if (d < 0) sells.set(mint, [...(sells.get(mint) ?? []), when(tx)]);
    }
  }
  const coins = [...buys.values()].slice(0, 12);
  // first sale of each coin after its buy: when the "public" wallet took profit
  const mySell = (b: Buy) => Math.min(...(sells.get(b.mint) ?? []).filter((t) => t >= b.at), Infinity);

  const co = new Map<string, { mints: Set<string>; before: number; same: number; buyAt: Map<string, number> }>();
  let checked = 0;
  for (let i = 0; i < coins.length; i += 4) {
    await Promise.all(coins.slice(i, i + 4).map(async (b) => {
      const list = await history(b.mint, { sortOrder: "asc", limit: 300, filters: { slot: { gte: b.slot - 1, lte: b.slot } } }).catch(() => null);
      if (!list) return;
      checked++;
      const sold = new Set<string>();
      const got = new Map<string, number>(); // wallet -> slot of its buy
      for (const tx of list) {
        const p = payer(tx);
        if (!p || p === w) continue;
        const d = deltas(tx).get(p)?.get(b.mint) ?? 0;
        if (d > 0 && !got.has(p)) got.set(p, tx.slot);
        if (d < 0) sold.add(p);
      }
      for (const [p, slot] of got) {
        if (sold.has(p)) continue; // bought and sold around the same buy = sandwich/MEV bot
        const c = co.get(p) ?? { mints: new Set<string>(), before: 0, same: 0, buyAt: new Map() };
        c.mints.add(b.mint); c.buyAt.set(b.mint, slot);
        if (slot < b.slot) c.before++; else c.same++;
        co.set(p, c);
      }
    }));
  }

  const repeat = [...co.entries()].filter(([, c]) => c.mints.size >= 2).sort((a, b) => b[1].mints.size - a[1].mints.size || (b[1].before - a[1].before));
  const top = repeat.slice(0, 6);
  const funders = top.length ? await fundersFor([w, ...top.map(([x]) => x)]).catch(() => ({} as Record<string, any>)) : {};
  const myFunder = funders[w]?.funder && !funders[w]?.name ? funders[w].funder : null;

  const suspects = await Promise.all(top.map(async ([x, c]) => {
    // did it sell those shared coins before the main wallet did?
    let soldFirst = 0, compared = 0;
    const theirs = await history(x, { sortOrder: "desc", limit: 200 }).catch(() => []);
    for (const mint of c.mints) {
      const b = buys.get(mint)!;
      const mine1 = mySell(b);
      let their1 = Infinity;
      for (const tx of theirs) {
        if (payer(tx) !== x) continue;
        const d = deltas(tx).get(x)?.get(mint) ?? 0;
        if (d < 0 && when(tx) >= b.at) their1 = Math.min(their1, when(tx));
      }
      if (their1 === Infinity && mine1 === Infinity) continue;
      compared++;
      if (their1 < mine1) soldFirst++;
    }
    const f = funders[x];
    const fundedByMain = f?.funder === w;
    const sameFunder = !!myFunder && f?.funder === myFunder;
    // strong: money link, or rides along on 3+ coins AND exits before the main wallet on at least half
    // medium: rides along on 3+ coins and either exits first at least once or buys a block BEFORE the main wallet
    // copy: same block every time but never exits first = a fast copy-trade bot, not a side wallet
    const together = c.mints.size;
    const strength = fundedByMain || sameFunder || (together >= 3 && compared > 0 && soldFirst * 2 >= compared) ? "strong"
      : together >= 3 && (soldFirst >= 1 || c.before >= 1) ? "medium"
      : together >= 3 && soldFirst === 0 && c.before === 0 ? "copy" : "weak";
    return { w: x, together: c.mints.size, before: c.before, sameBlock: c.same, soldFirst, compared, fundedByMain, sameFunder, strength };
  }));

  // how many of the scanned transactions this wallet actually signed (the rest is spam/airdrops sent to it)
  const signed = mine.filter((tx) => payer(tx) === w).length;
  return {
    v: 3, w, at: Date.now(), signed, oldest: mine.length ? when(mine[mine.length - 1]) : null, coinsChecked: checked, coinsBought: buys.size, txScanned: mine.length,
    suspects: suspects.sort((a, b) => ["strong", "medium", "copy", "weak"].indexOf(a.strength) - ["strong", "medium", "copy", "weak"].indexOf(b.strength) || b.together - a.together),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const w = String(req.query.w ?? "");
  if (!B58.test(w)) return res.status(400).json({ error: "Pass a wallet address as ?w=" });
  try {
    let out: any = await savedSideCheck(w, 6);
    if (out?.v !== 3) out = null; // older results (200-transaction scan) are redone
    if (!out) { out = await check(w); await saveSideCheck(w, out); }
    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
