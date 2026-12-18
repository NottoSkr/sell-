// Trade history: every trade coinfyi sees gets saved, so each wallet builds a track record over time.
// Needs DATABASE_URL (added automatically when Neon is connected to the project in Vercel).
// If it isn't set yet, saving is skipped and the app works exactly as before.
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
export const sql = url ? neon(url) : null;

let ready: Promise<unknown> | null = null;
export function setup() {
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
    // coin names and pictures, so a wallet's record can say "BONK" instead of a mint address
    await sql.query(`CREATE TABLE IF NOT EXISTS tokens (
      mint text PRIMARY KEY,
      symbol text,
      image text,
      launched timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    // a wallet's LIFETIME result on a coin, from CoinGecko's top traders list (newest copy wins)
    await sql.query(`CREATE TABLE IF NOT EXISTS wallet_coin (
      wallet text NOT NULL,
      mint text NOT NULL,
      bought double precision NOT NULL,     -- total USD bought, all time
      sold double precision NOT NULL,       -- total USD sold, all time
      realized double precision NOT NULL,   -- profit cashed out
      unrealized double precision NOT NULL, -- profit still on paper
      buys integer NOT NULL,
      sells integer NOT NULL,
      avg_buy double precision,
      balance double precision,             -- tokens still held
      fetched_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (wallet, mint)
    )`);
    await sql.query(`CREATE INDEX IF NOT EXISTS wallet_coin_mint ON wallet_coin (mint)`);
    // wallets people chose to watch: their swaps on ANY coin get collected (Helius), not just coins we track
    await sql.query(`CREATE TABLE IF NOT EXISTS watched_wallets (
      wallet text PRIMARY KEY,
      watchers integer NOT NULL DEFAULT 0,
      added_at timestamptz NOT NULL DEFAULT now(),
      last_sig text,
      checked_at timestamptz
    )`);
    // names for wallets (e.g. a known trader's name from CoinGecko's trader lists)
    await sql.query(`CREATE TABLE IF NOT EXISTS wallet_label (
      wallet text PRIMARY KEY,
      label text NOT NULL,
      source text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    // who sent each wallet its first SOL — never changes, so it's saved for good
    // live holder counts over time (for "+N holders last hour"); only the last 2 days are kept
    await sql.query(`CREATE TABLE IF NOT EXISTS holder_counts (
      mint text NOT NULL,
      at timestamptz NOT NULL DEFAULT now(),
      count integer NOT NULL,
      PRIMARY KEY (mint, at)
    )`);
    await sql.query(`CREATE TABLE IF NOT EXISTS wallet_funder (
      wallet text PRIMARY KEY,
      funder text,                    -- null = couldn't tell (old busy wallet, or no SOL ever received)
      name text,
      kind text,
      funded_at timestamptz,
      checked_at timestamptz NOT NULL DEFAULT now()
    )`);
    // compacted history: one row per wallet per coin for trades older than ~a day (see api/cron/compact.ts),
    // so wallet track records keep growing without keeping every raw trade forever
    await sql.query(`CREATE TABLE IF NOT EXISTS wallet_coin_seen (
      wallet text NOT NULL,
      mint text NOT NULL,
      bought double precision NOT NULL DEFAULT 0,
      sold double precision NOT NULL DEFAULT 0,
      tok_in double precision NOT NULL DEFAULT 0,
      tok_out double precision NOT NULL DEFAULT 0,
      buys integer NOT NULL DEFAULT 0,
      sells integer NOT NULL DEFAULT 0,
      first_buy timestamptz,
      first_sell timestamptz,
      entry_age double precision,
      first_at timestamptz,
      last_at timestamptz,
      PRIMARY KEY (wallet, mint)
    )`);
    // side wallet check results, cached so a busy wallet page doesn't re-run ~20 Helius calls
    await sql.query(`CREATE TABLE IF NOT EXISTS side_checks (wallet text PRIMARY KEY, result jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now())`);
    // launch bundle checks: a launch never changes, so these are kept for good
    await sql.query(`CREATE TABLE IF NOT EXISTS bundle_checks (k text PRIMARY KEY, result jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now())`);
    // every coin that got a warning, kept 7 days: the daily digest reads the last 24 hours of it
    await sql.query(`CREATE TABLE IF NOT EXISTS flag_log (
      mint text PRIMARY KEY, symbol text, flags jsonb, mcap double precision, change24 double precision,
      vol24 double precision, first_at timestamptz NOT NULL, last_at timestamptz NOT NULL, times int NOT NULL DEFAULT 1)`);
    await sql.query(`CREATE TABLE IF NOT EXISTS digests (
      id serial PRIMARY KEY, x_post text NOT NULL, long_post text NOT NULL, coins jsonb, by_ai boolean NOT NULL, made_at timestamptz NOT NULL DEFAULT now())`);
    await sql.query(`CREATE TABLE IF NOT EXISTS flagged_now (
      mint text PRIMARY KEY,
      symbol text,
      image text,
      facts jsonb NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    )`);
    await sql.query(`ALTER TABLE tokens ADD COLUMN IF NOT EXISTS last_price double precision`);
    await sql.query(`ALTER TABLE tokens ADD COLUMN IF NOT EXISTS last_price_at timestamptz`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function saveToken(mint: string, symbol: string | null, image: string | null, launched: number | null) {
  if (!sql) return;
  await setup();
  await sql.query(
    `INSERT INTO tokens (mint, symbol, image, launched) VALUES ($1, $2, $3, $4)
     ON CONFLICT (mint) DO UPDATE SET symbol = COALESCE(EXCLUDED.symbol, tokens.symbol),
       image = COALESCE(EXCLUDED.image, tokens.image), launched = COALESCE(tokens.launched, EXCLUDED.launched), updated_at = now()`,
    [mint, symbol, image, launched ? new Date(launched).toISOString() : null],
  );
}

/** Newest saved trade time for a coin (ms), so the collector only asks for what's new. */
export async function lastSaved(mint: string): Promise<number | null> {
  if (!sql) return null;
  await setup();
  const [r]: any = await sql.query(`SELECT max(at) AS at FROM trades WHERE mint = $1`, [mint]);
  return r?.at ? Date.parse(r.at) : null;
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

export type Lifetime = { wallet: string; label?: string | null; bought: number; sold: number; realized: number; unrealized: number; buys: number; sells: number; avgBuy: number | null; balance: number | null };

// Saves every trader on a coin's CoinGecko list (lifetime numbers). Newer copies replace older ones.
export async function saveLifetime(mint: string, rows: Lifetime[]) {
  if (!sql || !rows.length) return;
  await setup();
  const named = rows.filter((r) => r.label);
  if (named.length) await saveLabels(named.map((r) => ({ wallet: r.wallet, label: r.label! })), "coingecko");
  for (let i = 0; i < rows.length; i += 1000) {
    const b = rows.slice(i, i + 1000);
    await sql.query(
      `INSERT INTO wallet_coin (wallet, mint, bought, sold, realized, unrealized, buys, sells, avg_buy, balance, fetched_at)
       SELECT w, $2, coalesce(bo, 0), coalesce(so, 0), coalesce(re, 0), coalesce(un, 0), coalesce(bu, 0), coalesce(se, 0), ab, ba, now()
       FROM unnest($1::text[], $3::float8[], $4::float8[], $5::float8[], $6::float8[], $7::int[], $8::int[], $9::float8[], $10::float8[])
         AS x(w, bo, so, re, un, bu, se, ab, ba)
       WHERE w IS NOT NULL
       ON CONFLICT (wallet, mint) DO UPDATE SET
         bought = EXCLUDED.bought, sold = EXCLUDED.sold, realized = EXCLUDED.realized, unrealized = EXCLUDED.unrealized,
         buys = EXCLUDED.buys, sells = EXCLUDED.sells, avg_buy = EXCLUDED.avg_buy, balance = EXCLUDED.balance, fetched_at = now()`,
      [b.map((r) => r.wallet), mint, b.map((r) => r.bought), b.map((r) => r.sold), b.map((r) => r.realized), b.map((r) => r.unrealized),
       b.map((r) => r.buys), b.map((r) => r.sells), b.map((r) => r.avgBuy), b.map((r) => r.balance)],
    );
  }
}

export async function saveLabels(rows: { wallet: string; label: string }[], source: string) {
  if (!sql || !rows.length) return;
  await setup();
  await sql.query(
    `INSERT INTO wallet_label (wallet, label, source) SELECT w, l, $3 FROM unnest($1::text[], $2::text[]) AS x(w, l)
     WHERE w IS NOT NULL AND l IS NOT NULL AND l <> ''
     ON CONFLICT (wallet) DO UPDATE SET label = EXCLUDED.label, source = EXCLUDED.source, updated_at = now()`,
    [rows.map((r) => r.wallet), rows.map((r) => r.label.slice(0, 60)), source],
  );
}

export async function labelOf(wallet: string): Promise<string | null> {
  if (!sql) return null;
  const r: any[] = await sql.query(`SELECT label FROM wallet_label WHERE wallet = $1`, [wallet]).catch(() => []);
  return r[0]?.label || null; // '' = looked up, no name
}

// +1 / -1 watcher. A wallet with 0 watchers stays in the table (its trades are already saved) but isn't collected.
export async function setWatch(wallet: string, on: boolean) {
  if (!sql) return;
  await setup();
  await sql.query(
    `INSERT INTO watched_wallets (wallet, watchers) VALUES ($1, GREATEST(0, $2))
     ON CONFLICT (wallet) DO UPDATE SET watchers = GREATEST(0, watched_wallets.watchers + $2)`,
    [wallet, on ? 1 : -1],
  );
}

export async function walletsToCheck(limit: number): Promise<{ wallet: string; last_sig: string | null }[]> {
  if (!sql) return [];
  await setup();
  return (await sql.query(
    `SELECT wallet, last_sig FROM watched_wallets WHERE watchers > 0 ORDER BY checked_at NULLS FIRST LIMIT $1`, [limit],
  )) as any[];
}

export async function markChecked(wallet: string, lastSig: string | null) {
  if (!sql) return;
  await sql.query(`UPDATE watched_wallets SET checked_at = now(), last_sig = COALESCE($2, last_sig) WHERE wallet = $1`, [wallet, lastSig]);
}

export async function knownTokens(mints: string[]): Promise<Set<string>> {
  if (!sql || !mints.length) return new Set();
  await setup();
  const r: any[] = await sql.query(`SELECT mint FROM tokens WHERE mint = ANY($1::text[])`, [mints]);
  return new Set(r.map((x) => x.mint));
}

// names for many wallets at once; '' rows are "looked up, nothing found" (kept so we don't ask again)
export async function labelsOf(wallets: string[]): Promise<Map<string, { label: string; source: string; at: number }>> {
  const out = new Map<string, { label: string; source: string; at: number }>();
  if (!sql || !wallets.length) return out;
  await setup();
  const r: any[] = await sql.query(`SELECT wallet, label, source, updated_at FROM wallet_label WHERE wallet = ANY($1::text[])`, [wallets]).catch(() => []);
  for (const x of r) out.set(x.wallet, { label: x.label, source: x.source, at: new Date(x.updated_at).getTime() });
  return out;
}

export async function saveNoName(wallets: string[], source: string) {
  if (!sql || !wallets.length) return;
  await setup();
  await sql.query(
    `INSERT INTO wallet_label (wallet, label, source) SELECT w, '', $2 FROM unnest($1::text[]) AS x(w)
     ON CONFLICT (wallet) DO UPDATE SET updated_at = now() WHERE wallet_label.label = ''`,
    [wallets, source],
  );
}

export type Funder = { funder: string | null; name: string | null; kind: string | null; at: number | null };

export async function fundersOf(wallets: string[]): Promise<Map<string, Funder>> {
  const out = new Map<string, Funder>();
  if (!sql || !wallets.length) return out;
  await setup();
  const r: any[] = await sql.query(`SELECT wallet, funder, name, kind, funded_at FROM wallet_funder WHERE wallet = ANY($1::text[])`, [wallets]).catch(() => []);
  for (const x of r) out.set(x.wallet, { funder: x.funder, name: x.name, kind: x.kind, at: x.funded_at ? new Date(x.funded_at).getTime() : null });
  return out;
}

export async function saveFunders(rows: { wallet: string; f: Funder }[]) {
  if (!sql || !rows.length) return;
  await setup();
  await sql.query(
    `INSERT INTO wallet_funder (wallet, funder, name, kind, funded_at)
     SELECT w, f, n, k, to_timestamp(a / 1000.0) FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::float8[]) AS x(w, f, n, k, a)
     ON CONFLICT (wallet) DO UPDATE SET funder = EXCLUDED.funder, name = EXCLUDED.name, kind = EXCLUDED.kind, funded_at = EXCLUDED.funded_at, checked_at = now()`,
    [rows.map((r) => r.wallet), rows.map((r) => r.f.funder), rows.map((r) => r.f.name), rows.map((r) => r.f.kind), rows.map((r) => r.f.at)],
  );
}

// saved trades for a coin between two times, newest first (used to reach further back than one live fetch)
export async function savedTrades(mint: string, from: number, to: number, limit = 20000): Promise<{ t: number; k: "b" | "s"; usd: number; w: string; tx: string; p: number | null }[]> {
  if (!sql) return [];
  await setup();
  const r: any[] = await sql.query(
    `SELECT tx, wallet, side, usd, price, at FROM trades WHERE mint = $1 AND at >= $2 AND at < $3 ORDER BY at DESC LIMIT $4`,
    [mint, new Date(from).toISOString(), new Date(to).toISOString(), limit],
  ).catch(() => []);
  return r.map((x) => ({ t: new Date(x.at).getTime(), k: x.side === "b" ? "b" : "s", usd: Number(x.usd), w: x.wallet, tx: x.tx, p: x.price == null ? null : Number(x.price) }));
}


// Save a live holder count; returns the count from about an hour ago (oldest within 50-90 min), if we have one.
export async function saveHolderCount(mint: string, count: number): Promise<{ count: number; at: number } | null> {
  if (!sql) return null;
  await setup();
  await sql.query(`INSERT INTO holder_counts (mint, count) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [mint, count]).catch(() => {});
  if (Math.random() < 0.02) await sql.query(`DELETE FROM holder_counts WHERE at < now() - interval '2 days'`).catch(() => {});
  const r: any[] = await sql.query(
    `SELECT count, at FROM holder_counts WHERE mint = $1 AND at BETWEEN now() - interval '90 minutes' AND now() - interval '50 minutes' ORDER BY at ASC LIMIT 1`,
    [mint],
  ).catch(() => []);
  return r[0] ? { count: Number(r[0].count), at: new Date(r[0].at).getTime() } : null;
}

// "Flagged right now" home feed: the collector saves each trending coin's facts every 15 minutes.
export async function saveFlagged(mint: string, symbol: string | null, image: string | null, facts: unknown) {
  if (!sql) return;
  await setup();
  await sql.query(
    `INSERT INTO flagged_now (mint, symbol, image, facts, at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (mint) DO UPDATE SET symbol = $2, image = $3, facts = $4, at = now()`,
    [mint, symbol, image, JSON.stringify(facts)],
  );
  const f = facts as { flags?: string[]; mcap?: number | null; change24?: number | null; vol24?: number | null };
  if (f?.flags?.length) {
    await sql.query(
      `INSERT INTO flag_log (mint, symbol, flags, mcap, change24, vol24, first_at, last_at) VALUES ($1, $2, $3, $4, $5, $6, now(), now())
       ON CONFLICT (mint) DO UPDATE SET symbol = $2, flags = $3, mcap = $4, change24 = $5, vol24 = $6, last_at = now(),
         times = flag_log.times + 1, first_at = CASE WHEN flag_log.last_at < now() - interval '2 days' THEN now() ELSE flag_log.first_at END`,
      [mint, symbol, JSON.stringify(f.flags), f.mcap ?? null, f.change24 ?? null, f.vol24 ?? null],
    ).catch((e) => console.error("flag_log", e.message));
  }
}

export type FlagRow = { mint: string; symbol: string | null; flags: string[]; mcap: number | null; change24: number | null; vol24: number | null; first: number; last: number; times: number };
export async function flaggedToday(): Promise<FlagRow[]> {
  if (!sql) return [];
  await setup();
  await sql.query(`DELETE FROM flag_log WHERE last_at < now() - interval '7 days'`).catch(() => {});
  const r: any[] = await sql.query(
    `SELECT mint, symbol, flags, mcap, change24, vol24, first_at, last_at, times FROM flag_log
     WHERE last_at > now() - interval '24 hours' ORDER BY times DESC, vol24 DESC NULLS LAST LIMIT 12`);
  if (!r.length) {
    // log just started: use what's flagged right now
    const now: any[] = await sql.query(`SELECT mint, symbol, facts, at FROM flagged_now WHERE jsonb_array_length(coalesce(facts->'flags', '[]'::jsonb)) > 0 AND at > now() - interval '1 hour' LIMIT 12`).catch(() => []);
    return now.map((x) => ({ mint: x.mint, symbol: x.symbol, flags: x.facts.flags, mcap: x.facts.mcap ?? null, change24: x.facts.change24 ?? null,
      vol24: x.facts.vol24 ?? null, first: new Date(x.at).getTime(), last: new Date(x.at).getTime(), times: 1 }));
  }
  return r.map((x) => ({ mint: x.mint, symbol: x.symbol, flags: x.flags ?? [], mcap: x.mcap, change24: x.change24, vol24: x.vol24,
    first: new Date(x.first_at).getTime(), last: new Date(x.last_at).getTime(), times: x.times }));
}

export type Digest = { id: number; x: string; long: string; coins: unknown; byAi: boolean; at: number };
export async function saveDigest(x: string, long: string, coins: unknown, byAi: boolean) {
  if (!sql) return;
  await setup();
  await sql.query(`INSERT INTO digests (x_post, long_post, coins, by_ai) VALUES ($1, $2, $3, $4)`, [x, long, JSON.stringify(coins), byAi]);
  await sql.query(`DELETE FROM digests WHERE made_at < now() - interval '60 days'`).catch(() => {});
}
export async function latestDigest(): Promise<Digest | null> {
  if (!sql) return null;
  await setup();
  const r: any[] = await sql.query(`SELECT id, x_post, long_post, coins, by_ai, made_at FROM digests ORDER BY made_at DESC LIMIT 1`).catch(() => []);
  const d = r[0];
  return d ? { id: d.id, x: d.x_post, long: d.long_post, coins: d.coins, byAi: d.by_ai, at: new Date(d.made_at).getTime() } : null;
}

/** Coins checked in the last hour, newest check first. Old rows are cleared out as they go stale. */
export async function loadFlagged(): Promise<{ mint: string; symbol: string | null; image: string | null; facts: any; at: number }[]> {
  if (!sql) return [];
  await setup();
  await sql.query(`DELETE FROM flagged_now WHERE at < now() - interval '6 hours'`).catch(() => {});
  const r: any[] = await sql.query(`SELECT mint, symbol, image, facts, at FROM flagged_now WHERE at > now() - interval '1 hour' ORDER BY at DESC LIMIT 30`).catch(() => []);
  return r.map((x) => ({ mint: x.mint, symbol: x.symbol, image: x.image, facts: x.facts, at: new Date(x.at).getTime() }));
}

export async function savedSideCheck(wallet: string, maxAgeH: number): Promise<unknown | null> {
  if (!sql) return null;
  await setup();
  const r: any[] = await sql.query(`SELECT result FROM side_checks WHERE wallet = $1 AND at > now() - ($2 || ' hours')::interval`, [wallet, String(maxAgeH)]).catch(() => []);
  return r[0]?.result ?? null;
}
export async function saveSideCheck(wallet: string, result: unknown) {
  if (!sql) return;
  await setup();
  await sql.query(`INSERT INTO side_checks (wallet, result, at) VALUES ($1, $2, now()) ON CONFLICT (wallet) DO UPDATE SET result = $2, at = now()`, [wallet, JSON.stringify(result)]).catch(() => {});
}

export async function savedBundle(k: string): Promise<unknown | null> {
  if (!sql) return null;
  await setup();
  const r: any[] = await sql.query(`SELECT result FROM bundle_checks WHERE k = $1`, [k]).catch(() => []);
  return r[0]?.result ?? null;
}
export async function saveBundle(k: string, result: unknown) {
  if (!sql) return;
  await setup();
  await sql.query(`INSERT INTO bundle_checks (k, result, at) VALUES ($1, $2, now()) ON CONFLICT (k) DO UPDATE SET result = $2, at = now()`, [k, JSON.stringify(result)]).catch(() => {});
}
