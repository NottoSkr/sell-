// Liquidity across every pool of the coin on screen. Loaded on its own so a slow pool read never blocks the tape.
import { useEffect, useState } from "react";
import { fmtPrice, getJson } from "./util";

type Gap = "main" | "ok" | "off" | "far";
type Row = {
  address: string;
  dex: string;
  pair: string;
  liquidityUsd: number;
  volume24h: number;
  createdAt: number | null;
  priceUsd: number | null;
  gapPct: number | null;
  gap: Gap;
  lockedPct: number | null;
  drained: boolean;
  main: boolean;
};
type Curve = {
  dex: string;
  pair: string;
  liquidityUsd: number;
  volume24h: number;
  createdAt: number | null;
  priceUsd: number | null;
  liquidityKnown: boolean;
};
type Report = {
  symbol: string;
  kind: "pools" | "curve" | "none";
  source: "coingecko" | "dexscreener";
  totalUsd: number;
  truncated: boolean;
  locksKnown: boolean;
  progress: number | null;
  graduated: boolean;
  otherCurves?: number;
  rows: Row[];
  curve: Curve | null;
};

const money = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(a / 1e3).toFixed(a >= 10_000 ? 1 : 2)}K`;
  if (a >= 1) return `$${a.toFixed(0)}`;
  if (a > 0) return `$${a.toFixed(2)}`;
  return "$0";
};

const age = (t: number) => {
  const d = (Date.now() - t) / 864e5;
  if (d < 1 / 24) return `${Math.max(1, Math.round(d * 1440))} min`;
  if (d < 1) return `${Math.max(1, Math.round(d * 24))}h`;
  if (d < 60) return `${Math.round(d)} days`;
  if (d < 730) return `${Math.round(d / 30.4)} months`;
  return `${(d / 365).toFixed(1)} years`;
};

function gapText(pct: number): string {
  const a = Math.abs(pct) * 100;
  if (a < 0.3) return "Same price as the main pool";
  const n = a < 10 ? a.toFixed(1) : a.toFixed(0);
  return pct > 0 ? `${n}% above the main pool` : `${n}% under the main pool`;
}

function lockText(pct: number): { text: string; tone: "good" | "warn" | "muted" } {
  if (pct >= 99) return { text: "LP locked", tone: "good" };
  if (pct > 0) return { text: `LP locked ${Math.round(pct)}%`, tone: "warn" };
  return { text: "LP not locked", tone: "muted" };
}

const LOUD_LIQ = 1_000;
const LOUD_VOL = 20_000;

// Biggest pools, plus any priced-apart or drained pool that would otherwise be tucked away.
function pickRows(rows: Row[], open: boolean): Row[] {
  if (open) return rows;
  const loud = rows.filter((r) => r.main || r.liquidityUsd >= LOUD_LIQ || r.volume24h >= LOUD_VOL || r.drained || r.gap === "far");
  const keep = new Set<string>();
  (loud.length ? loud.slice(0, 8) : rows.slice(0, 3)).forEach((r) => keep.add(r.address));
  // A drained pool or a wide gap stays visible. A 2% gap on a small pool waits behind "show more".
  rows.filter((r) => r.drained || r.gap === "far").forEach((r) => keep.add(r.address));
  return rows.filter((r) => keep.has(r.address));
}

export default function Pools({ mint }: { mint: string }) {
  const [data, setData] = useState<Report | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let dead = false;
    setData(null); setErr(false); setOpen(false);
    getJson<Report>(`/api/pools?mint=${encodeURIComponent(mint)}`)
      .then((j) => { if (!dead) setData(j); })
      .catch(() => { if (!dead) setErr(true); });
    return () => { dead = true; };
  }, [mint, nonce]);

  if (err) return (
    <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Pools</div>
      <p className="mt-1 text-sm text-zinc-400">Couldn’t load the pool list.</p>
      <button onClick={() => setNonce((n) => n + 1)} className="mt-2 rounded-full bg-white/[0.05] px-3 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">Try again</button>
    </div>
  );
  if (!data) return (
    <div className="space-y-2 rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="h-3 w-16 animate-pulse rounded bg-white/[0.06]" />
      <div className="h-7 w-32 animate-pulse rounded bg-white/[0.06]" />
      <div className="h-14 animate-pulse rounded-lg bg-white/[0.04]" />
    </div>
  );

  if (data.kind === "curve") return <CurveCard data={data} />;
  if (data.kind === "none" || data.rows.length === 0) return (
    <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Pools</div>
      <p className="mt-1 text-[15px] leading-snug text-zinc-100">No DEX pool yet.</p>
      <p className="mt-1 text-sm leading-snug text-zinc-400">Nothing is listed for this coin, so there isn’t liquidity to break down or a second price to compare.</p>
    </div>
  );

  const shown = pickRows(data.rows, open);
  const hidden = data.rows.length - shown.length;
  const gaps = data.rows.filter((r) => r.gap === "off" || r.gap === "far").length;
  const one = data.rows.length === 1;

  return (
    <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Pools</div>
      <div className="mt-0.5 font-display text-[28px] font-bold leading-none text-zinc-50">{money(data.totalUsd)}</div>
      <p className="mt-1 text-sm text-zinc-400">
        {one ? "One pool. This is the whole market." : `Total liquidity across ${data.rows.length} pools, biggest first.`}
        {data.truncated && " A few tiny pools aren’t in this list."}
      </p>
      {gaps > 0 && <GapNote rows={data.rows} total={data.totalUsd} n={gaps} />}
      {data.curve && data.curve.liquidityUsd >= 100 && (
        <p className="mt-1 text-sm text-zinc-400">Plus {money(data.curve.liquidityUsd)} still sitting in the {data.curve.dex} bonding curve.</p>
      )}
      {(data.otherCurves ?? 0) > 0 && (
        <p className="mt-1 text-sm text-zinc-500">
          {data.otherCurves === 1 ? "1 other coin has" : `${data.otherCurves} other coins have`} a pump.fun curve priced in {data.symbol || "this coin"}. {data.otherCurves === 1 ? "That curve isn’t" : "Those curves aren’t"} counted in the total.
        </p>
      )}

      <ul className="mt-3 space-y-2">
        {shown.map((r) => <PoolRow key={r.address} r={r} total={data.totalUsd} locksKnown={data.locksKnown} />)}
      </ul>
      {hidden > 0 && (
        <button onClick={() => setOpen(true)} className="mt-2.5 w-full rounded-full bg-white/[0.05] py-2 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
          Show {hidden} smaller {hidden === 1 ? "pool" : "pools"}
        </button>
      )}
      {open && data.rows.length > 8 && (
        <button onClick={() => setOpen(false)} className="mt-2 w-full rounded-full bg-white/[0.04] py-2 text-xs font-semibold text-zinc-400 ring-1 ring-inset ring-white/10 active:bg-white/10">
          Show the biggest only
        </button>
      )}
      <p className="mt-2.5 text-[10px] leading-snug text-zinc-500">{credit(data)}</p>
    </div>
  );
}

function GapNote({ rows, total, n }: { rows: Row[]; total: number; n: number }) {
  const gapUsd = rows.filter((r) => r.gap === "off" || r.gap === "far").reduce((s, r) => s + r.liquidityUsd, 0);
  const share = total > 0 ? gapUsd / total : 0;
  const noun = n === 1 ? "1 pool is" : `${n} pools are`;
  const text = share >= 0.15
    ? `${noun} 2% or more off the main pool — about ${Math.round(share * 100)}% of the liquidity. The price on screen isn’t the price in those pools.`
    : `${noun} 2% or more off the main pool. They’re the smaller ones.`;
  return <p className="mt-1.5 text-sm font-semibold text-amber-200">{text}</p>;
}

function PoolRow({ r, total, locksKnown }: { r: Row; total: number; locksKnown: boolean }) {
  const share = total > 0 ? (r.liquidityUsd / total) * 100 : 0;
  const hot = r.gap === "far";
  const off = r.gap === "off" || hot;
  const lock = locksKnown && r.lockedPct != null ? lockText(r.lockedPct) : null;
  const lockTone = lock?.tone === "good" ? "text-emerald-300" : lock?.tone === "warn" ? "text-amber-200" : "text-zinc-400";
  return (
    <li className={`rounded-lg px-2.5 py-2 ring-1 ring-inset ${off ? "bg-amber-400/[0.06] ring-amber-400/25" : "bg-black/20 ring-white/[0.05]"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{r.dex}</span>
            {r.main && <span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">Main</span>}
            {r.drained && <span className="rounded-full bg-red-400/15 px-1.5 py-0.5 text-[10px] font-bold text-red-300">Almost empty</span>}
            {off && <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${hot ? "bg-red-400/15 text-red-300" : "bg-amber-400/15 text-amber-200"}`}>Price gap</span>}
          </div>
          <a href={`https://www.geckoterminal.com/solana/pools/${r.address}`} target="_blank" rel="noreferrer"
            className="mt-0.5 block truncate font-semibold text-zinc-100">{r.pair}</a>
        </div>
        <div className="shrink-0 text-right">
          <div className="num font-display text-base font-bold text-zinc-50">{money(r.liquidityUsd)}</div>
          {share >= 1 && <div className="num text-[10px] text-zinc-500">{share >= 10 ? share.toFixed(0) : share.toFixed(1)}%</div>}
        </div>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
        <div className={`h-full ${off ? "bg-amber-300/80" : "bg-emerald-400/80"}`} style={{ width: `${Math.max(1.5, Math.min(100, share))}%` }} />
      </div>
      <div className="num mt-1.5 text-[11px] text-zinc-400">
        {r.drained
          ? <span className="text-amber-200">Traded {money(r.volume24h)} in 24h and now has almost nothing left.</span>
          : <span>Vol {money(r.volume24h)} 24h{r.createdAt ? ` · ${age(r.createdAt)} old` : ""}{r.priceUsd != null ? ` · ${fmtPrice(r.priceUsd)}` : ""}</span>}
      </div>
      {r.drained && r.priceUsd != null && (
        <div className="num mt-0.5 text-[11px] text-zinc-500">{fmtPrice(r.priceUsd)}{r.createdAt ? ` · ${age(r.createdAt)} old` : ""}</div>
      )}
      {r.gapPct != null && r.gap !== "main" && (
        <div className={`mt-0.5 text-[12px] font-semibold ${hot ? "text-red-300" : off ? "text-amber-200" : "text-zinc-400"}`}>{gapText(r.gapPct)}</div>
      )}
      {lock && <div className={`mt-0.5 text-[11px] font-semibold ${lockTone}`}>{lock.text}</div>}
    </li>
  );
}

function CurveCard({ data }: { data: Report }) {
  const c = data.curve;
  const name = data.symbol ? data.symbol : "This coin";
  const filled = data.progress != null ? `${data.progress < 10 ? data.progress.toFixed(1) : data.progress.toFixed(0)}% filled` : null;
  const done = data.graduated || (data.progress != null && data.progress >= 100);
  return (
    <div className="rounded-xl bg-amber-400/10 p-3.5 ring-1 ring-inset ring-amber-400/30">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/80">Pools</div>
      <p className="mt-1 font-display text-lg font-bold leading-tight text-amber-50">
        {done ? "No DEX pool listed yet" : "Still on the bonding curve"}
      </p>
      <p className="mt-1 text-sm leading-snug text-amber-50/90">
        {done
          ? `${name} looks graduated, but a DEX pool isn’t listed yet. There’s nothing here to compare until one shows up.`
          : `${name} is still on the pump.fun curve. You can sell back into the curve, but there isn’t a DEX pool yet, so there’s no pool list and no second price to check.`}
      </p>
      {c && (
        <div className="mt-3 rounded-lg bg-black/20 px-2.5 py-2 ring-1 ring-inset ring-white/[0.06]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{c.dex}</div>
              <div className="font-semibold text-zinc-100">{c.pair}</div>
            </div>
            <div className="num font-display text-base font-bold text-zinc-50">{c.liquidityKnown ? money(c.liquidityUsd) : "Not listed"}</div>
          </div>
          <div className="num mt-1 text-[11px] text-zinc-400">
            {!c.liquidityKnown ? "Curve size isn’t listed here" : c.liquidityUsd >= 1 ? "In the curve" : "Almost nothing in the curve"}
            {c.volume24h > 0 ? ` · traded ${money(c.volume24h)} in 24h` : ""}
            {filled ? ` · ${filled}` : ""}
            {c.createdAt ? ` · ${age(c.createdAt)} old` : ""}
            {c.priceUsd != null ? ` · ${fmtPrice(c.priceUsd)}` : ""}
          </div>
        </div>
      )}
      {!c && filled && <p className="num mt-2 text-sm text-amber-100">{filled}.</p>}
      <p className="mt-2.5 text-[10px] leading-snug text-amber-100/50">{credit(data)}</p>
    </div>
  );
}

function credit(data: Report): string {
  if (data.source === "dexscreener") return "Pool list from DexScreener. That source doesn’t say whether LP is locked, so it isn’t shown. Not a promise you can exit at the price on screen.";
  const lock = data.locksKnown ? " LP locked is CoinGecko’s daily figure — a pool with no line means they don’t publish one. Locked is not the same as burned." : "";
  return `Liquidity, volume and prices from CoinGecko.${lock} Not a promise you can exit at the price on screen.`;
}
