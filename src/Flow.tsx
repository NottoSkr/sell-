import { ev } from "./track";
import Chart from "./Chart";
import WName from "./WName";
import { fmtTokens } from "./tokens";
import FundCheck from "./FundCheck";
import About, { useAbout } from "./About";
import CoinFlip from "./CoinFlip";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { openSwap, SWAP_FEE_NOTE } from "./swap";
import { getJson } from "./util";
import { KOLS } from "./kols";
import { openWallet, openCoin, setCurrentCoin, ShareButton } from "./WalletRecord";
import { useInsights, AllTimeTraders, Holders, useLiveHolders, useHolderLabels, labelTag } from "./Insights";
import { findLinked, linkedText, verdict, redFlags, sameTxRoundTrips } from "./edge";

// Live money flow for one token: who's buying, who's selling, and whether the price agrees.
type Trade = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };
export type FlowMeta = { mint: string; symbol: string; image: string | null };
type Meta = { pool: string; symbol: string; name: string; image: string | null; price: number | null; base?: boolean; change24?: number | null; launched?: number | null; mcap?: number | null; supply?: number | null; vol24?: number | null; complete: boolean;
  windows?: Record<string, { buy: number; sell: number; net: number; buyers: number; sellers: number; n: number; change: number | null } | null>; coveredHours: number };
type Holder = { owner: string; pct: number | null; rank: number };
// short track record from /api/wallet?ws=
type Badge = { coins: number; wins: number; losses: number; earlyBuys: number; medianHoldMin: number | null; flips: number };
type Tags = { holders: Holder[]; wallets: Record<string, { txs: number; firstSeen: number | null } | null> };

const DAY = 24 * 3600 * 1000;
const WINDOWS = [
  { k: "5m", ms: 5 * 60 * 1000 },
  { k: "1h", ms: 3600 * 1000 },
  { k: "6h", ms: 6 * 3600 * 1000 },
  { k: "24h", ms: DAY },
];
const BIG = 1000; // highlight trades at or above this many dollars

const usd = (n: number) => {
  const a = Math.abs(n), s = n < 0 && a >= 0.5 ? "−" : "";
  if (a > 0 && a < 1) return "<$1";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K` : `${s}$${a.toFixed(0)}`;
};
// 1,234 → 1.2K so wallet counts fit in the boxes
const count = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
// age of the coin's oldest pool we know about. For old coins this can be younger than the coin itself.
const age = (t: number) => {
  const d = (Date.now() - t) / 864e5;
  if (d < 1 / 24) return `${Math.max(1, Math.round(d * 1440))} min`;
  if (d < 1) return `${Math.round(d * 24)}h`;
  if (d < 60) return `${Math.round(d)} days`;
  if (d < 730) return `${Math.round(d / 30.4)} months`;
  return `${(d / 365).toFixed(1)} years`;
};
// token price: normal for $1+, more digits for tiny meme-coin prices
export const fmtPrice = (p: number) =>
  p >= 1 ? `$${p.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`
  : `$${p.toLocaleString(undefined, { maximumSignificantDigits: 4, maximumFractionDigits: 12 })}`;
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? `${s | 0}s` : s < 3600 ? `${(s / 60) | 0}m` : `${(s / 3600) | 0}h`;
};
const key = (x: Trade) => x.tx + x.w + x.usd;

function windowStats(trades: Trade[], ms: number) {
  const since = Date.now() - ms;
  const w = trades.filter((x) => x.t >= since);
  let buy = 0, sell = 0;
  const buyers = new Set<string>(), sellers = new Set<string>();
  for (const x of w) {
    if (x.k === "b") { buy += x.usd; buyers.add(x.w); } else { sell += x.usd; sellers.add(x.w); }
  }
  // trades are newest first: compare the oldest priced trade in the window to the newest
  const priced = w.filter((x) => x.p);
  const change = priced.length > 1 ? priced[0].p! / priced[priced.length - 1].p! - 1 : null;
  return { buy, sell, net: buy - sell, buyers: buyers.size, sellers: sellers.size, n: w.length, change };
}

// Per wallet over the window. tokens = net tokens bought (negative = sold tokens they held before).
function byWallet(trades: Trade[]) {
  const m = new Map<string, { w: string; net: number; buys: number; sells: number; bought: number; sold: number; tokens: number }>();
  for (const x of trades) {
    const r = m.get(x.w) ?? { w: x.w, net: 0, buys: 0, sells: 0, bought: 0, sold: 0, tokens: 0 };
    const qty = x.p ? x.usd / x.p : 0;
    if (x.k === "b") { r.net += x.usd; r.buys++; r.bought += x.usd; r.tokens += qty; } else { r.net -= x.usd; r.sells++; r.sold += x.usd; r.tokens -= qty; }
    m.set(x.w, r);
  }
  return [...m.values()];
}

// Profit over the window, marked to the current price: cash out − cash in + change in position × price now.
// Positive = did better than just holding through the window. Only wallets that both bought and sold count,
// so a single buy or a single sell doesn't rank just from where the price ended.
function topTraders(rows: ReturnType<typeof byWallet>, price: number | null) {
  if (!price) return [];
  return rows
    .filter((r) => r.buys > 0 && r.sells > 0)
    .map((r) => ({ ...r, pnl: r.sold - r.bought + r.tokens * price, holding: r.tokens > 0 ? r.tokens * price : 0 }))
    .sort((a, b) => b.pnl - a.pnl);
}

export default function Flow({ mint, pool, onClose, onMeta }: { mint: string; pool?: string; onClose?: () => void; onMeta?: (m: FlowMeta) => void }) {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [tags, setTags] = useState<Tags | null>(null);
  const [recs, setRecs] = useState<Record<string, Badge>>({});
  const [err, setErr] = useState("");
  const [live, setLive] = useState(true);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [, tick] = useState(0);
  const poolRef = useRef(pool ?? "");

  // first load: the whole last 24h
  useEffect(() => {
    let dead = false;
    setTrades([]); setMeta(null); setTags(null); setErr("");
    (async () => {
      try {
        const j = await getJson(`/api/flow?mint=${encodeURIComponent(mint)}&pool=${encodeURIComponent(pool ?? "")}`);
        if (dead) return;
        poolRef.current = j.pool;
        setMeta(j);
        onMeta?.({ mint, symbol: j.symbol, image: j.image ?? null });
        setTrades(j.trades);
      } catch (e) { if (!dead) setErr((e as Error).message); }
    })();
    return () => { dead = true; };
  }, [mint, pool]);

  // newest trade time, readable from timers without re-creating them
  const newestRef = useRef(0);
  newestRef.current = trades[0]?.t ?? 0;
  const [streaming, setStreaming] = useState(false);

  // merge new trades in (skips ones we already have), flash them, keep 24h
  const addTrades = (list: Trade[]) => {
    if (!list.length) return;
    setTrades((old) => {
      const seen = new Set(old.map(key));
      const add = list.filter((x) => !seen.has(key(x)));
      if (!add.length) return old;
      setFresh(new Set(add.map(key)));
      const cut = Date.now() - DAY;
      return [...add, ...old].filter((x) => x.t >= cut).sort((a, b) => b.t - a.t);
    });
  };

  // catch up on anything newer than what we have (used by polling and after a reconnect)
  const catchUp = async () => {
    const newest = newestRef.current || Date.now() - 60000;
    try {
      const r = await fetch(`/api/flow?mint=${mint}&pool=${poolRef.current}&since=${newest}`);
      const j = await r.json();
      if (r.ok && j.trades?.length) addTrades(j.trades);
      if (r.ok && j.price) setMeta((m) => (m ? { ...m, price: j.price } : m));
    } catch { /* next try */ }
    tick((n) => n + 1);
  };

  // live stream: trades pushed the moment they happen (see api/stream.ts)
  const metaReady = !!meta;
  const base = meta?.base !== false;
  useEffect(() => {
    if (!live || !metaReady || !poolRef.current) return;
    let ws: WebSocket | null = null, dead = false, delay = 1000, timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/stream`);
      ws.onopen = () => ws?.send(JSON.stringify({ pool: poolRef.current, base }));
      ws.onmessage = (e) => {
        let m: any;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === "live") { setStreaming(true); delay = 1000; catchUp(); }
        else if (m.type === "down") setStreaming(false);
        else if (m.type === "trade") {
          const { type: _, ...t } = m;
          addTrades([t as Trade]);
          if (t.p) setMeta((x) => (x ? { ...x, price: t.p } : x));
        }
      };
      ws.onclose = () => {
        setStreaming(false);
        if (dead) return;
        timer = setTimeout(connect, delay);          // 1s, 2s, 4s … 30s
        delay = Math.min(delay * 2, 30000);
      };
    };
    connect();
    return () => { dead = true; clearTimeout(timer); ws?.close(); setStreaming(false); };
  }, [live, metaReady, mint, base]);

  // backup: if the stream isn't up, check every 10 seconds instead
  useEffect(() => {
    if (!live || !metaReady || streaming) return;
    const id = setInterval(catchUp, 10000);
    return () => clearInterval(id);
  }, [live, metaReady, streaming, mint]);

  // One box per window the coin is old enough for, plus a Total box for coins under a day old.
  // Our own trades when they cover the window (live, updates every trade); otherwise CoinGecko's buy/sell
  // totals for the pool (complete, refreshed when the coin reloads). A window neither covers isn't shown.
  const stats = useMemo(() => {
    if (!meta) return [];
    const age = meta.launched ? Date.now() - meta.launched : Infinity;
    const have = meta.complete ? Infinity : meta.coveredHours * 36e5;
    const out: ({ k: string; ms: number; src: "ours" | "cg"; buy: number; sell: number; net: number; buyers: number; sellers: number; n: number; change: number | null })[] = [];
    for (const w of WINDOWS) {
      if (w.ms >= age) continue; // coin isn't that old yet
      const cg = meta.windows?.[({ "5m": "m5", "1h": "h1", "6h": "h6", "24h": "h24" } as Record<string, string>)[w.k]];
      if (w.ms <= have * 1.05) out.push({ ...w, ...windowStats(trades, w.ms), src: "ours" });
      else if (cg) out.push({ ...w, ...cg, src: "cg" });
    }
    if (age < DAY) {
      const cg = meta.windows?.h24; // the coin's whole life fits in CoinGecko's 24h window
      if (age <= have * 1.05) out.push({ k: "total", ms: age, ...windowStats(trades, age + 60_000), src: "ours" });
      else if (cg) out.push({ k: "total", ms: age, ...cg, src: "cg" });
    }
    return out;
  }, [trades, meta]);
  const wallets = useMemo(() => byWallet(trades), [trades]);
  const buyers = useMemo(() => [...wallets].sort((a, b) => b.net - a.net).filter((x) => x.net > 0).slice(0, 5), [wallets]);
  const sellers = useMemo(() => [...wallets].sort((a, b) => a.net - b.net).filter((x) => x.net < 0).slice(0, 5), [wallets]);
  const [view, setView] = useState<"overview" | "traders" | "holders" | "trades" | "about">("overview");
  const [feed, setFeed] = useState<"live" | "big">("live");
  const [bigChart, setBigChart] = useState(false);
  const [span, setSpan] = useState<"all" | "today" | "buyers" | "sellers">("all");
  const insights = useInsights(mint);
  const about = useAbout(mint).d;
  const launchData = useLaunch(mint, about?.dev ?? null);
  const sameSize = useSameSize(mint, meta?.pool ?? null);
  const tabsRef = useRef<HTMLDivElement>(null);
  // coin bar that sticks under the app header once the coin's own header scrolls away
  const headRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const el = headRef.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setPinned(!e.isIntersecting && e.boundingClientRect.top < 120), { rootMargin: "-120px 0px 0px 0px" });
    io.observe(el); return () => io.disconnect();
  }, [meta != null]);
  useEffect(() => { setCurrentCoin(mint); }, [mint]);
  const [help, setHelp] = useState(false);
  const [folds, setFolds] = useState<string[]>([]);
  const fold = (k: string) => folds.includes(k);
  const flip = (k: string) => setFolds((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]));
  const sellData = useImpact(mint);
  const priceNow = meta?.price ?? trades.find((x) => x.p)?.p ?? null;
  // market cap from the same live price (CoinGecko's MC updates on its own schedule and drifts from the price)
  const mcNow = priceNow != null && meta?.supply ? priceNow * meta.supply : meta?.mcap ?? null;
  // market cap = price x every token. If that's 100x+ the money that actually went in since launch, most of it is paper.
  const paperCap = useMemo(() => {
    const t = stats.find((x) => x.k === "total");
    if (!t || mcNow == null || mcNow < 5e6) return [];
    const inflow = Math.max(t.net, 0);
    if (mcNow < 100 * Math.max(inflow, 1)) return [];
    return [`Market cap ${big(mcNow)}, but only ${big(inflow)} net has gone in since launch. Market cap counts every token at today's price; most of them have never been sold, so it can't be cashed out.`];
  }, [stats, mcNow]);
  const traders = useMemo(() => topTraders(wallets, priceNow), [wallets, priceNow]);
  const winners = traders.filter((x) => x.pnl > 0).slice(0, 5);
  const losers = [...traders].reverse().filter((x) => x.pnl < 0).slice(0, 3);
  const biggest = useMemo(() => [...trades].sort((a, b) => b.usd - a.usd).slice(0, 6), [trades]);
  const repeat = useMemo(() => new Map(wallets.map((x) => [x.w, x.buys])), [wallets]);

  // tag the wallets that matter most (Helius), once the trades are in.
  // Asked once per coin: without the guard this re-fired on every render until the answer came back.
  const tagsAsked = useRef("");
  useEffect(() => {
    if (!meta || tags || tagsAsked.current === mint) return;
    tagsAsked.current = mint;
    const ws = [...new Set([...winners, ...buyers, ...sellers].map((x) => x.w).concat(biggest.map((x) => x.w)))].slice(0, 12);
    getJson<Tags>(`/api/tags?mint=${encodeURIComponent(mint)}&w=${ws.join(",")}`).then((j) => j.holders && setTags(j)).catch(() => {});
    // track-record badges for the wallets that matter, plus the live tape's
    const rw = [...new Set(ws.concat(trades.slice(0, 20).map((x) => x.w)))].slice(0, 20);
    if (rw.length) getJson<{ records?: Record<string, Badge> }>(`/api/wallet?ws=${rw.join(",")}`).then((j) => setRecs(j.records ?? {})).catch(() => {});
  }, [meta, buyers, sellers, biggest, tags, mint, winners]);

  const holderOf = useMemo(() => new Map((tags?.holders ?? []).map((h) => [h.owner, h])), [tags]);
  function Tag({ w }: { w: string }) {
    const n = KOLS[w];
    const named = n ? (
      <a href={`https://pump.fun/profile/${w}`} target="_blank" rel="noreferrer" title={n.x ? "Known trader: this wallet's own Pump.fun profile links it to their X account" : "This wallet's Pump.fun username"}
        className="mr-1.5 text-[11px] font-semibold text-amber-200 underline decoration-amber-200/30 underline-offset-2">
        👤 {n.name}{n.x ? ` · @${n.x}` : ""}
      </a>
    ) : null;
    const out: string[] = [];
    const h = holderOf.get(w);
    if (h) out.push(`🐋 Top ${h.rank} holder${h.pct != null ? ` (${h.pct.toFixed(1)}%)` : ""}`);
    const a = tags?.wallets?.[w];
    if (a?.firstSeen && Date.now() - a.firstSeen < 3 * DAY) out.push("🆕 New wallet");
    else if (a && a.txs < 25) out.push("🆕 Barely used");
    if ((repeat.get(w) ?? 0) >= 3) out.push(`🔁 bought ${repeat.get(w)}× today`);
    const b = recs[w];
    if (b) {
      // full win/loss record lives on the wallet page (tap the wallet), not in this list
      if (b.flips >= 3 && b.medianHoldMin != null && b.medianHoldMin < 5) out.push("⚡ flipper");
      if (b.coins >= 3 && b.earlyBuys / b.coins >= 0.5) out.push("🎯 early buyer");
    }
    if (!named && !out.length) return null;
    return <>{named}{out.length > 0 && <span className="text-[11px] font-medium text-zinc-300">{out.join(" · ")}</span>}</>;
  }

  // money and price disagree? say so plainly
  // quick read: possibly linked wallets + one-line verdict
  const linked = useMemo(() => findLinked(trades, priceNow), [trades, priceNow]);
  // Mobula's per-coin labels for the linked group — a second, independent read on "is this a bundle?"
  const linkedLabels = useHolderLabels(linked?.wallets.slice(0, 100) ?? [], mint);
  const linkedFlags = useMemo(() => {
    const n = (l: string) => (linked?.wallets ?? []).filter((w) => linkedLabels[w]?.labels.includes(l)).length;
    return [["bundler", "bundlers"], ["insider", "insiders"], ["sniper", "snipers"], ["freshTrader", "fresh wallets"]]
      .map(([k, word]) => [n(k), word] as const).filter(([c]) => c > 0);
  }, [linked, linkedLabels]);
  const liveHolders = useLiveHolders(mint, meta?.pool);
  // the creator's wallet: how much they still hold (CoinGecko) and what they've done in our 24h trade feed
  const devRead = useMemo(() => {
    const d = about?.dev;
    if (!d) return null;
    let bought = 0, sold = 0, sells = 0;
    for (const t of trades) if (t.w === d) { if (t.k === "s") { sold += t.usd; sells++; } else bought += t.usd; }
    const hold = about?.devPct != null ? `Dev holds ${about.devPct < 0.1 ? "0" : about.devPct.toFixed(1)}%` : "Dev wallet found";
    const did = sold > 0 ? `sold ${usd(sold)} (${sells}×) in ${meta?.complete ? "24h" : `the last ${meta?.coveredHours.toFixed(1)}h`}`
      : bought > 0 ? `bought ${usd(bought)} more, no sells` : "no dev trades seen";
    return { text: `${hold} · ${did}.`, bad: sold > 0 || (about?.devPct ?? 0) >= 10 };
  }, [about?.dev, about?.devPct, trades, meta?.complete, meta?.coveredHours]);
  const roundTrips = useMemo(() => sameTxRoundTrips(trades), [trades]);
  // pump.fun's site gives every coin an address ending in "pump"; a pump.fun coin without it was made by a script/contract
  const offSite = !!about?.pump && !mint.endsWith("pump");
  const red = useMemo(() => redFlags({
    trades, vol24: meta?.vol24 ?? null, mcap: mcNow ?? meta?.mcap ?? null,
    ageMs: meta?.launched ? Date.now() - meta.launched : null,
    holders: about?.holders ?? null,
    fromLaunch: !!meta?.launched && trades.length > 0 && trades[trades.length - 1].t <= meta.launched + 10 * 60e3,
  }), [trades, meta?.vol24, meta?.mcap, meta?.launched, mcNow, about?.holders]);
  const quick = useMemo(() => verdict({
    windows: stats,
    ageMs: meta?.launched ? Date.now() - meta.launched : null,
    top10Pct: liveHolders?.top10Pct ?? insights.data?.holders?.top10Pct ?? null, // same number as the Holders tab
    holders7d: insights.data?.holdersChart?.change7d ?? null,
    linked,
    red,
  }), [red, stats, meta?.launched, insights.data, linked, liveHolders?.top10Pct]);
  const [showLinked, setShowLinked] = useState(false);

  const alert = useMemo(() => {
    for (const s of stats.slice(1, 3)) {
      if (s.change == null || s.n < 10) continue;
      if (s.net > 0 && s.change < -0.01)
        return { tone: "amber", text: `${s.k === "total" ? "Since launch" : `Last ${s.k}`}: buyers are up ${usd(s.net)} net, but price is down ${(s.change * -100).toFixed(1)}%. Lots of small sells are soaking up a few big buys. Holders may be selling into a whale.` };
      if (s.net < 0 && s.change > 0.01)
        return { tone: "amber", text: `${s.k === "total" ? "Since launch" : `Last ${s.k}`}: price is up ${(s.change * 100).toFixed(1)}% while sellers are out ${usd(-s.net)} net. Thin buying is lifting the price. That can reverse fast.` };
    }
    return null;
  }, [stats]);

  if (err) return (
    <div className="space-y-3 rounded-2xl bg-red-400/10 p-4 text-red-300 ring-1 ring-inset ring-red-400/30">
      <p>{err}</p>
      <button onClick={() => openWallet(mint)} className="rounded-full bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-zinc-100 ring-1 ring-inset ring-white/15 active:bg-white/10">Is this a wallet? Open it ›</button>
    </div>
  );
  if (!meta) return (
    <div className="space-y-3 rounded-2xl bg-zinc-900/70 p-4 ring-1 ring-white/[0.07]">
      <CoinFlip label="Pulling every trade from the last 24h…" />
    </div>
  );

  return (
    <section className="space-y-4 rounded-2xl bg-zinc-900/70 p-4 text-sm ring-1 ring-white/[0.07]">
      <div className="sticky z-30 -mx-4 h-0" style={{ top: "var(--hdr, 0px)" }}>
        <button onClick={() => headRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })} aria-hidden={!pinned} tabIndex={pinned ? 0 : -1}
          className={`flex w-full items-center gap-2 border-b border-white/[0.06] bg-[#0b0d10]/90 px-4 py-2 text-left backdrop-blur-xl transition duration-200 ${pinned ? "opacity-100" : "pointer-events-none -translate-y-2 opacity-0"}`}>
          {meta.image
            ? <img src={meta.image} alt="" className="h-6 w-6 shrink-0 rounded-full" />
            : <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[9px] font-bold text-zinc-400">{meta.symbol.slice(0, 3)}</span>}
          <span className="min-w-0 truncate font-display font-bold">{meta.symbol}</span>
          {priceNow != null && <span className="num ml-auto shrink-0 font-semibold">{fmtPrice(priceNow)}</span>}
          {mcNow != null && <span className="num shrink-0 text-xs text-zinc-400">MC {big(mcNow)}</span>}
          {meta.change24 != null && <span className={`num shrink-0 text-xs font-semibold ${meta.change24 >= 0 ? "text-emerald-400" : "text-red-400"}`}>{meta.change24 >= 0 ? "+" : ""}{meta.change24.toFixed(1)}%</span>}
        </button>
      </div>
      <div ref={headRef} className="space-y-1.5">
        <div className="flex items-center gap-2.5">
          {meta.image
            ? <img src={meta.image} alt="" className="h-10 w-10 shrink-0 rounded-full" />
            : <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-bold text-zinc-400">{meta.symbol.slice(0, 3)}</div>}
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-xl font-bold leading-tight">{meta.symbol}</div>
            {meta.name && meta.name !== meta.symbol && <div className="truncate text-xs text-zinc-500">{meta.name}</div>}
          </div>
          <button onClick={() => setLive(!live)} className={`flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${live ? "bg-emerald-400/10 text-emerald-300 ring-emerald-400/30" : "bg-white/[0.04] text-zinc-400 ring-white/10"}`}>
            <span className={`h-2 w-2 rounded-full bg-current ${live ? "live-dot" : ""}`} />{live ? (streaming ? "Live" : "Live · 10s") : "Paused"}
          </button>
          <ShareButton kind="c" addr={mint} title={`${meta?.symbol ?? "Coin"} on coinfyi`} />
          {onClose && <button onClick={onClose} aria-label="Close coin" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.04] text-zinc-400 ring-1 ring-inset ring-white/10 active:bg-white/10">✕</button>}
        </div>
        {priceNow != null && (
          <div className="flex items-baseline gap-x-2 overflow-hidden whitespace-nowrap">
            <span className="num font-display text-[28px] font-bold leading-none">{fmtPrice(priceNow)}</span>
            {meta.change24 != null && (
              <span className={`num whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${meta.change24 >= 0 ? "bg-emerald-400/10 text-emerald-400" : "bg-red-400/10 text-red-400"}`}>
                {meta.change24 >= 0 ? "+" : ""}{meta.change24.toFixed(1)}% 24h
              </span>
            )}
          </div>
        )}
        <CoinStats mcap={mcNow} vol={meta.vol24 ?? null} launched={meta.launched ?? null} />
      </div>

      <SafetyCheck about={about} offSite={offSite} extra={paperCap} sameSize={sameSize} launch={launchData?.launch ?? null} onAbout={() => { setView("about"); tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
      {about?.description && (
        <button onClick={() => { setView("about"); tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
          className="-mt-1 block w-full text-left text-[13px] leading-snug text-zinc-400">
          <span className="line-clamp-2">{about.description}</span>
          <span className="font-semibold text-emerald-300">About this coin ›</span>
        </button>
      )}
      {meta.pool && (
        <Chart pool={meta.pool} mint={mint} symbol={meta.symbol} image={meta.image} supply={meta.supply ?? null} launched={meta.launched ?? null} big={bigChart} onBig={setBigChart}
          tick={trades[0]?.p ? { t: trades[0].t, p: trades[0].p, usd: trades[0].usd } : null} />
      )}

      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => openSwap(mint, "buy", meta.symbol)} className="rounded-xl bg-emerald-400 py-2.5 font-semibold text-zinc-950 active:bg-emerald-300">Buy {meta.symbol}</button>
        <button onClick={() => openSwap(mint, "sell", meta.symbol)} className="rounded-xl bg-white/[0.06] py-2.5 font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">Sell {meta.symbol}</button>
      </div>
      {SWAP_FEE_NOTE && <p className="-mt-2 text-center text-[10px] text-zinc-500">{SWAP_FEE_NOTE}</p>}

      <div ref={tabsRef} className="grid scroll-mt-20 grid-cols-5 gap-1 rounded-xl bg-white/[0.03] p-1 text-[13px] font-semibold ring-1 ring-inset ring-white/[0.06]">
        {([["overview", "Overview"], ["traders", "Traders"], ["holders", "Holders"], ["trades", "Trades"], ["about", "About"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`rounded-lg py-2 transition ${view === k ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 active:bg-white/10"}`}>
            {label}{k === "trades" && live ? " •" : ""}
          </button>
        ))}
      </div>

      {view === "overview" && (
        <div className="space-y-2.5">
          {(quick.lines.length > 0 || devRead) && (
            <div className={`rounded-xl p-3.5 ring-1 ring-inset ${
              quick.tone === "bad" ? "bg-red-400/10 ring-red-400/30" : quick.tone === "warn" ? "bg-amber-400/10 ring-amber-400/30"
              : quick.tone === "good" ? "bg-emerald-400/10 ring-emerald-400/25" : "bg-white/[0.03] ring-white/[0.08]"}`}>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {quick.tone === "bad" ? "🔴" : quick.tone === "warn" ? "🟡" : quick.tone === "good" ? "🟢" : "⚪"} Quick read
              </div>
              {quick.lines.map((l) => <p key={l} className="text-[15px] leading-snug text-zinc-100">{l}</p>)}
              {devRead && (
                <button onClick={() => openWallet(about!.dev!, "Dev (creator)")} className={`mt-1 block text-left text-[15px] font-semibold leading-snug ${devRead.bad ? "text-red-300" : "text-zinc-100"}`}>
                  {devRead.text} <span className="text-zinc-500">›</span>
                </button>
              )}
            </div>
          )}
          <div className="px-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Checks · tap to open</div>
          {launchData !== null && (
            <Fold title="Launch & dev" {...launchLine(launchData)} open={fold("launch")} onToggle={() => flip("launch")}>
              {launchData && <LaunchBody d={launchData} mint={mint} />}
            </Fold>
          )}
          {linked && (() => {
            const t = linkedText(linked);
            const hot = linked.status === "selling";
            return (
              <Fold title="Possibly linked wallets" line={`${linked.wallets.length} wallets bought together · ${linked.status === "selling" ? "selling now" : linked.status === "buying" ? "still buying" : linked.status === "sold" ? "mostly sold out" : "holding"}`}
                tone={hot ? "bad" : "warn"} open={fold("linked")} onToggle={() => flip("linked")}>
                <p className="text-sm text-zinc-100">{t.head}</p>
                <p className="num mt-1 text-xs text-zinc-400">{t.money}</p>
                <p className={`mt-1 text-sm font-semibold ${hot ? "text-red-300" : linked.status === "buying" ? "text-amber-200" : "text-zinc-300"}`}>{t.now}</p>
                {linkedFlags.length > 0 && (
                  <p className="mt-1 text-sm text-red-200">Mobula flags {linkedFlags.map(([c, word]) => `${c} as ${word}`).join(", ")}.</p>
                )}
                <button onClick={() => setShowLinked(!showLinked)}
                  className="mt-2 rounded-full bg-white/[0.05] px-3 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
                  {showLinked ? "Hide wallets ⌃" : `Show the ${linked.wallets.length} wallets ⌄`}
                </button>
                {showLinked && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {linked.wallets.map((w) => (
                      <button key={w} onClick={() => openWallet(w)}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[13px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
                        <WName w={w} />
                        {(linkedLabels[w]?.labels ?? []).slice(0, 2).map((l) => { const g = labelTag(l); return (
                          <span key={l} className={`rounded px-1 font-sans text-[10px] font-semibold ${g.tone === "bad" ? "bg-red-400/15 text-red-300" : g.tone === "warn" ? "bg-amber-400/15 text-amber-200" : g.tone === "good" ? "bg-emerald-400/15 text-emerald-300" : "bg-white/[0.06] text-zinc-400"}`}>{g.text}</span>
                        ); })}
                        <span className="text-zinc-500">›</span>
                      </button>
                    ))}
                  </div>
                )}
                <FundCheck wallets={linked.wallets} />
                <p className="mt-2 text-[10px] text-zinc-500">Same-size buys within seconds can mean one person or a bot group — or coincidence. A heads-up, not proof. Based on the last 24h of trades.{linkedFlags.length > 0 && " Wallet labels: Mobula’s estimates, not proof."}</p>
              </Fold>
            );
          })()}
          {sellData !== null && (
            <Fold title="Can you sell?" {...sellLine(sellData)} open={fold("sell")} onToggle={() => flip("sell")}>
              {sellData && <SellBody d={sellData} />}
            </Fold>
          )}
          {stats.length > 0 && (
            <Fold title="Money flow" {...flowLine(stats, !!alert)} open={fold("flow")} onToggle={() => flip("flow")}>
              <div className="space-y-3">
          {alert && <div className="flex gap-3 rounded-xl bg-amber-400/10 p-3.5 text-amber-100 ring-1 ring-inset ring-amber-400/30"><span className="font-display text-lg leading-none text-amber-300">!</span><span>{alert.text}</span></div>}

          <div className={`grid gap-1.5 ${["grid-cols-1", "grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4", "grid-cols-5"][stats.length] ?? "grid-cols-4"}`}>
            {stats.map((s) => {
              return (
                <div key={s.k} className="rounded-xl bg-white/[0.03] px-1.5 py-2.5 text-center ring-1 ring-inset ring-white/[0.06]">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{s.k === "total" ? "Total" : s.k}</div>
                  <div className={`num mt-0.5 font-display text-[14px] font-bold tracking-tight ${s.net >= 0 ? "text-emerald-300" : "text-red-300"}`}>{usd(s.net)}</div>
                  <div className="mx-1 mt-1.5 flex h-1 overflow-hidden rounded-full bg-red-400/70">
                    <div className="bg-emerald-400" style={{ width: `${s.buy + s.sell ? (s.buy / (s.buy + s.sell)) * 100 : 50}%` }} />
                  </div>
                  <div className="num mt-1 text-[10px] leading-tight text-zinc-500"><div><span className="text-emerald-400/80">{count(s.buyers)}</span> in</div><div><span className="text-red-400/80">{count(s.sellers)}</span> out</div></div>
                  {s.change != null && <div className={`num whitespace-nowrap text-[10px] font-medium ${s.change >= 0 ? "text-emerald-400" : "text-red-400"}`}>{s.change >= 0 ? "+" : ""}{(s.change * 100).toFixed(1)}%</div>}
                  {s.k === "total" && <div className="whitespace-nowrap text-[9px] text-zinc-500">since launch</div>}
                </div>
              );
            })}
          </div>
          <button onClick={() => setHelp(!help)} className="w-fit rounded-full bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-400 ring-1 ring-inset ring-white/10 active:bg-white/10">{help ? "Hide help ✕" : "ⓘ What do these mean?"}</button>
          {help && <p className="text-[11px] text-zinc-500">Net = dollars bought minus sold. % = price change over that window. Boxes only show windows the coin is old enough for; Total = since launch. Very busy coins use CoinGecko’s own buy/sell totals for the pool on the longer windows. Bar = share of dollars buying (green) vs selling (red). In / out = wallets. Wallet tags: “bought 70× today” = buys of this coin. Tap any wallet to see its record on other coins. Top traders = profit from the last 24h, leftover tokens valued at today’s price.</p>}
              </div>
            </Fold>
          )}
        </div>
      )}

      {view === "traders" && (
        <div className="space-y-3">
          <Seg value={span} onChange={setSpan} options={[["all", "All time"], ["today", "Today"], ["buyers", "Buyers"], ["sellers", "Sellers"]]} />
          {span === "all" && <AllTimeTraders data={insights.data} failed={insights.failed} priceNow={priceNow} />}
          {span === "today" && <div>
            {winners.length === 0 && <div className="text-zinc-500">No wallet has both bought and sold at a profit yet.</div>}
            {winners.map((r, i) => (
              <div key={r.w} className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold ${i === 0 ? "bg-amber-300 text-zinc-900" : "bg-white/[0.06] text-zinc-300"}`}>{i + 1}</span>
                  <div className="min-w-0">
                    <button onClick={() => openWallet(r.w)} className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[13px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10"><WName w={r.w} /><span className="text-zinc-500">›</span></button>
                    <div><Tag w={r.w} /></div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="num font-display font-semibold text-emerald-300">+{usd(r.pnl)}</div>
                  <div className="num whitespace-nowrap text-[10px] text-zinc-500">in {usd(r.bought)} · out {usd(r.sold)}</div>
                  {r.holding >= 1 && <div className="num whitespace-nowrap text-[10px] text-zinc-500">holds {usd(r.holding)}</div>}
                </div>
              </div>
            ))}
            {losers.length > 0 && (
              <div className="mt-2 text-[11px] text-zinc-500">
                Worst: {losers.map((r) => <button key={r.w} onClick={() => openWallet(r.w)} className="mb-1 mr-1.5 inline-flex rounded-md bg-red-400/10 px-1.5 py-0.5 font-mono text-red-300 ring-1 ring-inset ring-red-400/20 active:bg-red-400/20"><WName w={r.w} /> {usd(r.pnl)}</button>)}
              </div>
            )}
          </div>}
          {span === "buyers" && <WalletList title="Biggest buyers (24h)" rows={buyers} Tag={Tag} />}
          {span === "sellers" && <WalletList title="Biggest sellers (24h)" rows={sellers} Tag={Tag} />}
        </div>
      )}
      {view === "holders" && <Holders data={insights.data} failed={insights.failed} live={liveHolders} priceNow={priceNow} trades={trades} launched={meta.launched ?? null} dev={about?.dev ?? null} count={about?.holders ?? null} mint={mint} onRefresh={insights.reload} />}
      {view === "trades" && (
        <div className="space-y-3">
          <p className="num px-1 text-xs text-zinc-400">
            {trades.length.toLocaleString()} trades {meta.complete ? "in 24h" : `in the last ${meta.coveredHours.toFixed(1)}h`}
            {roundTrips > 0 && <span className="text-amber-300"> · {roundTrips.toLocaleString()} same-tx buy+sell</span>} ·{" "}
            <a className="underline" href={`https://solscan.io/token/${mint}`} target="_blank" rel="noreferrer">{short(mint)} on Solscan</a>
          </p>
          <Seg value={feed} onChange={setFeed} options={[["live", live ? "Live •" : "Latest"], ["big", "Biggest"]]} />
          {feed === "live" && <div>{trades.slice(0, 20).map((x) => <Row key={key(x)} x={x} Tag={Tag} flash={fresh.has(key(x))} />)}</div>}
          {feed === "big" && <div>{biggest.map((x) => <Row key={key(x)} x={x} Tag={Tag} />)}</div>}
        </div>
      )}
      {view === "about" && <About mint={mint} mcap={mcNow} launched={meta.launched ?? null} />}

    </section>
  );
}

function WalletList({ title, rows, Tag }: { title: string; rows: ReturnType<typeof byWallet>; Tag: (p: { w: string }) => ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</div>
      {rows.length === 0 && <div className="text-zinc-500">None yet.</div>}
      {rows.map((r) => (
        <div key={r.w} className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-2">
          <div className="min-w-0">
            <button onClick={() => openWallet(r.w)} className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[13px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10"><WName w={r.w} /><span className="text-zinc-500">›</span></button>
            <div><Tag w={r.w} /></div>
          </div>
          <div className="text-right">
            <div className={r.net >= 0 ? "font-semibold text-emerald-300" : "font-semibold text-red-300"}>{usd(r.net)}</div>
            <div className="text-[10px] text-zinc-500">{r.buys} {r.buys === 1 ? "buy" : "buys"} · {r.sells} {r.sells === 1 ? "sell" : "sells"}</div>
            {Math.abs(r.tokens) >= 1 && <div className="num text-[10px] text-zinc-400">{r.tokens > 0 ? "+" : "−"}{fmtTokens(Math.abs(r.tokens))} tokens</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

function Row({ x, Tag, flash }: { x: Trade; Tag: (p: { w: string }) => ReactNode; flash?: boolean }) {
  const big = x.usd >= BIG;
  return (
    <div className={`flex items-center justify-between gap-2 border-b border-white/[0.05] border-l-2 py-2 pl-2.5 pr-1 ${x.k === "b" ? "border-l-emerald-400" : "border-l-red-400"} ${big ? (x.k === "b" ? "bg-emerald-400/[0.07]" : "bg-red-400/[0.07]") : ""} ${flash ? "flash" : ""}`}>
      <div className="min-w-0">
        <span className={x.k === "b" ? "font-semibold text-emerald-300" : "font-semibold text-red-300"}>{x.k === "b" ? "BUY" : "SELL"}</span>{" "}
        <button onClick={() => openWallet(x.w)} className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[13px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10"><WName w={x.w} /><span className="text-zinc-500">›</span></button>
        <div><Tag w={x.w} /></div>
      </div>
      <div className="text-right">
        <a href={`https://solscan.io/tx/${x.tx}`} target="_blank" rel="noreferrer" className={`font-semibold ${big ? "text-white" : "text-zinc-300"}`}>{usd(x.usd)}</a>
        <div className="text-[10px] text-zinc-500">{ago(x.t)} ago</div>
      </div>
    </div>
  );
}

// small segmented switch used inside sections
function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return (
    <div className="flex w-fit max-w-full rounded-full bg-white/[0.04] p-0.5 text-xs font-semibold ring-1 ring-inset ring-white/[0.08]">
      {options.map(([k, label]) => (
        <button key={k} onClick={() => onChange(k)} className={`rounded-full px-3 py-1.5 ${value === k ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 active:bg-white/10"}`}>{label}</button>
      ))}
    </div>
  );
}

// "If you sell right now": Jupiter's real quotes for $1K / $10K / $100K, so "can I get out" is a number
type ImpactData = { sells: { usd: number; get: number | null; impact: number | null }[] };
// undefined = still loading, null = nothing to show
function useImpact(mint: string) {
  const [d, setD] = useState<ImpactData | null | undefined>(undefined);
  useEffect(() => {
    let dead = false; setD(undefined);
    fetch(`/api/impact?mint=${mint}`).then((r) => (r.ok ? r.json() : null)).then((j) => !dead && setD(j?.sells?.length ? j : null)).catch(() => !dead && setD(null));
    return () => { dead = true; };
  }, [mint]);
  return d;
}
function sellLine(d: ImpactData | undefined): { line: string; tone: Tone } {
  if (!d) return { line: "Checking…", tone: "muted" };
  const s = d.sells.find((x) => x.usd === 10_000) ?? d.sells[0];
  const k = s.usd >= 1000 ? `$${s.usd / 1000}K` : `$${s.usd}`;
  if (s.get == null) return { line: `No route to sell ${k}`, tone: "bad" };
  const lost = 1 - s.get / s.usd;
  return { line: lost <= 0.0005 ? `Selling ${k} gets about full value` : `Selling ${k} costs about ${(lost * 100).toFixed(lost < 0.1 ? 1 : 0)}%`, tone: lost < 0.02 ? "good" : lost < 0.1 ? "warn" : "bad" };
}
function SellBody({ d }: { d: ImpactData }) {
  const k = (n: number) => (n >= 1000 ? `$${n / 1000}K` : `$${n}`);
  const money = (n: number) => (n >= 1e3 ? `$${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : `$${n.toFixed(0)}`);
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {d.sells.map((s) => {
          const lost = s.get != null ? 1 - s.get / s.usd : null;
          const tone = lost == null ? "text-zinc-400" : lost < 0.02 ? "text-emerald-300" : lost < 0.1 ? "text-amber-200" : "text-red-300";
          return (
            <div key={s.usd} className="rounded-lg bg-white/[0.03] px-2.5 py-2 ring-1 ring-inset ring-white/[0.06]">
              <div className="text-[11px] text-zinc-400">Sell {k(s.usd)}</div>
              {s.get == null ? <div className="num font-semibold text-red-300">No route</div> : (
                <>
                  <div className="num font-display font-semibold">get {money(s.get)}</div>
                  <div className={`num text-[11px] font-semibold ${tone}`}>{lost! <= 0.0005 ? "≈ full value" : `−${(lost! * 100).toFixed(lost! < 0.1 ? 1 : 0)}%`}</div>
                </>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">USDC you’d get back, from Jupiter’s live route across every pool, fees included. Changes with every trade.</p>
    </div>
  );
}

// "How it launched": the creator, what they bought in the creation transaction, buys that landed in the same block
// (bundled launch), and the creator's other coins with what they're worth now. Facts only.
type LaunchData = {
  launch: { at: number | null; by: string; devBuyPct: number | null;
    sameBlock: { txs: number; wallets: number; pct: number | null; top: { w: string; pct: number | null }[] } } | null;
  dev: string | null;
  devCoins: { scanned: number; coins: { mint: string; at: number | null; symbol: string | null; image: string | null; mcap: number | null; listed: boolean }[] } | null;
};
function useLaunch(mint: string, dev: string | null) {
  const [d, setD] = useState<LaunchData | null | undefined>(undefined);
  useEffect(() => {
    let dead = false; setD(undefined);
    fetch(`/api/launch?mint=${mint}${dev ? `&dev=${dev}` : ""}`).then((r) => (r.ok ? r.json() : null))
      .then((j: LaunchData | null) => !dead && setD(j && (j.launch || j.devCoins?.coins.length) ? j : null)).catch(() => !dead && setD(null));
    return () => { dead = true; };
  }, [mint, dev]);
  return d;
}
function launchLine(d: LaunchData | undefined): { line: string; tone: Tone } {
  if (!d) return { line: "Checking…", tone: "muted" };
  const p = (n: number | null) => (n == null ? "?" : n < 0.1 ? "<0.1%" : `${n.toFixed(n < 10 ? 1 : 0)}%`);
  const l = d.launch, sb = l?.sameBlock, coins = d.devCoins?.coins ?? [];
  const parts: string[] = [];
  if (l?.devBuyPct != null && l.devBuyPct >= 0.1) parts.push(`Creator bought ${p(l.devBuyPct)} at launch`);
  if (sb && sb.wallets > 0) parts.push(`${sb.wallets} wallet${sb.wallets === 1 ? "" : "s"} got ${p(sb.pct)} in the launch block`);
  else if (l) parts.push("no launch-block buyers");
  if (coins.length) parts.push(`creator made ${coins.length} other coin${coins.length === 1 ? "" : "s"}`);
  const tone: Tone = (sb?.pct ?? 0) >= 10 ? "bad" : (sb && sb.wallets > 0) || (l?.devBuyPct ?? 0) >= 10 ? "warn" : "good";
  const line = parts.join(" · ");
  return { line: line.charAt(0).toUpperCase() + line.slice(1), tone };
}
function LaunchBody({ d, mint }: { d: LaunchData; mint: string }) {
  const [all, setAll] = useState(false);
  const l = d.launch, dc = d.devCoins;
  const p = (n: number | null) => (n == null ? "—" : n < 0.1 ? "<0.1%" : `${n.toFixed(n < 10 ? 1 : 0)}%`);
  const mc = (n: number | null) => (n == null ? "no price" : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`);
  const date = (t: number | null) => (t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "?");
  const coins = dc?.coins ?? [];
  const under10k = coins.filter((c) => c.mcap == null || c.mcap < 10_000).length;
  const shown = all ? coins : coins.slice(0, 4);
  const sb = l?.sameBlock;
  const bundled = !!sb && sb.wallets > 0;
  return (
    <div>
      {l && (
        <div className="space-y-1.5 text-sm text-zinc-200">
          <p>Created {date(l.at)} by{" "}
            <button onClick={() => openWallet(l.by, "Creator")} className="rounded-md bg-white/[0.06] px-1.5 font-mono text-[12px] text-amber-200 ring-1 ring-inset ring-white/10">{l.by.slice(0, 4)}…{l.by.slice(-4)} ›</button>
          </p>
          {l.devBuyPct != null && l.devBuyPct >= 0.1 && <p>Creator bought <b>{p(l.devBuyPct)}</b> of supply at launch.</p>}
          {bundled ? (
            <p className={(sb!.pct ?? 0) >= 10 ? "text-red-200" : "text-amber-100"}>
              <b>{sb!.wallets} wallet{sb!.wallets === 1 ? "" : "s"}</b> bought in the same block the coin was created, getting <b>{p(sb!.pct)}</b> of supply.
            </p>
          ) : <p className="text-zinc-400">No other wallets bought in the creation block.</p>}
          {bundled && sb!.top.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {sb!.top.map((x) => (
                <button key={x.w} onClick={() => openWallet(x.w, null)}
                  className="rounded-full bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-zinc-300 ring-1 ring-inset ring-white/10 active:bg-white/10">
                  {x.w.slice(0, 4)}…{x.w.slice(-4)} · {p(x.pct)} ›
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {l && <BundleCheck mint={mint} />}
      {dc && (
        <div className="mt-3 border-t border-white/[0.06] pt-2.5">
          <p className="text-sm text-zinc-200">
            {coins.length === 0 ? "No other coins made by this creator in its last " + dc.scanned + " transactions."
              : <>Creator made <b>{coins.length}</b> other coin{coins.length === 1 ? "" : "s"} in its last {dc.scanned} transactions{coins.length ? <>: <b>{under10k}</b> now under $10K or no price.</> : "."}</>}
          </p>
          {shown.map((c) => (
            <button key={c.mint} onClick={() => openCoin(c.mint)}
              className="mt-1.5 flex w-full items-center gap-2.5 rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-left ring-1 ring-inset ring-white/[0.06] active:bg-white/[0.06]">
              {c.image ? <img src={c.image} alt="" className="h-6 w-6 rounded-full" /> : <span className="h-6 w-6 rounded-full bg-zinc-800" />}
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{c.symbol ?? `${c.mint.slice(0, 4)}…${c.mint.slice(-4)}`}</span>
              <span className="text-[11px] text-zinc-500">{date(c.at)}</span>
              <span className={`num text-sm font-semibold ${c.mcap != null && c.mcap >= 100_000 ? "text-emerald-300" : "text-zinc-400"}`}>MC {mc(c.mcap)}</span>
              <span className="text-zinc-500">›</span>
            </button>
          ))}
          {coins.length > 4 && (
            <button onClick={() => setAll(!all)} className="mt-2 w-full rounded-lg bg-white/[0.05] py-1.5 text-xs font-semibold text-zinc-300 ring-1 ring-inset ring-white/10">
              {all ? "Show fewer" : `Show all ${coins.length}`}
            </button>
          )}
        </div>
      )}
      <p className="mt-2 text-[11px] text-zinc-500">From the coin's first transactions and the creator wallet's last 100 (Helius). Market caps from CoinGecko, right now.</p>
    </div>
  );
}

type Tone = "good" | "warn" | "bad" | "muted";
const DOT: Record<Tone, string> = { good: "bg-emerald-400", warn: "bg-amber-400", bad: "bg-red-400", muted: "bg-zinc-500" };

// one check on the Overview: a dot, a title, one line; tap to open the full card
function Fold({ title, line, tone, open, onToggle, children }: { title: string; line: string; tone: Tone; open: boolean; onToggle: () => void; children?: ReactNode }) {
  const ring = tone === "bad" ? "ring-red-400/30" : "ring-white/[0.08]";
  return (
    <div className={`overflow-hidden rounded-xl bg-white/[0.03] ring-1 ring-inset ${ring}`}>
      <button onClick={onToggle} aria-expanded={open} className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left active:bg-white/[0.04]">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[tone]}`} />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-zinc-100">{title}</span>
          <span className="block text-[13px] leading-snug text-zinc-400">{line}</span>
        </span>
        <span className="shrink-0 rounded-full bg-white/[0.05] px-2.5 py-1 text-xs font-semibold text-zinc-300 ring-1 ring-inset ring-white/10">{open ? "Hide" : "Open"}</span>
      </button>
      {open && children && <div className="px-3.5 pb-3.5">{children}</div>}
    </div>
  );
}

function flowLine(stats: { k: string; net: number }[], alert: boolean): { line: string; tone: Tone } {
  const s = stats.find((x) => x.k === "1h") ?? stats[0];
  const when = s.k === "total" ? "since launch" : `in the last ${s.k}`;
  const m = Math.abs(s.net) >= 1e6 ? `$${(Math.abs(s.net) / 1e6).toFixed(2)}M` : Math.abs(s.net) >= 1e3 ? `$${(Math.abs(s.net) / 1e3).toFixed(1)}K` : `$${Math.abs(s.net).toFixed(0)}`;
  const line = `${s.net >= 0 ? "Net buying" : "Net selling"} ${m} ${when}${alert ? " · money and price disagree" : ""}`;
  return { line, tone: alert ? "warn" : s.net >= 0 ? "good" : "warn" };
}

function big(n: number) {
  return n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`;
}
function CoinStats({ mcap, vol, launched }: { mcap: number | null; vol: number | null; launched: number | null }) {
  const boxes: { k: string; v: string; hot?: boolean }[] = [];
  if (mcap != null) boxes.push({ k: "Mkt cap", v: big(mcap) });
  if (vol != null) boxes.push({ k: "Vol 24h", v: big(vol) });
  if (launched) { const ms = Date.now() - launched; boxes.push({ k: ms < 864e5 ? "Brand new" : "Age", v: age(launched), hot: ms < 7 * 864e5 }); }
  if (!boxes.length) return null;
  return (
    <div className={`grid gap-1.5 pt-1 ${boxes.length === 3 ? "grid-cols-3" : boxes.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
      {boxes.map((b) => (
        <div key={b.k} className={`rounded-xl px-1 py-2 text-center ring-1 ring-inset ${b.hot ? "bg-amber-400/[0.08] ring-amber-400/25" : "bg-white/[0.03] ring-white/[0.06]"}`}>
          <div className={`text-[11px] font-semibold uppercase tracking-wider ${b.hot ? "text-amber-300" : "text-zinc-400"}`}>{b.k}</div>
          <div className={`num font-display text-[15px] font-bold ${b.hot ? "text-amber-100" : "text-zinc-100"}`}>{b.v}</div>
        </div>
      ))}
    </div>
  );
}

// every token-level warning in one button; opens grouped as Danger / Heads-up / Good
type SameSize = { count: number; eachPct: number; totalPct: number; wallets: string[] };
type HolderFlags = { sameSize: SameSize | null; topOne: { w: string; pct: number } | null };
// top holders holding the same-size bag (read once from the chain; cheap)
function useSameSize(mint: string, pool: string | null) {
  const [d, setD] = useState<HolderFlags | null>(null);
  useEffect(() => {
    let dead = false; setD(null);
    if (!pool) return;
    fetch(`/api/holders?mint=${mint}&pool=${pool}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead) setD(j?.rows ? { sameSize: j.sameSize ?? null, topOne: j.topOne ?? null } : null); }).catch(() => {});
    return () => { dead = true; };
  }, [mint, pool]);
  return d;
}
function SafetyCheck({ about, offSite, onAbout, extra = [], sameSize = null, launch = null }: { about: ReturnType<typeof useAbout>["d"]; offSite: boolean; onAbout: () => void; extra?: string[]; sameSize?: HolderFlags | null; launch?: LaunchData["launch"] }) {
  type Item = { text: string; tap?: () => void; title?: string };
  const danger: Item[] = [], heads: Item[] = [], good: Item[] = [], info: Item[] = [];
  const pw = about?.pairedWith;
  const tapPair = pw && pw.symbol !== "SOL" && pw.symbol !== "USDC" ? () => openCoin(pw.mint) : undefined;
  if (about?.permanentDelegate) danger.push({ text: "Someone can move or burn anyone's tokens", title: "A Token-2022 permanent delegate can move or burn tokens out of any wallet" });
  if (about?.startsFrozen) danger.push({ text: "New wallets start frozen" });
  if (about?.nonTransferable) danger.push({ text: "Token can't be transferred" });
  // one wallet split into many: same-size bags among the top holders
  const f1 = (n: number) => (n < 10 ? n.toFixed(1) : n.toFixed(0));
  const ss = sameSize?.sameSize;
  if (ss) (ss.totalPct >= 10 ? danger : heads).push({ text: `${ss.count} top wallets hold the same-size bag (~${f1(ss.eachPct)}% each, ${f1(ss.totalPct)}% total)`, title: "Real buyers never hold matching amounts; one wallet splitting its supply does" });
  // one wallet (not the pool) holding most of the supply can dump it all at once
  const t1 = sameSize?.topOne;
  if (t1 && t1.pct >= 20) (t1.pct >= 50 ? danger : heads).push({ text: `One wallet holds ${f1(t1.pct)}% of the supply`, tap: () => openWallet(t1.w, null) });
  // the creator and the wallets buying in its launch block took a big share of the supply
  const atLaunch = launch ? (launch.devBuyPct ?? 0) + (launch.sameBlock?.pct ?? 0) : 0;
  if (atLaunch >= 20) (atLaunch >= 50 ? danger : heads).push({
    text: `Creator + launch-block buyers took ${atLaunch < 10 ? atLaunch.toFixed(1) : atLaunch.toFixed(0)}% at launch`,
    title: "A big share bought in the first block usually means the creator bought it with several wallets. Run the Bundle check under Launch & dev to see if they're the same money",
  });
  if (about?.taxPct != null) heads.push({ text: `${about.taxPct % 1 ? about.taxPct.toFixed(2) : about.taxPct}% tax on every buy, sell and transfer`, title: "A Token-2022 transfer fee" });
  for (const t of extra) heads.push({ text: t });
  if (offSite) heads.push({ text: `Made off pump.fun's site · address doesn't end in "pump"` });
  if (about?.pump?.holderRewards) good.push({ text: `Holder rewards · paid in ${pw?.symbol === "SOL" || !pw ? "SOL" : `$${pw.symbol}`}`, tap: tapPair, title: "Trading fees are paid out to holders several times an hour" });
  else if (about?.rewardsClaim) good.push({ text: "Says it pays holders · see About", tap: onAbout });
  if (pw && pw.symbol !== "SOL") info.push({ text: `Paired with ${pw.symbol === "USDC" ? "USDC" : `$${pw.symbol}`}`, tap: tapPair });
  const [picked, setOpen] = useState<boolean | null>(null);
  const open = picked ?? danger.length > 0; // opens itself when there's danger, until the user taps
  if (!danger.length && !heads.length && !good.length && !info.length) return null;
  const sum = [danger.length && `${danger.length} danger`, heads.length && `${heads.length} heads-up`, good.length && `${good.length} good`].filter(Boolean).join(" · ") || "Nothing risky in the token's settings";
  const tone: Tone = danger.length ? "bad" : heads.length ? "warn" : "good";
  const box = tone === "bad" ? "bg-red-400/10 ring-red-400/35" : tone === "warn" ? "bg-amber-400/10 ring-amber-400/30" : "bg-emerald-400/[0.07] ring-emerald-400/25";
  const subColor = tone === "bad" ? "text-red-200" : tone === "warn" ? "text-amber-200" : "text-emerald-200";
  const group = (label: string, items: Item[], head: string, body: string) => items.length > 0 && (
    <div>
      <div className={`text-[11px] font-bold uppercase tracking-wider ${head}`}>{label}</div>
      {items.map((x) => x.tap
        ? <button key={x.text} onClick={x.tap} title={x.title} className={`mt-1 block text-left text-sm font-medium ${body}`}>{x.text} <span className="text-zinc-500">›</span></button>
        : <p key={x.text} title={x.title} className={`mt-1 text-sm ${body}`}>{x.text}</p>)}
    </div>
  );
  return (
    <div className="space-y-1.5">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className={`flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left ring-1 ring-inset ${box}`}>
        <span className="flex shrink-0 gap-1">
          {danger.map((_, i) => <span key={`d${i}`} className="h-2 w-2 rounded-full bg-red-400" />)}
          {heads.map((_, i) => <span key={`h${i}`} className="h-2 w-2 rounded-full bg-amber-400" />)}
          {good.map((_, i) => <span key={`g${i}`} className="h-2 w-2 rounded-full bg-emerald-400" />)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-zinc-100">Safety check</span>
          <span className={`block text-[13px] ${subColor}`}>{sum}</span>
        </span>
        <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="space-y-2.5 rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-inset ring-white/[0.07]">
          {group("Danger", danger, "text-red-300", "text-red-100")}
          {group("Heads-up", heads, "text-amber-300", "text-amber-100")}
          {group("Good", good, "text-emerald-300", "text-emerald-100")}
          {group("Info", info, "text-zinc-400", "text-zinc-200")}
        </div>
      )}
    </div>
  );
}

// "Who funded the launch buyers?" — runs only when tapped (costs Helius credits), saved for good on the server.
// Wallets joined by money (one funded the other, or both trace to the same private wallet) form a group;
// a group taking a big share at launch is a bundle shown by money, not timing. Exchanges never count as a link.
type BHop = { addr: string; at: number | null; name: string | null; hub: boolean };
type BundleData = {
  handedOut?: { to: string; name: string | null; from: string; pct: number; at: number; afterLaunchSec: number; soldPct: number | null; soldSol: number | null; firstSold: number | null }[];
  createdAt: number; dev: string; window: number; buyersAtLaunch: number; launchPct: number;
  buyers: { w: string; pct: number; block: number; why: string | null; group: number; trail: BHop[] }[];
  groups: { wallets: string[]; withDev: boolean; pct: number; sources: string[]; direct?: boolean; cashOut?: { addr: string; deposit: boolean }[] }[];
};
function BundleCheck({ mint }: { mint: string }) {
  const [state, setState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [d, setD] = useState<BundleData | null>(null);
  const run = () => {
    ev("Bundle check run", { coin: mint });
    setState("running");
    fetch(`/api/bundle?mint=${mint}`).then((r) => r.json()).then((j) => { if (j.error) throw new Error(j.error); setD(j); setState("done"); }).catch(() => setState("failed"));
  };
  const sh = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const p = (n: number) => (n < 0.1 ? "<0.1%" : `${n.toFixed(n < 10 ? 1 : 0)}%`);
  const big = d?.groups.filter((g) => g.pct >= 1 || g.withDev) ?? [];
  return (
    <div className="mt-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.08]">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-100">Bundle check</p>
          <p className="text-[12px] text-zinc-400">Who funded the creator and the first buyers, and are they the same money?</p>
        </div>
        {state !== "done" && (
          <button onClick={run} disabled={state === "running"}
            className="shrink-0 rounded-full bg-emerald-400 px-3.5 py-1.5 text-sm font-semibold text-zinc-950 active:bg-emerald-300 disabled:opacity-60">
            {state === "running" ? "Checking…" : state === "failed" ? "Try again" : "Run check"}
          </button>
        )}
      </div>
      {state === "running" && <p className="mt-2 text-xs text-zinc-400">Tracing where every launch buyer's money came from and where it went. Up to 2 minutes.</p>}
      {state === "failed" && <p className="mt-2 text-xs text-red-300">Couldn't finish the check. Try again in a minute.</p>}
      {d && (
        <div className="mt-2 space-y-2">
          <p className={`text-sm font-semibold ${big.length ? "text-red-200" : "text-emerald-200"}`}>
            {big.length
              ? `Bundled: ${big[0].wallets.filter((w) => d.buyers.some((b) => b.w === w)).length} money-linked wallets took ${p(big[0].pct)} at launch${big[0].withDev ? ", including the creator" : ""}.`
              : `No money links between the creator and the ${d.buyersAtLaunch} launch buyers.`}
          </p>
          {big.map((g, i) => (
            <div key={i} className="rounded-lg bg-red-400/[0.07] p-2.5 ring-1 ring-inset ring-red-400/25">
              <div className="flex flex-wrap gap-1.5">
                {g.wallets.filter((w) => d.buyers.some((b) => b.w === w)).map((w) => {
                  const b = d.buyers.find((x) => x.w === w)!;
                  return (
                    <button key={w} onClick={() => openWallet(w, w === d.dev ? "Creator" : null)}
                      className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-zinc-100 ring-1 ring-inset ring-white/15 active:bg-white/10">
                      {w === d.dev ? "Creator " : ""}{sh(w)} · {p(b.pct)}{b.block ? ` · +${b.block} blk` : ""} ›
                    </button>
                  );
                })}
              </div>
              {g.direct && <p className="mt-1.5 text-[12px] text-zinc-200">These wallets sent SOL straight to each other.</p>}
              {(g.cashOut?.length ?? 0) > 0 && (
                <p className="mt-1 text-[12px] text-zinc-200">They cash out to the same {g.cashOut!.some((c) => c.deposit) ? "personal exchange deposit address" : "private wallet"}{g.cashOut!.length > 1 ? "es" : ""}:{" "}
                  {g.cashOut!.slice(0, 3).map((c) => (
                    <button key={c.addr} onClick={() => openWallet(c.addr, null)} className="mx-0.5 rounded-md bg-white/[0.06] px-1.5 font-mono text-[11px] text-amber-200 ring-1 ring-inset ring-white/10">{sh(c.addr)} ›</button>
                  ))}
                </p>
              )}
              {g.sources.length > 0 && (
                <p className="mt-1.5 text-[12px] text-zinc-300">Funding traces to{" "}
                  {g.sources.slice(0, 2).map((a, j) => (
                    <button key={a} onClick={() => openWallet(a, null)} className="mx-0.5 rounded-md bg-white/[0.06] px-1.5 font-mono text-[11px] text-amber-200 ring-1 ring-inset ring-white/10">{sh(a)} ›</button>
                  ))}
                  {g.sources.length > 2 ? ` and ${g.sources.length - 2} more` : ""}
                </p>
              )}
            </div>
          ))}
          {(d.handedOut?.length ?? 0) > 0 && (
            <div className="rounded-lg bg-red-400/[0.07] p-2.5 ring-1 ring-inset ring-red-400/25">
              <p className="text-[13px] font-semibold text-red-200">Dev handed out supply</p>
              <p className="text-[12px] text-zinc-400">Tokens the creator's side gave away for free instead of selling.</p>
              <div className="mt-1.5 space-y-1.5">
                {d.handedOut!.map((g) => {
                  const who = KOLS[g.to]?.name ?? g.name;
                  const t = g.afterLaunchSec < 3600 ? `${g.afterLaunchSec < 120 ? g.afterLaunchSec + " seconds" : Math.round(g.afterLaunchSec / 60) + " min"} after launch`
                    : new Date(g.at).toLocaleDateString([], { month: "short", day: "numeric" });
                  return (
                    <button key={g.to} onClick={() => openWallet(g.to, who ?? null)}
                      className="flex w-full items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-2 text-left ring-1 ring-inset ring-white/10 active:bg-white/10">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] text-zinc-100">{who ? <b>{who}</b> : <span className="font-mono">{sh(g.to)}</span>} got <b>{p(g.pct)}</b> · {t}</span>
                        {g.soldPct != null && g.soldPct >= 0.1 && g.firstSold
                          ? <span className="block text-[12px] text-red-200">Later sold {p(g.soldPct)} of supply for {Math.round(g.soldSol ?? 0).toLocaleString()} SOL, starting {new Date(g.firstSold).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
                          : <span className="block text-[12px] text-zinc-400">No sales found</span>}
                      </span>
                      <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">Open ›</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {d.buyers.filter((b) => b.group < 0 || !big.some((g) => g.wallets.includes(b.w))).length > 0 && (
            <p className="text-[12px] text-zinc-400">
              Not linked: {d.buyers.filter((b) => b.group < 0 || !big.some((g) => g.wallets.includes(b.w))).map((b) => `${sh(b.w)} (${p(b.pct)})`).join(", ")}
            </p>
          )}
          <p className="text-[11px] text-zinc-500">Launch = the creation block and the {d.window} blocks after it. Linked = they sent each other money, cash out to the same personal deposit address, or were funded by the same private wallet. Exchanges and busy hubs never count. From Helius.</p>
        </div>
      )}
    </div>
  );
}
