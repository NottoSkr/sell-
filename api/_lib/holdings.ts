// Pure split of a live wallet read into bags vs cash.
// Native SOL comes only from getBalance lamports. Wrapped SOL is an SPL token
// account (the wSOL mint) and is never added into the native figure. Both are
// cash, not bags: they always exit.

export const WSOL = "So11111111111111111111111111111111111111112";

export const CASH: Record<string, string> = {
  [WSOL]: "wSOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
};

export type Held = { mint: string; amount: number };

export type TokenAmount = {
  uiAmountString?: string | null;
  uiAmount?: number | null;
  amount?: string;
  decimals?: number | string | null;
};

export type ParsedTokenAccount = {
  account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: TokenAmount } } } };
};

/** Human amount for an SPL / Token-2022 account. 0-decimal accounts (NFTs) are skipped. */
export function uiTokenAmount(ta: TokenAmount | null | undefined): number {
  if (!ta) return 0;
  const decimals = Number(ta.decimals);
  if (!Number.isFinite(decimals) || decimals <= 0) return 0;
  if (ta.uiAmountString != null && ta.uiAmountString !== "") {
    const n = Number(ta.uiAmountString);
    if (Number.isFinite(n)) return n;
  }
  if (typeof ta.uiAmount === "number" && Number.isFinite(ta.uiAmount)) return ta.uiAmount;
  const raw = Number(ta.amount);
  return Number.isFinite(raw) ? raw / 10 ** decimals : 0;
}

function add(map: Map<string, Held>, mint: string, amount: number) {
  const prev = map.get(mint);
  if (prev) prev.amount += amount;
  else map.set(mint, { mint, amount });
}

/**
 * `nativeLamports` is the wallet's own SOL (getBalance). Token accounts are
 * summed per mint. wSOL stays in `cash` and is not folded into `nativeSol`.
 */
export function splitHoldings(nativeLamports: number, accounts: ParsedTokenAccount[]): { tokens: Held[]; cash: Held[]; nativeSol: number } {
  const lamports = Number(nativeLamports);
  const nativeSol = Number.isFinite(lamports) && lamports > 0 ? lamports / 1e9 : 0;
  const tokens = new Map<string, Held>();
  const cash = new Map<string, Held>();
  for (const acct of accounts) {
    const info = acct?.account?.data?.parsed?.info;
    const mint = info?.mint;
    if (!mint) continue;
    const amount = uiTokenAmount(info?.tokenAmount);
    if (!(amount > 0)) continue;
    add(CASH[mint] ? cash : tokens, mint, amount);
  }
  return { tokens: [...tokens.values()], cash: [...cash.values()], nativeSol };
}

export type CashRow = { symbol: string; amount: number; usd: number | null };

/** SOL (native only), wSOL, and stables. Rows under one cent are hidden. */
export function cashRows(nativeSol: number, cash: Held[], priceOf: (mint: string) => number | null, solPrice: number | null): CashRow[] {
  return [
    ...(nativeSol > 0 ? [{ symbol: "SOL", amount: nativeSol, usd: solPrice != null ? nativeSol * solPrice : null }] : []),
    ...cash.map((c) => {
      const p = priceOf(c.mint) ?? (c.mint === WSOL ? solPrice : 1);
      return { symbol: CASH[c.mint] ?? c.mint, amount: c.amount, usd: p != null ? c.amount * p : null };
    }),
  ].filter((c) => (c.usd ?? 1) >= 0.01);
}
