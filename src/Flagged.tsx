import { useEffect, useState } from "react";

// "Flagged right now": the trending coins with the facts found in their trades, so a new visitor sees
// what coinfyi does without pasting anything. Facts only, no buy/sell calls.
type Facts = {
  flags: string[]; vol24: number | null; mcap: number | null; change24: number | null; ageMs: number | null;
  volToMc: number | null; sameTx: number | null; top5: number | null; trades: number; coveredH: number;
};
type Row = { mint: string; symbol: string | null; image: string | null; facts: Facts; at: number };

const usd = (n: number | null) =>
  n == null ? "—" : n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const age = (ms: number | null) =>
  ms == null ? null : ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))}m old` : ms < 864e5 ? `${Math.round(ms / 3600e3)}h old` : `${Math.round(ms / 864e5)}d old`;

export default function Flagged({ onPick }: { onPick: (mint: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let dead = false;
    const load = () => fetch("/api/flagged").then((r) => r.json()).then((j) => !dead && Array.isArray(j.coins) && setRows(j.coins)).catch(() => {});
    load();
    const id = setInterval(load, 3 * 60 * 1000);
    return () => { dead = true; clearInterval(id); };
  }, []);
  if (!rows || !rows.length) return null;

  const flagged = rows.filter((r) => r.facts?.flags?.length);
  const shown = all ? rows : flagged.length ? flagged.slice(0, 5) : rows.slice(0, 3);
  const newest = Math.max(...rows.map((r) => r.at));
  const mins = Math.max(1, Math.round((Date.now() - newest) / 60e3));

  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="font-display text-xl font-bold">🚩 Flagged right now</h2>
        <span className="shrink-0 text-xs text-zinc-500">checked {mins} min ago</span>
      </div>
      <p className="mt-1 px-1 text-sm text-zinc-500">
        Trending Solana coins, checked every 15 minutes. {flagged.length} of {rows.length} have a warning in their recent trades.
      </p>
      <div className="mt-3 space-y-2">
        {shown.map((r) => <Card key={r.mint} r={r} onPick={onPick} />)}
      </div>
      {rows.length > shown.length || all ? (
        <button onClick={() => setAll(!all)}
          className="mt-3 w-full rounded-xl bg-white/[0.05] py-2.5 text-sm font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
          {all ? "Show only flagged" : `Show all ${rows.length} trending coins`}
        </button>
      ) : null}
    </section>
  );
}

function Card({ r, onPick }: { r: Row; onPick: (mint: string) => void }) {
  const f = r.facts ?? ({} as Facts);
  const flags = f.flags ?? [];
  // plain numbers for coins with no warning, so every row says something checkable
  const nums: string[] = [];
  if (f.volToMc != null) nums.push(`24h volume ${f.volToMc >= 10 ? Math.round(f.volToMc) : f.volToMc.toFixed(1)}× market cap`);
  if (f.top5 != null) nums.push(`top 5 wallets did ${pct(f.top5)} of trading`);
  if (f.sameTx != null && f.sameTx >= 0.01) nums.push(`${pct(f.sameTx)} same-tx buy+sell`);
  const meta = [`MC ${usd(f.mcap)}`, age(f.ageMs)].filter(Boolean).join(" · ");

  return (
    <button onClick={() => onPick(r.mint)}
      className={`flex w-full items-start gap-3 rounded-2xl p-3.5 text-left ring-1 ring-inset active:bg-white/10 ${flags.length ? "bg-red-400/[0.06] ring-red-400/25" : "bg-white/[0.03] ring-white/[0.08]"}`}>
      {r.image ? <img src={r.image} alt="" className="mt-0.5 h-9 w-9 shrink-0 rounded-full" /> : <span className="mt-0.5 h-9 w-9 shrink-0 rounded-full bg-zinc-700" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-semibold">{r.symbol ?? "?"}</span>
          {f.change24 != null && (
            <span className={`num text-sm font-semibold ${f.change24 >= 0 ? "text-emerald-400" : "text-red-400"}`}>
              {f.change24 >= 0 ? "+" : ""}{f.change24.toFixed(0)}%
            </span>
          )}
          <span className="num ml-auto shrink-0 text-xs text-zinc-500">{meta}</span>
        </div>
        {flags.length > 0 ? (
          <ul className="mt-1.5 space-y-1 text-sm text-red-200">
            {flags.map((t, i) => <li key={i} className="flex gap-1.5"><span className="shrink-0">•</span><span>{t}</span></li>)}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-zinc-400">{nums.length ? nums.join(" · ") : "No warnings in its recent trades."}</p>
        )}
        <p className="mt-1.5 text-xs text-zinc-500">
          From {f.trades?.toLocaleString() ?? 0} trades over the last {f.coveredH >= 1 ? `${Math.round(f.coveredH)}h` : "hour"}
        </p>
      </div>
      <span className="self-center rounded-full bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">Open ›</span>
    </button>
  );
}
