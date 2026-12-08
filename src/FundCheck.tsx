// "Are these wallets really linked?" — looks up who sent each wallet its first SOL. Wallets funded by the
// same (non-exchange) wallet are almost certainly one person or one bot group.
import { useState } from "react";
import { openWallet } from "./WalletRecord";
import WName from "./WName";

export type Funder = { funder: string | null; name: string | null; kind: string | null; at: number | null };
const COLORS = ["ring-amber-300/70 bg-amber-300/10", "ring-sky-300/70 bg-sky-300/10", "ring-fuchsia-300/70 bg-fuchsia-300/10", "ring-lime-300/70 bg-lime-300/10", "ring-orange-300/70 bg-orange-300/10"];
export const isExchange = (f: Funder) => /exchange|cex/i.test(f.kind ?? "") || /binance|coinbase|okx|bybit|kraken|kucoin|gate|mexc|bitget|htx|crypto\.com/i.test(f.name ?? "");

export default function FundCheck({ wallets }: { wallets: string[] }) {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [data, setData] = useState<Record<string, Funder>>({});

  const run = () => {
    setState("loading");
    fetch(`/api/funders?w=${wallets.slice(0, 40).join(",")}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { setData(j.funders ?? {}); setState("done"); })
      .catch(() => setState("error"));
  };

  // group wallets by funder
  const groups = new Map<string, string[]>();
  for (const w of wallets) { const f = data[w]?.funder; if (f && f !== w) groups.set(f, [...(groups.get(f) ?? []), w]); }
  // a funder that is itself one of the group counts too (one wallet funded the others)
  const shared = [...groups.entries()].filter(([f, ws]) => ws.length >= 2 || (ws.length >= 1 && wallets.includes(f))).sort((a, b) => b[1].length - a[1].length);
  const real = shared.filter(([f]) => !isExchange(data[groups.get(f)![0]]!));
  const color = new Map<string, string>();
  real.forEach(([, ws], i) => ws.forEach((w) => color.set(w, COLORS[i % COLORS.length])));
  const checked = Object.keys(data).length;

  if (state === "idle") return (
    <button onClick={run} className="mt-2 w-full rounded-xl bg-amber-300 py-2.5 text-sm font-bold text-zinc-950 active:bg-amber-200">
      🔍 Check if they’re really linked
    </button>
  );
  if (state === "loading") return <div className="mt-2 rounded-xl bg-white/[0.04] p-3 text-center text-sm text-zinc-400">Tracing who funded each wallet… (up to ~20s)</div>;
  if (state === "error") return <button onClick={run} className="mt-2 w-full rounded-xl bg-white/[0.06] py-2.5 text-sm font-semibold text-zinc-200 ring-1 ring-inset ring-white/10">Couldn’t check right now. Try again ›</button>;

  return (
    <div className="mt-3 space-y-2">
      {real.length > 0 ? real.map(([f, ws], i) => {
        const fd = data[ws[0]]!;
        return (
          <div key={f} className={`rounded-xl p-3 ring-1 ring-inset ${COLORS[i % COLORS.length]}`}>
            <p className="text-sm font-semibold text-zinc-100">✅ {wallets.includes(f)
              ? `${ws.length + 1} of these wallets are connected: one sent the first SOL to ${ws.length === 1 ? "another" : `${ws.length} others`}`
              : `${ws.length} of these wallets got their first SOL from the same wallet`}</p>
            <button onClick={() => openWallet(f)} className="mt-1 inline-flex items-center gap-1 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[13px] text-zinc-100 ring-1 ring-inset ring-white/15">
              funder: <WName w={f} label={fd.name} /><span className="text-zinc-400">›</span>
            </button>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ws.map((w) => (
                <button key={w} onClick={() => openWallet(w)} className="inline-flex items-center gap-1 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[13px] text-zinc-100 ring-1 ring-inset ring-white/15">
                  <WName w={w} /><span className="text-zinc-400">›</span>
                </button>
              ))}
            </div>
          </div>
        );
      }) : (
        <p className="rounded-xl bg-white/[0.04] p-3 text-sm text-zinc-300">No shared funder found among {checked} wallets checked. They could still be one person (funded through exchanges or mixers), but there’s no direct link.</p>
      )}
      {shared.length > real.length && <p className="text-[11px] text-zinc-500">Some wallets were funded from the same exchange — that’s common and doesn’t prove anything.</p>}
      <p className="text-[10px] text-zinc-500">Funder = whoever sent the wallet its first SOL (via Helius). Same funder is strong evidence, not proof.</p>
    </div>
  );
}
