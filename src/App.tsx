import { useEffect, useRef, useState } from "react";
import CoinFlip from "./CoinFlip";
import Flow, { type FlowMeta, fmtPrice } from "./Flow";
import { openSwap, SWAP_FEE_NOTE } from "./swap";
import Install from "./Install";
import Trending from "./Trending";
import Flagged from "./Flagged";
import { useLivePrices } from "./prices";
import { useWatched } from "./watchlist";
import { openWallet } from "./WalletRecord";
import WalletRecord from "./WalletRecord";
import { EXAMPLES, getJson, isAddress } from "./util";
import { ev } from "./track";

type Bag = {
  mint: string; name: string; symbol: string; image: string | null;
  amount: number; price: number | null; value: number | null;
  liquidityUsd: number | null; volume24h: number | null;
  topPool: { address: string; name: string | null; reserveUsd: number } | null;
  exit: { maxAt5pct: number; impactFullBag: number | null };
  lend?: { asset: string; withdrawableUsd: number; apy: number | null };
};
type Cash = { usd: number; rows: { symbol: string; amount: number; usd: number | null }[] };
type Check = {
  gtScore: number | null; holders: number | null; top10Pct: number | null; devPct: number | null;
  liquidity7d: { supported: boolean; added?: number; removed?: number; net?: number };
  flags: { level: "bad" | "warn" | "ok"; text: string }[];
};
type Recent = { mint: string; symbol: string; image: string | null };

const usd = (n: number | null | undefined) =>
  n == null ? "—" : n === 0 ? "$0" : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(n < 1 ? 4 : 2)}`;
const amt = (n: number) => (n >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 }) : n.toLocaleString(undefined, { maximumFractionDigits: 4 }));
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

type Tone = "good" | "warn" | "bad" | "muted";
const TONE: Record<Tone, string> = {
  good: "bg-emerald-400/10 text-emerald-300 ring-emerald-400/30",
  warn: "bg-amber-400/10 text-amber-300 ring-amber-400/30",
  bad: "bg-red-400/10 text-red-300 ring-red-400/30",
  muted: "bg-zinc-400/10 text-zinc-300 ring-zinc-400/20",
};
const DOT: Record<Tone, string> = { good: "bg-emerald-400", warn: "bg-amber-400", bad: "bg-red-400", muted: "bg-zinc-400" };

function verdict(b: Bag): { label: string; tone: Tone } {
  if (b.lend) return (b.value ?? 0) <= b.lend.withdrawableUsd ? { label: "Withdraw anytime", tone: "good" } : { label: "Withdraw limited", tone: "warn" };
  const i = b.exit.impactFullBag;
  if (!b.topPool || !b.topPool.reserveUsd) return { label: "No exit", tone: "bad" };
  if (i == null) return { label: "Unknown", tone: "muted" };
  if (i < 0.02) return { label: "Easy exit", tone: "good" };
  if (i < 0.1) return { label: "Sell in pieces", tone: "warn" };
  return { label: "Exit trap", tone: "bad" };
}

// Home-screen guide: how to use coinfyi and what everything means. Shown until a wallet is checked.
const STEPS = [
  { t: "Paste your wallet", d: "Just your public address. No connecting, no sign-up. Never type your seed phrase anywhere." },
  { t: "See every coin at once", d: "What each coin is worth on paper, and how much of it the pools can actually take." },
  { t: "Tap a coin to go deeper", d: "Who’s buying and selling it live, who’s really in profit, and wallets moving together." },
];
const LABELS: { tone: Tone; label: string; d: string }[] = [
  { tone: "good", label: "Easy exit", d: "Selling your whole bag moves the price less than 2%." },
  { tone: "warn", label: "Sell in pieces", d: "Selling it all at once costs you 2–10%. Smaller sells do better." },
  { tone: "bad", label: "Exit trap", d: "Selling it all would knock the price down more than 10%." },
  { tone: "bad", label: "No exit", d: "No pool with money in it. Nothing to sell into right now." },
];
const FAQ = [
  { q: "Is it safe?", a: "coinfyi only reads public data. You paste an address, nothing gets connected or signed, and we never ask for a seed phrase or private key." },
  { q: "Is it free?", a: "Checking is free. If you swap inside coinfyi, the swap goes through Jupiter with a 0.5% fee." },
  { q: "How exact are the exit numbers?", a: "They’re estimates from how much money is in each coin’s pool right now. Always check the live swap quote before you sell." },
  { q: "Where does the data come from?", a: "Prices, pools, trades and top traders come from CoinGecko and GeckoTerminal, updated live." },
  { q: "Is this Coin.fyi?", a: "No. coinfyi.xyz is its own Solana tool and isn’t connected to Coin.fyi." },
];

function Guide() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="mt-8 space-y-6 pb-4">
      <div>
        <h2 className="font-display text-lg font-bold">How it works</h2>
        <ol className="mt-3 space-y-2">
          {STEPS.map((s, i) => (
            <li key={s.t} className="flex gap-3 rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.06]">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-sm font-bold text-emerald-300">{i + 1}</span>
              <div><div className="font-semibold">{s.t}</div><p className="mt-0.5 text-sm text-zinc-400">{s.d}</p></div>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h2 className="font-display text-lg font-bold">What the labels mean</h2>
        <div className="mt-3 space-y-2 rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.06]">
          {LABELS.map((l) => (
            <div key={l.label} className="flex items-start gap-3">
              <div className="w-[118px] shrink-0"><Chip tone={l.tone}>{l.label}</Chip></div>
              <p className="text-sm text-zinc-400">{l.d}</p>
            </div>
          ))}
        </div>
      </div>
      <div>
        <h2 className="font-display text-lg font-bold">Questions</h2>
        <div className="mt-3 space-y-2">
          {FAQ.map((f, i) => (
            <div key={f.q}>
              <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}
                className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-4 py-3 text-left font-semibold ring-1 ring-inset ring-white/[0.08] active:bg-white/10">
                {f.q}<span className={`text-zinc-400 transition ${open === i ? "rotate-90" : ""}`}>›</span>
              </button>
              {open === i && <p className="px-4 pt-2 text-sm text-zinc-400">{f.a}</p>}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const store = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

function Chip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${TONE[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} />{children}
    </span>
  );
}

export function Logo({ src, symbol, size = 40 }: { src: string | null; symbol: string; size?: number }) {
  return src
    ? <img src={src} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full bg-zinc-800 ring-1 ring-white/10" />
    : <div style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[11px] font-bold text-zinc-400 ring-1 ring-white/10">{symbol.slice(0, 3)}</div>;
}

function Stat({ k, v, tone }: { k: string; v: string; tone?: Tone }) {
  const color = tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-red-300" : tone === "warn" ? "text-amber-300" : "text-zinc-100";
  return (
    <div className="rounded-xl bg-white/[0.03] px-3 py-2.5 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">{k}</div>
      <div className={`num mt-0.5 font-display text-[17px] font-semibold ${color}`}>{v}</div>
    </div>
  );
}

function CashCard({ cash }: { cash: Cash }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-zinc-900/70 p-4 ring-1 ring-white/[0.07]">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#9945FF] to-[#14F195] font-display text-sm font-bold text-zinc-950">◎</div>
      <div className="min-w-0 flex-1">
        <div className="font-display text-[17px] font-semibold">SOL &amp; stables</div>
        <div className="num truncate text-sm text-zinc-400">{cash.rows.map((r) => `${amt(r.amount)} ${r.symbol}`).join(" · ")}</div>
      </div>
      <div className="text-right">
        <div className="num font-display text-[17px] font-semibold">{usd(cash.usd)}</div>
        <Chip tone="good">Cash</Chip>
      </div>
    </div>
  );
}

function BagCard({ b }: { b: Bag }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [err, setErr] = useState("");
  const [flow, setFlow] = useState(false);
  const v = verdict(b);
  const hit = b.exit.impactFullBag;

  async function toggle() {
    setOpen(!open);
    if (check || open || b.lend) return;
    setErr(""); // retry after an earlier failure
    try {
      setCheck(await getJson<Check>(`/api/check?mint=${encodeURIComponent(b.mint)}&pool=${encodeURIComponent(b.topPool?.address ?? "")}`));
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div className={`overflow-hidden rounded-2xl bg-zinc-900/70 ring-1 transition ${open ? "ring-white/15" : "ring-white/[0.07]"}`}>
      <button onClick={toggle} className="flex w-full items-center gap-3 p-4 text-left active:bg-white/[0.03]">
        <Logo src={b.image} symbol={b.symbol} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[17px] font-semibold leading-tight">{b.symbol}</div>
          {b.name && b.name !== b.symbol && <div className="truncate text-xs text-zinc-500">{b.name}</div>}
          <div className="num text-sm text-zinc-400">{usd(b.value)}{b.price != null && !b.lend && <span className="whitespace-nowrap text-zinc-500"> · {fmtPrice(b.price)} each</span>}{b.lend?.apy != null && <span className="whitespace-nowrap text-emerald-300/80"> · earning {b.lend.apy.toFixed(1)}%</span>}</div>
        </div>
        <Chip tone={v.tone}>{v.label}</Chip>
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-inset ring-white/10 transition ${open ? "rotate-180" : ""}`}>⌄</span>
      </button>

      {open && b.lend && (
        <div className="space-y-3 border-t border-white/[0.06] p-4 text-sm">
          <p className="text-zinc-300">This is a deposit in Jupiter Lend. It turns back into {b.lend.asset} when you withdraw. It isn’t sold in a pool, so price impact doesn’t apply.</p>
          <div className="grid grid-cols-2 gap-2">
            <Stat k={`Worth in ${b.lend.asset}`} v={usd(b.value)} />
            <Stat k="Vault can pay out now" v={usd(b.lend.withdrawableUsd)} tone={(b.value ?? 0) <= b.lend.withdrawableUsd ? "good" : "warn"} />
            <Stat k="Earning" v={b.lend.apy != null ? `${b.lend.apy.toFixed(2)}% a year` : "—"} />
          </div>
          <a href="https://jup.ag/lend/earn" target="_blank" rel="noreferrer"
            className="block rounded-xl bg-emerald-400 py-3 text-center font-semibold text-zinc-950 active:bg-emerald-300">Manage on Jupiter Lend ↗</a>
          <p className="text-xs text-zinc-500">Value and payout room from Jupiter Lend’s live vault data. Not financial advice.</p>
        </div>
      )}

      {open && !b.lend && (
        <div className="space-y-3 border-t border-white/[0.06] p-4 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <Stat k="Sell whole bag" v={hit == null ? "—" : `−${(hit * 100).toFixed(1)}% price`} tone={v.tone === "muted" ? undefined : v.tone} />
            <Stat k="Max at 5% hit" v={usd(b.exit.maxAt5pct)} />
            <Stat k="Pool depth" v={usd(b.topPool?.reserveUsd)} />
            <Stat k="24h volume" v={usd(b.volume24h)} />
          </div>
          {err && <p className="text-red-300">{err}</p>}
          {!check && !err && <div className="h-16 animate-pulse rounded-xl bg-white/[0.03]" />}
          {check && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Stat k="GT score" v={check.gtScore == null ? "—" : check.gtScore.toFixed(0)} />
                <Stat k="Holders" v={check.holders?.toLocaleString() ?? "—"} />
                <Stat k="Top 10" v={check.top10Pct == null ? "—" : `${check.top10Pct.toFixed(0)}%`} />
              </div>
              {check.liquidity7d.supported && ((check.liquidity7d.added ?? 0) > 0 || (check.liquidity7d.removed ?? 0) > 0) && (
                <Stat k="Pool liquidity, 7 days" v={`+${usd(check.liquidity7d.added)} / −${usd(check.liquidity7d.removed)}`}
                  tone={(check.liquidity7d.net ?? 0) < 0 ? "bad" : "good"} />
              )}
              <div className="flex flex-wrap gap-1.5">
                {check.flags.map((f, i) => <Chip key={i} tone={f.level === "bad" ? "bad" : f.level === "warn" ? "warn" : "good"}>{f.text}</Chip>)}
                {check.flags.length === 0 && <Chip tone="good">No red flags found</Chip>}
              </div>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => openSwap(b.mint, "sell", b.symbol)} className="rounded-xl bg-red-400/90 py-3 font-semibold text-zinc-950 active:bg-red-300">Sell {b.symbol}</button>
            <button onClick={() => openSwap(b.mint, "buy", b.symbol)} className="rounded-xl bg-emerald-400 py-3 font-semibold text-zinc-950 active:bg-emerald-300">Buy more</button>
          </div>
          {SWAP_FEE_NOTE && <p className="-mt-1 text-center text-[10px] text-zinc-500">{SWAP_FEE_NOTE}</p>}
          <button onClick={() => setFlow(!flow)}
            className="w-full rounded-xl bg-emerald-400/10 py-3 font-semibold text-emerald-200 ring-1 ring-inset ring-emerald-400/30 active:bg-emerald-400/20">
            {flow ? "Hide money flow" : "Who’s buying and selling? · Live"}
          </button>
          {flow && <Flow mint={b.mint} pool={b.topPool?.address} />}
          <p className="text-xs text-zinc-500">Exit numbers are estimates from pool depth, not a quote. Prices and pool depth: data provided by <a className="underline decoration-zinc-700 underline-offset-2" href="https://www.coingecko.com/en/api?utm_source=coinfyi&utm_medium=referral" target="_blank" rel="noreferrer">CoinGecko</a>. Not financial advice.</p>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState<"bags" | "watch">(params.get("wallet") ? "bags" : "watch");
  const [guide, setGuide] = useState(false);
  const [wallet, setWallet] = useState(() => store.get("wallet"));
  const [rawBags, setBags] = useState<Bag[] | null>(null);
  const [cash, setCash] = useState<Cash | null>(null);
  const [asOf, setAsOf] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState("");
  const [token, setToken] = useState(() => params.get("token") ?? "");
  const [watch, setWatch] = useState(token);
  const watched = useWatched();
  const [small, setSmall] = useState<{ count: number; usd: number } | null>(null);
  const [dead, setDead] = useState(0);
  const [recent, setRecent] = useState<Recent[]>(() => { try { return JSON.parse(store.get("recent") || "[]"); } catch { return []; } });

  // a coin tapped on a wallet's page opens here
  useEffect(() => {
    const on = (e: Event) => { watchToken((e as CustomEvent<string>).detail); scrollTo({ top: 0, behavior: "smooth" }); };
    window.addEventListener("coinfyi:coin", on);
    return () => window.removeEventListener("coinfyi:coin", on);
  });

  const req = useRef(0);
  async function run(w = wallet, mode: "load" | "refresh" = "load") {
    const addr = w.trim();
    if (!addr) return;
    if (!isAddress(addr)) { setErr("That doesn’t look like a Solana wallet address. It should be 32–44 letters and numbers."); return; }
    const id = ++req.current;
    setErr("");
    if (mode === "refresh") setRefreshing(true);
    else { setLoading(true); setBags(null); setCash(null); setSmall(null); setAsOf(null); }
    try {
      const j = await getJson<{ bags: Bag[]; cash?: Cash; small?: { count: number; usd: number }; noMarket?: number; asOf?: number }>(
        `/api/bags?wallet=${encodeURIComponent(addr)}`,
        { cache: "no-store" },
      );
      if (id !== req.current) return;
      store.set("wallet", addr);
      setBags(j.bags);
      setSmall(j.small ?? null);
      setDead(j.noMarket ?? 0);
      setCash(j.cash ?? null);
      setAsOf(typeof j.asOf === "number" ? j.asOf : Date.now());
    } catch (e) {
      if (id !== req.current) return;
      setErr((e as Error).message);
    } finally {
      if (id === req.current) { setLoading(false); setRefreshing(false); }
    }
  }

  useEffect(() => {
    const w = params.get("wallet");
    if (w) { setWallet(w); setTab("bags"); run(w); }
  }, []);

  // publish the sticky header's height so the coin bar can sit right under it
  const hdrRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = hdrRef.current; if (!el) return;
    const set = () => document.documentElement.style.setProperty("--hdr", `${el.offsetHeight}px`);
    set(); const ro = new ResizeObserver(set); ro.observe(el); return () => ro.disconnect();
  }, []);
  const [tokenErr, setTokenErr] = useState("");
  function goHome() {
    setTab("watch"); setWatch(""); setToken(""); setTokenErr("");
    history.replaceState(null, "", location.pathname);
    scrollTo({ top: 0, behavior: "smooth" });
  }
  function watchToken(t: string) {
    const m = t.trim();
    if (!m && tab === "watch" && !watch) { setTokenErr("Paste a coin or wallet address, or tap a coin under Flagged right now."); return; }
    if (m && !isAddress(m)) { setTokenErr("That doesn’t look like a Solana address. Paste a coin or wallet address (32–44 letters and numbers)."); return; }
    setTokenErr("");
    setToken(m); setWatch(m); setTab("watch");
    history.replaceState(null, "", m ? `?token=${m}` : location.pathname);
  }
  // Watch box takes a coin OR a wallet: CoinGecko knows every traded coin, so "no such token" means it's a wallet.
  const [looking, setLooking] = useState(false);
  async function lookUp(t: string) {
    const m = t.trim();
    if (!m || !isAddress(m)) return watchToken(m);
    setLooking(true); setTokenErr("");
    try {
      const r = await fetch(`/api/about?mint=${encodeURIComponent(m)}`);
      if (r.status === 404) { ev("Coin searched", { kind: "wallet" }); setToken(""); openWallet(m); return; }
    } catch { /* fall through and try it as a coin */ } finally { setLooking(false); }
    ev("Coin searched", { kind: "coin" });
    watchToken(m);
  }
  function remember(m: FlowMeta) {
    ev("Coin page opened", { coin: m.symbol });
    setRecent((old) => {
      const next = [{ mint: m.mint, symbol: m.symbol, image: m.image }, ...old.filter((r) => r.mint !== m.mint)].slice(0, 6);
      store.set("recent", JSON.stringify(next));
      return next;
    });
  }

  const cashUsd = cash?.usd ?? 0;
  // live prices from CoinGecko's stream: re-value each bag as its price moves
  const live = useLivePrices(rawBags?.map((b) => b.mint) ?? []);
  const bags = rawBags?.map((b) => {
    const l = live.get(b.mint);
    return l && b.price && b.value != null ? { ...b, price: l.p, value: (b.value * l.p) / b.price } : b;
  }) ?? null;
  const tokensUsd = bags?.reduce((s, b) => s + (b.value ?? 0), 0) ?? 0;
  const total = tokensUsd + cashUsd;
  const trapped = bags?.filter((b) => verdict(b).tone === "bad").reduce((s, b) => s + (b.value ?? 0), 0) ?? 0;
  const pct = total ? ((total - trapped) / total) * 100 : 0;
  const empty = bags && bags.length === 0 && !cashUsd;

  return (
    <div className="min-h-screen pb-20">
      <header ref={hdrRef} className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0b0d10]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-3">
          <button onClick={goHome} aria-label="coinfyi home" className="flex items-center gap-2 font-display text-2xl font-bold tracking-tight"><img src="/favicon-48.png" alt="" className="h-8 w-8" />coin<span className="-ml-2 text-emerald-400">fyi</span></button>
          {tab === "bags" || watch ? (
            <button onClick={goHome} className="rounded-full bg-white/[0.06] px-4 py-1.5 text-sm font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">‹ Home</button>
          ) : null}
        </div>
        <Trending onPick={(m) => { watchToken(m); scrollTo({ top: 0, behavior: "smooth" }); }} />
      </header>

      <main className="mx-auto max-w-xl px-4 pt-6">
        {tab === "bags" && (
          <>
            <h1 className="font-display text-[34px] font-bold leading-tight tracking-tight">Can you actually exit your bags?</h1>
            <p className="mt-2 text-zinc-400">Your wallet says one number. The pools say another.</p>
            <form onSubmit={(e) => { e.preventDefault(); run(); }} className="mt-5 flex gap-2">
              <input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="Paste a Solana wallet address"
                className="min-w-0 flex-1 rounded-xl bg-white/[0.04] px-4 py-3.5 text-[15px] outline-none ring-1 ring-inset ring-white/[0.08] placeholder:text-zinc-500 focus:ring-emerald-400/60" />
              <button disabled={loading || refreshing} className="rounded-xl bg-emerald-400 px-5 font-semibold text-zinc-950 active:bg-emerald-300 disabled:opacity-50">
                {loading ? "Checking…" : "Check"}
              </button>
            </form>
            {err && <p className="mt-4 rounded-xl bg-red-400/10 p-3 text-red-300 ring-1 ring-inset ring-red-400/30">{err}</p>}
            {!bags && !loading && (
              <p className="mt-3 text-sm text-zinc-500">
                No wallet handy?{" "}
                <button onClick={() => watchToken(EXAMPLES[0].mint)} className="font-semibold text-emerald-300 underline underline-offset-2">
                  Watch {EXAMPLES[0].symbol} trade live →
                </button>
              </p>
            )}

            {loading && <CoinFlip label="Checking your bags…" />}

            {bags && (
              <section className="mt-6 space-y-3">
                <div className="flex items-center justify-between gap-3 px-1">
                  <p className="min-w-0 text-sm text-zinc-500">{asOf ? `Balances as of ${clock(asOf)}` : "Balances"}</p>
                  <button type="button" onClick={() => run(wallet, "refresh")} disabled={loading || refreshing}
                    className="shrink-0 rounded-full bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10 disabled:opacity-50">
                    {refreshing ? "Refreshing…" : "Refresh"}
                  </button>
                </div>
                {empty ? (
                  <p className="rounded-2xl bg-white/[0.03] p-5 text-zinc-400 ring-1 ring-inset ring-white/[0.06]">Nothing priced in this wallet yet.</p>
                ) : (
                  <div className="rounded-2xl bg-gradient-to-br from-emerald-400/[0.12] to-white/[0.02] p-5 ring-1 ring-inset ring-white/[0.08]">
                    <div className="flex items-end justify-between gap-4">
                      <div>
                        <div className="text-xs font-medium uppercase tracking-wider text-zinc-400">On paper</div>
                        <div className="num font-display text-4xl font-bold">{usd(total)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-medium uppercase tracking-wider text-zinc-400">Stuck in thin pools</div>
                        <div className={`num font-display text-2xl font-semibold ${trapped ? "text-red-300" : "text-zinc-300"}`}>{usd(trapped)}</div>
                      </div>
                    </div>
                    <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-red-400/30">
                      <div className="bg-emerald-400" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-2 text-sm text-zinc-400">{pct.toFixed(0)}% of this wallet can get out clean</div>
                  </div>
                )}
                {cash && cash.rows.length > 0 && <CashCard cash={cash} />}
                {bags.map((b) => <BagCard key={b.mint} b={b} />)}
                <div className="space-y-1 px-1 text-xs text-zinc-500">
                  {small && small.count > 0 && <p>+ {small.count} small {small.count === 1 ? "holding" : "holdings"} under $0.50 each (about {usd(small.usd)} total) not shown.</p>}
                  {dead > 0 && <p>+ {dead} {dead === 1 ? "coin" : "coins"} with no money left in the pool, so {dead === 1 ? "it can’t" : "they can’t"} be sold. Counted as $0.</p>}
                  <p>Jupiter Lend Earn deposits are shown. Not shown yet: borrow loops and positions inside other DeFi apps (liquidity pools, staking in apps).</p>
                  <p>Something big missing? Email <a className="underline decoration-zinc-700 underline-offset-2" href="mailto:nottoskr@proton.me?subject=coinfyi%20missing%20asset">nottoskr@proton.me</a> with the token and we’ll look.</p>
                </div>
              </section>
            )}
          </>
        )}

        {tab === "watch" && (
          <>
            {!watch && <>
              <h1 className="font-display text-[32px] font-bold leading-tight tracking-tight">Know before you buy. Know before you sell.</h1>
              <p className="mt-2 text-zinc-400">Paste anything. We figure out what it is.</p>
            </>}
            <form onSubmit={(e) => { e.preventDefault(); lookUp(token); }} className={`${watch ? "" : "mt-5 "}flex gap-2`}>
              <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Coin, wallet, or your wallet" aria-label="Paste a coin or wallet address"
                className="min-w-0 flex-1 rounded-xl bg-white/[0.04] px-4 py-3.5 text-[15px] outline-none ring-1 ring-inset ring-white/[0.08] placeholder:text-zinc-500 focus:ring-emerald-400/60" />
              <button disabled={looking} className="rounded-xl bg-emerald-400 px-5 font-semibold text-zinc-950 active:bg-emerald-300 disabled:opacity-50">{looking ? "…" : "Go"}</button>
            </form>
            {tokenErr && <p className="mt-3 rounded-xl bg-red-400/10 p-3 text-red-300 ring-1 ring-inset ring-red-400/30">{tokenErr}</p>}
            {!watch && (
              <button onClick={() => { setTab("bags"); scrollTo({ top: 0 }); }}
                className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-emerald-400/[0.08] px-4 py-3.5 text-left ring-1 ring-inset ring-emerald-400/30 active:bg-emerald-400/15">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#34d399" strokeWidth="2" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M16 13h2M3 10h18" /></svg>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-zinc-100">Check my bags</span>
                  <span className="block text-[13px] text-zinc-400">Can you actually get out of what you hold?</span>
                </span>
                <span className="text-lg text-zinc-400">›</span>
              </button>
            )}
            {recent.length > 0 && (
              <div className="mt-3 flex items-center gap-2">
                <span className="shrink-0 text-xs font-semibold text-zinc-500">Recent</span>
                <div className="no-scrollbar flex min-w-0 flex-1 gap-2 overflow-x-auto">
                {recent.map((r) => (
                  <button key={r.mint} onClick={() => watchToken(r.mint)}
                    className={`flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-semibold ring-1 ring-inset ${watch === r.mint ? "bg-emerald-400/15 text-emerald-200 ring-emerald-400/40" : "bg-white/[0.04] text-zinc-300 ring-white/[0.08]"}`}>
                    <Logo src={r.image} symbol={r.symbol} size={24} />{r.symbol}
                  </button>
                ))}
                </div>
                <button onClick={() => { setRecent([]); store.set("recent", "[]"); }} aria-label="Clear recent coins"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-xs text-zinc-400 ring-1 ring-inset ring-white/10 active:bg-white/10">✕</button>
              </div>
            )}
            {watched.length > 0 && (
              <div className="mt-2 flex items-center gap-2">
                <span className="shrink-0 text-xs font-semibold text-zinc-500">Watching</span>
                <div className="no-scrollbar flex min-w-0 flex-1 gap-2 overflow-x-auto">
                  {watched.map((x) => (
                    <button key={x.w} onClick={() => openWallet(x.w, x.name)}
                      className="flex shrink-0 items-center gap-1 rounded-full bg-amber-300/10 px-3 py-1.5 text-sm font-semibold text-amber-200 ring-1 ring-inset ring-amber-300/25 active:bg-amber-300/20">
                      ★ {x.name ?? `${x.w.slice(0, 4)}…${x.w.slice(-4)}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!watch && <Flagged onPick={(m) => { watchToken(m); scrollTo({ top: 0, behavior: "smooth" }); }} />}
            {watch && <div className="mt-5"><Flow key={watch} mint={watch} onMeta={remember} onClose={() => watchToken("")} /></div>}
          </>
        )}

        <footer className="mt-12 text-center text-xs text-zinc-500">
          <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
            <span className="flex items-center gap-1.5">Data provided by <a className="inline-flex align-middle" href="https://www.coingecko.com/en/api?utm_source=coinfyi&utm_medium=referral" target="_blank" rel="noreferrer"><img src="/logos/coingecko.svg" alt="CoinGecko" className="h-4 w-auto" /></a></span>
            <span className="flex items-center gap-1.5">On-chain data provided by <a className="inline-flex align-middle" href="https://www.geckoterminal.com?utm_source=coinfyi&utm_medium=referral" target="_blank" rel="noreferrer"><img src="/logos/geckoterminal.svg" alt="GeckoTerminal" className="h-3.5 w-auto" /></a></span>
          </span>
          <span className="mt-2 block">Powered by <a className="underline decoration-zinc-700 underline-offset-2" href="https://www.coingecko.com/en/api?utm_source=coinfyi&utm_medium=referral" target="_blank" rel="noreferrer">CoinGecko API</a> · Charts by <a className="underline decoration-zinc-700 underline-offset-2" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a> · Wallets via Helius · Not financial advice</span>
          <span className="mt-2 block"><button onClick={() => setGuide(!guide)} className="underline decoration-zinc-700 underline-offset-2">How it works</button> · <a className="underline decoration-zinc-700 underline-offset-2" href="/about/">About</a> · <a className="underline decoration-zinc-700 underline-offset-2" href="/privacy/">Privacy</a> · <a className="underline decoration-zinc-700 underline-offset-2" href="/terms/">Terms</a> · <a className="underline decoration-zinc-700 underline-offset-2" href="/copyright/">Copyright</a></span>
        </footer>
        {guide && <Guide />}
      </main>
      <Install />
      <WalletRecord />
    </div>
  );
}
