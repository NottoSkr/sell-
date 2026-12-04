import { useEffect, useState } from "react";
import { fmtPrice } from "./Flow";

// Slim ticker of the top 10 trending Solana tokens (24h). Tap one to open it.
type T = { mint: string; symbol: string; image: string | null; price: number | null; change24: number | null };

export default function Trending({ onPick }: { onPick: (mint: string) => void }) {
  const [list, setList] = useState<T[]>([]);
  useEffect(() => {
    const load = () => fetch("/api/trending").then((r) => r.json()).then((j) => j.tokens && setList(j.tokens)).catch(() => {});
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, []);
  if (!list.length) return null;

  const chip = (t: T, i: number, copy = false) => (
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

  return (
    <div className="mx-auto flex max-w-xl items-center gap-2 px-4 pb-2">
      <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">🔥 24h</span>
      <div className="ticker min-w-0 flex-1 overflow-hidden">
        <div className="ticker-track flex w-max gap-2">
          {list.map((t, i) => chip(t, i))}
          {list.map((t, i) => chip(t, i, true))}
        </div>
      </div>
    </div>
  );
}
