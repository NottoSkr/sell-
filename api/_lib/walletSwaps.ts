// A watched wallet's buys and sells on ANY coin, from Helius Parsed Events (10 credits per call).
// Only swaps paid with SOL / USDC / USDT count (that's how we know the dollar size); token-for-token swaps are skipped.
import { cg, num } from "./cg.js";
import { knownTokens, markChecked, saveToken, saveTrades } from "./db.js";

const SOL = "So11111111111111111111111111111111111111112";
const STABLE: Record<string, number> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 6, // USDC
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 6, // USDT
};
type T = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };

let solCache: { at: number; usd: number } | null = null;
async function solUsd() {
  if (solCache && Date.now() - solCache.at < 60_000) return solCache.usd;
  const j: any = await cg(`/tokens/${SOL}`);
  const usd = num(j?.data?.attributes?.price_usd);
  if (!usd) throw new Error("No SOL price");
  solCache = { at: Date.now(), usd };
  return usd;
}

async function history(wallet: string) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/v1/parsed-events/transaction-history?api-key=${key}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: wallet, limit: 100, sortOrder: "desc", commitment: "confirmed", status: "succeeded" }),
  });
  if (!r.ok) throw new Error(`Helius ${r.status}`);
  return ((await r.json()) as any).data ?? [];
}

/** Pure: turn Helius parsed history into trades grouped by coin. Exported for tests. */
export function toTrades(items: any[], wallet: string, sol: number, stopAt: string | null) {
  const byMint = new Map<string, T[]>();
  for (const it of items) {
    if (stopAt && it.signature === stopAt) break; // already saved from here on
    const p = it.parsed;
    if (it.parserStatus !== "OK" || !p || p.feePayer !== wallet) continue;
    const sw = p.summary?.type === "swap" ? p.summary.parsedData
      : p.instructions?.find((i: any) => i.summary?.type === "swap")?.summary?.parsedData;
    if (!sw?.input_mint || !sw?.output_mint) continue;
    const dec = new Map<string, number>([[SOL, 9], ...Object.entries(STABLE)]);
    for (const tt of p.tokenTransfers ?? []) if (tt.mint && Number.isInteger(tt.decimals)) dec.set(tt.mint, tt.decimals);
    const cashPrice = (m: string) => (m === SOL ? sol : m in STABLE ? 1 : null);
    const inCash = cashPrice(sw.input_mint), outCash = cashPrice(sw.output_mint);
    let k: "b" | "s", mint: string, cashAmt: number, tokAmt: number | null, cash: number;
    const amt = (raw: unknown, m: string) => (dec.has(m) ? Number(raw) / 10 ** dec.get(m)! : null);
    if (inCash != null && outCash == null) {
      k = "b"; mint = sw.output_mint; cash = inCash; cashAmt = amt(sw.in_amount, sw.input_mint) ?? NaN; tokAmt = amt(sw.actual_out_amount ?? sw.out_amount, mint);
    } else if (outCash != null && inCash == null) {
      k = "s"; mint = sw.input_mint; cash = outCash; cashAmt = amt(sw.actual_out_amount ?? sw.out_amount, sw.output_mint) ?? NaN; tokAmt = amt(sw.in_amount, mint);
    } else continue; // token-for-token or cash-for-cash
    const usd = cashAmt * cash;
    if (!Number.isFinite(usd) || usd <= 0) continue;
    const list = byMint.get(mint) ?? [];
    list.push({ t: (p.blockTime ?? 0) * 1000, k, usd, w: wallet, tx: it.signature, p: tokAmt && tokAmt > 0 ? usd / tokAmt : null });
    byMint.set(mint, list);
  }
  return byMint;
}

/** Fetch the wallet's latest swaps and save them. Returns how many trades were saved. */
export async function collectWallet(wallet: string, lastSig: string | null) {
  const [items, sol] = await Promise.all([history(wallet), solUsd()]);
  const byMint = toTrades(items, wallet, sol, lastSig);
  // names/pictures for coins we've never seen, so the wallet page can say "BONK"
  const mints = [...byMint.keys()];
  const known = await knownTokens(mints);
  const unknown = mints.filter((m) => !known.has(m)).slice(0, 30);
  if (unknown.length) {
    try {
      const j: any = await cg(`/tokens/multi/${unknown.join(",")}`);
      for (const t of j?.data ?? []) {
        const a = t.attributes ?? {};
        await saveToken(a.address, a.symbol ?? null, a.image_url && a.image_url !== "missing.png" ? a.image_url : null, null);
      }
    } catch { /* names are nice-to-have */ }
  }
  let saved = 0;
  for (const [mint, trades] of byMint) { await saveTrades(mint, trades, null); saved += trades.length; }
  await markChecked(wallet, items[0]?.signature ?? null);
  return saved;
}
