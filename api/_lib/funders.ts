// Who funded a wallet: the sender of its first incoming SOL. Wallets that share a funder (that isn't an
// exchange) are very likely run by the same person. Uses Helius' funded-by endpoint (paid plans), and
// falls back to reading the wallet's first transaction from the chain. Results are saved for good.
import { fundersOf, saveFunders, type Funder } from "./db.js";

const key = () => process.env.HELIUS_API_KEY ?? "";

// retries when Helius says "too many requests" (deep scans make many calls), waiting a bit longer each time
async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  for (let tryNo = 0; ; tryNo++) {
    const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(12000),
    });
    const j: any = r.status === 429 ? { error: { code: 429 } } : await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
    const busy = r.status === 429 || j.error?.code === 429 || j.error?.code === -32429;
    if (busy && tryNo < 4) { await new Promise((ok) => setTimeout(ok, 600 * 2 ** tryNo + Math.random() * 300)); continue; }
    if (j.error) throw new Error(j.error.message ?? "RPC error");
    return j.result;
  }
}

let fundedByWorks = true; // flips off for this instance if our plan can't use it

async function viaHelius(w: string): Promise<Funder | null | undefined> {
  if (!fundedByWorks) return undefined;
  const r = await fetch(`https://api.helius.xyz/v1/wallet/${w}/funded-by?api-key=${key()}`, { signal: AbortSignal.timeout(6000) });
  if (r.status === 403 || r.status === 401) { fundedByWorks = false; return undefined; }
  if (r.status === 404) return { funder: null, name: null, kind: null, at: null };
  if (!r.ok) return undefined;
  const j: any = await r.json();
  const ts = Number(j.timestamp ?? j.blockTime);
  return { funder: j.funder ?? null, name: j.funderName ?? j.name ?? null, kind: j.funderType ?? j.type ?? null, at: Number.isFinite(ts) ? (ts < 1e12 ? ts * 1000 : ts) : null };
}

// fallback: the wallet's very first transaction (oldest-first, so busy wallets with spam no longer block it);
// who sent it SOL there, or created the account for it
async function viaChain(w: string): Promise<Funder | null | undefined> {
  const r: any = await rpc("getTransactionsForAddress", [w, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder: "asc", limit: 1 }]);
  const tx: any = (Array.isArray(r) ? r : r?.data ?? [])[0];
  if (!tx) return { funder: null, name: null, kind: null, at: null };
  const at = (tx.blockTime ?? 0) * 1000 || null;
  const ixs = [...(tx?.transaction?.message?.instructions ?? []), ...(tx?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)];
  for (const ix of ixs) {
    const p = ix?.parsed;
    if (ix?.program !== "system" || !p) continue;
    if ((p.type === "transfer" || p.type === "transferWithSeed") && p.info?.destination === w) return { funder: p.info.source, name: null, kind: null, at };
    if ((p.type === "createAccount" || p.type === "createAccountWithSeed") && p.info?.newAccount === w) return { funder: p.info.source, name: null, kind: null, at };
  }
  // no SOL transfer to it: whoever paid for its first transaction set it up
  const k = tx?.transaction?.message?.accountKeys?.[0];
  const payer = typeof k === "string" ? k : k?.pubkey;
  return { funder: payer && payer !== w ? payer : null, name: null, kind: payer && payer !== w ? "payer" : null, at };
}

async function lookUp(w: string): Promise<Funder | undefined> {
  let f: Funder | undefined;
  try { const h = await viaHelius(w); if (h !== undefined) f = h ?? undefined; } catch { /* try the chain */ }
  if (f === undefined) { try { f = (await viaChain(w)) ?? undefined; } catch { f = undefined; } }
  // a wallet can't fund itself (seed-account creation can look like it); treat as unknown
  if (f && f.funder === w) f = { ...f, funder: null };
  return f;
}

export async function fundersFor(wallets: string[]): Promise<Record<string, Funder>> {
  const uniq = [...new Set(wallets)];
  const saved = await fundersOf(uniq).catch(() => new Map<string, Funder>());
  const out: Record<string, Funder> = {};
  // "busy" = the old lookup gave up on wallets with 1000+ transactions; look those up again
  const todo = uniq.filter((w) => { const f = saved.get(w); if (f && f.kind !== "busy") { out[w] = f; return false; } return true; });
  const fresh: { wallet: string; f: Funder }[] = [];
  for (let i = 0; i < todo.length; i += 4) {
    const part = todo.slice(i, i + 4);
    const got = await Promise.all(part.map(lookUp));
    part.forEach((w, j) => { const f = got[j]; if (f) { out[w] = f; fresh.push({ wallet: w, f }); } });
  }
  await saveFunders(fresh).catch(() => {});
  return out;
}

// A "hub" is a wallet doing 1000+ transactions in under 3 days: exchange hot wallets, bots, routers.
// Two wallets both funded by a hub prove nothing (thousands of people withdraw from Binance), so hubs are
// shown but never count as a link. One signatures-only call (flat 10 Helius credits).
// Exchange wallets we know by address. They fund huge numbers of unrelated people, so they never count as a link.
export const EXCHANGES: Record<string, string> = {
  "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9": "Binance 2",
  "2ojv9BAiHUrvsm9gxDe7fJSzbNZSJcxZvf8dqmWGHG8S": "Binance 1",
  "H8BgJgae6qhMtf7BM2JtddywSQt11WdxHHxkGLNX5hss": "Binance Cold Wallet",
};
const hubs = new Map<string, boolean>();
export async function isHub(addr: string): Promise<boolean> {
  if (EXCHANGES[addr]) return true;
  if (hubs.has(addr)) return hubs.get(addr)!;
  let hub = false;
  try {
    const r: any = await rpc("getTransactionsForAddress", [addr, { transactionDetails: "signatures", sortOrder: "desc", limit: 1000 }]);
    const sigs: any[] = Array.isArray(r) ? r : r?.data ?? [];
    if (sigs.length >= 1000) {
      const t0 = Number(sigs[0]?.blockTime), t1 = Number(sigs[sigs.length - 1]?.blockTime);
      // no usable times: 1000+ recent transactions is busy enough to treat as a hub
      hub = !Number.isFinite(t0) || !Number.isFinite(t1) || !t0 || !t1 || t0 - t1 < 3 * 86400;
    } else if (!Array.isArray(r) && !Array.isArray(r?.data)) hub = true; // unexpected answer: don't risk a false link
  } catch { hubs.delete(addr); return true; } // couldn't check: treat as a hub so it never counts as a link
  hubs.set(addr, hub);
  return hub;
}

export type Hop = { addr: string; at: number | null; name: string | null; hub: boolean };
// Where a wallet's money came from: its funder, that funder's funder, and so on (up to `hops` steps).
// Stops at a named exchange or a hub, since past that point the trail belongs to everyone.
export async function originChain(w: string, hops = 3): Promise<Hop[]> {
  const out: Hop[] = [];
  const seen = new Set([w]);
  let cur = w;
  for (let i = 0; i < hops; i++) {
    const f = (await fundersFor([cur]))[cur];
    if (!f?.funder || seen.has(f.funder)) break;
    const name = f.name ?? EXCHANGES[f.funder] ?? null;
    const hub = name ? true : await isHub(f.funder);
    out.push({ addr: f.funder, at: f.at, name, hub });
    if (hub) break;
    seen.add(f.funder);
    cur = f.funder;
  }
  return out;
}
