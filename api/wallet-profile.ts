// GET /api/wallet-profile?w=<wallet> — the full picture of any Solana wallet from CoinGecko's wallet data
// (all-time PnL per coin, what it holds now, its trades in the last 7 days) plus who funded it and when (Helius).
// 4 CoinGecko calls, cached 60s (CoinGecko refreshes this data every 60 seconds).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, cgOnchain, num } from "./_lib/cg.js";
import { fundersFor } from "./_lib/funders.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOL = "So11111111111111111111111111111111111111112";
const STABLE = new Set([SOL, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const w = String(req.query.w ?? "").trim();
  if (!B58.test(w)) return res.status(400).json({ error: "Bad wallet address" });
  try {
    const [pnl, bal, tr, fund] = await Promise.all([
      cgOnchain(`/wallets/${w}/pnl?networks=solana&per_page=100`).catch(() => null) as Promise<any>,
      cgOnchain(`/wallets/${w}/balances?networks=solana&per_page=20&value_usd_min=1`).catch(() => null) as Promise<any>,
      cgOnchain(`/networks/solana/wallets/${w}/trades?per_page=40`).catch(() => null) as Promise<any>,
      fundersFor([w]).then((m) => m[w] ?? null).catch(() => null),
    ]);

    // per-coin results (all time)
    const a = pnl?.data?.attributes ?? {};
    const stats = ((a.token_stats ?? []) as any[]).filter((t) => !STABLE.has(t.address)).map((t) => {
      const realized = num(t.realized_pnl_usd) ?? 0, unrealized = num(t.unrealized_pnl_usd) ?? 0;
      return { mint: t.address as string, symbol: (t.symbol ?? null) as string | null, realized, unrealized,
        pnl: realized + unrealized, bought: num(t.total_buy_usd) ?? 0, sold: num(t.total_sell_usd) ?? 0,
        buys: Number(t.total_buy_count) || 0, sells: Number(t.total_sell_count) || 0 };
    });
    const decided = stats.filter((s) => Math.abs(s.pnl) >= 1);
    const wins = decided.filter((s) => s.pnl > 0).length;
    const byPnl = [...stats].sort((x, y) => y.pnl - x.pnl);
    const best = byPnl.filter((s) => s.pnl >= 1).slice(0, 4);
    const worst = byPnl.filter((s) => s.pnl <= -1).slice(-4).reverse();

    // what it holds right now
    const holdings = (((bal?.data?.attributes?.balances ?? bal?.data ?? []) as any[]).map((b) => b.attributes ?? b))
      .map((b) => ({ mint: b.address as string, symbol: (b.symbol ?? null) as string | null, usd: num(b.value_usd), amount: num(b.balance), liquidity: num(b.total_reserve_in_usd) }))
      .filter((b) => b.mint && b.usd != null && b.usd >= 1).slice(0, 8);

    // last 7 days of trades (CoinGecko's default window)
    const trades = ((tr?.data ?? []) as any[]).map((d) => {
      const x = d.attributes ?? {};
      const buy = x.kind === "buy";
      const mint = (buy ? x.to_token_address : x.from_token_address) as string;
      return { t: Date.parse(x.block_timestamp), k: buy ? "b" : "s", mint, usd: num(x.volume_in_usd), tx: x.tx_hash as string };
    }).filter((x) => x.mint && !STABLE.has(x.mint) && Number.isFinite(x.t));
    const week = trades.length;
    const recent = trades.slice(0, 8);

    // names + pictures for every coin we show (one CoinGecko call, up to 30)
    const mints = [...new Set([...holdings.map((h) => h.mint), ...recent.map((r) => r.mint), ...best.map((b) => b.mint), ...worst.map((b) => b.mint)])].slice(0, 30);
    const meta = new Map<string, { symbol: string | null; image: string | null }>();
    if (mints.length) {
      const j: any = await cg(`/tokens/multi/${mints.join(",")}`).catch(() => null);
      for (const t of j?.data ?? []) {
        const at = t.attributes ?? {};
        meta.set(at.address, { symbol: at.symbol ?? null, image: at.image_url && at.image_url !== "missing.png" ? at.image_url : null });
      }
    }
    const dress = <T extends { mint: string; symbol?: string | null }>(x: T) => ({ ...x, symbol: x.symbol ?? meta.get(x.mint)?.symbol ?? null, image: meta.get(x.mint)?.image ?? null });

    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({
      realized: num(a.total_realized_pnl_usd), unrealized: num(a.total_unrealized_pnl_usd), tokens: num(a.total_tokens),
      wins, decided: decided.length,
      funded: fund ? { by: fund.funder, name: fund.name, kind: fund.kind, at: fund.at } : null,
      holdings: holdings.map(dress), holdingUsd: holdings.reduce((s, h) => s + (h.usd ?? 0), 0),
      best: best.map(dress), worst: worst.map(dress), recent: recent.map(dress), tradesWeek: week, tradesWeekMore: week >= 40,
    });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
