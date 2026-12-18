// GET /api/bundle?mint=<coin>[&with=<wallet>,<wallet>] — "was this launch bundled, and by who?"
// 1. The coin's first transactions (oldest first): the creator, and every wallet that bought in the creation
//    block or the 4 blocks after it, with the share of supply each got.
// 2. Where each of those wallets got its money, up to 3 steps back (exchanges and busy hubs stop the trail
//    and never count as a link, since thousands of people withdraw from the same exchange).
// 3. Groups: wallets joined by money (one funded the other, or both trace to the same private wallet).
//    A group holding a big share at launch is what a bundle is, proven by money and not by timing alone.
// `with` adds up to 4 more wallets (a KOL's known wallets) to check against the groups.
// 4. Where they cash out (api/_lib/cashout.ts): sending to each other or to the same personal deposit address.
// Costs roughly 2,000-5,000 Helius credits the first time; saved for good after that (a launch never changes).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { originChain, type Hop } from "./_lib/funders.js";
import { savedBundle, saveBundle } from "./_lib/db.js";
import { cashLinks } from "./_lib/cashout.js";

export const maxDuration = 300;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WINDOW = 4; // blocks after the creation block that still count as "at launch"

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
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");
const payer = (tx: any): string => keyOf(tx?.transaction?.message?.accountKeys?.[0]);

function gains(tx: any, mint: string): Map<string, number> {
  const out = new Map<string, number>();
  const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmountString ?? b?.uiTokenAmount?.uiAmount ?? 0) || 0;
  const pre = new Map<number, number>();
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.mint === mint) pre.set(b.accountIndex, amt(b));
  for (const b of tx?.meta?.postTokenBalances ?? []) {
    if (b.mint !== mint || !b.owner) continue;
    const d = amt(b) - (pre.get(b.accountIndex) ?? 0);
    if (d > 0) out.set(b.owner, (out.get(b.owner) ?? 0) + d);
  }
  return out;
}

async function check(mint: string, extra: string[]) {
  const [firstR, supplyR] = await Promise.all([
    rpc("getTransactionsForAddress", [mint, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder: "asc", limit: 1, filters: { status: "succeeded" } }]),
    rpc("getTokenSupply", [mint]).catch(() => null),
  ]);
  const created = (Array.isArray(firstR) ? firstR : firstR?.data ?? [])[0];
  if (!created) return null;
  const slot = created.slot as number;
  const dev = payer(created);
  const supply = Number(supplyR?.value?.uiAmount) || 1e9;
  const r = await rpc("getTransactionsForAddress", [mint, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder: "asc", limit: 1000,
    filters: { status: "succeeded", slot: { gte: slot, lte: slot + WINDOW } } }]);
  const early: any[] = Array.isArray(r) ? r : r?.data ?? [];

  // who bought at launch, and how much (the buyer is whoever signed and paid; pools and programs don't sign)
  const bought = new Map<string, { got: number; slot: number }>();
  for (const tx of early) {
    const p = payer(tx);
    const g = gains(tx, mint).get(p) ?? 0;
    if (!p || g <= 0) continue;
    const b = bought.get(p) ?? { got: 0, slot: tx.slot };
    b.got += g; bought.set(p, b);
  }
  const buyers = [...bought.entries()].sort((a, b) => b[1].got - a[1].got).slice(0, 24);
  if (!bought.has(dev)) buyers.unshift([dev, { got: 0, slot }]);

  const wallets = [...new Set([...buyers.map(([w]) => w), ...extra])];
  const trails = new Map<string, Hop[]>();
  for (let i = 0; i < wallets.length; i += 4) {
    const part = wallets.slice(i, i + 4);
    const got = await Promise.all(part.map((w) => originChain(w).catch(() => [] as Hop[])));
    part.forEach((w, j) => trails.set(w, got[j]));
  }

  // group wallets joined by money: one funded the other (any step back), or both trace to the same private wallet
  const parent = new Map(wallets.map((w) => [w, w]));
  const find = (w: string): string => { let x = w; while (parent.get(x) !== x) x = parent.get(x)!; return x; };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) parent.set(x, y); };
  const why = new Map<string, string>(); // wallet -> how it's linked
  const linkable = (h: Hop) => !h.hub && !h.name;
  const owner = new Map<string, string>(); // trail address -> first wallet seen with it
  for (const w of wallets) {
    for (const h of trails.get(w) ?? []) {
      if (wallets.includes(h.addr)) { join(w, h.addr); why.set(w, `funded by ${h.addr === dev ? "the creator" : "another launch wallet"}`); }
      if (!linkable(h)) continue;
      const o = owner.get(h.addr);
      if (o && o !== w) { join(w, o); why.set(w, why.get(w) ?? "same money source"); why.set(o, why.get(o) ?? "same money source"); }
      else owner.set(h.addr, w);
    }
  }
  // 4. where they cash out: sending to each other, or to the same personal deposit address (survives exchanges)
  const cash = await cashLinks(wallets).catch(() => null);
  for (const l of cash?.links ?? []) {
    join(l.a, l.b);
    const how = l.direct ? "sent money straight to another of these wallets"
      : l.deposit ? `same personal deposit address${l.exchange && !l.exchange.startsWith("an ") ? ` (${l.exchange})` : ""}` : "sent money to the same private wallet";
    why.set(l.a, why.get(l.a) ?? how); why.set(l.b, why.get(l.b) ?? how);
  }
  const pct = (v: number) => (v / supply) * 100;
  const groupsMap = new Map<string, string[]>();
  for (const w of wallets) { const g = find(w); groupsMap.set(g, [...(groupsMap.get(g) ?? []), w]); }
  const groups = [...groupsMap.values()].filter((g) => g.length >= 2).map((g) => {
    const shared = [...new Set(g.flatMap((w) => (trails.get(w) ?? []).filter(linkable).map((h) => h.addr)))]
      .filter((a) => g.filter((w) => (trails.get(w) ?? []).some((h) => h.addr === a)).length >= 2 || g.includes(a));
    const cashVia = [...new Set((cash?.links ?? []).filter((l) => g.includes(l.a) && g.includes(l.b) && !l.direct).map((l) => l.via))];
    return {
      wallets: g, withDev: g.includes(dev), withExtra: g.filter((w) => extra.includes(w)),
      pct: g.reduce((s, w) => s + pct(bought.get(w)?.got ?? 0), 0), sources: shared.slice(0, 4),
      cashOut: cashVia.slice(0, 4).map((a) => ({ addr: a, deposit: !!cash?.places[a]?.deposit, exchange: cash?.places[a]?.exchange ?? null })),
      direct: (cash?.links ?? []).some((l) => l.direct && g.includes(l.a) && g.includes(l.b)),
    };
  }).sort((a, b) => b.pct - a.pct);

  return {
    v: 4, mint, at: Date.now(), createdAt: (created.blockTime ?? 0) * 1000, slot, dev, window: WINDOW,
    buyersAtLaunch: bought.size,
    launchPct: [...bought.values()].reduce((s, b) => s + pct(b.got), 0),
    buyers: buyers.map(([w, b]) => ({ w, pct: pct(b.got), block: b.slot - slot, why: why.get(w) ?? null, group: groups.findIndex((g) => g.wallets.includes(w)), trail: trails.get(w) ?? [] })),
    extra: extra.map((w) => ({ w, group: groups.findIndex((g) => g.wallets.includes(w)), trail: trails.get(w) ?? [] })),
    groups, cashChecked: !!cash, sendsRead: cash?.sends ?? {},
    // every money link found through cash-outs, so anyone can check it
    cashLinks: (cash?.links ?? []).map((l) => ({ ...l, senders: l.direct ? null : cash?.places[l.via]?.senders ?? null })),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Pass a coin address as ?mint=" });
  const extra = String(req.query.with ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 4);
  const key = `${mint}|${[...extra].sort().join(",")}`;
  try {
    let out: any = await savedBundle(key);
    if (out?.v !== 4) out = null; // older results: no cash-out check, or could treat Binance wallets as private links
    if (!out) {
      out = await check(mint, extra);
      if (!out) return res.status(404).json({ error: "Couldn't find that coin's launch." });
      await saveBundle(key, out);
    }
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
