// GET /api/tags?mint=<token>&w=<wallet>,<wallet>,...
// Helius: who the token's top holders are, and how old / how active each given wallet is,
// so the flow view can tag a big buy as a whale, a top holder, or a brand-new wallet.
import type { VercelRequest, VercelResponse } from "@vercel/node";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_WALLETS = 12;

async function rpc<T = any>(method: string, params: unknown[]): Promise<T> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
  });
  if (!r.ok) throw new Error(`Helius ${r.status}`);
  const j: any = await r.json();
  if (j.error) throw new Error(`Helius: ${j.error.message ?? "error"}`);
  return j.result as T;
}

// Top 20 holder wallets with their share of supply.
async function topHolders(mint: string) {
  const [largest, supply] = await Promise.all([
    rpc<any>("getTokenLargestAccounts", [mint, { commitment: "confirmed" }]),
    rpc<any>("getTokenSupply", [mint]),
  ]);
  const accts: { address: string; uiAmount: number }[] = largest?.value ?? [];
  if (!accts.length) return [];
  const info = await rpc<any>("getMultipleAccounts", [accts.map((a) => a.address), { encoding: "jsonParsed" }]);
  const total = Number(supply?.value?.uiAmount) || 0;
  return accts.map((a, i) => ({
    owner: info?.value?.[i]?.data?.parsed?.info?.owner as string | undefined,
    pct: total ? (a.uiAmount / total) * 100 : null,
    rank: i + 1,
  })).filter((h) => h.owner);
}

// Up to 1000 most recent signatures: fewer than that means we can see the wallet's first ever transaction.
async function walletAge(w: string) {
  const sigs = await rpc<any[]>("getSignaturesForAddress", [w, { limit: 1000 }]);
  const n = sigs?.length ?? 0;
  const first = n && n < 1000 ? (sigs[n - 1].blockTime ?? 0) * 1000 : null;
  return { txs: n, firstSeen: first };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  const wallets = String(req.query.w ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, MAX_WALLETS);
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address." });
  try {
    const [holders, ages] = await Promise.all([
      topHolders(mint).catch(() => []),
      Promise.all(wallets.map((w) => walletAge(w).then((a) => [w, a] as const).catch(() => [w, null] as const))),
    ]);
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ holders, wallets: Object.fromEntries(ages) });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
