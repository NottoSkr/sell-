// GET /api/insights?mint=<token> — who made money on this coin, who holds it, and whether holders are growing.
// CoinGecko onchain: top_traders, top_holders, holders_chart. Each part fails on its own (null) so one
// missing endpoint never blanks the others.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { cg, num } from "./_lib/cg.js";
import { saveLifetime } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const safe = <T,>(p: Promise<T>) => p.catch(() => null);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });

  const [tt, th, hc]: any[] = await Promise.all([
    safe(cg(`/tokens/${mint}/top_traders?traders=10&sort=realized_pnl_usd_desc&include_address_label=true`)),
    safe(cg(`/tokens/${mint}/top_holders`)),
    safe(cg(`/tokens/${mint}/holders_chart?days=7`)),
  ]);

  const traders = tt?.data?.attributes?.traders?.map((t: any) => {
    const realized = num(t.realized_pnl_usd) ?? 0, unrealized = num(t.unrealized_pnl_usd) ?? 0;
    return {
      w: t.address as string,
      label: (t.name || t.label || null) as string | null,
      pnl: realized + unrealized, realized, unrealized,
      avgBuy: num(t.average_buy_price_usd), avgSell: num(t.average_sell_price_usd),
      buys: t.total_buy_count ?? 0, sells: t.total_sell_count ?? 0,
      bought: num(t.total_buy_usd) ?? 0, sold: num(t.total_sell_usd) ?? 0,
      balance: num(t.token_balance),
    };
  }) ?? null;

  if (traders?.length) waitUntil(saveLifetime(mint, traders.map((t: any) => ({ wallet: t.w, label: t.label, bought: t.bought, sold: t.sold, realized: t.realized, unrealized: t.unrealized, buys: t.buys, sells: t.sells, avgBuy: t.avgBuy, balance: t.balance }))).catch(() => {}));

  const holderRows = th?.data?.attributes?.holders?.slice(0, 10).map((h: any) => ({
    rank: h.rank as number, w: h.address as string, label: (h.label ?? null) as string | null,
    pct: num(h.percentage) ?? 0, value: num(h.value),
    pnl: (num(h.unrealized_pnl_usd) ?? 0) + (num(h.realized_pnl_usd) ?? 0) || null,
  })) ?? null;

  const series: [number, number][] = (hc?.data?.attributes?.token_holders_list ?? [])
    .map((p: any) => [Date.parse(p[0]), Number(p[1])] as [number, number])
    .filter((p: [number, number]) => p[0] > 0 && Number.isFinite(p[1]));
  const first = series[0]?.[1], last = series.at(-1)?.[1];

  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  return res.status(200).json({
    traders,
    holders: holderRows && {
      updated: th?.data?.attributes?.last_updated_at ?? null,
      top10Pct: holderRows.reduce((s: number, h: any) => s + h.pct, 0),
      rows: holderRows,
    },
    holdersChart: series.length > 1 ? { series, count: last, change7d: first ? (last! - first) / first : null } : null,
  });
}
