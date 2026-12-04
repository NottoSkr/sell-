// GET /api/names?w=<wallet>,<wallet>,...
// Who is behind a wallet, from the owner's own Pump.fun profile (username, picture, linked X if shown).
// Pump.fun has no official public API: this uses the same public profile endpoint pump.fun's own site uses.
// If it changes or fails, wallets just show without a name. Answers are saved in Postgres so each
// wallet is asked about once a week at most (once a day if it had no profile).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "./_lib/db.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_WALLETS = 12;
const HIT_DAYS = 7, MISS_DAYS = 1;

export type Name = { name: string; image: string | null; x: string | null; followers: number | null };

let ready: Promise<unknown> | null = null;
function setup() {
  if (!sql) return null;
  ready ??= sql.query(`CREATE TABLE IF NOT EXISTS wallet_names (
    wallet text PRIMARY KEY,
    name text,                -- null = no Pump.fun profile
    image text,
    x text,
    followers int,
    checked_at timestamptz NOT NULL DEFAULT now()
  )`).catch((e) => { ready = null; throw e; });
  return ready;
}

const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// Pull an X handle out of whatever shape the profile uses.
function xHandle(u: any): string | null {
  const v = clean(u?.twitter) ?? clean(u?.x) ?? clean(u?.twitter_username) ?? clean(u?.x_username) ?? clean(u?.socials?.twitter) ?? clean(u?.socials?.x);
  if (!v) return null;
  const m = v.match(/(?:twitter\.com|x\.com)\/@?([A-Za-z0-9_]{1,15})/i);
  const h = m ? m[1] : v.replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : null;
}

async function fromPump(w: string): Promise<{ name: Name | null; raw?: any }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const r = await fetch(`https://frontend-api-v3.pump.fun/users/${w}`, {
      headers: { Accept: "application/json", Origin: "https://pump.fun", Referer: "https://pump.fun/" },
      signal: ctrl.signal,
    });
    if (r.status === 404) return { name: null };
    if (!r.ok) throw new Error(`pump.fun ${r.status}`);
    const text = await r.text();
    if (!text.trim()) return { name: null };
    const u = JSON.parse(text);
    const name = clean(u?.username);
    // pump.fun gives every wallet a placeholder until the owner sets a name; only real names count
    if (!name || name === w || name.startsWith(w.slice(0, 6))) return { name: null, raw: u };
    return {
      name: { name: name.slice(0, 40), image: clean(u?.profile_image), x: xHandle(u), followers: typeof u?.followers === "number" ? u.followers : null },
      raw: u,
    };
  } finally { clearTimeout(t); }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const wallets = [...new Set(String(req.query.w ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)))].slice(0, MAX_WALLETS);
  if (!wallets.length) return res.status(400).json({ error: "No wallets given." });
  const debug = req.query.debug === "1" && wallets.length === 1;

  const out: Record<string, Name | null> = {};
  let todo = wallets;

  // 1. saved answers that are still fresh
  if (sql && !debug) {
    try {
      await setup();
      const rows: any[] = await sql.query(
        `SELECT wallet, name, image, x, followers FROM wallet_names
         WHERE wallet = ANY($1::text[])
           AND checked_at > now() - (CASE WHEN name IS NULL THEN $2 ELSE $3 END) * interval '1 day'`,
        [wallets, MISS_DAYS, HIT_DAYS],
      );
      for (const r of rows) out[r.wallet] = r.name ? { name: r.name, image: r.image, x: r.x, followers: r.followers } : null;
      todo = wallets.filter((w) => !(w in out));
    } catch (e) { console.error("names cache", e); }
  }

  // 2. ask pump.fun about the rest, 4 at a time
  const fresh: [string, Name | null][] = [];
  let raw: any;
  for (let i = 0; i < todo.length; i += 4) {
    const batch = await Promise.all(todo.slice(i, i + 4).map(async (w) => {
      try { const r = await fromPump(w); if (debug) raw = r.raw ?? null; return [w, r.name] as [string, Name | null]; }
      catch (e) { console.error("names pump", w, (e as Error).message); return null; } // failed: don't save, try again next time
    }));
    for (const b of batch) if (b) { out[b[0]] = b[1]; fresh.push(b); }
  }

  // 3. save what we learned
  if (sql && fresh.length) {
    try {
      await setup();
      await sql.query(
        `INSERT INTO wallet_names (wallet, name, image, x, followers, checked_at)
         SELECT *, now() FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[])
         ON CONFLICT (wallet) DO UPDATE SET name = EXCLUDED.name, image = EXCLUDED.image, x = EXCLUDED.x,
           followers = EXCLUDED.followers, checked_at = now()`,
        [fresh.map((f) => f[0]), fresh.map((f) => f[1]?.name ?? null), fresh.map((f) => f[1]?.image ?? null),
         fresh.map((f) => f[1]?.x ?? null), fresh.map((f) => f[1]?.followers ?? null)],
      );
    } catch (e) { console.error("names save", e); }
  }

  res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=3600");
  return res.status(200).json(debug ? { names: out, fields: raw ? Object.keys(raw) : null, raw } : { names: out });
}
