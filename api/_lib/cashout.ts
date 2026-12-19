// "Where does this wallet cash out?" — the link that survives exchanges.
// Withdrawing from the same exchange proves nothing (millions of people do). But every exchange user gets their
// OWN deposit address, and only that user's wallets send money into it. So if two wallets both send SOL to the
// same low-traffic address, they're very likely the same owner.
//
// For each wallet: its plain SOL sends (transactions where it sent SOL and no token balance of its changed, so
// swaps, bonding curves and tips are left out), read from its newest and its oldest transactions.
// For each place it sent SOL: how many different wallets send to that address. Exchange hot wallets and busy
// hubs get money from thousands; a personal deposit address or a personal wallet gets it from a handful.
// Two of our wallets sending to the same low-traffic address = a link. If that address passes the money on to an
// exchange, it's labeled a deposit address.
import { EXCHANGES, isHub } from "./funders.js";

async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  for (let tryNo = 0; ; tryNo++) {
    const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20000),
    });
    const j: any = r.status === 429 ? { error: { code: 429 } } : await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
    const busy = r.status === 429 || j.error?.code === 429 || j.error?.code === -32429;
    if (busy && tryNo < 4) { await new Promise((ok) => setTimeout(ok, 600 * 2 ** tryNo + Math.random() * 300)); continue; }
    if (j.error) throw new Error(j.error.message ?? "RPC error");
    return j.result;
  }
}
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");
const list = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? []);
const page = (addr: string, sortOrder: "asc" | "desc", limit: number) =>
  rpc("getTransactionsForAddress", [addr, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder, limit, filters: { status: "succeeded" } }]).then(list);

function sysTransfers(tx: any): { from: string; to: string; sol: number }[] {
  const ixs = [...(tx?.transaction?.message?.instructions ?? []), ...(tx?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions ?? [])];
  const out: { from: string; to: string; sol: number }[] = [];
  for (const ix of ixs) {
    const p = ix?.parsed;
    if (ix?.program !== "system" || (p?.type !== "transfer" && p?.type !== "transferWithSeed")) continue;
    out.push({ from: p.info?.source, to: p.info?.destination, sol: Number(p.info?.lamports ?? 0) / 1e9 });
  }
  return out;
}
const touchesTokens = (tx: any, w: string) => {
  const amt = (b: any) => b?.uiTokenAmount?.amount ?? "0";
  const pre = new Map<string, string>();
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.owner === w) pre.set(`${b.accountIndex}`, amt(b));
  for (const b of tx?.meta?.postTokenBalances ?? []) if (b.owner === w && pre.get(`${b.accountIndex}`) !== amt(b)) return true;
  for (const [i] of pre) if (!(tx?.meta?.postTokenBalances ?? []).some((b: any) => `${b.accountIndex}` === i)) return true;
  return false;
};

const STABLES = new Set(["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
// dollar sends: it sent USDC/USDT to someone else and nothing else of its changed (not a swap). Read from tokens it
// sent out, which spam can't reach. Bubblemaps' Anglio case: side wallets cashed out to the main's exchange account.
async function stableSendsOf(w: string, into: Map<string, number>) {
  const r: any = await rpc("getTransactionsForAddress", [w, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1,
    sortOrder: "desc", limit: 1000, filters: { status: "succeeded", tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } }]).catch(() => null);
  for (const tx of list(r)) {
    if (!(tx?.transaction?.message?.accountKeys ?? []).some((k: any) => typeof k === "object" && k.signer && k.pubkey === w)) continue;
    const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmountString ?? 0) || 0;
    const delta = new Map<string, number>(); // "owner|mint" -> change
    const pre = new Map<number, any>();
    for (const b of tx?.meta?.preTokenBalances ?? []) pre.set(b.accountIndex, b);
    for (const b of tx?.meta?.postTokenBalances ?? []) { const k = `${b.owner}|${b.mint}`; delta.set(k, (delta.get(k) ?? 0) + amt(b) - amt(pre.get(b.accountIndex))); pre.delete(b.accountIndex); }
    for (const b of pre.values()) { const k = `${b.owner}|${b.mint}`; delta.set(k, (delta.get(k) ?? 0) - amt(b)); }
    const mine = [...delta].filter(([k, d]) => k.startsWith(`${w}|`) && Math.abs(d) > 1e-9);
    if (mine.length !== 1) continue; // a swap moves two of its tokens
    const [k, d] = mine[0]; const mint = k.split("|")[1];
    if (!STABLES.has(mint) || d > -5) continue; // at least $5
    for (const [k2, d2] of delta) { const [owner, m2] = k2.split("|"); if (m2 === mint && owner !== w && d2 > 0) into.set(owner, (into.get(owner) ?? 0) + d2); }
  }
}

// where this wallet sent plain SOL (at least 0.05), summed per address
export async function sendsOf(w: string): Promise<Map<string, number>> {
  const [newest, oldest] = await Promise.all([page(w, "desc", 1000).catch(() => []), page(w, "asc", 1000).catch(() => [])]);
  const seen = new Set<string>();
  const out = new Map<string, number>();
  for (const tx of [...newest, ...oldest]) {
    const sig = tx?.transaction?.signatures?.[0];
    if (!sig || seen.has(sig)) continue;
    seen.add(sig);
    if (keyOf(tx?.transaction?.message?.accountKeys?.[0]) !== w || touchesTokens(tx, w)) continue;
    for (const t of sysTransfers(tx)) if (t.from === w && t.to && t.to !== w && t.sol >= 0.05) out.set(t.to, (out.get(t.to) ?? 0) + t.sol);
  }
  return out;
}

export type Place = { addr: string; senders: number; exchange: string | null; deposit: boolean; hub: boolean };
// how many different wallets send SOL to this address (from its last 200 transactions), and where it sends on
export async function describePlace(addr: string): Promise<Place> {
  if (EXCHANGES[addr]) return { addr, senders: Infinity, exchange: EXCHANGES[addr], deposit: false, hub: true };
  if (await isHub(addr)) return { addr, senders: Infinity, exchange: null, deposit: false, hub: true };
  const txs = await page(addr, "desc", 200).catch(() => []);
  const senders = new Set<string>();
  const onwardTo = new Set<string>();
  for (const tx of txs) for (const t of sysTransfers(tx)) {
    if (t.to === addr && t.from) senders.add(t.from);
    if (t.from === addr && t.to) onwardTo.add(t.to);
  }
  let toExchange: string | null = null;
  for (const to of [...onwardTo].slice(0, 5)) {
    if (EXCHANGES[to]) { toExchange = EXCHANGES[to]; break; }
    if (await isHub(to).catch(() => true)) { toExchange = "an exchange or busy wallet"; break; }
  }
  const onward = onwardTo.size;
  // a deposit address only receives from its owner and sweeps everything on to the exchange
  return { addr, senders: senders.size, exchange: toExchange, deposit: !!toExchange && onward > 0, hub: senders.size > 25 };
}

export type CashLink = { a: string; b: string; via: string; deposit: boolean; exchange: string | null; direct: boolean };
// links between `wallets` through where they send money: direct sends to each other, or a shared low-traffic address
export async function cashLinks(wallets: string[]): Promise<{ links: CashLink[]; places: Record<string, Place>; sends: Record<string, number> }> {
  const sends = new Map<string, Map<string, number>>();
  for (let i = 0; i < wallets.length; i += 4) {
    const part = wallets.slice(i, i + 4);
    // where it sends SOL, plus where it sends dollars (amounts aren't compared, only the addresses)
    const got = await Promise.all(part.map(async (w) => {
      const m = await sendsOf(w).catch(() => new Map<string, number>());
      await stableSendsOf(w, m).catch(() => null);
      return m;
    }));
    part.forEach((w, j) => sends.set(w, got[j]));
  }
  const links: CashLink[] = [];
  const set = new Set(wallets);
  // 1. sent SOL straight to another of these wallets
  for (const [w, m] of sends) for (const to of m.keys()) if (set.has(to)) links.push({ a: w, b: to, via: to, deposit: false, exchange: null, direct: true });
  // 2. two wallets sending to the same address: check that address isn't an exchange or a busy hub
  const by = new Map<string, string[]>();
  for (const [w, m] of sends) for (const to of m.keys()) if (!set.has(to)) by.set(to, [...(by.get(to) ?? []), w]);
  const shared = [...by.entries()].filter(([, ws]) => ws.length >= 2).slice(0, 20);
  const places: Record<string, Place> = {};
  for (let i = 0; i < shared.length; i += 4) {
    const part = shared.slice(i, i + 4);
    const got = await Promise.all(part.map(([addr]) => describePlace(addr).catch(() => ({ addr, senders: Infinity, exchange: null, deposit: false, hub: true }) as Place)));
    got.forEach((p) => { places[p.addr] = p; });
  }
  for (const [addr, ws] of shared) {
    const p = places[addr];
    if (!p || p.hub) continue;
    for (let i = 1; i < ws.length; i++) links.push({ a: ws[0], b: ws[i], via: addr, deposit: p.deposit, exchange: p.exchange, direct: false });
  }
  return { links, places, sends: Object.fromEntries([...sends].map(([w, m]) => [w, m.size])) };
}
