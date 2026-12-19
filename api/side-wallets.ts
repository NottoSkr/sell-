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
// Costs roughly 300-900 Helius credits per check, depending on how active the wallet is. Cached 6 hours.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { savedSideCheck, saveSideCheck } from "./_lib/db.js";
import { originChain } from "./_lib/funders.js";
import { cashLinks } from "./_lib/cashout.js";

export const maxDuration = 300;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// base currencies: getting these isn't "buying a coin"
const BASE = new Set([
  "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB",
]);

// retries when Helius says "too many requests" (deep scans make many calls), waiting a bit longer each time
async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  for (let tryNo = 0; ; tryNo++) {
    const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15000),
    });
    const j: any = r.status === 429 ? { error: { code: 429 } } : await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
    const busy = r.status === 429 || j.error?.code === 429 || j.error?.code === -32429;
    if (busy && tryNo < 4) { await new Promise((ok) => setTimeout(ok, 600 * 2 ** tryNo + Math.random() * 300)); continue; }
    if (j.error) throw new Error(j.error.message ?? "RPC error");
    return j.result;
  }
}
const history = async (addr: string, opts: Record<string, unknown>) => {
  const r = await rpc("getTransactionsForAddress", [addr, { transactionDetails: "full", encoding: "jsonParsed",
    maxSupportedTransactionVersion: 1, ...opts, filters: { status: "succeeded", ...(opts.filters as object ?? {}) } }]);
  return (Array.isArray(r) ? r : r?.data ?? []) as any[];
};
// the same, following Helius' page token back through older transactions, up to `pages` calls
async function historyPages(addr: string, opts: Record<string, unknown>, pages: number) {
  const all: any[] = [];
  let token: string | null = null;
  for (let i = 0; i < pages; i++) {
    const r: any = await rpc("getTransactionsForAddress", [addr, { transactionDetails: "full", encoding: "jsonParsed",
      maxSupportedTransactionVersion: 1, ...opts, filters: { status: "succeeded", ...(opts.filters as object ?? {}) },
      ...(token ? { paginationToken: token } : {}) }]);
    const list = (Array.isArray(r) ? r : r?.data ?? []) as any[];
    all.push(...list);
    token = Array.isArray(r) ? null : r?.paginationToken ?? null;
    if (!token || list.length < 1000) break;
  }
  return all;
}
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
type Hop = import("./_lib/funders.js").Hop;

// Big KOL wallets get so much spam (airdrops, dust) that their last 1000 transactions can cover under an hour.
// Spam only ever comes IN, so the deep scan starts from tokens the wallet sent OUT (its sells), which
// spam can't reach and which go back weeks. For each coin it sold, it then looks up that coin's first
// incoming transfer to the wallet (its buy). The plain recent window still catches coins not sold yet.
async function findBuys(w: string) {
  const buys = new Map<string, Buy>();         // mint -> buy (earliest one we found)
  const sells = new Map<string, number[]>();   // mint -> times this wallet sold it
  const note = (mint: string, b: Buy) => { const x = buys.get(mint); if (!x || b.slot < x.slot) buys.set(mint, b); };
  const read = (tx: any) => {
    if (payer(tx) !== w) return;
    for (const [mint, d] of deltas(tx).get(w) ?? []) {
      if (BASE.has(mint)) continue;
      if (d > 0) note(mint, { mint, slot: tx.slot, at: when(tx) });
      if (d < 0) sells.set(mint, [...(sells.get(mint) ?? []), when(tx)]);
    }
  };
  const [recent, out] = await Promise.all([
    history(w, { sortOrder: "desc", limit: 1000 }),
    // 4 pages = up to 4,000 of its own trades (a very active trader does ~1,000 a day)
    historyPages(w, { sortOrder: "desc", limit: 1000, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } }, 4).catch(() => [] as any[]),
  ]);
  recent.forEach(read); out.forEach(read);
  // coins sold, newest sale first, whose buy wasn't in what we read: find the buy directly
  const lastSale = (m: string) => Math.max(...(sells.get(m) ?? [0]));
  const missing = [...sells.keys()].filter((m) => !buys.has(m)).sort((x, y) => lastSale(y) - lastSale(x)).slice(0, 24);
  for (let i = 0; i < missing.length; i += 4) {
    await Promise.all(missing.slice(i, i + 4).map(async (mint) => {
      const got = await history(w, { sortOrder: "asc", limit: 5, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "in", mint } } }).catch(() => []);
      got.forEach(read);
    }));
  }
  const signedRecent = recent.filter((tx) => payer(tx) === w).length;
  const oldest = (l: any[]) => (l.length ? when(l[l.length - 1]) : null);
  const signedOut = out.filter((tx) => payer(tx) === w).length;
  return { buys, sells, scan: { recent: recent.length, signedRecent, recentFrom: oldest(recent), sellTx: out.length, signedOut, sellsFrom: oldest(out) } };
}

async function check(w: string) {
  const { buys, sells, scan } = await findBuys(w);
  // the coins to test: most recent buys first, preferring ones it also sold (the dump pattern)
  const coins = [...buys.values()].sort((x, y) => (sells.has(y.mint) ? 1 : 0) - (sells.has(x.mint) ? 1 : 0) || y.at - x.at).slice(0, 24);
  const mySell = (b: Buy) => Math.min(...(sells.get(b.mint) ?? []).filter((t) => t >= b.at), Infinity);

  const co = new Map<string, { mints: Set<string>; before: number; same: number }>();
  // token handoffs (Bubblemaps' Cupsey pattern): wallets that buy a coin and SEND it to other wallets for free,
  // and the wallets that receive it, in the ~2 minutes before this wallet's buy; then whether receivers sold
  // into the minute after its buy. A handoff can't happen between strangers.
  const ring = new Map<string, { coins: Set<string>; gave: number; got: number; soldAfter: number; withMain: boolean }>();
  const ringAdd = (x: string, mint: string, k: "gave" | "got" | "soldAfter", withMain = false) => {
    const e = ring.get(x) ?? { coins: new Set<string>(), gave: 0, got: 0, soldAfter: 0, withMain: false };
    e.coins.add(mint); e[k]++; e.withMain ||= withMain; ring.set(x, e);
  };
  const solIn = (tx: any, x: string) => {
    const keys = (tx?.transaction?.message?.accountKeys ?? []).map((k: any) => (typeof k === "string" ? k : k?.pubkey));
    const i = keys.indexOf(x);
    return i < 0 ? 0 : ((tx.meta?.postBalances?.[i] ?? 0) - (tx.meta?.preBalances?.[i] ?? 0)) / 1e9;
  };
  let checked = 0;
  for (let i = 0; i < coins.length; i += 3) {
    await Promise.all(coins.slice(i, i + 3).map(async (b) => {
      // two reads: the exact buy blocks (co-buyers), and ~2 minutes before to ~1 minute after (handoffs, sells)
      const [list, wide] = await Promise.all([
        history(b.mint, { sortOrder: "asc", limit: 300, filters: { slot: { gte: b.slot - 1, lte: b.slot } } }).catch(() => null),
        history(b.mint, { sortOrder: "desc", limit: 1000, filters: { slot: { gte: b.slot - 300, lte: b.slot + 150 } } }).catch(() => [] as any[]),
      ]);
      if (!list) return;
      checked++;
      const receivers = new Set<string>();
      for (const tx of [...wide].sort((x, y) => x.slot - y.slot)) {
        const signers: string[] = (tx?.transaction?.message?.accountKeys ?? []).filter((k: any) => typeof k === "object" && k?.signer).map((k: any) => k.pubkey);
        const d = deltas(tx);
        for (const g of signers) {
          const out = d.get(g)?.get(b.mint) ?? 0;
          if (out >= 0 || solIn(tx, g) > 0.001) continue; // not sending, or got paid (a sale)
          for (const [to, m] of d) if (to !== g && (m.get(b.mint) ?? 0) > 0 && solIn(tx, to) <= 0.001) {
            if (tx.slot > b.slot) continue; // only handoffs before the buy count as the setup
            ringAdd(g, b.mint, "gave", to === w); ringAdd(to, b.mint, "got", g === w); receivers.add(to);
          }
        }
        // a receiver selling (getting SOL for the coin) after this wallet's buy
        if (tx.slot >= b.slot) for (const x of signers) if (receivers.has(x) && (d.get(x)?.get(b.mint) ?? 0) < 0 && solIn(tx, x) > 0.001) ringAdd(x, b.mint, "soldAfter");
      }
      const sold = new Set<string>();
      const got = new Map<string, number>();
      for (const tx of list) {
        const p = payer(tx);
        if (!p || p === w) continue;
        const d = deltas(tx).get(p)?.get(b.mint) ?? 0;
        if (d > 0 && !got.has(p)) got.set(p, tx.slot);
        if (d < 0) sold.add(p);
      }
      for (const [p, slot] of got) {
        if (sold.has(p)) continue; // bought and sold around the same buy = sandwich/MEV bot
        const c = co.get(p) ?? { mints: new Set<string>(), before: 0, same: 0 };
        c.mints.add(b.mint);
        if (slot < b.slot) c.before++; else c.same++;
        co.set(p, c);
      }
    }));
  }

  const repeat = [...co.entries()].filter(([, c]) => c.mints.size >= 2).sort((a, b) => b[1].mints.size - a[1].mints.size || b[1].before - a[1].before);
  const top = repeat.slice(0, 6);
  // where the money came from, up to 3 steps back, for the main wallet and every suspect
  const [mine, ...theirs] = await Promise.all([w, ...top.map(([x]) => x)].map((x) => originChain(x).catch(() => [] as Hop[])));
  const linkable = (h: Hop) => !h.hub && !h.name;
  const myTrail = new Set(mine.filter(linkable).map((h) => h.addr));

  const suspects = await Promise.all(top.map(async ([x, c], i) => {
    let soldFirst = 0, compared = 0;
    const hist = await history(x, { sortOrder: "desc", limit: 1000, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } }).catch(() => []);
    for (const mint of c.mints) {
      const b = buys.get(mint)!;
      const mine1 = mySell(b);
      let their1 = Infinity;
      for (const tx of hist) {
        if (payer(tx) !== x) continue;
        const d = deltas(tx).get(x)?.get(mint) ?? 0;
        if (d < 0 && when(tx) >= b.at) their1 = Math.min(their1, when(tx));
      }
      if (their1 === Infinity && mine1 === Infinity) continue;
      compared++;
      if (their1 < mine1) soldFirst++;
    }
    const trail = theirs[i] ?? [];
    // money links: the main wallet funded it (any step back), it funded the main wallet, or both trace to the
    // same wallet that isn't an exchange/hub
    const fundedByMain = trail.some((h) => h.addr === w);
    const fundedMain = mine.some((h) => h.addr === x);
    const shared = trail.find((h) => linkable(h) && myTrail.has(h.addr))?.addr ?? null;
    const together = c.mints.size;
    const money = fundedByMain || fundedMain || !!shared;
    // strong = a money link, the only thing that proves the same owner. Trading together and selling first
    // without one is "medium": fast snipers and copy bots can look like that too.
    const strength = money ? "strong"
      : together >= 3 && (soldFirst >= 1 || c.before >= 1) ? "medium"
      : together >= 3 && soldFirst === 0 && c.before === 0 ? "copy" : "weak";
    return { w: x, together, before: c.before, sameBlock: c.same, soldFirst, compared, fundedByMain, fundedMain, sameFunder: !!shared, sharedOrigin: shared, trail, strength };
  }));

  // the handoff ring: wallets giving or receiving this wallet's coins for free on 2+ coins, or any handoff with it
  const ringList = [...ring.entries()].filter(([x, e]) => x !== w && (e.coins.size >= 2 || e.withMain))
    .sort((a, b) => Number(b[1].withMain) - Number(a[1].withMain) || b[1].coins.size - a[1].coins.size).slice(0, 10)
    .map(([x, e]) => ({ w: x, coins: e.coins.size, gave: e.gave, got: e.got, soldAfter: e.soldAfter, withMain: e.withMain }));
  // money between them (both directions) and shared personal deposit addresses: this wallet, its top suspects and the ring
  const cashSet = [...new Set([w, ...suspects.slice(0, 4).map((s) => s.w), ...ringList.slice(0, 4).map((r) => r.w)])];
  const cash = await cashLinks(cashSet).catch(() => null);
  const cashFor = (x: string) => (cash?.links ?? []).filter((l) => (l.a === x && l.b === w) || (l.b === x && l.a === w));
  for (const s of suspects as any[]) {
    const l = cashFor(s.w);
    if (l.length) { s.cash = l.map((k) => (k.direct ? "sent SOL to each other" : k.deposit ? "same deposit address" : "sent SOL to the same private wallet")); s.strength = "strong"; }
  }
  const rank = ["strong", "medium", "copy", "weak"];
  return {
    v: 11, w, at: Date.now(), coinsChecked: checked,
    ring: ringList.map((r) => ({ ...r, cash: cashFor(r.w).map((k) => (k.direct ? "sent SOL to each other" : k.deposit ? "same deposit address" : "sent SOL to the same private wallet")) })),
    ringLinks: (cash?.links ?? []).filter((l) => l.a !== w && l.b !== w).length, coinsBought: buys.size, coinsSold: sells.size, ...scan,
    // older fields the app still reads
    signed: scan.signedRecent, oldest: scan.sellsFrom ?? scan.recentFrom, txScanned: scan.recent + scan.sellTx,
    origin: mine,
    suspects: suspects.sort((a, b) => rank.indexOf(a.strength) - rank.indexOf(b.strength) || b.together - a.together),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const w = String(req.query.w ?? "");
  if (!B58.test(w)) return res.status(400).json({ error: "Pass a wallet address as ?w=" });
  try {
    let out: any = await savedSideCheck(w, 6);
    if (out?.v !== 11) out = null; // older results (shallow scan) are redone
    if (!out) { out = await check(w); await saveSideCheck(w, out); }
    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
