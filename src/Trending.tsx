import { useEffect, useState } from "react";
import { fmtPrice } from "./Flow";
import { useLivePrices } from "./prices";

// Slim ticker of the top 10 trending Solana tokens. Tap the 🔥 label to switch 1h / 6h / 24h; tap a coin to open it.
type Dur = "1h" | "6h" | "24h";
const DURS: Dur[] = ["1h", "6h", "24h"];
type T = { mint: string; symbol: string; image: string | null; price: number | null; change24: number | null };

export default function Trending({ onPick }: { onPick: (mint: string) => void }) {
  const [list, setList] = useState<T[]>([]);
  const live = useLivePrices(list.map((t) => t.mint)); // prices tick live between refreshes
  const [dur, setDur] = useState<Dur>(() => { try { const v = localStorage.getItem("cf-trend") as Dur; return DURS.includes(v) ? v : "24h"; } catch { return "24h"; } });
  useEffect(() => {
    let dead = false;
    const load = () => fetch(`/api/trending?duration=${dur}`).then((r) => r.json()).then((j) => !dead && j.tokens && setList(j.tokens)).catch(() => {});
    load();
    const id = setInterval(load, dur === "1h" ? 60 * 1000 : 3 * 60 * 1000);
    return () => { dead = true; clearInterval(id); };
  }, [dur]);
  const next = () => {
    const d = DURS[(DURS.indexOf(dur) + 1) % DURS.length];
    setDur(d);
    try { localStorage.setItem("cf-trend", d); } catch { /* private mode */ }
  };
  if (!list.length) return null;

  const chip = (raw: T, i: number, copy = false) => {
    const l = live.get(raw.mint);
    const t = l ? { ...raw, price: l.p, change24: l.ch ?? raw.change24 } : raw;
    return (
    <button key={`${copy ? "c" : ""}${t.mint}`} onClick={() => onPick(t.mint)} tabIndex={copy ? -1 : 0} aria-hidden={copy || undefined}
      className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.04] py-1 pl-1 pr-2.5 text-xs ring-1 ring-inset ring-white/[0.06] active:bg-white/10">
      <span className="num w-4 text-center text-[10px] text-zinc-500">{i + 1}</span>
      {t.image ? <img src={t.image} alt="" className="h-4 w-4 rounded-full" /> : <span className="h-4 w-4 rounded-full bg-zinc-700" />}
      <span className="font-semibold">{t.symbol}</span>
      {t.price != null && <span className="num text-zinc-400">{fmtPrice(t.price)}</span>}
      {t.change24 != null && (
        <span className={`num font-semibold ${t.change24 >= 0 ? "text-emerald-400" : "text-red-400"}`}>
          {t.change24 >= 0 ? "+" : ""}{t.change24.toFixed(0)}%
        </span>
      )}
    </button>
  );
  };

  return (
    <div className="mx-auto flex max-w-xl items-center gap-2 px-4 pb-2">
      <button onClick={next} aria-label={`Trending window ${dur}, tap to change`}
        className="shrink-0 rounded-full px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400 ring-1 ring-inset ring-white/10 active:bg-white/10">
        🔥 {dur} <span className="text-zinc-600">⇄</span>
      </button>
      <div className="ticker min-w-0 flex-1 overflow-hidden">
        <div className="ticker-track flex w-max gap-2">
          {list.map((t, i) => chip(t, i))}
          {list.map((t, i) => chip(t, i, true))}
        </div>
      </div>
    </div>
  );
}
