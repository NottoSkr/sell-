// GET /api/dump?mint=<coin>&day=YYYY-MM-DD[&hours=12-15][&with=<wallet>,...] — "who dumped this coin that day, and are they linked?"
// 1. Every successful transaction on the coin during that UTC day (paged, oldest first).
// 2. Per wallet that signed: tokens sold and SOL received (the wallet's own SOL change, fees included).
// 3. The 40 biggest sellers' money trails (up to 3 steps back), and whether each one shares a private money
//    source with the coin's launch group (from /api/bundle) or with the `with` wallets (a KOL's known wallets).
// Past days never change, so results are saved for good. Costs ~100 Helius credits per 1,000 transactions read
// (a busy dump day can be 10,000-30,000) plus ~300-700 for the trails.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { originChain, type Hop } from "./_lib/funders.js";
import { savedBundle, saveBundle } from "./_lib/db.js";

export const maxDuration = 300;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_PAGES = 40; // up to 40,000 transactions in one day

async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  for (let tryNo = 0; ; tryNo++) {
    const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(25000),
    });
    const j: any = r.status === 429 ? { error: { code: 429 } } : await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
    const busy = r.status === 429 || j.error?.code === 429 || j.error?.code === -32429;
    if (busy && tryNo < 4) { await new Promise((ok) => setTimeout(ok, 600 * 2 ** tryNo + Math.random() * 300)); continue; }
    if (j.error) throw new Error(j.error.message ?? "RPC error");
    return j.result;
  }
}
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");

function tokenDelta(tx: any, mint: string, owner: string): number {
  const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmountString ?? b?.uiTokenAmount?.uiAmount ?? 0) || 0;
  let pre = 0, post = 0;
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.mint === mint && b.owner === owner) pre += amt(b);
  for (const b of tx?.meta?.postTokenBalances ?? []) if (b.mint === mint && b.owner === owner) post += amt(b);
  return post - pre;
}
function solDelta(tx: any, owner: string): number {
  const keys = (tx?.transaction?.message?.accountKeys ?? []).map(keyOf);
  const i = keys.indexOf(owner);
  if (i < 0) return 0;
  return ((tx.meta?.postBalances?.[i] ?? 0) - (tx.meta?.preBalances?.[i] ?? 0)) / 1e9;
}

export async function dumpCheck(mint: string, day: string, extra: string[], h0: number, h1: number) {
  const dayStart = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
  const from = Math.round(dayStart + h0 * 3600), to = Math.round(dayStart + h1 * 3600) - 1;
  const supplyR = await rpc("getTokenSupply", [mint]).catch(() => null);
  const supply = Number(supplyR?.value?.uiAmount) || 1e9;
  const sellers = new Map<string, { sold: number; sol: number; txs: number; first: number; last: number; sig: string }>();
  let read = 0, pages = 0, token: string | null = null, complete = false;
  while (pages < MAX_PAGES) {
    const r: any = await rpc("getTransactionsForAddress", [mint, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1,
      sortOrder: "asc", limit: 1000, filters: { status: "succeeded", blockTime: { gte: from, lte: to } }, ...(token ? { paginationToken: token } : {}) }]);
    const list: any[] = Array.isArray(r) ? r : r?.data ?? [];
    pages++; read += list.length;
    for (const tx of list) {
      // every wallet that signed this transaction (a bot or relayer can pay the fee for the real seller)
      const signers: string[] = (tx?.transaction?.message?.accountKeys ?? []).filter((k: any) => typeof k === "object" && k?.signer).map(keyOf);
      for (const p of signers.length ? signers : [keyOf(tx?.transaction?.message?.accountKeys?.[0])]) {
      if (!p) continue;
      const d = tokenDelta(tx, mint, p);
      if (d >= 0) continue;
      const s = sellers.get(p) ?? { sold: 0, sol: 0, txs: 0, first: Infinity, last: 0, sig: "" };
      const t = (tx.blockTime ?? 0) * 1000;
      s.sold += -d; s.sol += solDelta(tx, p); s.txs++; if (t < s.first) { s.first = t; s.sig = tx?.transaction?.signatures?.[0] ?? ""; } s.last = Math.max(s.last, t);
      sellers.set(p, s);
      }
    }
    token = Array.isArray(r) ? null : r?.paginationToken ?? null;
    if (!token || list.length < 1000) { complete = true; break; }
  }
  const top = [...sellers.entries()].sort((a, b) => b[1].sold - a[1].sold).slice(0, 40);

  // the launch group's money sources, if a bundle check was already run on this coin
  const bundle: any = await savedBundle(`${mint}|`);
  const launchSources = new Set<string>((bundle?.groups ?? []).filter((g: any) => g.withDev).flatMap((g: any) => [...g.sources, ...g.wallets]));
  const wallets = [...new Set([...top.map(([w]) => w), ...extra])];
  const trails = new Map<string, Hop[]>();
  for (let i = 0; i < wallets.length; i += 4) {
    const part = wallets.slice(i, i + 4);
    const got = await Promise.all(part.map((w) => originChain(w).catch(() => [] as Hop[])));
    part.forEach((w, j) => trails.set(w, got[j]));
  }
  const linkable = (h: Hop) => !h.hub && !h.name;
  const extraTrail = new Set(extra.flatMap((w) => [w, ...(trails.get(w) ?? []).filter(linkable).map((h) => h.addr)]));
  const pct = (v: number) => (v / supply) * 100;
  const out = {
    v: 1, mint, day, hours: [h0, h1], at: Date.now(), txRead: read, complete, sellersCount: sellers.size,
    soldTotalPct: pct([...sellers.values()].reduce((s, x) => s + x.sold, 0)),
    launchChecked: !!bundle,
    sellers: top.map(([w, s]) => {
      const trail = trails.get(w) ?? [];
      const mine = [w, ...trail.filter(linkable).map((h) => h.addr)];
      return {
        w, soldPct: pct(s.sold), sol: s.sol, txs: s.txs, first: s.first, last: s.last, sig: s.sig, trail,
        launchLink: mine.find((a) => launchSources.has(a)) ?? null,
        withLink: mine.find((a) => extraTrail.has(a)) ?? null,
      };
    }),
    extra: extra.map((w) => ({ w, trail: trails.get(w) ?? [] })),
  };
  // how much of the supply the money-linked sellers dumped in this window
  return { ...out, linkedSoldPct: out.sellers.filter((x) => x.launchLink || x.withLink).reduce((t, x) => t + x.soldPct, 0) };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  const day = String(req.query.day ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Pass a coin address as ?mint=" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Date.parse(`${day}T00:00:00Z`) + 86400000 > Date.now()) return res.status(400).json({ error: "Pass a past day as ?day=YYYY-MM-DD (UTC)" });
  const extra = String(req.query.with ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 4);
  // optional hour window (UTC), e.g. &hours=12-15, for days too busy to read whole
  // hours as "18-22" or with minutes "18:00-18:20"
  const hm = /^(\d{1,2})(?::(\d{2}))?-(\d{1,2})(?::(\d{2}))?$/.exec(String(req.query.hours ?? "0-24"));
  const h0 = hm ? Math.min(23.99, +hm[1] + (+(hm[2] ?? 0)) / 60) : 0;
  const h1 = hm ? Math.max(h0 + 1 / 60, Math.min(24, +hm[3] + (+(hm[4] ?? 0)) / 60)) : 24;
  const key = `dump|${mint}|${day}|${h0}-${h1}|${[...extra].sort().join(",")}`;
  try {
    let out: any = await savedBundle(key);
    if (out?.v !== 1) out = null;
    if (!out) { out = await dumpCheck(mint, day, extra, h0, h1); if (out.complete) await saveBundle(key, out); }
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
