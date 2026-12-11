import { useEffect, useMemo, useState } from "react";
import { fmtPx } from "./Chart";
import { isExchange, type Funder } from "./FundCheck";
import type { Trade } from "./edge";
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
  const [nonce, setNonce] = useState(0);
  useEffect(() => { setData(null); setFailed(false); }, [mint]);
  useEffect(() => {
    let dead = false;
    // a refresh keeps showing the old numbers until the new ones arrive, and skips the edge cache
    fetch(`/api/insights?mint=${encodeURIComponent(mint)}${nonce ? `&r=${Date.now()}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => !dead && setData(j))
      .catch(() => !dead && !nonce && setFailed(true));
    return () => { dead = true; };
  }, [mint, nonce]);
  return { data, failed, reload: () => setNonce((n) => n + 1) };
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

type HolderPnl = { avgBuy: number | null; buys: number | null; sells: number | null; unreal: number | null; real: number | null;
  boughtTok?: number | null; soldTok?: number | null; boughtUsd?: number | null; soldUsd?: number | null };
const tok = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0));
// "bought 2.10M ($520) · sold 400K ($96)"
function flowLine(p: HolderPnl | null | undefined) {
  if (!p) return null;
  const part = (verb: string, t?: number | null, u?: number | null) =>
    !t && !u ? null : `${verb} ${t != null ? tok(t) : ""}${t != null && u != null ? " " : ""}${u != null ? `(${money(u)})` : ""}`;
  const b = part("bought", p.boughtTok, p.boughtUsd), s = part("sold", p.soldTok, p.soldUsd);
  return b || s ? [b, s].filter(Boolean).join(" · ") : null;
}
type LiveHolders = { source: "chain" | "coingecko"; at: number | null; top10Pct: number; rows: { rank: number; w: string; amount: number | null; pct: number; label: string | null; value?: number | null; pnl?: HolderPnl | null }[] };

export type Tag = { text: string; tone: "good" | "bad" | "warn" | "info" | "muted" };
const TAG: Record<Tag["tone"], string> = {
  good: "bg-emerald-400/10 text-emerald-300 ring-emerald-400/20",
  bad: "bg-red-400/10 text-red-300 ring-red-400/20",
  warn: "bg-amber-300/10 text-amber-200 ring-amber-300/25",
  info: "bg-sky-400/10 text-sky-300 ring-sky-400/20",
  muted: "bg-white/[0.04] text-zinc-400 ring-white/10",
};
const ago = (ms: number) => (ms < 60e3 ? `${Math.max(1, Math.round(ms / 1e3))}s` : ms < 3600e3 ? `${Math.round(ms / 60e3)}m` : `${(ms / 3600e3).toFixed(1)}h`);

// Holder count read live from the chain, every minute while the Holders section is open
function useHolderCount(mint: string) {
  const [d, setD] = useState<{ count: number | null; hourAgo: { count: number; at: number } | null } | null>(null);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setD(null); }, [mint]);
  useEffect(() => {
    let dead = false;
    const load = (fresh: boolean) => {
      if (fresh) setBusy(true);
      return fetch(`/api/holder-count?mint=${mint}${fresh ? `&r=${Date.now()}` : ""}`).then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (!dead && j) setD(j); }).catch(() => {}).finally(() => { if (!dead) setBusy(false); });
    };
    load(nonce > 0);
    const id = setInterval(() => load(false), 60_000);
    return () => { dead = true; clearInterval(id); };
  }, [mint, nonce]);
  return { d, busy, refresh: () => setNonce((n) => n + 1) };
}

// Mobula's labels for each top holder on this coin (bundler, sniper, insider…) + the trading app they use
type MLabel = { labels: string[]; platform: string | null };
export function useHolderLabels(ws: string[], mint: string) {
  const key = [...ws].sort().join(",");
  const [data, setData] = useState<Record<string, MLabel>>({});
  useEffect(() => {
    if (!key) return;
    let dead = false;
    fetch(`/api/wallet-labels?mint=${mint}&w=${key}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead && j?.labels) setData(j.labels); }).catch(() => {});
    return () => { dead = true; };
  }, [key, mint]);
  return data;
}
const LABEL: Record<string, Tag> = {
  bundler: { text: "bundler", tone: "bad" },
  sniper: { text: "sniper", tone: "warn" },
  insider: { text: "insider", tone: "bad" },
  freshTrader: { text: "fresh wallet", tone: "warn" },
  smartTrader: { text: "smart trader", tone: "good" },
  proTrader: { text: "pro trader", tone: "good" },
};
export const labelTag = (l: string): Tag => LABEL[l] ?? { text: l.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(), tone: "muted" };

// Who funded each top holder (cached server-side). Only asked once per set of wallets.
function useHolderFunders(ws: string[]) {
  const key = [...ws].sort().join(",");
  const [data, setData] = useState<Record<string, Funder>>({});
  useEffect(() => {
    if (!key) return;
    let dead = false;
    fetch(`/api/funders?w=${key}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead && j?.funders) setData(j.funders); }).catch(() => {});
    return () => { dead = true; };
  }, [key]);
  return data;
}

// The juicy bits for each top holder, from CoinGecko (their trading on this coin) and our own trades/funders.
function holderTags(rows: LiveHolders["rows"], trades: Trade[], launched: number | null, dev: string | null, funders: Record<string, Funder>) {
  const now = Date.now();
  const oldest = trades.length ? trades[trades.length - 1].t : Infinity;
  const fromLaunch = launched != null && oldest <= launched + 10 * 60e3; // we have the coin's first 10 minutes of trades
  const rankOf = new Map(rows.map((r) => [r.w, r.rank]));
  // holders that got their first SOL from the same (non-exchange) wallet
  const byFunder = new Map<string, string[]>();
  for (const r of rows) {
    const f = funders[r.w];
    if (r.label === "LP" || !f?.funder || f.funder === r.w || isExchange(f)) continue;
    byFunder.set(f.funder, [...(byFunder.get(f.funder) ?? []), r.w]);
  }
  const out = new Map<string, Tag[]>();
  for (const r of rows) {
    const tags: Tag[] = [];
    if (r.label === "LP") { out.set(r.w, tags); continue; }
    if (dev && r.w === dev) tags.push({ text: "creator", tone: "bad" });
    // linked: same funder as another top holder, or funded by one of them
    const f = funders[r.w]?.funder;
    const mates = f ? (byFunder.get(f) ?? []).filter((x) => x !== r.w) : [];
    if (mates.length) tags.push({ text: `same funder as ${mates.map((x) => `#${rankOf.get(x)}`).join(", ")}`, tone: "warn" });
    else if (f && rankOf.has(f) && f !== r.w) tags.push({ text: `funded by #${rankOf.get(f)}`, tone: "warn" });
    // early buyer (only when we have trades back to launch)
    if (fromLaunch && launched != null) {
      let first = Infinity;
      for (const t of trades) if (t.w === r.w && t.k === "b" && t.t < first) first = t.t;
      if (first !== Infinity && first - launched <= 10 * 60e3) tags.push({ text: `bought ${ago(first - launched)} after launch`, tone: "warn" });
    }
    // buying or selling right now
    let net = 0;
    for (const t of trades) { if (t.t < now - 3600e3) break; if (t.w === r.w) net += t.k === "b" ? t.usd : -t.usd; }
    if (Math.abs(net) >= 50) tags.push(net > 0 ? { text: `buying +${money(net)} last hour`, tone: "good" } : { text: `selling ${money(net)} last hour`, tone: "bad" });
    // conviction: underwater on this coin (CoinGecko) but still buying more right now
    const pp = r.pnl, totPnl = pp && (pp.unreal != null || pp.real != null) ? (pp.unreal ?? 0) + (pp.real ?? 0) : null;
    if (totPnl != null && totPnl <= -1 && net >= 50) tags.unshift({ text: "down, still buying", tone: "info" });
    // their trading on this coin (CoinGecko)
    const p = r.pnl;
    if (p) {
      if (p.avgBuy != null && p.avgBuy > 0) tags.push({ text: `in at ${fmtPx(p.avgBuy)}`, tone: "muted" });
      if (p.unreal != null || p.real != null) {
        const tot = (p.unreal ?? 0) + (p.real ?? 0);
        if (Math.abs(tot) >= 1) tags.push({ text: `${tot >= 0 ? "up" : "down"} ${money(Math.abs(tot))}`, tone: tot >= 0 ? "good" : "bad" });
      }
      if ((r as { feedOnly?: boolean }).feedOnly && !p.buys && !p.sells) tags.push({ text: "never bought · got tokens by transfer", tone: "warn" });
      if (p.buys != null && p.buys > 0) tags.push({ text: `bought ${p.buys}×`, tone: "muted" });
      if (p.sells != null && (p.buys || p.sells)) tags.push(p.sells > 0 ? { text: `sold ${p.sells}×`, tone: "muted" } : { text: "hasn’t sold", tone: "info" });
    }
    out.set(r.w, tags);
  }
  return out;
}

// top 10 straight from the chain, refreshed every 20s while the Holders section is open
export function useLiveHolders(mint: string, pool: string | null | undefined) {
  const [d, setD] = useState<LiveHolders | null>(null);
  useEffect(() => {
    if (!mint || !pool) return;
    let dead = false;
    const load = () => fetch(`/api/holders?mint=${mint}&pool=${pool}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead && j?.rows) setD(j); }).catch(() => {});
    load(); const id = setInterval(load, 20_000);
    return () => { dead = true; clearInterval(id); };
  }, [mint, pool]);
  return d;
}

// `live` comes from the coin page (one poll shared with the Quick read, so both show the same top-10 number)
export function Holders({ data, failed, live, priceNow, trades, launched, dev, count, mint, onRefresh }: {
  data: Insights | null; failed: boolean; live: LiveHolders | null; priceNow: number | null;
  trades: Trade[]; launched: number | null; dev: string | null; count: number | null; mint: string; onRefresh?: () => void;
}) {
  const { d: liveCount, busy: counting, refresh: recount } = useHolderCount(mint);
  // CoinGecko has no per-holder trading data for very new coins. When our feed has every trade since launch,
  // fill each holder's buys/sells/$ in from it, so the rows aren't bare.
  const feedFromLaunch = launched != null && trades.length > 0 && trades[trades.length - 1].t <= launched + 10 * 60e3;
  live = useMemo(() => {
    if (!live || !feedFromLaunch) return live;
    return { ...live, rows: live.rows.map((r) => {
      if (r.pnl || r.label === "LP") return r;
      let buys = 0, sells = 0, bUsd = 0, sUsd = 0, bTok = 0;
      for (const t of trades) if (t.w === r.w) {
        if (t.k === "b") { buys++; bUsd += t.usd; if (t.p) bTok += t.usd / t.p; } else { sells++; sUsd += t.usd; }
      }
      return { ...r, feedOnly: true, pnl: { avgBuy: bTok > 0 ? bUsd / bTok : null, buys, sells, unreal: null, real: null, boughtTok: null, soldTok: null, boughtUsd: buys ? bUsd : null, soldUsd: sells ? sUsd : null } };
    }) };
  }, [live, feedFromLaunch, trades]);
  const ownerList = (live?.rows ?? []).filter((r) => r.label !== "LP").map((r) => r.w);
  const funders = useHolderFunders(ownerList);
  const mlabels = useHolderLabels(ownerList, mint);
  const tags = useMemo(() => {
    const t = holderTags(live?.rows ?? [], trades, launched, dev, funders);
    // Mobula labels go first (they're the "who is this" tags), then where they trade from
    for (const [w, m] of Object.entries(mlabels)) {
      const extra = m.labels.map(labelTag);
      if (m.platform) extra.push({ text: `trades on ${m.platform}`, tone: "muted" });
      if (extra.length) t.set(w, [...extra, ...(t.get(w) ?? [])]);
    }
    return t;
  }, [live, trades, launched, dev, funders, mlabels]);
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
        {(() => {
          // live chain count first (matches pump.fun/Solscan), then CoinGecko's
          const n = liveCount?.count ?? c?.count ?? count;
          if (n == null) return null;
          const ago = liveCount?.count != null ? liveCount.hourAgo : null;
          const d1h = ago ? liveCount!.count! - ago.count : null;
          return (
            // tap to recount now (and reload CoinGecko's holder chart)
            <button onClick={() => { recount(); onRefresh?.(); }} aria-label="Refresh holder count"
              className="rounded-xl bg-white/[0.03] p-3 text-left ring-1 ring-inset ring-white/10 active:bg-white/[0.07]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Holders {liveCount?.count != null && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 text-emerald-400 live-dot" title="Counted live from the chain" />}
                <span className={`ml-auto inline-block text-sm normal-case text-zinc-400 ${counting ? "animate-spin" : ""}`}>↻</span>
              </div>
              <div className="num font-display text-lg font-bold">{n.toLocaleString()}</div>
              {d1h != null && (
                <div className={`num text-[11px] font-semibold ${d1h > 0 ? "text-emerald-400" : d1h < 0 ? "text-red-400" : "text-zinc-400"}`}>
                  {d1h > 0 ? `+${d1h.toLocaleString()}` : d1h < 0 ? `−${Math.abs(d1h).toLocaleString()}` : "no change"} last hour
                </div>
              )}
              {c && c.change7d != null && (Math.abs(c.change7d) < 0.005
                ? <div className="text-[11px] font-semibold text-zinc-400">steady {period}</div>
                : <div className={`num text-[11px] font-semibold ${c.change7d >= 0 ? "text-emerald-400" : "text-red-400"}`}>{c.change7d >= 0 ? "+" : ""}{(c.change7d * 100).toFixed(1)}% {period} · {c.change7d >= 0 ? "growing" : "shrinking"}</div>)}
              {c ? <Spark series={c.series} /> : d1h == null && <div className="text-[11px] text-zinc-400">too new for a trend yet</div>}
            </button>
          );
        })()}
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
              {(() => { const f = flowLine(live?.rows.find((x) => x.w === r.w)?.pnl); return f && <div className="num text-[11px] text-zinc-400">{f}</div>; })()}
              {!!tags.get(r.w)?.length && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {tags.get(r.w)!.map((t) => <span key={t.text} className={`num rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${TAG[t.tone]}`}>{t.text}</span>)}
                </div>
              )}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="num font-semibold">{r.pct.toFixed(2)}%</div>
            <div className="num text-[10px] text-zinc-500">{"amount" in r && r.amount != null ? `${fmtTokens(r.amount as number)} · ` : ""}{r.value != null ? money(r.value) : ""}</div>
          </div>
        </div>
      ))}
      <p className="text-[10px] text-zinc-500">{live?.source === "chain" ? "Top 10 read live from the chain, updates every 20s." : "Top 10 from CoinGecko (can lag a few minutes on new coins)."} Holder count: live from the chain (every wallet with a balance), CoinGecko as backup. Holder chart and each holder’s bought/sold amounts and up/down: CoinGecko. “Same funder” = got their first SOL from the same wallet (via Helius). Last-hour buying/selling and launch timing: coinfyi’s trade feed. Bundler/sniper/insider labels: Mobula’s estimates from on-chain behavior, not proof. Pools and exchange wallets can show up in the top 10. pump.fun’s Holders tab shows only pump.fun accounts by default — tap All there to compare.</p>
    </div>
  );
}
