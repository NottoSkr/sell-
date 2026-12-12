// GET /api/cron/compact — runs every hour (vercel.json).
// Keeps the database inside Neon's free storage. Raw trades older than KEEP_H are folded into wallet_coin_seen
// (one row per wallet per coin: totals, counts, first/last times) and then deleted. Wallet track records read
// both, so nothing a record shows is lost. Each batch is one SQL statement, so a batch is either fully moved
// or not at all (never counted twice). The latest price per coin is kept on `tokens` for valuing old bags.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { setup, sql } from "../_lib/db.js";

export const maxDuration = 300;

const KEEP_H = 26;          // the coin page fills its 24h view from saved trades, so keep a bit more than a day
const STEP_H = 8;           // hours of trades moved per statement (each batch scans the table once: no index on time)
const BUDGET_MS = 240_000;  // stop starting new batches after this

function allowed(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return String(req.headers["user-agent"] ?? "").startsWith("vercel-cron");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!allowed(req)) return res.status(401).json({ error: "Not allowed." });
  if (!sql) return res.status(200).json({ skipped: "No database connected." });
  await setup();
  const t0 = Date.now(), cutoff = Date.now() - KEEP_H * 3600e3;
  const errors: string[] = [];
  const run = (q: string) => sql!.query(q).catch((e) => { errors.push(`${q.slice(0, 40)}: ${(e as Error).message}`); console.error(q, e); });

  // Deleted rows only free space inside the trades table, and only after VACUUM. When the project is at its
  // size limit, the folded totals (a different table) can't grow until space is actually released, so first:
  // vacuum, then rebuild the trades indexes, which shrink to fit the rows that are left and free the rest.
  const freeUp = async () => {
    await run(`VACUUM (ANALYZE) trades`);
    // rebuild an index only with room to spare: build the new one first, then swap, so a failure never
    // leaves trades without its index
    const [z]: any = await sql!.query(`SELECT pg_database_size(current_database()) AS b`).catch(() => [{ b: 1e12 }]);
    if (Number(z?.b) > 850 * 1024 * 1024) return;
    for (const [name, cols] of [["trades_mint", "mint, at"], ["trades_wallet", "wallet, at"]]) {
      await run(`DROP INDEX IF EXISTS ${name}_new`);
      const built = await sql!.query(`CREATE INDEX ${name}_new ON trades (${cols})`).then(() => true)
        .catch((e) => { errors.push(`${name}_new: ${(e as Error).message}`); return false; });
      if (!built) { await run(`DROP INDEX IF EXISTS ${name}_new`); continue; }
      await run(`DROP INDEX IF EXISTS ${name}`);
      await run(`ALTER INDEX ${name}_new RENAME TO ${name}`);
    }
  };
  let moved = 0, batches = 0;
  const [o]: any = await sql.query(`SELECT min(at) AS at FROM trades`);
  let cursor = o?.at ? Date.parse(o.at) : null;
  while (cursor != null && cursor < cutoff && Date.now() - t0 < BUDGET_MS) {
    cursor = Math.min(cutoff, cursor + STEP_H * 3600e3);
    const upto = new Date(cursor).toISOString();
    const [r]: any = await sql.query(
      `WITH moved AS (DELETE FROM trades WHERE at < $1 RETURNING *),
       px AS (
         UPDATE tokens SET last_price = x.price, last_price_at = x.at
         FROM (SELECT DISTINCT ON (mint) mint, price, at FROM moved WHERE price > 0 ORDER BY mint, at DESC) x
         WHERE tokens.mint = x.mint AND (tokens.last_price_at IS NULL OR tokens.last_price_at < x.at)
         RETURNING 1),
       per AS (
         SELECT wallet, mint,
           coalesce(sum(usd) FILTER (WHERE side = 'b'), 0) AS bought,
           coalesce(sum(usd) FILTER (WHERE side = 's'), 0) AS sold,
           coalesce(sum(usd / price) FILTER (WHERE side = 'b' AND price > 0), 0) AS tok_in,
           coalesce(sum(usd / price) FILTER (WHERE side = 's' AND price > 0), 0) AS tok_out,
           count(*) FILTER (WHERE side = 'b') AS buys,
           count(*) FILTER (WHERE side = 's') AS sells,
           min(at) FILTER (WHERE side = 'b') AS first_buy,
           min(at) FILTER (WHERE side = 's') AS first_sell,
           min(age_h) FILTER (WHERE side = 'b') AS entry_age,
           min(at) AS first_at, max(at) AS last_at
         FROM moved GROUP BY wallet, mint),
       ins AS (
         INSERT INTO wallet_coin_seen AS w SELECT * FROM per
         ON CONFLICT (wallet, mint) DO UPDATE SET
           bought = w.bought + EXCLUDED.bought, sold = w.sold + EXCLUDED.sold,
           tok_in = w.tok_in + EXCLUDED.tok_in, tok_out = w.tok_out + EXCLUDED.tok_out,
           buys = w.buys + EXCLUDED.buys, sells = w.sells + EXCLUDED.sells,
           first_buy = LEAST(w.first_buy, EXCLUDED.first_buy), first_sell = LEAST(w.first_sell, EXCLUDED.first_sell),
           entry_age = LEAST(w.entry_age, EXCLUDED.entry_age),
           first_at = LEAST(w.first_at, EXCLUDED.first_at), last_at = GREATEST(w.last_at, EXCLUDED.last_at)
         RETURNING 1)
       SELECT (SELECT count(*) FROM moved) AS moved, (SELECT count(*) FROM ins) AS rows`,
      [upto],
    ).catch((e) => { errors.push(`batch: ${(e as Error).message}`); console.error("compact batch", e); return [null]; });
    if (!r) break;
    moved += Number(r.moved ?? 0); batches++;
  }
  // release what this run deleted, so the next run (and new trades) have room
  if (moved > 50_000) await freeUp();
  const [z]: any = await sql.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS db,
    pg_size_pretty(pg_total_relation_size('trades')) AS trades, pg_size_pretty(pg_total_relation_size('wallet_coin_seen')) AS seen`);
  return res.status(200).json({ moved, batches, ms: Date.now() - t0, size: z, errors });
}
