// GET /api/about?mint=<token> — what the coin says about itself, plus safety basics (CoinGecko onchain token info).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

// Brand-new coins: CoinGecko has no holder count yet, so count wallets holding it straight from the chain
// (Helius DAS, one page of up to 1000 token accounts). A full page means it's not a tiny coin: give up rather than
// page through, so this always stays one cheap call.
async function chainHolders(mint: string): Promise<number | null> {
  const r = await rpc("getTokenAccounts", { mint, limit: 1000, page: 1, options: { showZeroBalance: false } }); // DAS takes an object, not an array
  const list: any[] = r?.token_accounts ?? [];
  if (list.length >= 1000) return null;
  return new Set(list.filter((a) => Number(a?.amount) > 0).map((a) => a.owner)).size;
}

// Token-2022 settings straight from the chain (Helius DAS getAsset): a transfer fee ("tax" on every trade, often
// what funds a rewards coin) and a transfer hook (a program that runs on every transfer). Null for classic tokens.
type T22 = { taxBps: number | null; hook: string | null; permanentDelegate: string | null; startsFrozen: boolean;
  nonTransferable: boolean; confidential: boolean; is2022: boolean };
async function token2022(mint: string): Promise<T22> {
  const r = await rpc("getAsset", { id: mint });
  const ext = r?.mint_extensions ?? {};
  const addr = (v: unknown) => (typeof v === "string" && v.length >= 32 && v !== "11111111111111111111111111111111" ? v : null);
  const fee = ext.transfer_fee_config?.newer_transfer_fee ?? ext.transfer_fee_config?.older_transfer_fee ?? null;
  const bps = fee ? Number(fee.transfer_fee_basis_points) : NaN;
  const hook = ext.transfer_hook?.program_id ?? ext.transfer_hook?.programId ?? null;
  const pd = ext.permanent_delegate;
  const state = String(ext.default_account_state?.state ?? ext.default_account_state?.account_state ?? "").toLowerCase();
  return {
    taxBps: Number.isFinite(bps) && bps > 0 ? bps : null,
    hook: addr(hook),
    // someone who can move or burn tokens out of ANY wallet
    permanentDelegate: addr(typeof pd === "string" ? pd : pd?.delegate ?? pd?.permanent_delegate),
    startsFrozen: state === "frozen",
    nonTransferable: "non_transferable" in ext || "non_transferable_mint" in ext,
    confidential: "confidential_transfer_mint" in ext,
    is2022: r?.token_info?.token_program === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" || Object.keys(ext).length > 0,
  };
}

// Does the coin say it pays holders? (its own words, not checked) — returns the sentence that says so
const REWARD_WORDS = /\b(holder rewards?|rewards? (?:for|to) holders|reflections?|dividends?|redistribut\w*|revenue shar\w*|earn \w+ (?:just )?(?:by|for|while) holding|hold(?:ing)? to earn|paid (?:out )?to holders|airdrops? to holders|auto[- ]?(?:claim|compound|distribut)\w*)\b/i;
function rewardsClaim(text: string | null): string | null {
  if (!text) return null;
  const sentence = text.split(/(?<=[.!?\n])\s+/).find((x) => REWARD_WORDS.test(x));
  return sentence ? (sentence.length > 160 ? sentence.slice(0, 157) + "…" : sentence.trim()) : null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });
  try {
    const [j, pump, t22]: [any, { holderRewards: boolean; cashback: boolean; mayhem: boolean; quoteMint: string | null } | null, T22 | null] = await Promise.all([
      cg(`/tokens/${mint}/info`),
      // loaded lazily so a problem in it can never take the whole About endpoint down
      import("./_lib/pumpcurve.js").then((m) => m.pumpCoin(mint, rpc)).catch(() => null),
      token2022(mint).catch(() => null),
    ]);
    // what it's paired with: name the quote coin (SOL / USDC known, anything else asked from CoinGecko)
    const KNOWN: Record<string, string> = { So11111111111111111111111111111111111111112: "SOL", EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC" };
    let pairedWith: { mint: string; symbol: string } | null = null;
    if (pump?.quoteMint) {
      const sym = KNOWN[pump.quoteMint] ?? ((await cg(`/tokens/${pump.quoteMint}`).catch(() => null)) as any)?.data?.attributes?.symbol ?? null;
      if (sym) pairedWith = { mint: pump.quoteMint, symbol: String(sym) };
    }
    const a = j?.data?.attributes ?? {};
    const lp = a.launchpad_details ?? null;
    const dist = a.holders?.distribution_percentage ?? null;
    let holders = num(a.holders?.count);
    const fromChain = holders == null;
    if (fromChain) holders = await chainHolders(mint).catch(() => null);
    // a chain count on a new coin changes fast, so keep it fresh
    res.setHeader("Cache-Control", fromChain ? "s-maxage=60, stale-while-revalidate=120" : "s-maxage=600, stale-while-revalidate=1800");
    return res.status(200).json({
      description: str(a.description),
      websites: (Array.isArray(a.websites) ? a.websites : []).filter((u: unknown) => typeof u === "string" && /^https?:\/\//.test(u)).slice(0, 3),
      twitter: str(a.twitter_handle),
      telegram: str(a.telegram_handle),
      discord: str(a.discord_url),
      categories: (Array.isArray(a.categories) ? a.categories : []).filter((c: unknown) => typeof c === "string").slice(0, 6),
      holders,
      top10: num(dist?.top_10),
      devPct: num(a.developer_holding_percentage),
      dev: str(a.developer_address),
      mintAuthority: str(a.mint_authority),
      freezeAuthority: str(a.freeze_authority),
      honeypot: str(a.is_honeypot),
      score: num(a.gt_score),
      verified: a.gt_verified === true,
      launchpad: lp ? { pct: num(lp.graduation_percentage), done: lp.completed === true } : null,
      // pump.fun settings from the coin's bonding curve (null when it isn't a pump.fun coin)
      pump: pump ? { holderRewards: pump.holderRewards, cashback: pump.cashback, mayhem: pump.mayhem } : null,
      pairedWith,
      taxPct: t22?.taxBps != null ? t22.taxBps / 100 : null,
      transferHook: t22?.hook ?? null,
      permanentDelegate: t22?.permanentDelegate ?? null,
      startsFrozen: t22?.startsFrozen ?? false,
      nonTransferable: t22?.nonTransferable ?? false,
      confidential: t22?.confidential ?? false,
      token2022: t22?.is2022 ?? false,
      rewardsClaim: pump?.holderRewards ? null : rewardsClaim(str(a.description)),
    });
  } catch (e) {
    const msg = (e as Error).message;
    // CoinGecko has no token at this address: most likely a wallet. The Watch box uses this to open the wallet instead.
    if (msg.startsWith("CoinGecko 404")) { res.setHeader("Cache-Control", "s-maxage=3600"); return res.status(404).json({ error: "Not a token" }); }
    return res.status(502).json({ error: msg });
  }
}
