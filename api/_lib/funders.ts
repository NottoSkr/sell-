// Who funded a wallet: the sender of its first incoming SOL. Wallets that share a funder (that isn't an
// exchange) are very likely run by the same person. Uses Helius' funded-by endpoint (paid plans), and
// falls back to reading the wallet's first transaction from the chain. Results are saved for good.
import { fundersOf, saveFunders, type Funder } from "./db.js";

const key = () => process.env.HELIUS_API_KEY ?? "";

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key()}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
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

// fallback: the wallet's first transaction; who sent it SOL there
async function viaChain(w: string): Promise<Funder | null | undefined> {
  const sigs: any[] = await rpc("getSignaturesForAddress", [w, { limit: 1000 }]);
  if (!sigs?.length) return { funder: null, name: null, kind: null, at: null };
  if (sigs.length >= 1000) return { funder: null, name: null, kind: "busy", at: null }; // too old/busy to trace cheaply
  const first = sigs[sigs.length - 1];
  const tx: any = await rpc("getTransaction", [first.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
  const ixs = [...(tx?.transaction?.message?.instructions ?? []), ...(tx?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)];
  for (const ix of ixs) {
    const p = ix?.parsed;
    if (ix?.program !== "system" || !p) continue;
    if ((p.type === "transfer" || p.type === "transferWithSeed") && p.info?.destination === w) return { funder: p.info.source, name: null, kind: null, at: (first.blockTime ?? 0) * 1000 || null };
    if ((p.type === "createAccount" || p.type === "createAccountWithSeed") && p.info?.newAccount === w) return { funder: p.info.source, name: null, kind: null, at: (first.blockTime ?? 0) * 1000 || null };
  }
  return { funder: null, name: null, kind: null, at: (first.blockTime ?? 0) * 1000 || null };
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
  const todo = uniq.filter((w) => { const f = saved.get(w); if (f) out[w] = f; return !f; });
  const fresh: { wallet: string; f: Funder }[] = [];
  for (let i = 0; i < todo.length; i += 8) {
    const part = todo.slice(i, i + 8);
    const got = await Promise.all(part.map(lookUp));
    part.forEach((w, j) => { const f = got[j]; if (f) { out[w] = f; fresh.push({ wallet: w, f }); } });
  }
  await saveFunders(fresh).catch(() => {});
  return out;
}
