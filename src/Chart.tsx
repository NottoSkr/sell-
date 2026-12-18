// Coin chart (TradingView Lightweight Charts) fed by CoinGecko candles, updated live from the trade stream.
// Market cap or price, candles or line, 1m to 1D. Full-screen is the same chart in a bigger box.
import CoinFlip from "./CoinFlip";
import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries, ColorType, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
  type IChartApi, type ISeriesApi, type UTCTimestamp,
} from "lightweight-charts";

type Raw = [number, number, number, number, number, number]; // time(s), o, h, l, c, volume USD
export type Tick = { t: number; p: number; usd: number }; // newest trade: ms, price, size

const TFS = [["1m", 60], ["5m", 300], ["15m", 900], ["1h", 3600], ["4h", 14400], ["1d", 86400]] as const;
type Tf = (typeof TFS)[number][0];
const UP = "#34d399", DOWN = "#f87171";

// prices and market caps can't be negative, so the axis shouldn't show them
const noNegatives = (orig: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
  const r = orig();
  if (r) r.priceRange.minValue = Math.max(0, r.priceRange.minValue);
  return r;
};

const store = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// $170.8K style for market cap, more digits for tiny prices
const fmtMcap = (v: number) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`;
// tiny prices the way pump.fun/DEX charts write them: 0.00001202 → $0.0₄1202 (keeps the price axis narrow)
const SUB = "₀₁₂₃₄₅₆₇₈₉";
export const fmtPx = (v: number): string => {
  if (!(v > 1e-14)) return "$0";
  if (v >= 1) return `$${v.toFixed(v >= 1000 ? 0 : 2)}`;
  if (v >= 0.001) return `$${v.toFixed(4)}`;
  const zeros = -Math.floor(Math.log10(v)) - 1;               // zeros right after "0."
  const sig = Math.round(v * 10 ** (zeros + 4));              // first 4 significant digits
  if (sig >= 10000) return fmtPx(Number(v.toPrecision(4)));   // rounding carried into another digit
  return `$0.0${String(zeros).split("").map((d) => SUB[+d]).join("")}${String(sig).replace(/0+$/, "") || "0"}`;
};

export default function Chart({ pool, mint, symbol, image, supply, launched, tick, big, onBig }: {
  pool: string; mint: string; symbol: string; image: string | null; supply: number | null; launched: number | null; tick: Tick | null; big: boolean; onBig: (v: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candle = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const touching = useRef(false);
  const candleMarks = useRef<ReturnType<typeof createSeriesMarkers> | null>(null);
  const lineMarks = useRef<ReturnType<typeof createSeriesMarkers> | null>(null);
  const olderBusy = useRef(false);   // fetching older candles right now
  const olderDone = useRef(false);   // reached the coin's first candle
  const key = useRef("");
  const line = useRef<ISeriesApi<"Line"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const raw = useRef<Raw[]>([]);
  const shown = useRef<Raw[]>([]); // raw + flat filler candles for minutes with no trades, so the time axis is real

  const [tf, setTf] = useState<Tf>(() => (TFS.some(([k]) => k === store.get("cf-tf")) ? store.get("cf-tf") as Tf : "15m"));
  const [style, setStyle] = useState<"candles" | "line">(() => (store.get("cf-style") === "line" ? "line" : "candles"));
  const [unit, setUnit] = useState<"mcap" | "price">(() => (store.get("cf-unit") === "price" ? "price" : "mcap"));
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [hover, setHover] = useState<Raw | null>(null); // candle under the finger, else the latest
  const [, bump] = useState(0); // re-render the legend when the latest candle changes
  const useMcap = unit === "mcap" && !!supply;
  const k = useMcap ? supply! : 1;
  const sec = TFS.find(([x]) => x === tf)![1];
  const young = launched != null && Date.now() - launched <= 30 * 864e5;

  // build the chart once
  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#a1a1aa", fontFamily: "Inter, sans-serif", fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: "rgba(255,255,255,0.04)", style: LineStyle.Dotted }, horzLines: { color: "rgba(255,255,255,0.04)", style: LineStyle.Dotted } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.05 } },
      // free scrolling both ways (like TradingView): you can drag past the first or last candle
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 6, fixLeftEdge: false, fixRightEdge: false, lockVisibleTimeRangeOnResize: true },
      // drag the price side up/down to stretch or squash the candles, drag the time axis to zoom; double-tap an axis resets it
      handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: true, pinch: true, mouseWheel: true },
      // the chart owns touches inside it (like pump.fun/TradingView): this is what lets a finger drag the price side
      // to stretch/squash. To scroll the page, swipe outside the chart.
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
    });
    candle.current = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
      priceLineStyle: LineStyle.Dotted,
      autoscaleInfoProvider: noNegatives,
    });
    line.current = c.addSeries(LineSeries, { color: UP, lineWidth: 2, priceLineStyle: LineStyle.Dotted, visible: false, autoscaleInfoProvider: noNegatives });
    // volume in its own small pane under the price, so it never squeezes or pushes the price axis
    vol.current = c.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false }, 1);
    c.panes()[1]?.setHeight(64);
    c.subscribeCrosshairMove((p) => {
      const t = p.time as number | undefined;
      touching.current = t != null;
      setHover(t == null ? null : shown.current.find((r) => r[0] === t) ?? null);
    });
    // scrolled back to the oldest loaded candle: fetch the page before it (back to the coin's first candle)
    c.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (r && r.from < 15) loadOlder.current();
    });
    chart.current = c;
    return () => { c.remove(); chart.current = null; };
  }, []);

  // style + number format
  useEffect(() => {
    // below zero is only the empty margin under the lowest candle: no label there
    const f = { type: "custom" as const, formatter: (v: number) => (v < 0 ? "" : useMcap ? fmtMcap(v) : fmtPx(v)), minMove: useMcap ? 1 : 1e-12 };
    candle.current?.applyOptions({ visible: style === "candles", priceFormat: f });
    line.current?.applyOptions({ visible: style === "line", priceFormat: f });
  }, [style, useMcap]);

  const draw = () => {
    // CoinGecko only returns candles for periods that had a trade. Fill quiet periods with flat candles at the
    // last close (no volume), like pump.fun, so 15 candles on an hour-old coin still span the full hour.
    const rows: Raw[] = [];
    for (const r of raw.current) {
      const prev = rows[rows.length - 1];
      if (prev) for (let x = prev[0] + sec, n = 0; x < r[0] && n < 2000; x += sec, n++) rows.push([x, prev[4], prev[4], prev[4], prev[4], 0] as Raw);
      rows.push(r);
    }
    shown.current = rows;
    const t = (r: Raw) => r[0] as UTCTimestamp;
    candle.current?.setData(rows.map((r) => ({ time: t(r), open: r[1] * k, high: r[2] * k, low: r[3] * k, close: r[4] * k })));
    line.current?.setData(rows.map((r) => ({ time: t(r), value: r[4] * k })));
    vol.current?.setData(rows.map((r) => ({ time: t(r), value: r[5], color: r[4] >= r[1] ? "rgba(52,211,153,0.35)" : "rgba(248,113,113,0.35)" })));
    // when the first candle is the coin's launch, mark it so it's obvious you've reached the start
    const first = rows[0];
    const isLaunch = first && launched != null && first[0] * 1000 <= launched + sec * 1000 + 60_000;
    for (const [s, ref] of [[candle.current, candleMarks], [line.current, lineMarks]] as const) {
      if (!s) continue;
      ref.current ??= createSeriesMarkers(s as any, []);
      ref.current.setMarkers(isLaunch ? [{ time: t(first), position: "belowBar", color: "#fbbf24", shape: "arrowUp", text: "Launch" }] : []);
    }
  };

  const loadOlder = useRef<() => void>(() => {});
  loadOlder.current = () => {
    const rows = raw.current;
    if (olderBusy.current || olderDone.current || rows.length < 50) return;
    olderBusy.current = true;
    const want = `${pool}|${tf}`;
    fetch(`/api/chart?pool=${pool}&mint=${mint}&tf=${tf}&before=${rows[0][0]}`)
      .then((r) => r.json())
      .then((j) => {
        if (key.current !== want) return; // switched coin or timeframe meanwhile
        const all = (j.candles ?? []) as Raw[];
        if (all.length < 1000) olderDone.current = true; // a short page means we reached the first candle
        const first = raw.current[0]?.[0] ?? Infinity;
        const got = all.filter((r) => r[0] < first);
        if (!got.length) return;
        const ts = chart.current?.timeScale();
        const range = ts?.getVisibleLogicalRange();
        raw.current = got.concat(raw.current);
        draw();
        // keep looking at the same candles while the older ones slide in on the left
        if (ts && range) ts.setVisibleLogicalRange({ from: range.from + got.length, to: range.to + got.length });
        bump((n) => n + 1);
      })
      .catch(() => {})
      .finally(() => { olderBusy.current = false; });
  };

  // load candles (and refresh each minute so the chart never drifts from CoinGecko)
  useEffect(() => {
    let dead = false;
    olderBusy.current = false; olderDone.current = false; key.current = `${pool}|${tf}`;
    const load = (first: boolean) => {
      if (!first && touching.current) return; // never redraw under someone's finger
      if (first) setState("loading");
      fetch(`/api/chart?pool=${pool}&mint=${mint}&tf=${tf}${young ? `&since=${launched}` : ""}`)
        .then((r) => r.json())
        .then((j) => {
          if (dead) return;
          const fresh = (j.candles ?? []) as Raw[];
          if (!fresh.length) { if (first) { raw.current = []; setState("empty"); } return; }
          if (first) { raw.current = fresh; draw(); }
          else {
            // refresh without moving the view: keep live-built candles CoinGecko doesn't have yet,
            // and shift the visible window by however many candles were added at the end
            const prev = raw.current, lastT = fresh[fresh.length - 1][0];
            const firstT = fresh[0][0];
            // keep older candles loaded by scrolling back, and live-built ones CoinGecko doesn't have yet
            const merged = prev.filter((r) => r[0] < firstT).concat(fresh, prev.filter((r) => r[0] > lastT));
            // the newest CoinGecko candle can lag the live trades we already folded in: keep the wider high/low and our latest close
            const mine = prev.find((r) => r[0] === lastT);
            if (mine) {
              const i = merged.findIndex((r) => r[0] === lastT), cg = merged[i];
              merged[i] = [lastT, cg[1], Math.max(cg[2], mine[2]), Math.min(cg[3], mine[3]), mine[4], Math.max(cg[5], mine[5])];
            }
            const ts = chart.current?.timeScale();
            const range = ts?.getVisibleLogicalRange();
            const times = ts?.getVisibleRange();
            const atEnd = !range || range.to >= prev.length - 2;
            raw.current = merged;
            draw();
            if (ts && range) {
              if (atEnd) {
                // watching the latest candles: keep the same zoom and stay pinned to the right edge
                const off = range.to - (prev.length - 1), width = range.to - range.from, to = merged.length - 1 + off;
                ts.setVisibleLogicalRange({ from: to - width, to });
              } else if (times) {
                // scrolled back in history: keep exactly the same stretch of time on screen
                ts.setVisibleRange(times);
              }
            }
          }
          bump((n) => n + 1);
          // open on the most recent ~150 candles (readable on a phone); "All" shows everything
          if (first) requestAnimationFrame(() => {
            const n = shown.current.length, ts = chart.current?.timeScale();
            if (!ts) return;
            // a new coin or timeframe always starts auto-fitted, even if the price side was stretched before
            chart.current?.priceScale("right").applyOptions({ autoScale: true });
            ts.fitContent();
            // open on the most recent ~150 candles so you can swipe right away; young coins have their whole
            // life loaded, so swiping left goes all the way to launch (⟲ Lifespan shows it all at once)
            if (n > 150) ts.setVisibleLogicalRange({ from: n - 150, to: n + 5 });
            // a coin short enough to fit: show it all with a little room on both sides (so the Launch label isn't cut off)
            else ts.setVisibleLogicalRange({ from: -6, to: n + 5 });
          });
          setState("ok");
        })
        .catch(() => { if (!dead && first) setState("error"); });
    };
    load(true);
    const id = setInterval(() => load(false), 60_000);
    return () => { dead = true; clearInterval(id); };
  }, [pool, mint, tf]);

  // switching market cap / price redraws the same candles
  useEffect(() => { if (raw.current.length) draw(); }, [k]);

  // live: fold each new trade into the latest candle, or start a new one
  useEffect(() => {
    if (!tick || !raw.current.length || !(tick.p > 0)) return;
    const b = Math.floor(tick.t / 1000 / sec) * sec;
    const last = raw.current[raw.current.length - 1];
    if (b < last[0]) return;
    let bar: Raw;
    if (b === last[0]) {
      bar = [b, last[1], Math.max(last[2], tick.p), Math.min(last[3], tick.p), tick.p, last[5] + tick.usd];
      raw.current[raw.current.length - 1] = bar;
    } else {
      bar = [b, last[4], Math.max(last[4], tick.p), Math.min(last[4], tick.p), tick.p, tick.usd];
      raw.current.push(bar);
    }
    const time = b as UTCTimestamp;
    candle.current?.update({ time, open: bar[1] * k, high: bar[2] * k, low: bar[3] * k, close: bar[4] * k });
    line.current?.update({ time, value: bar[4] * k });
    vol.current?.update({ time, value: bar[5], color: bar[4] >= bar[1] ? "rgba(52,211,153,0.35)" : "rgba(248,113,113,0.35)" });
    bump((n) => n + 1);
  }, [tick]);

  const pick = <T extends string,>(key: string, set: (v: T) => void) => (v: T) => { store.set(key, v); set(v); };
  const pill = (on: boolean) => `shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 ring-inset active:bg-white/10 ${on ? "bg-zinc-100 text-zinc-900 ring-zinc-100" : "bg-white/[0.04] text-zinc-300 ring-white/10"}`;

  return (
    <div className={big ? "fixed inset-0 z-50 flex flex-col bg-[#0b0d10] p-2" : "-mx-3 sm:-mx-1"}>
      {big && (
        <div className="flex justify-end px-2 pb-1">
          <button onClick={() => onBig(false)} aria-label="Close full-screen chart"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] text-lg text-zinc-200 ring-1 ring-inset ring-white/15">✕</button>
        </div>
      )}
      <div className={`relative overflow-hidden rounded-xl ring-1 ring-white/[0.06] ${big ? "min-h-0 flex-1" : "h-[52svh] min-h-[340px] max-h-[520px]"}`}>
        <div ref={box} className="h-full w-full" />
        {(() => {
          const r = hover ?? raw.current[raw.current.length - 1];
          const fmt = (v: number) => (useMcap ? fmtMcap(v * k) : fmtPx(v));
          const ch = r && r[1] ? (r[4] - r[1]) / r[1] : null;
          return (
            <div className="pointer-events-none absolute left-2 top-2 z-10 max-w-[75%] rounded-lg bg-[#0b0d10]/70 px-2 py-1 backdrop-blur-sm">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                {image
                  ? <img src={image} alt="" className="h-5 w-5 shrink-0 rounded-full" />
                  : <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[8px] font-bold text-zinc-400">{symbol.slice(0, 3)}</span>}
                <span className="truncate">{symbol}</span>
                <span className="text-zinc-500">· {tf === "1h" || tf === "4h" || tf === "1d" ? tf.toUpperCase() : tf} · {useMcap ? "MCap" : "Price"}</span>
              </div>
              {r && (
                <div className="num mt-0.5 flex items-baseline gap-1.5 text-xs">
                  <span className="font-semibold text-zinc-100">{fmt(r[4])}</span>
                  {ch != null && <span className={ch >= 0 ? "text-emerald-400" : "text-red-400"}>{ch >= 0 ? "+" : ""}{(ch * 100).toFixed(2)}%</span>}
                  {hover && <span className="text-zinc-500">H {fmt(r[2])} L {fmt(r[3])}</span>}
                </div>
              )}
            </div>
          );
        })()}
        {state !== "ok" && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-500">
            {state === "loading" ? <CoinFlip size={56} /> : state === "empty" ? "No candles yet for this timeframe." : "Chart didn’t load. Try another timeframe."}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 px-3 sm:px-1">
        {TFS.map(([x]) => (
          <button key={x} onClick={() => pick<Tf>("cf-tf", setTf)(x)} className={pill(tf === x)}>{x === "1h" || x === "4h" || x === "1d" ? x.toUpperCase() : x}</button>
        ))}
        {!big && <button onClick={() => onBig(true)} className={`${pill(false)} ml-auto`} aria-label="Full-screen chart"><span className="text-sm">⤢</span></button>}
        <span className="basis-full" />
        <div className="flex shrink-0 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-inset ring-white/10">
          {(["candles", "line"] as const).map((v) => (
            <button key={v} onClick={() => pick<"candles" | "line">("cf-style", setStyle)(v)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${style === v ? "bg-zinc-100 text-zinc-900" : "text-zinc-300 active:bg-white/10"}`}>
              {v === "candles" ? "Candles" : "Line"}
            </button>
          ))}
        </div>
        {supply && (
          <div className="flex shrink-0 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-inset ring-white/10">
            {(["mcap", "price"] as const).map((v) => (
              <button key={v} onClick={() => pick<"mcap" | "price">("cf-unit", setUnit)(v)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${unit === v ? "bg-zinc-100 text-zinc-900" : "text-zinc-300 active:bg-white/10"}`}>
                {v === "mcap" ? "MCap" : "Price"}
              </button>
            ))}
          </div>
        )}
        <button onClick={() => { chart.current?.priceScale("right").applyOptions({ autoScale: true }); const n = shown.current.length; chart.current?.timeScale().setVisibleLogicalRange({ from: -6, to: n + 5 }); }} className={`${pill(false)} ml-auto`} aria-label="Show the coin's whole life">⟲ Lifespan</button>
      </div>
    </div>
  );
}
