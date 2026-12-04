// Trade history: every trade coinfyi sees gets saved, so each wallet builds a track record over time.
// Needs DATABASE_URL (added automatically when Neon is connected to the project in Vercel).
// If it isn't set yet, saving is skipped and the app works exactly as before.
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
export const sql = url ? neon(url) : null;

let ready: Promise<unknown> | null = null;
function setup() {
  if (!sql) return null;
  ready ??= (async () => {
    await sql.query(`CREATE TABLE IF NOT EXISTS trades (
      tx text NOT NULL,
      mint text NOT NULL,
      wallet text NOT NULL,
      side char(1) NOT NULL,          -- 'b' buy, 's' sell
      usd double precision NOT NULL,
      price double precision,         -- token price in USD at the trade
      at timestamptz NOT NULL,
      age_h double precision,         -- token age in hours at the trade
      PRIMARY KEY (tx, mint, wallet, side)
    )`);
    await sql.query(`CREATE INDEX IF NOT EXISTS trades_wallet ON trades (wallet, at)`);
    await sql.query(`CREATE INDEX IF NOT EXISTS trades_mint ON trades (mint, at)`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

type T = { t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null };

// Saves trades in one go; trades already saved are skipped.
export async function saveTrades(mint: string, trades: T[], launched: number | null) {
  if (!sql || !trades.length) return;
  await setup();
  for (let i = 0; i < trades.length; i += 1000) {
    const b = trades.slice(i, i + 1000);
    await sql.query(
      `INSERT INTO trades (tx, mint, wallet, side, usd, price, at, age_h)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::char(1)[], $5::float8[], $6::float8[], $7::timestamptz[], $8::float8[])
       ON CONFLICT DO NOTHING`,
      [
        b.map((x) => x.tx), b.map(() => mint), b.map((x) => x.w), b.map((x) => x.k), b.map((x) => x.usd),
        b.map((x) => x.p), b.map((x) => new Date(x.t).toISOString()),
        b.map((x) => (launched ? (x.t - launched) / 3.6e6 : null)),
      ],
    );
  }
}
