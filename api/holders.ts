// GET /api/holders?mint=<token>&pool=<main pool>
// Top 10 holders read straight from the chain (plus each one's buys/sells/PnL on this coin from CoinGecko) (Helius RPC), so the list matches what pump.fun and
// Solscan show right now. CoinGecko's top-holders list can lag on fast new coins; it's the fallback.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

// Per-holder trading on this coin, from CoinGecko (include_pnl_details). Any field can be null.
type Flow = { boughtTok: number | null; soldTok: number | null; boughtUsd: number | null; soldUsd: number | null };
type Pnl = { avgBuy: number | null; buys: number | null; sells: number | null; unreal: number | null; real: number | null } & Flow;
const NO_FLOW: Flow = { boughtTok: null, soldTok: null, boughtUsd: null, soldUsd: null };
const pnlOf = (h: any, f?: Flow): Pnl | null => {
  const p: Pnl = { avgBuy: num(h.average_buy_price_usd), buys: num(h.total_buy_count), sells: num(h.total_sell_count), unreal: num(h.unrealized_pnl_usd), real: num(h.realized_pnl_usd), ...(f ?? NO_FLOW) };
  return Object.values(p).some((v) => v != null) ? p : null;
};
// how much each wallet bought and sold (tokens and USD): top_holders doesn't have it, top_traders does
async function flowsOf(mint: string): Promise<Map<string, Flow>> {
  const out = new Map<string, Flow>();
  const j: any = await cg(`/tokens/${mint}/top_traders?traders=50&sort=token_balance_desc`).catch(() => null);
  for (const t of j?.data?.attributes?.traders ?? []) {
    out.set(t.address, { boughtTok: num(t.total_buy_token_amount), soldTok: num(t.total_sell_token_amount), boughtUsd: num(t.total_buy_usd), soldUsd: num(t.total_sell_usd) });
  }
  return out;
}
// 40 is CoinGecko's max on Solana; asking for more than 10 lets us match chain-order holders that CoinGecko ranks lower
const CG_HOLDERS = `?holders=40&include_pnl_details=true`;
// if CoinGecko refuses the PnL version, still get the plain list (labels)
const cgHolders = (mint: string) => cg(`/tokens/${mint}/top_holders${CG_HOLDERS}`).catch(() => cg(`/tokens/${mint}/top_holders`));

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

async function rpc(method: string, params: unknown[]) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? ""), pool = String(req.query.pool ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });

  try {
    const [largest, supply] = await Promise.all([
      rpc("getTokenLargestAccounts", [mint, { commitment: "confirmed" }]),
      rpc("getTokenSupply", [mint, { commitment: "confirmed" }]),
    ]);
    const total = Number(supply?.value?.uiAmountString ?? supply?.value?.uiAmount);
    const accts: { address: string; amount: number }[] = (largest?.value ?? [])
      .map((a: any) => ({ address: a.address, amount: Number(a.uiAmountString ?? a.uiAmount) }))
      .filter((a: any) => a.amount > 0);
    if (!accts.length || !(total > 0)) throw new Error("no holders");

    // token account → the wallet that owns it
    const info = await rpc("getMultipleAccounts", [accts.map((a) => a.address), { encoding: "jsonParsed", commitment: "confirmed" }]);
    const byOwner = new Map<string, number>();
    accts.forEach((a, i) => {
      const owner = info?.value?.[i]?.data?.parsed?.info?.owner ?? a.address;
      byOwner.set(owner, (byOwner.get(owner) ?? 0) + a.amount);
    });

    // names CoinGecko already knows (LP, exchanges, known wallets) + each holder's trading on this coin
    const [cgList, flows]: [any, Map<string, Flow>] = await Promise.all([cgHolders(mint).catch(() => null), flowsOf(mint)]);
    const labels = new Map<string, string>(), pnl = new Map<string, Pnl>();
    for (const h of cgList?.data?.attributes?.holders ?? []) {
      // CoinGecko sometimes tags ordinary wallets as "LP"; only the coin's own pool gets that tag here
      if (h.label && !/^lp$/i.test(String(h.label).trim())) labels.set(h.address, h.label);
      const p = pnlOf(h, flows.get(h.address)); if (p) pnl.set(h.address, p);
    }
    // holders CoinGecko's top_holders missed but top_traders has
    for (const [w, f] of flows) if (!pnl.has(w)) { const p = pnlOf({}, f); if (p) pnl.set(w, p); }

    const ranked = [...byOwner.entries()].sort((a, b) => b[1] - a[1]);
    // "top 10 hold X%" means real holders: the pool's own tokens (bonding curve or AMM vault) don't count,
    // like pump.fun and Solscan's holder views
    const top10Pct = ranked.filter(([w]) => w !== pool).slice(0, 10).reduce((s, [, a]) => s + (a / total) * 100, 0);
    const rows = ranked.slice(0, 10)
      .map(([w, amount], i) => ({
        rank: i + 1, w, amount, pct: (amount / total) * 100,
        label: w === pool ? "LP" : labels.get(w) ?? null,
        pnl: w === pool ? null : pnl.get(w) ?? null,
      }));
    // "same-size bags": 3+ top holders (not the pool) holding almost exactly the same amount, within 2% of each
    // other. Real buyers never line up like that; one wallet splitting its supply into many does.
    const real = ranked.filter(([w]) => w !== pool && (w as string) !== mint).map(([w, a]) => ({ w, a, pct: (a / total) * 100 })).filter((x) => x.pct >= 0.3);
    let best: typeof real = [];
    const sorted = [...real].sort((x, y) => x.a - y.a);
    for (let i = 0; i < sorted.length; i++) {
      let j = i;
      while (j + 1 < sorted.length && sorted[j + 1].a <= sorted[i].a * 1.02) j++;
      if (j - i + 1 > best.length) best = sorted.slice(i, j + 1);
    }
    const sameSize = best.length >= 3
      ? { count: best.length, eachPct: best.reduce((s, x) => s + x.pct, 0) / best.length, totalPct: best.reduce((s, x) => s + x.pct, 0), wallets: best.map((x) => x.w) }
      : null;
    res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
    // the biggest single holder that isn't the pool (one wallet holding most of the supply can dump it all)
    const topOne = real.length ? { w: real[0].w, pct: real[0].pct } : null;
    return res.status(200).json({ source: "chain", at: Date.now(), top10Pct, rows, sameSize, topOne, holdersRead: ranked.length });
  } catch {
    // fallback: CoinGecko's list
    try {
      const [th, flows]: [any, Map<string, Flow>] = await Promise.all([cgHolders(mint), flowsOf(mint)]);
      const rows = (th?.data?.attributes?.holders ?? []).slice(0, 10).map((h: any, i: number) => ({
        rank: i + 1, w: h.address, amount: num(h.amount), pct: num(h.percentage) ?? 0, label: h.label ?? null, value: num(h.value), pnl: pnlOf(h, flows.get(h.address)),
      }));
      res.setHeader("Cache-Control", "s-maxage=60");
      return res.status(200).json({ source: "coingecko", at: Date.parse(th?.data?.attributes?.last_updated_at ?? "") || null, top10Pct: rows.reduce((s: number, r: any) => s + r.pct, 0), rows });
    } catch (e) {
      return res.status(502).json({ error: (e as Error).message });
    }
  }
}
