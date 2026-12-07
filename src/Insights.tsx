import { useEffect, useState } from "react";
import { openWallet } from "./WalletRecord";
import WName from "./WName";
import { fmtTokens } from "./tokens";
import { nameOf } from "./names";

// CoinGecko-powered panels for the coin view: all-time top traders, and holders.
type Trader = { w: string; label: string | null; pnl: number; realized: number; unrealized: number; avgBuy: number | null; buys: number; sells: number; bought: number; sold: number; balance: number | null };
type Holder = { rank: number; w: string; label: string | null; pct: number; value: number | null; pnl: number | null };
export type Insights = {
  traders: Trader[] | null;
  holders: { updated: string | null; top10Pct: number; rows: Holder[] } | null;
  holdersChart: { series: [number, number][]; count: number; change7d: number | null } | null;
};

const money = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  if (a < 1) return a === 0 ? "$0" : "<$1";
  return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(0)}`;
};
const price = (p: number) => (p >= 1 ? `$${p.toFixed(2)}` : `$${p.toPrecision(3)}`);
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

export function useInsights(mint: string) {
  const [data, setData] = useState<Insights | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let dead = false;
    setData(null); setFailed(false);
    fetch(`/api/insights?mint=${encodeURIComponent(mint)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => !dead && setData(j))
      .catch(() => !dead && setFailed(true));
    return () => { dead = true; };
  }, [mint]);
  return { data, failed };
}

// wallet button: looks pressable, opens the wallet's track record
const WalletBtn = ({ w, label }: { w: string; label?: string | null }) => (
  <button onClick={() => openWallet(w, label ?? nameOf(w))}
    className="inline-flex max-w-full items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[13px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
    <WName w={w} label={label} /><span className="text-zinc-500">›</span>
  </button>
);

const Loading = () => (
  <div className="space-y-2 py-1">{[0, 1, 2, 3].map((i) => <div key={i} className="h-11 animate-pulse rounded-lg bg-white/[0.04]" />)}</div>
);

export function AllTimeTraders({ data, failed, priceNow }: { data: Insights | null; failed: boolean; priceNow: number | null }) {
  if (failed || (data && !data.traders)) return <p className="py-2 text-sm text-zinc-500">All-time top traders aren’t available for this coin right now.</p>;
  if (!data) return <Loading />;
  if (!data.traders!.length) return <p className="py-2 text-sm text-zinc-500">No trader data yet.</p>;
  return (
    <div>
      {data.traders!.map((t, i) => {
        const holding = t.balance != null && priceNow != null ? t.balance * priceNow : null;
        const still = holding != null && holding >= 1;
        return (
          <div key={t.w} className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold ${i === 0 ? "bg-amber-300 text-zinc-900" : "bg-white/[0.06] text-zinc-300"}`}>{i + 1}</span>
              <div className="min-w-0 space-y-1">
                <WalletBtn w={t.w} label={t.label} />
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {still
                    ? <span className="rounded-full bg-emerald-400/10 px-1.5 py-0.5 font-semibold text-emerald-300">still holding {t.balance != null ? `${fmtTokens(t.balance)} · ` : ""}{money(holding!)}</span>
                    : <span className="rounded-full bg-red-400/10 px-1.5 py-0.5 font-semibold text-red-300">sold out</span>}
                  {t.avgBuy != null && <span className="text-zinc-500">avg buy {price(t.avgBuy)}</span>}
                </div>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className={`num font-display font-semibold ${t.pnl >= 0 ? "text-emerald-300" : "text-red-300"}`}>{t.pnl >= 0 ? "+" : ""}{money(t.pnl)}</div>
              <div className="num whitespace-nowrap text-[10px] text-zinc-500">in {money(t.bought)} · out {money(t.sold)}</div>
            </div>
          </div>
        );
      })}
      <p className="mt-2 text-[10px] text-zinc-500">Profit since each wallet first traded this coin: cashed out plus still on paper. Source: CoinGecko top traders.</p>
    </div>
  );
}

function Spark({ series }: { series: [number, number][] }) {
  const xs = series.map((p) => p[0]), ys = series.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const W = 120, H = 32;
  const pts = series.map(([x, y]) => `${((x - x0) / (x1 - x0 || 1)) * W},${H - ((y - y0) / (y1 - y0 || 1)) * (H - 4) - 2}`).join(" ");
  const up = ys.at(-1)! >= ys[0];
  return <svg viewBox={`0 0 ${W} ${H}`} className="h-8 w-28" aria-hidden><polyline points={pts} fill="none" stroke={up ? "#34d399" : "#f87171"} strokeWidth="2" strokeLinejoin="round" /></svg>;
}

type LiveHolders = { source: "chain" | "coingecko"; at: number | null; top10Pct: number; rows: { rank: number; w: string; amount: number | null; pct: number; label: string | null; value?: number | null }[] };

// top 10 straight from the chain, refreshed every 20s while the Holders section is open
function useLiveHolders(mint: string, pool: string) {
  const [d, setD] = useState<LiveHolders | null>(null);
  useEffect(() => {
    let dead = false;
    const load = () => fetch(`/api/holders?mint=${mint}&pool=${pool}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead && j?.rows) setD(j); }).catch(() => {});
    load(); const id = setInterval(load, 20_000);
    return () => { dead = true; clearInterval(id); };
  }, [mint, pool]);
  return d;
}

export function Holders({ data, failed, mint, pool, priceNow }: { data: Insights | null; failed: boolean; mint: string; pool: string; priceNow: number | null }) {
  const live = useLiveHolders(mint, pool);
  if (!live && (failed || (data && !data.holders && !data.holdersChart))) return <p className="py-2 text-sm text-zinc-500">Holder data isn’t available for this coin right now.</p>;
  if (!data && !live) return <Loading />;
  const c = data?.holdersChart ?? null;
  const h = live
    ? { top10Pct: live.top10Pct, rows: live.rows.map((r) => ({ rank: r.rank, w: r.w, label: r.label, pct: r.pct, amount: r.amount, value: r.value ?? (r.amount != null && priceNow != null ? r.amount * priceNow : null) })) }
    : data?.holders ?? null;
  // holders chart covers up to 7 days; for a younger coin it's "since launch"
  const span = c ? c.series[c.series.length - 1][0] - c.series[0][0] : 0;
  const period = span >= 6.5 * 864e5 ? "in 7d" : "since launch";
  const heavy = h && h.top10Pct >= 50;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {c && (
          <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Holders</div>
            <div className="num font-display text-lg font-bold">{c.count.toLocaleString()}</div>
            {c.change7d != null && (Math.abs(c.change7d) < 0.005
              ? <div className="text-[11px] font-semibold text-zinc-400">steady {period}</div>
              : <div className={`num text-[11px] font-semibold ${c.change7d >= 0 ? "text-emerald-400" : "text-red-400"}`}>{c.change7d >= 0 ? "+" : ""}{(c.change7d * 100).toFixed(1)}% {period} · {c.change7d >= 0 ? "growing" : "shrinking"}</div>)}
            <Spark series={c.series} />
          </div>
        )}
        {h && (
          <div className={`rounded-xl p-3 ring-1 ring-inset ${heavy ? "bg-amber-400/10 ring-amber-400/30" : "bg-white/[0.03] ring-white/[0.06]"}`}>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Top 10 hold</div>
            <div className={`num font-display text-lg font-bold ${heavy ? "text-amber-200" : ""}`}>{h.top10Pct.toFixed(1)}%</div>
            <div className="text-[11px] text-zinc-400">{heavy ? "of supply · a few wallets can move price" : "of supply"}</div>
          </div>
        )}
      </div>
      {h && h.rows.map((r) => (
        <div key={r.w} className="flex items-center justify-between gap-2 border-b border-white/[0.05] pb-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="num w-5 shrink-0 text-center text-xs text-zinc-500">{r.rank}</span>
            <div className="min-w-0 space-y-1">
              <WalletBtn w={r.w} label={r.label} />
              <div className="h-1 w-28 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full bg-emerald-400/80" style={{ width: `${Math.min(100, r.pct)}%` }} /></div>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="num font-semibold">{r.pct.toFixed(2)}%</div>
            <div className="num text-[10px] text-zinc-500">{"amount" in r && r.amount != null ? `${fmtTokens(r.amount as number)} · ` : ""}{r.value != null ? money(r.value) : ""}</div>
          </div>
        </div>
      ))}
      <p className="text-[10px] text-zinc-500">{live?.source === "chain" ? "Top 10 read live from the chain, updates every 20s." : "Top 10 from CoinGecko (can lag a few minutes on new coins)."} Holder count and chart: CoinGecko. Pools and exchange wallets can show up in the top 10. pump.fun’s Holders tab shows only pump.fun accounts by default — tap All there to compare.</p>
    </div>
  );
}
