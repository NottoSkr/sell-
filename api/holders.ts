// GET /api/holders?mint=<token>&pool=<main pool>
// Top 10 holders read straight from the chain (Helius RPC), so the list matches what pump.fun and
// Solscan show right now. CoinGecko's top-holders list can lag on fast new coins; it's the fallback.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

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

    // names CoinGecko already knows (LP, exchanges, known wallets)
    const cgList: any = await cg(`/tokens/${mint}/top_holders`).catch(() => null);
    const labels = new Map<string, string>();
    // CoinGecko sometimes tags ordinary wallets as "LP"; only the coin's own pool gets that tag here
    for (const h of cgList?.data?.attributes?.holders ?? []) if (h.label && !/^lp$/i.test(String(h.label).trim())) labels.set(h.address, h.label);

    const rows = [...byOwner.entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([w, amount], i) => ({
        rank: i + 1, w, amount, pct: (amount / total) * 100,
        label: w === pool ? "LP" : labels.get(w) ?? null,
      }));
    res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
    return res.status(200).json({ source: "chain", at: Date.now(), top10Pct: rows.reduce((s, r) => s + r.pct, 0), rows });
  } catch {
    // fallback: CoinGecko's list
    try {
      const th: any = await cg(`/tokens/${mint}/top_holders`);
      const rows = (th?.data?.attributes?.holders ?? []).slice(0, 10).map((h: any, i: number) => ({
        rank: i + 1, w: h.address, amount: num(h.amount), pct: num(h.percentage) ?? 0, label: h.label ?? null, value: num(h.value),
      }));
      res.setHeader("Cache-Control", "s-maxage=60");
      return res.status(200).json({ source: "coingecko", at: Date.parse(th?.data?.attributes?.last_updated_at ?? "") || null, top10Pct: rows.reduce((s: number, r: any) => s + r.pct, 0), rows });
    } catch (e) {
      return res.status(502).json({ error: (e as Error).message });
    }
  }
}
