// Loading a coin's trades from CoinGecko onchain data. Used by the live flow view and the background collector.
import { cg, num, poolAddr } from "./cg.js";

export type Trade = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };

export async function topPool(mint: string) {
  const j: any = await cg(`/tokens/${mint}?include=top_pools`);
  const a = j.data?.attributes ?? {};
  const id: string | undefined = j.data?.relationships?.top_pools?.data?.[0]?.id;
  const image = a.image_url && a.image_url !== "missing.png" ? (a.image_url as string) : null;
  // token age: the oldest of its pools is when it started trading
  const born = ((j.included ?? []) as any[])
    .map((p) => Date.parse(p?.attributes?.pool_created_at ?? ""))
    .filter((t) => t > 0);
  const launched = born.length ? Math.min(...born) : null;
  // 24h price change from the main pool
  const top = ((j.included ?? []) as any[]).find((p) => p?.id === id);
  const change24 = num(top?.attributes?.price_change_percentage?.h24);
  // is this coin the pool's base token? (live stream sides/prices are relative to the base)
  const baseId: string | undefined = top?.relationships?.base_token?.data?.id;
  const base = baseId ? baseId === `solana_${mint}` : true;
  // market cap: CoinGecko's figure when it has one, else fully diluted value (same thing for most memecoins).
  // supply lets the chart show market cap instead of price.
  const price = num(a.price_usd), fdv = num(a.fdv_usd);
  const mcap = num(a.market_cap_usd) ?? fdv;
  const supply = num(a.normalized_total_supply) ?? (fdv != null && price ? fdv / price : null);
  return { pool: id ? poolAddr(id) : "", symbol: (a.symbol ?? "?") as string, name: (a.name ?? "") as string, price, image, launched, change24, base, mcap, supply };
}

function toTrade(d: any, mint: string): Trade | null {
  const a = d.attributes ?? {};
  const usd = num(a.volume_in_usd);
  if (usd == null || !a.tx_from_address) return null;
  const buy = a.kind === "buy";
  // With token=<mint>, a buy sends quote -> token, so the token's price is the "to" side.
  const p = num(buy ? a.price_to_in_usd : a.price_from_in_usd) ?? (a.to_token_address === mint ? num(a.price_to_in_usd) : num(a.price_from_in_usd));
  return { t: Date.parse(a.block_timestamp), k: buy ? "b" : "s", usd, w: a.tx_from_address, tx: a.tx_hash, p };
}

/** Trades on `pool` newer than `stop` (ms), newest first, paging up to maxPages × 300. */
export async function fetchTrades(mint: string, pool: string, stop: number, maxPages: number) {
  const trades: Trade[] = [];
  let cursor = "", pages = 0, complete = false;
  while (pages < maxPages) {
    const q = `/pools/${pool}/trades?token=${mint}&per_page=300` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const j: any = await cg(q);
    pages++;
    const batch = (j.data ?? []).map((d: any) => toTrade(d, mint)).filter(Boolean) as Trade[];
    trades.push(...batch);
    cursor = j.meta?.next_cursor ?? "";
    const oldest = batch.length ? batch[batch.length - 1].t : 0;
    if (!batch.length || !cursor || oldest <= stop) { complete = true; break; }
  }
  return { trades: trades.filter((t) => t.t > stop).sort((a, b) => b.t - a.t), complete };
}
