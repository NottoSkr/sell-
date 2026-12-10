// Small helpers shared by the screens.

/** A Solana address is 32–44 base58 characters (no 0, O, I or l). */
export const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());

/** Fetch JSON and turn any failure into a plain-English error. */
export async function getJson<T = any>(url: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, init);
  } catch {
    throw new Error("Couldn’t reach coinfyi. Check your connection and try again.");
  }
  let j: any = null;
  try { j = await r.json(); } catch { /* not JSON, e.g. a timeout page */ }
  if (!r.ok || j == null) {
    throw new Error(j?.error || (r.status === 429 ? "Busy right now. Try again in a few seconds." : "Something went wrong loading this. Try again."));
  }
  return j as T;
}

/** Token price: normal for $1+, more digits for tiny meme-coin prices. */
export const fmtPrice = (p: number) =>
  p >= 1 ? `$${p.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`
  : `$${p.toLocaleString(undefined, { maximumSignificantDigits: 4, maximumFractionDigits: 12 })}`;

/** Well-known coins a first-time visitor can try with one tap. */
export const EXAMPLES = [
  { symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { symbol: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
];
