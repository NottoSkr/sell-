// GET /api/launch?mint=<coin>[&dev=<wallet>] — how a coin launched and what its creator has made before.
//  - launch: the coin's very first transactions (Helius getTransactionsForAddress, oldest first): who created it,
//    how much the creator bought in the creation transaction, and the buys that landed in the same block
//    (a common sign of a bundled launch: insiders buying in the same instant the coin went live).
//  - dev history: other coins the creator's wallet made (new token mints in its last 100 transactions), with
//    what each is worth now from CoinGecko.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(12000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}
const txs = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? []);
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");
const payer = (tx: any): string => keyOf(tx?.transaction?.message?.accountKeys?.[0]);
const when = (tx: any): number | null => (tx?.blockTime ? tx.blockTime * 1000 : null);

// how many tokens of `mint` each wallet gained in this transaction
function gains(tx: any, mint: string): Map<string, number> {
  const out = new Map<string, number>();
  const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmount ?? b?.uiTokenAmount?.uiAmountString ?? 0) || 0;
  const pre = new Map<number, number>();
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.mint === mint) pre.set(b.accountIndex, amt(b));
  for (const b of tx?.meta?.postTokenBalances ?? []) {
    if (b.mint !== mint || !b.owner) continue;
    const d = amt(b) - (pre.get(b.accountIndex) ?? 0);
    if (d > 0) out.set(b.owner, (out.get(b.owner) ?? 0) + d);
  }
  return out;
}

async function launch(mint: string) {
  const [first, supplyR] = await Promise.all([
    rpc("getTransactionsForAddress", [mint, { transactionDetails: "full", sortOrder: "asc", limit: 40, encoding: "jsonParsed",
      maxSupportedTransactionVersion: 0, filters: { status: "succeeded" } }]),
    rpc("getTokenSupply", [mint]).catch(() => null),
  ]);
  const list = txs(first);
  if (!list.length) return null;
  const supply = Number(supplyR?.value?.uiAmount) || null;
  const created = list[0];
  const slot = created.slot;
  const by = payer(created);
  const devGot = [...gains(created, mint).entries()].filter(([w]) => w === by).reduce((s, [, v]) => s + v, 0);
  // buys in the creation block, by anyone other than the creator (the creator's own extra buys count separately)
  const same = list.slice(1).filter((t) => t.slot === slot);
  const wallets = new Map<string, number>();
  let devExtra = 0;
  for (const t of same) for (const [w, v] of gains(t, mint)) { if (w === by) devExtra += v; else wallets.set(w, (wallets.get(w) ?? 0) + v); }
  const sameTotal = [...wallets.values()].reduce((s, v) => s + v, 0);
  const pct = (v: number) => (supply ? (v / supply) * 100 : null);
  return {
    at: when(created), slot, by,
    devBuyPct: pct(devGot + devExtra),
    sameBlock: {
      txs: same.length, wallets: wallets.size, pct: pct(sameTotal),
      top: [...wallets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, v]) => ({ w, pct: pct(v) })),
    },
  };
}

async function devCoins(dev: string, skip: string) {
  const r = await rpc("getTransactionsForAddress", [dev, { transactionDetails: "full", sortOrder: "desc", limit: 100, encoding: "jsonParsed",
    maxSupportedTransactionVersion: 0, filters: { status: "succeeded" } }]);
  const list = txs(r);
  const made = new Map<string, number | null>(); // mint -> created at
  for (const t of list) {
    if (payer(t) !== dev) continue;
    const ins = [...(t.transaction?.message?.instructions ?? []), ...(t.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions ?? [])];
    for (const i of ins) {
      const type = i?.parsed?.type;
      const m = i?.parsed?.info?.mint;
      if ((type === "initializeMint" || type === "initializeMint2") && typeof m === "string" && m !== skip && !made.has(m)) made.set(m, when(t));
    }
  }
  const mints = [...made.keys()].slice(0, 30);
  const meta = new Map<string, any>();
  if (mints.length) {
    const j: any = await cg(`/tokens/multi/${mints.join(",")}`).catch(() => null);
    for (const t of j?.data ?? []) meta.set(t.attributes?.address, t.attributes ?? {});
  }
  return {
    scanned: list.length,
    coins: mints.map((m) => {
      const a = meta.get(m);
      return { mint: m, at: made.get(m) ?? null, symbol: a?.symbol ?? null,
        image: a?.image_url && a.image_url !== "missing.png" ? a.image_url : null,
        mcap: a ? num(a.market_cap_usd) ?? num(a.fdv_usd) : null, listed: !!a };
    }),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });
  const errors: Record<string, string> = {};
  const l = await launch(mint).catch((e) => { errors.launch = (e as Error).message.slice(0, 160); return null; });
  const devQ = String(req.query.dev ?? "");
  const dev = l?.by ?? (B58.test(devQ) ? devQ : null);
  const d = dev ? await devCoins(dev, mint).catch((e) => { errors.dev = (e as Error).message.slice(0, 160); return null; }) : null;
  res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=3600");
  return res.status(200).json({ launch: l, dev, devCoins: d, errors: Object.keys(errors).length ? errors : undefined });
}
