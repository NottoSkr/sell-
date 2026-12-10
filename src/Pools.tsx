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
  if (a < 0.3) return "Same price as main pool";
  const n = a < 10 ? a.toFixed(1) : a.toFixed(0);
  return pct > 0 ? `Price ${n}% above main pool` : `Price ${n}% under main pool`;
}

function lockText(pct: number): string {
  if (pct >= 99.5) return "LP locked: 100%";
  if (pct > 0) return `LP locked: ${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`;
  return "LP locked: 0%";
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
    <div>
      <p className="text-[15px] leading-snug text-zinc-100">No DEX pool yet.</p>
      <p className="mt-1 text-sm leading-snug text-zinc-400">Nothing is listed for this coin.</p>
    </div>
  );

  const shown = pickRows(data.rows, open);
  const hidden = data.rows.length - shown.length;
  const one = data.rows.length === 1;

  return (
    <div>
      <div className="font-display text-[28px] font-bold leading-none text-zinc-50">{money(data.totalUsd)}</div>
      <p className="mt-1 text-sm text-zinc-400">
        {one ? "One pool." : `Total liquidity across ${data.rows.length} pools, biggest first.`}
        {data.truncated && " A few tiny pools aren’t in this list."}
      </p>
      {data.curve && data.curve.liquidityUsd >= 100 && (
        <p className="mt-1 text-sm text-zinc-400">Plus {money(data.curve.liquidityUsd)} still in the {data.curve.dex} bonding curve.</p>
      )}
      {(data.otherCurves ?? 0) > 0 && (
        <p className="mt-1 text-sm text-zinc-500">
          {data.otherCurves === 1 ? "1 other coin has" : `${data.otherCurves} other coins have`} a pump.fun curve priced in {data.symbol || "this coin"}. {data.otherCurves === 1 ? "That curve isn’t" : "Those curves aren’t"} in this total.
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

function PoolRow({ r, total, locksKnown }: { r: Row; total: number; locksKnown: boolean }) {
  const share = total > 0 ? (r.liquidityUsd / total) * 100 : 0;
  const lock = locksKnown && r.lockedPct != null ? lockText(r.lockedPct) : null;
  const shareLabel = share >= 10 ? share.toFixed(0) : share >= 1 ? share.toFixed(1) : share > 0 ? "<1" : "0";
  return (
    <li className="rounded-lg bg-black/20 px-2.5 py-2 ring-1 ring-inset ring-white/[0.05]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{r.dex}</span>
            {r.main && <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-bold text-zinc-300">Main</span>}
          </div>
          <a href={`https://www.geckoterminal.com/solana/pools/${r.address}`} target="_blank" rel="noreferrer"
            className="mt-0.5 block truncate font-semibold text-zinc-100">{r.pair}</a>
        </div>
        <div className="shrink-0 text-right">
          <div className="num font-display text-base font-bold text-zinc-50">{money(r.liquidityUsd)}</div>
          <div className="num text-[10px] text-zinc-500">{shareLabel}% of liquidity</div>
        </div>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full bg-zinc-300/80" style={{ width: `${Math.max(share > 0 ? 1.5 : 0, Math.min(100, share))}%` }} />
      </div>
      <div className="num mt-1.5 text-[11px] text-zinc-400">
        Vol {money(r.volume24h)} 24h{r.createdAt ? ` · ${age(r.createdAt)} old` : ""}{r.priceUsd != null ? ` · ${fmtPrice(r.priceUsd)}` : ""}
      </div>
      {r.gapPct != null && r.gap !== "main" && (
        <div className="mt-0.5 text-[12px] text-zinc-300">{gapText(r.gapPct)}</div>
      )}
      {lock && <div className="mt-0.5 text-[11px] text-zinc-400">{lock}</div>}
    </li>
  );
}

function CurveCard({ data }: { data: Report }) {
  const c = data.curve;
  const name = data.symbol ? data.symbol : "This coin";
  const filled = data.progress != null ? `${data.progress < 10 ? data.progress.toFixed(1) : data.progress.toFixed(0)}% filled` : null;
  const done = data.graduated || (data.progress != null && data.progress >= 100);
  return (
    <div>
      <p className="font-display text-lg font-bold leading-tight text-zinc-50">
        {done ? "No DEX pool listed yet" : "Still on the bonding curve"}
      </p>
      <p className="mt-1 text-sm leading-snug text-zinc-300">
        {done
          ? `${name}’s bonding curve is marked complete, and no DEX pool is listed yet.`
          : `${name} is still on the pump.fun curve. No DEX pool yet, so there is no pool list.`}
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
            {!c.liquidityKnown ? "Curve size isn’t listed" : "In the curve"}
            {c.volume24h > 0 ? ` · traded ${money(c.volume24h)} in 24h` : ""}
            {filled ? ` · ${filled}` : ""}
            {c.createdAt ? ` · ${age(c.createdAt)} old` : ""}
            {c.priceUsd != null ? ` · ${fmtPrice(c.priceUsd)}` : ""}
          </div>
        </div>
      )}
      {!c && filled && <p className="num mt-2 text-sm text-zinc-400">{filled}.</p>}
      <p className="mt-2.5 text-[10px] leading-snug text-zinc-500">{credit(data)}</p>
    </div>
  );
}

function credit(data: Report): string {
  if (data.source === "dexscreener") return "Pool list from DexScreener. That source doesn’t include LP locked.";
  const lock = data.locksKnown ? " LP locked is CoinGecko’s daily figure. No LP line means they don’t publish one for that pool. Locked is not the same as burned." : "";
  return `Liquidity, volume and prices from CoinGecko.${lock}`;
}
