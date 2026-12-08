// CoinGecko Pro API (onchain / GeckoTerminal data). Key stays server-side: COINGECKO_API_KEY.
const BASE = "https://pro-api.coingecko.com/api/v3/onchain/networks/solana";

export async function cg<T = any>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  const r = await fetch(BASE + path, { headers: { accept: "application/json", "x-cg-pro-api-key": key } });
  if (!r.ok) throw new Error(`CoinGecko ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json() as Promise<T>;
}

// Same, for onchain endpoints that aren't per-network (e.g. /wallets/{address}/pnl).
export async function cgOnchain<T = any>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  const r = await fetch("https://pro-api.coingecko.com/api/v3/onchain" + path, { headers: { accept: "application/json", "x-cg-pro-api-key": key } });
  if (!r.ok) throw new Error(`CoinGecko ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json() as Promise<T>;
}

export const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

// Pool ids come back as "solana_<address>".
export const poolAddr = (id: string) => id.replace(/^solana_/, "");

// Rough exit estimate for a constant-product pool: about half the pool's USD reserve
// sits on the side you sell into. Selling V into depth D moves price by roughly V / (D + V).
// Returns the USD you could sell before hitting `impact` (e.g. 0.05 = 5%).
export const maxSellAtImpact = (reserveUsd: number, impact: number) => {
  const depth = reserveUsd / 2;
  return (impact * depth) / (1 - impact);
};
export const impactForSell = (reserveUsd: number, sellUsd: number) => {
  const depth = reserveUsd / 2;
  return depth > 0 ? sellUsd / (depth + sellUsd) : 1;
};
