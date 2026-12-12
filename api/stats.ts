// GET /api/stats — how much trade history coinfyi has saved so far.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "./_lib/db.js";

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  if (!sql) return res.status(200).json({ saving: false, note: "No database connected yet." });
  try {
    const [r]: any = await sql.query(
      `SELECT count(*)::int AS trades, count(DISTINCT wallet)::int AS wallets, count(DISTINCT mint)::int AS tokens,
              min(at) AS oldest, max(at) AS newest, pg_size_pretty(pg_total_relation_size('trades')) AS size,
              pg_size_pretty(pg_database_size(current_database())) AS db_size FROM trades`);
    const [l]: any = await sql.query(`SELECT count(*)::int AS rows, count(DISTINCT wallet)::int AS wallets, count(DISTINCT mint)::int AS coins FROM wallet_coin`).catch(() => [null]);
    if (l) r.lifetime = l; // wallet results saved from CoinGecko trader lists
    res.setHeader("Cache-Control", "s-maxage=60");
    return res.status(200).json({ saving: true, ...r });
  } catch (e) {
    const msg = (e as Error).message;
    // table not made yet = nothing saved yet
    if (/does not exist/.test(msg)) return res.status(200).json({ saving: true, trades: 0 });
    return res.status(502).json({ error: msg });
  }
}
