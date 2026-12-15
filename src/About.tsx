// About tab: what the coin says about itself (CoinGecko token info) plus the safety basics, in plain words.
import { useEffect, useState } from "react";

type AboutData = {
  description: string | null; websites: string[]; twitter: string | null; telegram: string | null; discord: string | null;
  categories: string[]; holders: number | null; top10: number | null; devPct: number | null; dev: string | null;
  mintAuthority: string | null; freezeAuthority: string | null; honeypot: string | null;
  score: number | null; verified: boolean; launchpad: { pct: number | null; done: boolean } | null;
  pump?: { holderRewards: boolean; cashback: boolean; mayhem: boolean } | null;
  pairedWith?: { mint: string; symbol: string } | null;
  taxPct?: number | null; transferHook?: string | null; rewardsClaim?: string | null;
  permanentDelegate?: string | null; startsFrozen?: boolean; nonTransferable?: boolean; confidential?: boolean; token2022?: boolean;
};

const cache = new Map<string, AboutData>();
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

function Fact({ k, v, tone }: { k: string; v: string; tone?: "good" | "bad" | "warn" }) {
  const c = tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-red-300" : tone === "warn" ? "text-amber-200" : "text-zinc-100";
  return (
    <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
      <div className="text-[11px] text-zinc-500">{k}</div>
      <div className={`num mt-0.5 font-semibold ${c}`}>{v}</div>
    </div>
  );
}

const authority = (v: string | null) =>
  v === "no" ? { v: "Off ✓", tone: "good" as const } : v === "yes" ? { v: "On ⚠", tone: "bad" as const } : { v: "Unknown", tone: undefined };

// one request per coin, shared by the header line and the About tab
const pending = new Map<string, Promise<AboutData>>();
export function useAbout(mint: string) {
  const [d, setD] = useState<AboutData | null>(cache.get(mint) ?? null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (cache.has(mint)) return setD(cache.get(mint)!);
    setD(null); setErr(false);
    let p = pending.get(mint);
    if (!p) {
      p = fetch(`/api/about?mint=${mint}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j: AboutData) => { cache.set(mint, j); return j; });
      p.catch(() => pending.delete(mint));
      pending.set(mint, p);
    }
    let live = true;
    p.then((j) => live && setD(j)).catch(() => live && setErr(true));
    return () => { live = false; };
  }, [mint]);
  return { d, err };
}

export default function About({ mint, mcap, launched }: { mint: string; mcap: number | null; launched: number | null }) {
  const { d, err } = useAbout(mint);
  const [more, setMore] = useState(false);
  const [copied, setCopied] = useState(false);

  if (err) return <p className="py-4 text-center text-zinc-500">Couldn’t load this coin’s info right now.</p>;
  if (!d) return <div className="space-y-2 py-2">{[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.03]" />)}</div>;

  const links = [
    ...d.websites.map((u) => ({ label: `🌐 ${host(u)}`, href: u })),
    ...(d.twitter ? [{ label: "𝕏 Twitter", href: `https://x.com/${d.twitter}` }] : []),
    ...(d.telegram ? [{ label: "✈️ Telegram", href: `https://t.me/${d.telegram}` }] : []),
    ...(d.discord ? [{ label: "💬 Discord", href: d.discord }] : []),
  ];
  const mintA = authority(d.mintAuthority), freezeA = authority(d.freezeAuthority);
  const long = (d.description?.length ?? 0) > 220;

  return (
    <div className="space-y-4 pt-1">
      <div>
        {d.description
          ? <p className={`whitespace-pre-line text-[15px] leading-relaxed text-zinc-200 ${!more && long ? "line-clamp-4" : ""}`}>{d.description}</p>
          : <p className="text-zinc-500">This coin hasn’t added a description.</p>}
        {long && (
          <button onClick={() => setMore(!more)} className="mt-1 text-sm font-semibold text-emerald-300 underline underline-offset-2">{more ? "Show less" : "Read more"}</button>
        )}
      </div>

      {links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer noopener"
              className="rounded-full bg-white/[0.05] px-3 py-1.5 text-sm font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">{l.label}</a>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {mcap != null && <Fact k="Market cap" v={mcap >= 1e6 ? `$${(mcap / 1e6).toFixed(2)}M` : `$${(mcap / 1e3).toFixed(1)}K`} />}
        {d.holders != null && <Fact k="Holders" v={d.holders.toLocaleString()} />}
        {d.devPct != null && <Fact k="Creator holds" v={`${d.devPct.toFixed(1)}%`} tone={d.devPct >= 10 ? "bad" : d.devPct >= 5 ? "warn" : undefined} />}
        <Fact k="Can mint more" v={mintA.v} tone={mintA.tone} />
        <Fact k="Can freeze wallets" v={freezeA.v} tone={freezeA.tone} />
        {d.pairedWith && <Fact k="Paired with" v={d.pairedWith.symbol === "SOL" || d.pairedWith.symbol === "USDC" ? d.pairedWith.symbol : `$${d.pairedWith.symbol}`} />}
        {d.pump && <Fact k="Holder rewards" v={d.pump.holderRewards ? `On · paid in ${d.pairedWith?.symbol ?? "SOL"}` : "Off"} tone={d.pump.holderRewards ? "good" : undefined} />}
        {d.pump?.cashback && <Fact k="Cashback coin" v="Yes · traders earn back fees" />}
        {d.taxPct != null && <Fact k="Tax on every transfer" v={`${d.taxPct % 1 ? d.taxPct.toFixed(2) : d.taxPct}% · built into the token`} tone={d.taxPct >= 5 ? "bad" : "warn"} />}
        {d.token2022 && <Fact k="Token program" v="Token-2022 (has extra settings)" />}
        {d.permanentDelegate && <Fact k="Permanent delegate" v={`${short(d.permanentDelegate)} can move or burn tokens from any wallet`} tone="bad" />}
        {d.startsFrozen && <Fact k="New wallets" v="Start frozen until unfrozen" tone="bad" />}
        {d.nonTransferable && <Fact k="Transfers" v="Can't be sent or sold" tone="bad" />}
        {d.confidential && <Fact k="Confidential transfers" v="On · some amounts can be hidden" tone="warn" />}
        {d.transferHook && <Fact k="Transfer hook" v={`Runs ${short(d.transferHook)} on every transfer`} tone="warn" />}
        {d.launchpad && <Fact k="Bonding curve" v={d.launchpad.done ? "Graduated ✓" : `${(d.launchpad.pct ?? 0).toFixed(0)}% filled`} tone={d.launchpad.done ? "good" : "warn"} />}
        {d.rewardsClaim && <div className="col-span-2 rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
          <div className="text-[11px] text-zinc-500">Says it pays holders (its own words, not checked)</div>
          <div className="mt-0.5 text-sm text-zinc-100">“{d.rewardsClaim}”</div>
        </div>}
        {d.score != null && <Fact k="GeckoTerminal score" v={`${d.score.toFixed(0)} / 100`} />}
        {launched != null && <Fact k="Oldest pool" v={new Date(launched).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} />}
      </div>

      {d.categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {d.categories.map((c) => <span key={c} className="rounded-full bg-white/[0.03] px-2.5 py-1 text-xs text-zinc-400 ring-1 ring-inset ring-white/[0.06]">{c}</span>)}
        </div>
      )}

      <div className="space-y-2">
        <button onClick={() => { navigator.clipboard?.writeText(mint).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); }}
          className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-4 py-3 text-left ring-1 ring-inset ring-white/[0.08] active:bg-white/10">
          <span><span className="block text-[11px] text-zinc-500">Coin address</span><span className="font-mono text-sm text-zinc-200">{short(mint)}</span></span>
          <span className="text-sm font-semibold text-emerald-300">{copied ? "Copied ✓" : "Copy"}</span>
        </button>
        {d.dev && (
          <a href={`https://solscan.io/account/${d.dev}`} target="_blank" rel="noreferrer"
            className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-4 py-3 ring-1 ring-inset ring-white/[0.08] active:bg-white/10">
            <span><span className="block text-[11px] text-zinc-500">Creator wallet</span><span className="font-mono text-sm text-zinc-200">{short(d.dev)}</span></span>
            <span className="text-zinc-400">›</span>
          </a>
        )}
      </div>
      <p className="text-[10px] text-zinc-500">Info as listed on GeckoTerminal. Links come from the coin’s team — check them before you trust them.</p>
    </div>
  );
}
