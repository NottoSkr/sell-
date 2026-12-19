// GET /api/investigate?mint=<coin>&kol=<wallet>[,<wallet>] — the Full Investigation case file (v1, chain side).
// Puts everything coinfyi can prove about a coin and a person's wallets on one timeline, each line with a receipt:
//  1. The launch: creator, launch-block buyers, and whether they're one money group (bundle check)
//  2. Supply the creator handed out for free, who got it, and what they did with it
//  3. The crash: found automatically from the price history (the biggest drop), then who sold in those minutes
//  4. The person's own wallets: how much of the coin they sold, for how much SOL, and when
// Every item is labeled "proven" (read from the chain here). Saved for good once complete.
// v1 is admin-only: on the live site it answers 403 until INVESTIGATE_OPEN is set; preview deployments
// (behind Vercel sign-in) can run it for testing.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg } from "./_lib/cg.js";
import { bundleCheck, salesOf } from "./bundle.js";
import { dumpCheck } from "./dump.js";
import { savedBundle, saveBundle } from "./_lib/db.js";
import { namesFor } from "./_lib/names.js";

export const maxDuration = 300;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Candle = [number, number, number, number, number, number]; // time(s), open, high, low, close, volume

// CoinGecko's paid API (live site); falls back to GeckoTerminal's free public API (same paths) when there's no key
async function gecko(path: string): Promise<any> {
  const j = await cg(path).catch(() => null);
  if (j) return j;
  const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  return r?.ok ? r.json() : null;
}
async function mainPool(mint: string): Promise<string | null> {
  const j: any = await gecko(`/tokens/${mint}?include=top_pools`);
  const id: string | undefined = j?.data?.relationships?.top_pools?.data?.[0]?.id;
  return id ? id.replace(/^solana_/, "") : null;
}
async function candles(pool: string, mint: string, tf: "hour" | "minute", pages: number, before?: number): Promise<Candle[]> {
  const out: Candle[] = [];
  let b = before;
  for (let i = 0; i < pages; i++) {
    const j: any = await gecko(`/pools/${pool}/ohlcv/${tf}?aggregate=1&limit=1000&currency=usd&token=${mint}${b ? `&before_timestamp=${b}` : ""}`).catch(() => null);
    const list: Candle[] = j?.data?.attributes?.ohlcv_list ?? [];
    if (!list.length) break;
    out.push(...list);
    b = Math.min(...list.map((c) => c[0]));
    if (list.length < 1000) break;
  }
  return out.sort((a, c) => a[0] - c[0]);
}
// the crash: the hour with the biggest open→low drop, then the minute inside it where the drop started
async function findCrash(mint: string) {
  const pool = await mainPool(mint);
  if (!pool) return null;
  const hours = await candles(pool, mint, "hour", 4);
  if (!hours.length) return null;
  const drop = (c: Candle) => (c[1] > 0 ? (c[1] - c[3]) / c[1] : 0);
  const worst = hours.reduce((a, c) => (drop(c) > drop(a) ? c : a));
  const mins = (await candles(pool, mint, "minute", 1, worst[0] + 3600)).filter((c) => c[0] >= worst[0] && c[0] < worst[0] + 3600);
  const m = mins.length ? mins.reduce((a, c) => (drop(c) > drop(a) ? c : a)) : null;
  const start = (m ? m[0] : worst[0]) - 120, end = (m ? m[0] : worst[0]) + (m ? 6 * 60 : 3600);
  return { pool, at: (m ?? worst)[0] * 1000, dropPct: drop(worst) * 100, from: start * 1000, to: end * 1000 };
}

type Event = { at: number; kind: string; text: string; level: "proven"; wallet?: string; tx?: string };

async function build(mint: string, kols: string[]) {
  const crash = await findCrash(mint).catch(() => null);
  const day = crash ? new Date(crash.from).toISOString().slice(0, 10) : null;
  const hrs = (t: number) => { const d = new Date(t); return d.getUTCHours() + d.getUTCMinutes() / 60; };
  const sameDay = crash && new Date(crash.to).toISOString().slice(0, 10) === day;
  const [bundle, dump, sales, labels] = await Promise.all([
    bundleCheck(mint, kols).catch(() => null),
    crash && day && sameDay && crash.to < Date.now() ? dumpCheck(mint, day, kols, hrs(crash.from), hrs(crash.to)).catch(() => null) : Promise.resolve(null),
    Promise.all(kols.map((w) => salesOf(w, mint).then((s) => ({ w, ...s })).catch(() => null))),
    namesFor(kols).catch(() => ({ names: {} as Record<string, string> })),
  ]);
  const name = (w: string) => labels.names[w] ?? `${w.slice(0, 4)}…${w.slice(-4)}`;
  const p = (n: number) => (n < 0.1 ? "<0.1%" : `${n.toFixed(n < 10 ? 1 : 0)}%`);
  const events: Event[] = [];
  const b: any = bundle;
  if (b) {
    events.push({ at: b.createdAt, kind: "launch", level: "proven", wallet: b.dev, text: `Coin created. ${b.buyersAtLaunch} wallets bought in the first ${b.window + 1} blocks, ${p(b.launchPct)} of supply.` });
    const g = (b.groups ?? []).find((x: any) => x.withDev);
    if (g) events.push({ at: b.createdAt, kind: "bundle", level: "proven", wallet: b.dev,
      text: `The creator and ${g.wallets.length - 1} launch wallets are one money group (${g.direct ? "they sent SOL to each other" : g.cashOut?.length ? "they cash out to the same deposit address" : "funded by the same private wallet"}), holding ${p(g.pct)} at launch.` });
    for (const h of b.handedOut ?? []) {
      const who = kols.includes(h.to) ? name(h.to) : h.name ?? `${h.to.slice(0, 4)}…${h.to.slice(-4)}`;
      events.push({ at: h.at, kind: "handout", level: "proven", wallet: h.to, tx: h.sig,
        text: `The creator handed ${who} ${p(h.pct)} of the supply for free, ${h.afterLaunchSec < 3600 ? `${h.afterLaunchSec} seconds` : `${Math.round(h.afterLaunchSec / 3600)} hours`} after launch.` });
    }
  }
  const d: any = dump;
  if (crash) events.push({ at: crash.at, kind: "crash", level: "proven", text: `The price fell ${Math.round(crash.dropPct)}% within an hour.` });
  if (d) for (const s of (d.sellers ?? []).filter((x: any) => x.soldPct >= 1 || kols.includes(x.w)).slice(0, 5)) {
    events.push({ at: s.first, kind: "dump", level: "proven", wallet: s.w, tx: s.sig,
      text: `${kols.includes(s.w) ? name(s.w) : `${s.w.slice(0, 4)}…${s.w.slice(-4)}`} sold ${p(s.soldPct)} of the supply for about ${Math.round(s.sol).toLocaleString()} SOL${s.last - s.first < 120000 ? `, in ${Math.max(1, Math.round((s.last - s.first) / 1000))} seconds` : ""}.${s.launchLink ? " Linked to the launch money." : ""}` });
  }
  for (const s of sales) if (s && s.sold > 0 && s.first) {
    events.push({ at: s.first, kind: "sold", level: "proven", wallet: s.w, tx: s.firstSig ?? undefined,
      text: `${name(s.w)}'s first sale of this coin. In total it sold ${p((s.sold / (b?.supply || 1e9)) * 100)} of the supply for about ${Math.round(s.sol).toLocaleString()} SOL.` });
  }
  events.sort((a, c) => a.at - c.at);
  // the headline: the strongest proven facts, in plain words, no labels like "scam" or "rug"
  const handKol = (b?.handedOut ?? []).find((h: any) => kols.includes(h.to));
  const dumpKol = (d?.sellers ?? []).find((s: any) => kols.includes(s.w));
  const headline = [
    handKol && `The creator gave ${name(handKol.to)} ${p(handKol.pct)} free at launch.`,
    dumpKol && `${name(dumpKol.w)} sold ${p(dumpKol.soldPct)} of the supply in the crash.`,
    !handKol && !dumpKol && b?.groups?.some((g: any) => g.withDev) && "The launch was bundled by one money group.",
  ].filter(Boolean).join(" ") || "No proven insider moves found for these wallets.";
  return {
    v: 1, mint, kols, at: Date.now(), headline, events, crash,
    complete: !!b && !!crash && !!d, // a missing crash (price data unavailable) gets redone next time
    teaser: events.filter((e) => e.kind === "handout" || e.kind === "bundle" || e.kind === "dump").slice(0, 3),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (process.env.VERCEL_ENV === "production" && !process.env.INVESTIGATE_OPEN) return res.status(403).json({ error: "Full Investigation is coming soon." });
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Pass a coin address as ?mint=" });
  const kols = String(req.query.kol ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 4);
  const key = `case|${mint}|${[...kols].sort().join(",")}`;
  try {
    let out: any = await savedBundle(key);
    if (out?.v !== 1 || !out.crash) out = null;
    if (!out) { out = await build(mint, kols); if (out.complete) await saveBundle(key, out); }
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
