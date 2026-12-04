// GET /api/flow?mint=<token>[&pool=<pool>][&since=<unix ms>]
// Every buy and sell on the token's main pool, in USD, with the wallet behind it (CoinGecko onchain trades).
// No `since`: pages back through the last 24h. With `since`: only trades newer than that (for live refresh).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { cg, num, poolAddr } from "./_lib/cg.js";
import { saveTrades } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY = 24 * 3600 * 1000;
const MAX_PAGES = 12; // 300 trades each

export type Trade = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };

async function topPool(mint: string) {
  const j: any = await cg(`/tokens/${mint}?include=top_pools`);
  const a = j.data?.attributes ?? {};
  const id: string | undefined = j.data?.relationships?.top_pools?.data?.[0]?.id;
  const image = a.image_url && a.image_url !== "missing.png" ? (a.image_url as string) : null;
  // token age: the oldest of its pools is when it started trading
  const born = ((j.included ?? []) as any[])
    .map((p) => Date.parse(p?.attributes?.pool_created_at ?? ""))
    .filter((t) => t > 0);
  const launched = born.length ? Math.min(...born) : null;
  return { pool: id ? poolAddr(id) : "", symbol: (a.symbol ?? "?") as string, name: (a.name ?? "") as string, price: num(a.price_usd), image, launched };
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "").trim();
  let pool = String(req.query.pool ?? "").trim();
  const since = Number(req.query.since ?? 0) || 0;
  if (!B58.test(mint)) return res.status(400).json({ error: "That doesn't look like a token address." });
  try {
    const meta = await topPool(mint);
    if (!B58.test(pool)) pool = meta.pool;
    if (!pool) return res.status(404).json({ error: "No trading pool found for this token." });

    const trades: Trade[] = [];
    const stop = since || Date.now() - DAY;
    let cursor = "", pages = 0, complete = false;
    while (pages < (since ? 1 : MAX_PAGES)) {
      const q = `/pools/${pool}/trades?token=${mint}&per_page=300` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
      const j: any = await cg(q);
      pages++;
      const batch = (j.data ?? []).map((d: any) => toTrade(d, mint)).filter(Boolean) as Trade[];
      trades.push(...batch);
      cursor = j.meta?.next_cursor ?? "";
      const oldest = batch.length ? batch[batch.length - 1].t : 0;
      if (!batch.length || !cursor || oldest <= stop) { complete = true; break; }
    }
    const out = trades.filter((t) => t.t > stop).sort((a, b) => b.t - a.t);
    const covered = out.length ? (Date.now() - out[out.length - 1].t) / 3600000 : 0;

    // save to trade history after responding, so lookups never slow down or fail because of it
    waitUntil(saveTrades(mint, out, meta.launched).catch((e) => console.error("saveTrades", e)));

    res.setHeader("Cache-Control", since ? "s-maxage=5, stale-while-revalidate=10" : "s-maxage=30, stale-while-revalidate=60");
    return res.status(200).json({ mint, pool, symbol: meta.symbol, name: meta.name, image: meta.image, price: meta.price, launched: meta.launched, trades: out, complete, coveredHours: Math.min(24, covered) });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
