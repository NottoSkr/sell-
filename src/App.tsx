import { useEffect, useState } from "react";
import Flow from "./Flow";

type Bag = {
  mint: string; name: string; symbol: string; image: string | null;
  amount: number; price: number | null; value: number | null;
  liquidityUsd: number | null; volume24h: number | null;
  topPool: { address: string; name: string | null; reserveUsd: number } | null;
  exit: { maxAt5pct: number; impactFullBag: number | null };
};
type Check = {
  gtScore: number | null; holders: number | null; top10Pct: number | null; devPct: number | null;
  liquidity7d: { supported: boolean; added?: number; removed?: number; net?: number };
  flags: { level: "bad" | "warn" | "ok"; text: string }[];
};

const usd = (n: number | null | undefined) =>
  n == null ? "—" : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(n < 1 ? 4 : 2)}`;

function verdict(b: Bag) {
  const i = b.exit.impactFullBag;
  if (!b.topPool || !b.topPool.reserveUsd) return { label: "No exit", tone: "bg-red-500/15 text-red-300 border-red-500/40" };
  if (i == null) return { label: "Unknown", tone: "bg-zinc-500/15 text-zinc-300 border-zinc-500/40" };
  if (i < 0.02) return { label: "Easy exit", tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" };
  if (i < 0.1) return { label: "Sell in pieces", tone: "bg-amber-500/15 text-amber-300 border-amber-500/40" };
  return { label: "Exit trap", tone: "bg-red-500/15 text-red-300 border-red-500/40" };
}

const store = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

function BagCard({ b }: { b: Bag }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [err, setErr] = useState("");
  const [flow, setFlow] = useState(false);
  const v = verdict(b);

  async function toggle() {
    setOpen(!open);
    if (check || open) return;
    try {
      const r = await fetch(`/api/check?mint=${b.mint}&pool=${b.topPool?.address ?? ""}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setCheck(j);
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <button onClick={toggle} className="flex w-full items-center gap-3 text-left">
        {b.image ? <img src={b.image} alt="" className="h-10 w-10 rounded-full" /> : <div className="h-10 w-10 rounded-full bg-zinc-800" />}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{b.symbol}</div>
          <div className="text-sm text-zinc-400">{usd(b.value)} bag</div>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${v.tone}`}>{v.label}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <Stat k="Sell whole bag" v={b.exit.impactFullBag == null ? "—" : `~${(b.exit.impactFullBag * 100).toFixed(1)}% price hit`} />
            <Stat k="Max at 5% hit" v={usd(b.exit.maxAt5pct)} />
            <Stat k="Main pool depth" v={usd(b.topPool?.reserveUsd)} />
            <Stat k="24h volume" v={usd(b.volume24h)} />
          </div>
          {err && <p className="text-red-300">{err}</p>}
          {!check && !err && <p className="text-zinc-500">Checking risk flags…</p>}
          {check && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Stat k="GT score" v={check.gtScore == null ? "—" : check.gtScore.toFixed(0)} />
                <Stat k="Holders" v={check.holders?.toLocaleString() ?? "—"} />
                <Stat k="Top 10 hold" v={check.top10Pct == null ? "—" : `${check.top10Pct.toFixed(0)}%`} />
              </div>
              {check.liquidity7d.supported && (
                <Stat k="Pool liquidity, 7 days" v={`+${usd(check.liquidity7d.added)} / −${usd(check.liquidity7d.removed)}`} />
              )}
              <ul className="space-y-1">
                {check.flags.map((f, i) => (
                  <li key={i} className={f.level === "bad" ? "text-red-300" : f.level === "warn" ? "text-amber-300" : "text-emerald-300"}>
                    {f.level === "ok" ? "✓" : "⚠"} {f.text}
                  </li>
                ))}
                {check.flags.length === 0 && <li className="text-zinc-400">No red flags found.</li>}
              </ul>
            </>
          )}
          <button onClick={() => setFlow(!flow)} className="w-full rounded-xl border border-sky-500/40 bg-sky-500/10 py-2 font-semibold text-sky-200">
            {flow ? "Hide money flow" : "📈 Who's buying and selling? (live)"}
          </button>
          {flow && <Flow mint={b.mint} pool={b.topPool?.address} />}
          <p className="text-xs text-zinc-500">Exit numbers are estimates from pool depth, not a quote. Not financial advice.</p>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl bg-zinc-800/60 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{k}</div>
      <div className="font-semibold">{v}</div>
    </div>
  );
}

export default function App() {
  const [wallet, setWallet] = useState(() => store.get("wallet"));
  const [bags, setBags] = useState<Bag[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [token, setToken] = useState(() => new URLSearchParams(location.search).get("token") ?? "");
  const [watch, setWatch] = useState(token);

  async function run(w = wallet) {
    const addr = w.trim();
    if (!addr) return;
    setLoading(true); setErr(""); setBags(null);
    try {
      const r = await fetch(`/api/bags?wallet=${addr}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      store.set("wallet", addr);
      setBags(j.bags);
    } catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  }

  useEffect(() => {
    const w = new URLSearchParams(location.search).get("wallet");
    if (w) { setWallet(w); run(w); }
  }, []);

  const total = bags?.reduce((s, b) => s + (b.value ?? 0), 0) ?? 0;
  const trapped = bags?.filter((b) => verdict(b).label === "Exit trap" || verdict(b).label === "No exit").reduce((s, b) => s + (b.value ?? 0), 0) ?? 0;

  return (
    <main className="mx-auto max-w-xl px-4 pb-16 pt-10">
      <h1 className="text-5xl font-black tracking-tight">Sell<span className="text-emerald-400">?</span></h1>
      <p className="mt-2 text-zinc-400">Your bags say one number. The pool says another. See what you can actually get out.</p>

      <form onSubmit={(e) => { e.preventDefault(); run(); }} className="mt-6 flex gap-2">
        <input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="Paste a Solana wallet address"
          className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 outline-none focus:border-emerald-500" />
        <button disabled={loading} className="rounded-xl bg-emerald-500 px-5 font-bold text-black disabled:opacity-50">
          {loading ? "…" : "Check"}
        </button>
      </form>

      {err && <p className="mt-4 text-red-300">{err}</p>}

      <form onSubmit={(e) => { e.preventDefault(); const t = token.trim(); setWatch(t); history.replaceState(null, "", t ? `?token=${t}` : location.pathname); }} className="mt-3 flex gap-2">
        <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Or watch any token live (paste its address)"
          className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 outline-none focus:border-sky-500" />
        <button className="rounded-xl bg-sky-500 px-5 font-bold text-black">Watch</button>
      </form>
      {watch && <div className="mt-4"><Flow mint={watch} onClose={() => { setWatch(""); setToken(""); history.replaceState(null, "", location.pathname); }} /></div>}

      {bags && (
        <section className="mt-6 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Stat k="On paper" v={usd(total)} />
            <Stat k="Stuck in thin pools" v={usd(trapped)} />
          </div>
          {bags.length === 0 && <p className="text-zinc-400">No priced tokens in this wallet.</p>}
          {bags.map((b) => <BagCard key={b.mint} b={b} />)}
        </section>
      )}

      <footer className="mt-12 text-center text-xs text-zinc-500">
        Data provided by <a className="underline" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a>
      </footer>
    </main>
  );
}
