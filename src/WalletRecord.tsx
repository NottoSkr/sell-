import WAvatar from "./WAvatar";
import CoinFlip from "./CoinFlip";
import { useEffect, useState } from "react";
import { getJson } from "./util";
import { KOLS } from "./kols";
import { ev } from "./track";
import { fmtTokens } from "./tokens";
import { nameOf } from "./names";
import { toggleWatch, useWatched } from "./watchlist";

// A wallet's track record, built from the trades coinfyi has saved.
type Coin = {
  mint: string; symbol: string | null; image: string | null; bought: number; sold: number; pnl: number;
  holdingUsd: number; held?: number; heldUsd?: number | null; matchedSold?: number; earlierSold?: number; full?: boolean; buys: number; sells: number; holdMin: number | null; early: boolean; lastAt: string;
};
type Rec = {
  coins: number; wins: number; losses: number; pnl: number; earlyBuys: number; medianHoldMin: number | null;
  flips: number; trades: number; firstSeen: string | null;
};

/** Open a wallet's record from anywhere: openWallet("<address>") */
const nameHint = new Map<string, string>();

// open a coin on the Watch screen (App listens for this)
export function openCoin(mint: string) {
  window.dispatchEvent(new CustomEvent("coinfyi:coin", { detail: mint }));
}
// Share link for a coin (/c/<mint>) or wallet (/w/<address>): opens the share sheet where the phone has one,
// otherwise copies the link. X/Telegram/Discord show a picture card for these links (api/share.ts + api/og.ts).
export async function shareLink(kind: "c" | "w", addr: string, title: string): Promise<"shared" | "copied" | null> {
  const url = `https://www.coinfyi.xyz/${kind}/${addr}`;
  if (navigator.share) {
    try { await navigator.share({ title, url }); return "shared"; } catch { /* closed or not allowed: fall through to copy */ }
  }
  try { await navigator.clipboard.writeText(url); return "copied"; } catch { return null; }
}
export function ShareButton({ kind, addr, title }: { kind: "c" | "w"; addr: string; title: string }) {
  const [note, setNote] = useState("");
  return (
    <button
      onClick={async () => { ev("Share tapped", { what: kind === "c" ? "coin" : "wallet" }); const r = await shareLink(kind, addr, title); if (r === "copied") { setNote("Link copied"); setTimeout(() => setNote(""), 2000); } }}
      className="shrink-0 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-zinc-100 ring-1 ring-inset ring-white/15 active:scale-95">
      {note || "Share ↗"}
    </button>
  );
}

export const openWallet = (w: string, label?: string | null) => {
  if (label) nameHint.set(w, label);
  ev("Profile opened", { who: KOLS[w]?.name ?? "wallet" }); // a tracked KOL's public name, never an address
  window.dispatchEvent(new CustomEvent("coinfyi:wallet", { detail: w }));
};

// the coin the user is looking at: its full history is always checked first on the wallet page
let currentCoin = "";
export const setCurrentCoin = (mint: string) => { currentCoin = mint; };

const usd = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−" : n > 0 ? "+" : "";
  if (a > 0 && a < 1) return `${s}<$1`;
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(0)}`;
};
const hold = (m: number | null) => (m == null ? "—" : m < 1 ? "<1 min" : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`);
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

function Stat({ k, v, tone }: { k: string; v: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl bg-white/[0.03] px-3 py-2.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">{k}</div>
      <div className={`num mt-0.5 font-display text-[17px] font-semibold ${tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-red-300" : "text-zinc-100"}`}>{v}</div>
    </div>
  );
}

// swap in CoinGecko's full numbers where we have them, then redo the totals
const EVEN = 1;
function upgrade(d: { record: Rec | null; coins: Coin[]; label?: string | null }, found: Record<string, { bought: number; sold: number; realized: number; unrealized: number; buys: number; sells: number; balance: number | null }>) {
  if (!d.record || !Object.keys(found).length) return d;
  const coins = d.coins.map((c) => {
    const f = found[c.mint];
    if (!f) return c;
    return { ...c, full: true, bought: f.bought, sold: f.sold, matchedSold: f.sold, earlierSold: 0,
      pnl: f.realized + f.unrealized, buys: f.buys, sells: f.sells,
      holdingUsd: f.balance && f.balance > 0 ? c.holdingUsd : 0 };
  }).sort((a, b) => b.pnl - a.pnl);
  const record = { ...d.record,
    pnl: coins.reduce((s, c) => s + c.pnl, 0),
    wins: coins.filter((c) => c.pnl >= EVEN).length,
    losses: coins.filter((c) => c.pnl <= -EVEN).length };
  return { ...d, record, coins };
}

// The full picture of the wallet from CoinGecko's wallet data: all-time results, what it holds now,
// best and worst coins, its latest trades, and who funded it. Shows even when coinfyi hasn't seen it trade.
type PCoin = { mint: string; symbol: string | null; image: string | null };
type Profile = {
  realized: number | null; unrealized: number | null; tokens: number | null; wins: number | null; decided: number | null;
  funded: { by: string | null; name: string | null; kind: string | null; at: number | null } | null;
  holdings: (PCoin & { usd: number | null; liquidity: number | null })[]; holdingUsd: number;
  best: (PCoin & { pnl: number; bought: number })[]; worst: (PCoin & { pnl: number; bought: number })[];
  recent: (PCoin & { t: number; k: "b" | "s"; usd: number | null })[]; tradesWeek: number; tradesWeekMore: boolean;
};
const ago = (t: number) => {
  const m = (Date.now() - t) / 60e3;
  return m < 60 ? `${Math.max(1, Math.round(m))}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
const age = (t: number) => {
  const d = (Date.now() - t) / 864e5;
  return d < 1 ? "less than a day old" : d < 60 ? `${Math.round(d)} days old` : d < 730 ? `${Math.round(d / 30)} months old` : `${(d / 365).toFixed(1)} years old`;
};
const plain = (n: number | null) => (n == null ? "—" : usd(n).replace("+", ""));

function CoinRow({ c, right, sub, onOpen }: { c: PCoin; right: React.ReactNode; sub?: string; onOpen: (m: string) => void }) {
  return (
    <button onClick={() => onOpen(c.mint)} className="flex w-full items-center justify-between gap-2 border-b border-white/[0.05] py-2 text-left active:bg-white/[0.04]">
      <div className="flex min-w-0 items-center gap-2.5">
        {c.image ? <img src={c.image} alt="" className="h-7 w-7 shrink-0 rounded-full" /> : <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[9px] font-bold text-zinc-400">{(c.symbol ?? "?").slice(0, 3)}</div>}
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{c.symbol ?? short(c.mint)}</div>
          {sub && <div className="num text-[11px] text-zinc-500">{sub}</div>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {right}
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.05] text-xs text-zinc-400 ring-1 ring-inset ring-white/10">›</span>
      </div>
    </button>
  );
}

function Head({ children }: { children: React.ReactNode }) {
  return <div className="mt-5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{children}</div>;
}

function AllTime({ w, onOpen }: { w: string; onOpen: (mint: string) => void }) {
  const [d, setD] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setD(null); setLoading(true);
    let dead = false;
    fetch(`/api/wallet-profile?w=${w}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!dead) setD(j); })
      .catch(() => {}).finally(() => !dead && setLoading(false));
    return () => { dead = true; };
  }, [w]);
  if (loading) return <div className="mt-4 space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.03]" />)}</div>;
  if (!d || (d.realized == null && d.unrealized == null && !d.holdings?.length)) return null;
  const tone = (n: number | null) => (n == null ? "text-zinc-300" : n >= 0 ? "text-emerald-300" : "text-red-300");
  const f = d.funded;
  return (
    <>
      {f && (f.at || f.by) && (
        <p className="mt-3 text-xs text-zinc-400">
          {f.at ? <>Wallet first funded <b className="text-zinc-200">{new Date(f.at).toLocaleDateString()}</b> ({age(f.at)})</> : "First funding"}
          {f.by && <> by <button onClick={() => openWallet(f.by!, f.name)} className="font-mono text-amber-200 underline">{f.name ?? short(f.by)}</button></>}
          {f.kind === "busy" && " · too many transactions to trace the first funder"}
        </p>
      )}
      <div className="mt-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">All Solana coins, all time · CoinGecko</div>
        <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-2 sm:grid-cols-4">
          <div><div className="text-[10px] text-zinc-500">Cashed out</div><div className={`num font-display font-bold ${tone(d.realized)}`}>{d.realized != null ? usd(d.realized) : "—"}</div></div>
          <div><div className="text-[10px] text-zinc-500">Still open</div><div className={`num font-display font-bold ${tone(d.unrealized)}`}>{d.unrealized != null ? usd(d.unrealized) : "—"}</div></div>
          {d.decided ? <div><div className="text-[10px] text-zinc-500">Coins made money</div><div className="num font-display font-bold">{d.wins} of {d.decided}</div></div>
            : <div><div className="text-[10px] text-zinc-500">Coins traded</div><div className="num font-display font-bold">{d.tokens?.toLocaleString() ?? "—"}</div></div>}
          <div><div className="text-[10px] text-zinc-500">Trades last 7 days</div><div className="num font-display font-bold">{d.tradesWeek}{d.tradesWeekMore ? "+" : ""}</div></div>
        </div>
      </div>

      {d.holdings.length > 0 && (
        <>
          <Head>Holding now · {plain(d.holdingUsd)}</Head>
          {d.holdings.map((h) => (
            <CoinRow key={h.mint} c={h} onOpen={onOpen}
              sub={h.liquidity != null ? `pools hold ${plain(h.liquidity)}` : undefined}
              right={<span className="num text-sm font-semibold">{plain(h.usd)}</span>} />
          ))}
        </>
      )}

      {d.recent.length > 0 && (
        <>
          <Head>Latest trades</Head>
          {d.recent.map((t, i) => (
            <CoinRow key={`${t.mint}${i}`} c={t} onOpen={onOpen} sub={ago(t.t)}
              right={<span className={`num text-sm font-semibold ${t.k === "b" ? "text-emerald-300" : "text-red-300"}`}>{t.k === "b" ? "Bought" : "Sold"} {plain(t.usd)}</span>} />
          ))}
        </>
      )}

      {d.best.length > 0 && (
        <>
          <Head>Best coins</Head>
          {d.best.map((c) => <CoinRow key={c.mint} c={c} onOpen={onOpen} sub={`put in ${plain(c.bought)}`} right={<span className="num text-sm font-semibold text-emerald-300">{usd(c.pnl)}</span>} />)}
        </>
      )}
      {d.worst.length > 0 && (
        <>
          <Head>Worst coins</Head>
          {d.worst.map((c) => <CoinRow key={c.mint} c={c} onOpen={onOpen} sub={`put in ${plain(c.bought)}`} right={<span className="num text-sm font-semibold text-red-300">{usd(c.pnl)}</span>} />)}
        </>
      )}
    </>
  );
}

export default function WalletRecord() {
  const [w, setW] = useState("");
  const [data, setData] = useState<{ record: Rec | null; coins: Coin[]; label?: string | null } | null>(null);
  const [err, setErr] = useState("");
  const [reload, setReload] = useState(0);
  const [watchNote, setWatchNote] = useState("");
  const watched = useWatched();
  const [fullState, setFullState] = useState<"idle" | "checking" | "done">("idle");

  useEffect(() => {
    const on = (e: Event) => setW((e as CustomEvent<string>).detail);
    window.addEventListener("coinfyi:wallet", on);
    const fromUrl = new URLSearchParams(location.search).get("wallet");
    if (fromUrl && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(fromUrl)) setW(fromUrl);
    return () => window.removeEventListener("coinfyi:wallet", on);
  }, []);

  useEffect(() => {
    if (!w) return;
    let dead = false;
    setData(null); setErr(""); setFullState("idle");
    getJson<{ record: Rec | null; coins: Coin[]; label?: string | null }>(`/api/wallet?w=${encodeURIComponent(w)}${reload ? `&fresh=${Date.now()}` : ""}`)
      .then((d) => {
        if (dead) return;
        setData(d);
        if (!d.coins?.length) return;
        // then upgrade coins with CoinGecko's full history for this wallet (most recent 12 coins)
        setFullState("checking");
        const recent = [...d.coins].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).map((c) => c.mint);
        const mints = [...new Set([currentCoin, ...recent].filter((m) => m && d.coins.some((c) => c.mint === m)))].slice(0, 12);
        getJson<{ found: Record<string, any> }>(`/api/history?w=${encodeURIComponent(w)}&mints=${mints.join(",")}`)
          .then((h) => { if (!dead) setData((cur) => (cur ? upgrade(cur, h.found ?? {}) : cur)); })
          .catch(() => {})
          .finally(() => !dead && setFullState("done"));
      })
      .catch((e) => !dead && setErr((e as Error).message));
    return () => { dead = true; };
  }, [w, reload]);
  useEffect(() => setWatchNote(""), [w]);

  if (!w) return null;
  const kol = KOLS[w];
  const name = kol ? null : nameHint.get(w) ?? data?.label ?? nameOf(w) ?? null; // e.g. a known trader named by CoinGecko
  const r = data?.record;
  const decided = r ? r.wins + r.losses : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center" onClick={() => setW("")}>
      <div className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-[#0f1216] p-5 ring-1 ring-white/10 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Track record</div>
            <div className="flex min-w-0 items-center gap-2">
              <WAvatar w={w} size={32} />
              <div className="truncate font-display text-2xl font-bold">{kol ? kol.name : name ? name : short(w)}</div>
            </div>
            {name && <div className="text-[11px] text-zinc-500">Name from CoinGecko’s trader list</div>}
            <div className="text-xs text-zinc-500">
              {kol?.x && <a className="mr-2 text-amber-200 underline" href={`https://x.com/${kol.x}`} target="_blank" rel="noreferrer">@{kol.x}</a>}
              <a className="font-mono underline" href={`https://solscan.io/account/${w}`} target="_blank" rel="noreferrer">{short(w)} on Solscan</a>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(() => {
              const on = watched.some((x) => x.w === w);
              const label = kol?.name ?? name ?? null;
              return (
                <button
                  onClick={async () => {
                    setWatchNote(on ? "" : "Watching… pulling its latest trades");
                    const saved = await toggleWatch(w, label, !on);
                    if (!on) { setWatchNote(saved ? `Watching · added ${saved} trades` : "Watching · new trades get added every 15 min"); setReload((n) => n + 1); }
                  }}
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ring-inset active:scale-95 ${on ? "bg-amber-300 text-zinc-900 ring-transparent" : "bg-white/[0.04] text-zinc-200 ring-white/15"}`}>
                  {on ? "★ Watching" : "☆ Watch"}
                </button>
              );
            })()}
            <ShareButton kind="w" addr={w} title={`${kol?.name ?? name ?? "Wallet"} on coinfyi`} />
            <button onClick={() => setW("")} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-inset ring-white/10">✕</button>
          </div>
        </div>

        {watchNote && <p className="mt-3 rounded-lg bg-amber-300/10 px-3 py-2 text-xs text-amber-200 ring-1 ring-inset ring-amber-300/20">{watchNote}</p>}
        {err && <p className="mt-4 rounded-xl bg-red-400/10 p-3 text-red-300 ring-1 ring-inset ring-red-400/30">{err}</p>}
        {!data && !err && <CoinFlip label="Reading this wallet’s trades…" />}

        {data && <AllTime w={w} onOpen={(m) => { setW(""); openCoin(m); }} />}
        {data && <SideCheck key={w} w={w} onWallet={(x) => setW(x)} />}

        {data && !r && <p className="mt-5 text-xs text-zinc-500">{watched.some((x) => x.w === w)
          ? "coinfyi’s own trade-by-trade record for this wallet fills in as it buys and sells (checked every 15 minutes)."
          : "Tap ☆ Watch to also save this wallet’s trades on every coin, for coinfyi’s own track record."}</p>}

        {r && (
          <>
            <Head>{`coinfyi’s own record${r.firstSeen ? ` · since ${new Date(r.firstSeen).toLocaleDateString()}` : ""}`}</Head>
            <div className="grid grid-cols-2 gap-2">
              <Stat k="Profit on coins we saw" v={usd(r.pnl)} tone={r.pnl > 0 ? "good" : r.pnl < 0 ? "bad" : undefined} />
              <Stat k="Coins won" v={decided ? `${r.wins} of ${decided} coins` : "—"} tone={decided && r.wins / decided >= 0.5 ? "good" : decided ? "bad" : undefined} />
              <Stat k="Got in first hour" v={r.coins ? `${r.earlyBuys} of ${r.coins} coins` : "—"} />
              <Stat k="Usually holds" v={hold(r.medianHoldMin)} />
            </div>
            <p className="mt-2 text-[11px] text-zinc-500">
              These count coins, not trades: “7 of 17 coins” means it made money on 7 of the 17 different coins we’ve seen it trade. Got in first hour = bought within an hour of the coin launching. Usually holds = typical time from its first buy to its first sell. Coins still held are valued at the latest price coinfyi saw. Results within $1 count as even. Profit only counts tokens we saw the wallet buy.
            </p>

            <div className="mt-4 mb-1 flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Coin by coin · tap to open</span>
              {fullState === "checking" && <span className="animate-pulse text-[10px] text-zinc-500">checking CoinGecko for full history…</span>}
              {fullState === "done" && data.coins.some((c) => c.full) && <span className="text-[10px] text-zinc-500">✓ = full history from CoinGecko</span>}
            </div>
            {data.coins.map((c) => (
              <button key={c.mint} onClick={() => { setW(""); openCoin(c.mint); }}
                className="flex w-full items-center justify-between gap-2 border-b border-white/[0.05] py-2.5 text-left active:bg-white/[0.04]">
                <div className="flex min-w-0 items-center gap-2.5">
                  {c.image ? <img src={c.image} alt="" className="h-8 w-8 shrink-0 rounded-full" /> : <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-bold text-zinc-400">{(c.symbol ?? "?").slice(0, 3)}</div>}
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{c.symbol ?? short(c.mint)} {c.early && <span className="text-[11px] text-amber-300">⚡ early</span>} {c.full && <span className="text-[10px] font-medium text-emerald-300/90">✓ full history</span>}</div>
                    <div className="num text-[11px] text-zinc-500">in {usd(c.bought).replace("+", "")} · out {usd(c.matchedSold ?? c.sold).replace("+", "")}{c.held == null && c.holdingUsd >= 1 ? ` · holds ${usd(c.holdingUsd).replace("+", "")}` : ""}</div>
                    {c.held != null && (c.held > 0
                      ? <div className="num text-[11px] font-semibold text-emerald-300/90">holds {fmtTokens(c.held)} {c.symbol ?? "tokens"}{c.heldUsd != null ? ` (${usd(c.heldUsd).replace("+", "")})` : ""}</div>
                      : <div className="text-[11px] font-semibold text-zinc-400">holds none now</div>)}
                    {(c.earlierSold ?? 0) >= 1 && <div className="text-[10px] text-amber-300/80">+ sold {usd(c.earlierSold!).replace("+", "")} from buys before coinfyi was watching (not counted)</div>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <div className={`num font-display font-semibold ${c.pnl >= 1 ? "text-emerald-300" : c.pnl <= -1 ? "text-red-300" : "text-zinc-400"}`}>{Math.abs(c.pnl) < 1 ? "even" : usd(c.pnl)}</div>
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.05] text-zinc-400 ring-1 ring-inset ring-white/10">›</span>
                </div>
              </button>
            ))}
          </>
        )}

        <p className="mt-4 text-[11px] text-zinc-500">
          All Solana coins, holdings and latest trades come from CoinGecko. coinfyi’s own record is from trades coinfyi has seen{r?.firstSeen ? ` since ${new Date(r.firstSeen).toLocaleDateString()}` : ""}, main pool only. Not financial advice.
        </p>
      </div>
    </div>
  );
}

// "Side wallet check": wallets that keep buying in the same block as this one (or the block before), then
// sell first. Runs only when tapped (it costs Helius credits); results are cached 6 hours on the server.
type Hop = { addr: string; at: number | null; name: string | null; hub: boolean };
type Suspect = { w: string; together: number; before: number; sameBlock: number; soldFirst: number; compared: number; fundedByMain: boolean; fundedMain?: boolean; sameFunder: boolean; sharedOrigin?: string | null; strength: "strong" | "medium" | "copy" | "weak" };
type SideResult = { coinsChecked: number; coinsBought: number; coinsSold?: number; sellsFrom?: number | null; recentFrom?: number | null; origin?: Hop[]; suspects: Suspect[]; at: number };
const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
function SideCheck({ w, onWallet }: { w: string; onWallet: (w: string) => void }) {
  const [state, setState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [d, setD] = useState<SideResult | null>(null);
  const run = () => {
    ev("Side wallet check run", { kol: !!KOLS[w] });
    setState("running");
    fetch(`/api/side-wallets?w=${w}`).then((r) => r.json()).then((j) => { if (j.error) throw new Error(j.error); setD(j); setState("done"); }).catch(() => setState("failed"));
  };
  const shown = d?.suspects.filter((s) => s.strength === "strong" || s.strength === "medium") ?? [];
  const copiers = d?.suspects.filter((s) => s.strength === "copy") ?? [];
  const weak = d?.suspects.filter((s) => s.strength === "weak").length ?? 0;
  return (
    <div className="mt-5 rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.08]">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-zinc-100">Side wallet check</div>
          <div className="text-[13px] text-zinc-400">Wallets that buy in the same block as this one, then sell first.</div>
        </div>
        {state !== "done" && (
          <button onClick={run} disabled={state === "running"}
            className="shrink-0 rounded-full bg-emerald-400 px-4 py-2 text-sm font-semibold text-zinc-950 active:bg-emerald-300 disabled:opacity-60">
            {state === "running" ? "Checking…" : state === "failed" ? "Try again" : "Run check"}
          </button>
        )}
      </div>
      {state === "running" && <p className="mt-3 text-xs text-zinc-400">Going past the spam: every coin it sold, where it bought each one, who bought in the same block, and where everyone's money came from. Up to a minute.</p>}
      {state === "failed" && <p className="mt-3 text-xs text-red-300">Couldn't finish the check. Try again in a minute.</p>}
      {d && (
        <div className="mt-3 space-y-2">
          <p className={`text-sm font-semibold ${shown.some((s) => s.strength === "strong") ? "text-red-200" : shown.length ? "text-amber-200" : "text-emerald-200"}`}>
            {shown.length
              ? shown.some((s) => s.strength === "strong")
                ? `${shown.filter((s) => s.strength === "strong").length} wallet${shown.filter((s) => s.strength === "strong").length === 1 ? "" : "s"} with a money link, ${shown.length} to look at across ${d.coinsChecked} coins.`
                : `${shown.length} wallet${shown.length === 1 ? "" : "s"} trading alongside it across ${d.coinsChecked} coins, no money link found.`
              : `No side wallets found across its last ${d.coinsChecked} coins.`}
          </p>
          {d.coinsSold !== undefined && (
            <p className="text-[12px] text-zinc-400">
              Checked {d.coinsChecked} coins: {d.coinsSold} it sold{d.sellsFrom ? ` (sells back to ${day(d.sellsFrom)})` : ""} plus its newest buys. Spam sent to the wallet is skipped.
            </p>
          )}
          {shown.map((s) => {
            const why = [
              `bought in the same block on ${s.together} coins${s.before ? ` (${s.before}× a block earlier)` : ""}`,
              s.compared ? `sold first on ${s.soldFirst} of ${s.compared}` : null,
              s.fundedByMain ? "funded by this wallet" : s.fundedMain ? "it funded this wallet" : s.sharedOrigin ? `same money source as this wallet (${short(s.sharedOrigin)})` : null,
            ].filter(Boolean).join(" · ");
            return (
              <button key={s.w} onClick={() => onWallet(s.w)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ring-1 ring-inset active:bg-white/[0.06] ${s.strength === "strong" ? "bg-red-400/10 ring-red-400/30" : "bg-amber-400/[0.07] ring-amber-400/25"}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.strength === "strong" ? "bg-red-400" : "bg-amber-400"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[13px] text-zinc-100">{s.w.slice(0, 4)}…{s.w.slice(-4)}</span>
                  <span className="block text-[12px] leading-snug text-zinc-300">{why}</span>
                </span>
                <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">Open ›</span>
              </button>
            );
          })}
          {copiers.length > 0 && (
            <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.08]">
              <p className="text-[13px] font-semibold text-zinc-200">{copiers.length} fast copy bot{copiers.length === 1 ? "" : "s"}</p>
              <p className="mt-0.5 text-[12px] text-zinc-400">These buy in the same block as this wallet almost every time but always sell after it. That's how instant copy-trading looks, not a side wallet.</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {copiers.map((s) => (
                  <button key={s.w} onClick={() => onWallet(s.w)}
                    className="rounded-full bg-white/[0.05] px-2.5 py-1 font-mono text-[12px] text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">
                    {s.w.slice(0, 4)}…{s.w.slice(-4)} · {s.together} coins ›
                  </button>
                ))}
              </div>
            </div>
          )}
          {d.origin && (
            <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.08]">
              <p className="text-[13px] font-semibold text-zinc-200">Where this wallet's money came from</p>
              {d.origin.length === 0
                ? <p className="mt-0.5 text-[12px] text-zinc-400">Couldn't trace who first funded it.</p>
                : <div className="mt-2 space-y-1.5">
                    {d.origin.map((h, i) => (
                      <button key={h.addr} onClick={() => onWallet(h.addr)}
                        className="flex w-full items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-2 text-left ring-1 ring-inset ring-white/10 active:bg-white/10">
                        <span className="w-14 shrink-0 text-[11px] text-zinc-500">{i === 0 ? "Funded by" : `${i + 1} steps back`}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-mono text-[13px] text-zinc-100">{h.name ?? short(h.addr)}</span>
                          <span className="block text-[11px] text-zinc-400">{[h.at ? day(h.at) : null, h.hub ? "exchange or busy hub, trail stops here" : null].filter(Boolean).join(" · ")}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">Open ›</span>
                      </button>
                    ))}
                  </div>}
              <p className="mt-2 text-[11px] text-zinc-500">A shared source only counts as a link when it isn't an exchange or a busy hub, since thousands of people withdraw from the same exchange.</p>
            </div>
          )}
          {weak > 0 && <p className="text-[11px] text-zinc-500">{weak} more wallet{weak === 1 ? "" : "s"} matched on just 2 coins with nothing else linking them. Left out, too weak to mean much.</p>}
          <p className="text-[11px] text-zinc-500">Bots that copy this wallet buy a block later and aren't counted. Red = a money link (same owner is likely). Yellow = trades alongside it but no money link, which fast bots can do too. A lead, not proof. From Helius, checked {new Date(d.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.</p>
        </div>
      )}
    </div>
  );
}
