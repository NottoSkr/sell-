// Coin chart (TradingView Lightweight Charts) fed by CoinGecko candles, updated live from the trade stream.
// Market cap or price, candles or line, 1m to 1D. Full-screen is the same chart in a bigger box.
import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
  type IChartApi, type ISeriesApi, type UTCTimestamp,
} from "lightweight-charts";

type Raw = [number, number, number, number, number, number]; // time(s), o, h, l, c, volume USD
export type Tick = { t: number; p: number; usd: number }; // newest trade: ms, price, size

const TFS = [["1m", 60], ["5m", 300], ["15m", 900], ["1h", 3600], ["4h", 14400], ["1d", 86400]] as const;
type Tf = (typeof TFS)[number][0];
const UP = "#34d399", DOWN = "#f87171";

const store = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// $170.8K style for market cap, more digits for tiny prices
const fmtMcap = (v: number) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`;
const fmtPx = (v: number) => {
  if (v >= 1) return `$${v.toFixed(v >= 1000 ? 0 : 2)}`;
  if (v <= 0) return "$0";
  const digits = Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(v))));
  return `$${v.toFixed(digits)}`;
};

export default function Chart({ pool, mint, supply, tick, big, onBig }: {
  pool: string; mint: string; supply: number | null; tick: Tick | null; big: boolean; onBig: (v: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candle = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const line = useRef<ISeriesApi<"Line"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const raw = useRef<Raw[]>([]);

  const [tf, setTf] = useState<Tf>(() => (TFS.some(([k]) => k === store.get("cf-tf")) ? store.get("cf-tf") as Tf : "15m"));
  const [style, setStyle] = useState<"candles" | "line">(() => (store.get("cf-style") === "line" ? "line" : "candles"));
  const [unit, setUnit] = useState<"mcap" | "price">(() => (store.get("cf-unit") === "price" ? "price" : "mcap"));
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const useMcap = unit === "mcap" && !!supply;
  const k = useMcap ? supply! : 1;
  const sec = TFS.find(([x]) => x === tf)![1];

  // build the chart once
  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#a1a1aa", fontFamily: "Inter, sans-serif", fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: "rgba(255,255,255,0.04)", style: LineStyle.Dotted }, horzLines: { color: "rgba(255,255,255,0.04)", style: LineStyle.Dotted } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.22 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      handleScale: { axisPressedMouseMove: true },
    });
    candle.current = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
      priceLineStyle: LineStyle.Dotted,
    });
    line.current = c.addSeries(LineSeries, { color: UP, lineWidth: 2, priceLineStyle: LineStyle.Dotted, visible: false });
    vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.current = c;
    return () => { c.remove(); chart.current = null; };
  }, []);

  // style + number format
  useEffect(() => {
    const f = { type: "custom" as const, formatter: (v: number) => (useMcap ? fmtMcap(v) : fmtPx(v)), minMove: useMcap ? 1 : 1e-12 };
    candle.current?.applyOptions({ visible: style === "candles", priceFormat: f });
    line.current?.applyOptions({ visible: style === "line", priceFormat: f });
  }, [style, useMcap]);

  const draw = () => {
    const rows = raw.current;
    const t = (r: Raw) => r[0] as UTCTimestamp;
    candle.current?.setData(rows.map((r) => ({ time: t(r), open: r[1] * k, high: r[2] * k, low: r[3] * k, close: r[4] * k })));
    line.current?.setData(rows.map((r) => ({ time: t(r), value: r[4] * k })));
    vol.current?.setData(rows.map((r) => ({ time: t(r), value: r[5], color: r[4] >= r[1] ? "rgba(52,211,153,0.35)" : "rgba(248,113,113,0.35)" })));
  };

  // load candles (and refresh each minute so the chart never drifts from CoinGecko)
  useEffect(() => {
    let dead = false;
    const load = (first: boolean) => {
      if (first) setState("loading");
      fetch(`/api/chart?pool=${pool}&mint=${mint}&tf=${tf}`)
        .then((r) => r.json())
        .then((j) => {
          if (dead) return;
          raw.current = (j.candles ?? []) as Raw[];
          if (!raw.current.length) return setState(first ? "empty" : "ok");
          draw();
          if (first) chart.current?.timeScale().fitContent();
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
      <div className={`relative overflow-hidden rounded-xl ring-1 ring-white/[0.06] ${big ? "min-h-0 flex-1" : "h-[52vh] min-h-[340px] max-h-[520px]"}`}>
        <div ref={box} className="h-full w-full" />
        {state !== "ok" && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-500">
            {state === "loading" ? "Loading chart…" : state === "empty" ? "No candles yet for this timeframe." : "Chart didn’t load. Try another timeframe."}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 px-3 sm:px-1">
        {TFS.map(([x]) => (
          <button key={x} onClick={() => pick<Tf>("cf-tf", setTf)(x)} className={pill(tf === x)}>{x === "1h" || x === "4h" || x === "1d" ? x.toUpperCase() : x}</button>
        ))}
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
        {!big && <button onClick={() => onBig(true)} className={`${pill(false)} ml-auto`} aria-label="Full-screen chart">⤢</button>}
      </div>
    </div>
  );
}
