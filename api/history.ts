// GET /api/history?w=<wallet>&mints=a,b,c — a wallet's FULL history on each coin, from CoinGecko's
// top traders list (everything it bought and sold since it first traded the coin, not just what
// coinfyi saw). Only works when the wallet is on that coin's trader list; missing coins are left out
// and the app keeps coinfyi's own numbers for them.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { cg, num } from "./_lib/cg.js";
import { saveLifetime } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
type Full = { label: string | null; bought: number; sold: number; realized: number; unrealized: number; buys: number; sells: number; avgBuy: number | null; balance: number | null };

// per-instance cache: coin -> (wallet -> full stats), 10 minutes
const cache = new Map<string, { at: number; byWallet: Map<string, Full> }>();
const TTL = 10 * 60 * 1000;

async function tradersOf(mint: string) {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL) return hit.byWallet;
  const j: any = await Promise.race([
    cg(`/tokens/${mint}/top_traders?traders=max&sort=realized_pnl_usd_desc&include_address_label=true`),
    new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 9000)),
  ]);
  const byWallet = new Map<string, Full>();
  for (const t of j?.data?.attributes?.traders ?? []) {
    byWallet.set(t.address, {
      label: t.name || t.label || null,
      bought: num(t.total_buy_usd) ?? 0, sold: num(t.total_sell_usd) ?? 0,
      realized: num(t.realized_pnl_usd) ?? 0, unrealized: num(t.unrealized_pnl_usd) ?? 0,
      buys: t.total_buy_count ?? 0, sells: t.total_sell_count ?? 0,
      avgBuy: num(t.average_buy_price_usd), balance: num(t.token_balance),
    });
  }
  cache.set(mint, { at: Date.now(), byWallet });
  // keep every wallet on this coin's list in our database, after the response is sent
  waitUntil(saveLifetime(mint, [...byWallet].map(([wallet, f]) => ({ wallet, ...f }))).catch((e) => console.error("saveLifetime", e)));
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return byWallet;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const w = String(req.query.w ?? "").trim();
  if (!B58.test(w)) return res.status(400).json({ error: "Bad wallet address" });
  const mints = [...new Set(String(req.query.mints ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)))].slice(0, 12);

  const found: Record<string, Full> = {};
  let checked = 0;
  await Promise.all(mints.map(async (m) => {
    try {
      const f = (await tradersOf(m)).get(w);
      checked++;
      if (f) found[m] = f;
    } catch { /* coin not available: keep coinfyi's numbers */ }
  }));
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  return res.status(200).json({ checked, found });
}
