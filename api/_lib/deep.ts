// Full-history wallet scan ("deep scan"): from a wallet's very first trade to today, run in the background.
// One scan is far too big for one request, so it runs in steps ("ticks", up to ~4 minutes each) driven by a
// once-a-minute cron, saving its progress in the database after every step. Phases:
//   1. history — every coin the wallet ever sold, read from tokens it sent OUT (spam only comes in), newest
//      to oldest, paging all the way back to its first trade. Per coin: SOL received, sell count, first/last sale.
//   2. pick    — the coins worth checking across its WHOLE life: the biggest by SOL in every month, so old
//      months count as much as this week. Up to PICK_MAX coins.
//   3. coins   — for each picked coin: its buy, who bought in the same block or the one before, who passed the
//      coin to each other for free in the ~2 minutes before (handoffs), and who sold right after its buy.
//   4. links   — wallets that keep showing up: did they sell first, where did their money come from (3 steps,
//      exchanges never count), do they send SOL to each other or cash out to the same deposit address.
// Costs Helius credits; every scan step adds to a monthly ledger and stops at MONTH_CAP so the free checks
// everyone uses always have room left.
import { sql } from "./db.js";
import { originChain, type Hop } from "./funders.js";
import { cashLinks, sendsOf } from "./cashout.js";
import { isHub, EXCHANGES } from "./funders.js";

export const MONTH_CAP = 500_000;   // Helius credits deep scans may use per month (Free plan has 1,000,000)
const PICK_MAX = 240;               // coins checked per wallet, spread across its whole history
const TICK_MS = 230_000;            // stop a step after ~4 minutes so it saves before the 5-minute limit

const BASE = new Set([
  "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB",
]);

// ---------- Helius, with a running credit count ----------
let spent = 0;
async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  for (let tryNo = 0; ; tryNo++) {
    // a timeout or a cut-off answer (big pages can be several MB) is retried like "too busy"
    const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(45000),
    }).catch(() => null);
    const j: any = !r ? { error: { code: 429 } } : r.status === 429 ? { error: { code: 429 } } : await r.json().catch(() => ({ error: { code: 429, message: `Bad answer (HTTP ${r.status})` } }));
    const busy = !r || r.status === 429 || j.error?.code === 429 || j.error?.code === -32429 || (r?.status ?? 0) >= 500;
    if (busy && tryNo < (/Bad answer/.test(j.error?.message ?? "") ? 1 : 5)) { await new Promise((ok) => setTimeout(ok, 800 * 2 ** tryNo + Math.random() * 400)); continue; }
    if (j.error) throw new Error(j.error.message ?? "RPC error");
    // getTransactionsForAddress: 10 credits per 100 full transactions (10 minimum), 10 flat for signatures
    const n = Array.isArray(j.result) ? j.result.length : j.result?.data?.length ?? 0;
    spent += method === "getTransactionsForAddress" ? Math.max(10, Math.ceil(n / 100) * 10) : 1;
    return j.result;
  }
}
async function page(addr: string, opts: Record<string, unknown>) {
  const r: any = await rpc("getTransactionsForAddress", [addr, { transactionDetails: "full", encoding: "jsonParsed",
    maxSupportedTransactionVersion: 1, ...opts, filters: { status: "succeeded", ...(opts.filters as object ?? {}) } }]);
  return { list: (Array.isArray(r) ? r : r?.data ?? []) as any[], token: (Array.isArray(r) ? null : r?.paginationToken ?? null) as string | null };
}
const keyOf = (k: any): string => (typeof k === "string" ? k : k?.pubkey ?? "");
// signed(tx, x): x signed it. Don't require x to pay the fee: gasless swaps (Jupiter Ultra and others)
// have a relayer pay it, which hid most of a wallet's trades.
const signed = (tx: any, x: string): boolean => signersOf(tx).includes(x);
const payer = (tx: any): string => keyOf(tx?.transaction?.message?.accountKeys?.[0]);
const when = (tx: any): number => (tx?.blockTime ?? 0) * 1000;
const signersOf = (tx: any): string[] => (tx?.transaction?.message?.accountKeys ?? []).filter((k: any) => typeof k === "object" && k?.signer).map((k: any) => k.pubkey);
function deltas(tx: any): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const amt = (b: any) => Number(b?.uiTokenAmount?.uiAmountString ?? b?.uiTokenAmount?.uiAmount ?? 0) || 0;
  const pre = new Map<number, { mint: string; owner: string; v: number }>();
  for (const b of tx?.meta?.preTokenBalances ?? []) if (b.owner) pre.set(b.accountIndex, { mint: b.mint, owner: b.owner, v: amt(b) });
  const add = (o: string, m: string, d: number) => { if (!d) return; const x = out.get(o) ?? new Map(); x.set(m, (x.get(m) ?? 0) + d); out.set(o, x); };
  const seen = new Set<number>();
  for (const b of tx?.meta?.postTokenBalances ?? []) { if (!b.owner) continue; seen.add(b.accountIndex); add(b.owner, b.mint, amt(b) - (pre.get(b.accountIndex)?.v ?? 0)); }
  for (const [i, p] of pre) if (!seen.has(i)) add(p.owner, p.mint, -p.v);
  return out;
}
const solIn = (tx: any, x: string) => {
  const keys = (tx?.transaction?.message?.accountKeys ?? []).map(keyOf);
  const i = keys.indexOf(x);
  return i < 0 ? 0 : ((tx.meta?.postBalances?.[i] ?? 0) - (tx.meta?.preBalances?.[i] ?? 0)) / 1e9;
};

// ---------- storage ----------
// previews share the live database, so their test scans go in separate tables the live cron never touches
const T = process.env.VERCEL_ENV === "production" ? "deep" : "deep_test";
let tables: Promise<unknown> | null = null;
function setupTables() {
  if (!sql) throw new Error("Database not connected");
  tables ??= (async () => {
    await sql!.query(`CREATE TABLE IF NOT EXISTS ${T}_jobs (wallet text PRIMARY KEY, status text NOT NULL, phase text NOT NULL,
      state jsonb NOT NULL DEFAULT '{}', result jsonb, credits int NOT NULL DEFAULT 0, started timestamptz NOT NULL DEFAULT now(),
      updated timestamptz NOT NULL DEFAULT now(), error text, lock_until timestamptz)`);
    await sql!.query(`CREATE TABLE IF NOT EXISTS ${T}_coins (wallet text NOT NULL, mint text NOT NULL, sol double precision NOT NULL DEFAULT 0,
      sells int NOT NULL DEFAULT 0, first_at bigint, last_at bigint, PRIMARY KEY (wallet, mint))`);
    // buys too (added later): SOL spent, how many buys, first and last buy time
    await sql!.query(`ALTER TABLE ${T}_coins ADD COLUMN IF NOT EXISTS spent double precision NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS buys int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS buy_first bigint, ADD COLUMN IF NOT EXISTS buy_last bigint`);
    await sql!.query(`CREATE TABLE IF NOT EXISTS deep_credits (month text PRIMARY KEY, used int NOT NULL DEFAULT 0)`);
  })().catch((e) => { tables = null; throw e; });
  return tables;
}
const month = () => new Date().toISOString().slice(0, 7);
export async function creditsUsed(): Promise<number> {
  await setupTables();
  const r: any[] = await sql!.query(`SELECT used FROM deep_credits WHERE month = $1`, [month()]);
  return r[0]?.used ?? 0;
}
async function addCredits(n: number) {
  await sql!.query(`INSERT INTO deep_credits (month, used) VALUES ($1, $2) ON CONFLICT (month) DO UPDATE SET used = deep_credits.used + $2`, [month(), n]);
}

export type Job = { wallet: string; status: "queued" | "running" | "done" | "failed" | "paused"; phase: string; state: any; result: any; credits: number; started: string; updated: string; error: string | null };
export async function getJob(w: string): Promise<Job | null> {
  await setupTables();
  const r: any[] = await sql!.query(`SELECT * FROM ${T}_jobs WHERE wallet = $1`, [w]);
  return r[0] ?? null;
}
export async function startJob(w: string) {
  await setupTables();
  // new scan, or a fresh one over a finished/failed scan; a scan already going is left alone
  const r: any[] = await sql!.query(`INSERT INTO ${T}_jobs (wallet, status, phase, state) VALUES ($1, 'queued', 'history', '{}')
    ON CONFLICT (wallet) DO UPDATE SET status = 'queued', phase = 'history', state = '{}', result = NULL, error = NULL,
      credits = 0, started = now(), updated = now(), lock_until = NULL
    WHERE ${T}_jobs.status IN ('done', 'failed') RETURNING wallet`, [w]);
  if (r.length) await sql!.query(`DELETE FROM ${T}_coins WHERE wallet = $1`, [w]);
  return getJob(w);
}
async function save(job: Job) {
  await sql!.query(`UPDATE ${T}_jobs SET status = $2, phase = $3, state = $4, result = $5, credits = credits + $6, updated = now(), error = $7, lock_until = NULL WHERE wallet = $1`,
    [job.wallet, job.status, job.phase, JSON.stringify(job.state), job.result ? JSON.stringify(job.result) : null, spent, job.error]);
  await addCredits(spent);
  spent = 0;
}
// saves progress mid-step (keeps the lock), so the app's progress line moves every few seconds
async function checkpoint(job: Job, st: any) {
  await sql!.query(`UPDATE ${T}_jobs SET status = 'running', phase = $2, state = $3, credits = credits + $4, updated = now(), error = NULL WHERE wallet = $1`,
    [job.wallet, job.phase, JSON.stringify(st), spent]);
  await addCredits(spent);
  spent = 0;
}

// the next job to work on: one running or queued, oldest update first. Claimed with a 5-minute lock so two
// cron runs never work the same wallet at once (the lock is cleared when the step saves).
export async function nextJob(only?: string): Promise<Job | null> {
  await setupTables();
  const r: any[] = await sql!.query(`UPDATE ${T}_jobs SET lock_until = now() + interval '290 seconds'
    WHERE wallet = (SELECT wallet FROM ${T}_jobs WHERE status IN ('running', 'queued', 'paused') AND (lock_until IS NULL OR lock_until < now()) AND ($1::text IS NULL OR wallet = $1)
      ORDER BY updated ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`, [only ?? null]);
  return r[0] ?? null;
}

// ---------- the scan ----------
export async function tick(job: Job) {
  const t0 = Date.now();
  const timeLeft = () => Date.now() - t0 < TICK_MS;
  const w = job.wallet;
  const st = job.state ?? {};
  spent = 0;
  try {
    if ((await creditsUsed()) >= MONTH_CAP) { job.status = "paused"; job.error = "Monthly credit cap reached; resumes next month"; await save(job); return job; }
    job.status = "running"; job.error = null;

    // 1. history, in two passes back to its very first trade:
    //    "out" = everything it sent out (its sells, and buys paid with wrapped SOL), then
    //    "in"  = everything that came in that it signed for (its buys). Spam comes in too, but spam
    //            isn't signed by the wallet, so requiring its signature keeps it out.
    if (job.phase === "history") {
      st.read ??= 0; st.own ??= 0; st.dir ??= "out";
      while (timeLeft()) {
        // some wallets have pages Helius can't send whole at 1,000; on a broken answer, ask for smaller pages
        st.lim ??= 1000;
        let got: { list: any[]; token: string | null };
        try {
          got = await page(w, { sortOrder: "desc", limit: st.lim, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: st.dir } },
            ...(st.token ? { paginationToken: st.token } : {}) });
        } catch (e) {
          if (st.lim > 100 && /Bad answer|timeout|abort/i.test((e as Error).message)) { st.lim = Math.max(100, Math.floor(st.lim / 4)); continue; }
          throw e;
        }
        const { list, token } = got;
        const agg = new Map<string, { sol: number; sells: number; first: number | null; last: number | null; spent: number; buys: number; bf: number | null; bl: number | null }>();
        const blank = () => ({ sol: 0, sells: 0, first: null, last: null, spent: 0, buys: 0, bf: null, bl: null });
        const lo = (a: number | null, b: number) => (a == null ? b : Math.min(a, b));
        const hi = (a: number | null, b: number) => (a == null ? b : Math.max(a, b));
        for (const tx of list) {
          if (!signed(tx, w)) {
            // coins sent to it by someone else (it didn't sign): a handout. Spam is filtered out later
            // by size (under 0.5% of the coin's supply doesn't count).
            if (st.dir === "in") {
              const d = deltas(tx);
              for (const [mint, got] of d.get(w) ?? []) {
                if (BASE.has(mint) || got <= 0) continue;
                const from = signersOf(tx).find((g) => (d.get(g)?.get(mint) ?? 0) < 0) ?? [...d].find(([o, m]) => o !== w && (m.get(mint) ?? 0) < 0)?.[0];
                if (!from) continue;
                st.gifts ??= [];
                if (st.gifts.length < 2000) st.gifts.push({ mint, from, amount: got, at: when(tx), sig: tx.transaction?.signatures?.[0] ?? null });
              }
            }
            continue;
          }
          const mine = [...(deltas(tx).get(w) ?? [])].filter(([m]) => !BASE.has(m));
          const t = when(tx), s0 = solIn(tx, w);
          // count each trade once: the "in" pass skips trades the "out" pass already saw
          if (st.dir === "out" || !mine.some(([, d]) => d < 0)) st.own++;
          for (const [mint, d] of mine) {
            const a = agg.get(mint) ?? blank();
            if (d < 0 && st.dir === "out") { a.sol += Math.max(0, s0); a.sells++; a.first = lo(a.first, t); a.last = hi(a.last, t); }
            if (d > 0 && st.dir === "in") { a.spent += Math.max(0, -s0); a.buys++; a.bf = lo(a.bf, t); a.bl = hi(a.bl, t); }
            agg.set(mint, a);
          }
        }
        st.read += list.length;
        if (list.length) st.oldest = Math.min(st.oldest ?? Infinity, when(list[list.length - 1]));
        for (const [mint, a] of agg) {
          if (!a.sells && !a.buys) continue;
          await sql!.query(`INSERT INTO ${T}_coins (wallet, mint, sol, sells, first_at, last_at, spent, buys, buy_first, buy_last) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            ON CONFLICT (wallet, mint) DO UPDATE SET sol = ${T}_coins.sol + $3, sells = ${T}_coins.sells + $4,
            first_at = LEAST(${T}_coins.first_at, $5), last_at = GREATEST(${T}_coins.last_at, $6),
            spent = ${T}_coins.spent + $7, buys = ${T}_coins.buys + $8,
            buy_first = LEAST(${T}_coins.buy_first, $9), buy_last = GREATEST(${T}_coins.buy_last, $10)`,
            [w, mint, a.sol, a.sells, a.first, a.last, a.spent, a.buys, a.bf, a.bl]);
        }
        st.token = token;
        if (!token || !list.length) {
          // Busy wallets get floods of spam coming in, so reading everything that came in could cost
          // 50,000+ credits. Their buys are read per coin later instead. Wallets that hardly ever sell
          // (holders) get the "in" pass, so their buys show up at all.
          if (st.dir === "out") {
            const sold: any[] = await sql!.query(`SELECT count(*)::int AS n FROM ${T}_coins WHERE wallet = $1 AND sells > 0`, [w]);
            if ((sold[0]?.n ?? 0) < 50) { st.dir = "in"; st.token = null; st.lim = 1000; st.inPages = 0; await checkpoint(job, st); continue; }
          }
          job.phase = "pick"; break;
        }
        if (st.lim < 1000) st.lim = Math.min(1000, st.lim * 2); // back up to full pages once past the bad spot
        if (st.dir === "in" && ++st.inPages >= 60) { job.phase = "pick"; break; } // holders: at most 60,000 incoming
        await checkpoint(job, st);
      }
    }

    // 2. pick: the biggest coins of every month, so its whole history is covered
    if (job.phase === "pick" && timeLeft()) {
      // size = SOL it put in or took out, whichever is bigger; month = its latest trade of the coin
      const rows: any[] = (await sql!.query(`SELECT mint, GREATEST(sol, spent) AS sol, GREATEST(COALESCE(last_at, 0), COALESCE(buy_last, 0)) AS last_at,
        sells FROM ${T}_coins WHERE wallet = $1`, [w])) as any[];
      st.coinsTotal = rows.length;
      st.coinsSold = rows.filter((r) => r.sells > 0).length;
      const byMonth = new Map<string, any[]>();
      for (const r of rows) { const m = new Date(Number(r.last_at)).toISOString().slice(0, 7); byMonth.set(m, [...(byMonth.get(m) ?? []), r]); }
      const months = [...byMonth.keys()].sort();
      const per = Math.max(4, Math.floor(PICK_MAX / Math.max(1, months.length)));
      const picked: string[] = [];
      for (const m of months) picked.push(...byMonth.get(m)!.sort((a, b) => b.sol - a.sol).slice(0, per).map((r) => r.mint));
      st.picked = picked.slice(0, PICK_MAX);
      st.months = months.length;
      st.idx = 0; st.co = {}; st.ring = {}; st.buys = {};
      job.phase = "coins";
    }

    // 3. coins: buy, co-buyers, handoffs, sells right after
    if (job.phase === "coins") {
      while (timeLeft() && st.idx < st.picked.length) {
        const batch = st.picked.slice(st.idx, st.idx + 3);
        await Promise.all(batch.map((mint: string) => checkCoin(w, mint, st).catch(() => null)));
        st.idx += batch.length;
        if (st.idx % 15 === 0) await checkpoint(job, st);
      }
      if (st.idx >= st.picked.length) job.phase = "links";
    }

    // 4. links: who keeps showing up, and is there money between them
    // the last step makes many lookups, so it only starts at the top of a fresh step
    if (job.phase === "links" && Date.now() - t0 < 30_000) {
      job.result = await finish(w, st);
      job.phase = "done"; job.status = "done";
    }
    st.fails = 0;
    job.state = st;
    await save(job);
  } catch (e) {
    job.state = st;
    job.error = (e as Error).message;
    // a hiccup (timeout, busy) just retries next minute; only give up after many in a row
    st.fails = (st.fails ?? 0) + 1;
    if (st.fails >= 8) job.status = "failed";
    await save(job).catch(() => {});
  }
  return job;
}

async function checkCoin(w: string, mint: string, st: any) {
  // its first buy of this coin (first time the coin came in to it)
  const first = await page(w, { sortOrder: "asc", limit: 5, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "in", mint } } });
  const buyTx = first.list.find((tx) => (deltas(tx).get(w)?.get(mint) ?? 0) > 0);
  if (!buyTx) return;
  const slot = buyTx.slot as number;
  st.buys[mint] = { slot, at: when(buyTx) };
  // its first tokens of this coin came free from someone else (it didn't sign, paid no SOL): a handout,
  // like a dev giving a KOL supply. Recorded straight from that transaction.
  if (!signed(buyTx, w) && solIn(buyTx, w) >= -0.001) {
    const d = deltas(buyTx);
    const from = signersOf(buyTx).find((g) => (d.get(g)?.get(mint) ?? 0) < 0);
    if (from) {
      st.gifts ??= [];
      st.gifts.push({ mint, from, amount: d.get(w)?.get(mint) ?? 0, at: when(buyTx), sig: buyTx.transaction?.signatures?.[0] ?? null });
    }
  }
  const [exact, wide, early] = await Promise.all([
    page(mint, { sortOrder: "asc", limit: 300, filters: { slot: { gte: slot - 1, lte: slot } } }).then((r) => r.list).catch(() => [] as any[]),
    page(mint, { sortOrder: "desc", limit: 1000, filters: { slot: { gte: slot - 300, lte: slot + 150 } } }).then((r) => r.list).catch(() => [] as any[]),
    // the ~60 seconds before its buy, nearest first: side wallets usually get in seconds ahead (Anglio: ~20s)
    page(mint, { sortOrder: "desc", limit: 200, filters: { slot: { gte: slot - 150, lte: slot - 2 } } }).then((r) => r.list).catch(() => [] as any[]),
  ]);
  // early buyers: bought in the minute before it, and didn't sell inside that same minute (that's a bot flip)
  {
    const t0 = when(buyTx); const firstBuy = new Map<string, number>(); const flip = new Set<string>();
    for (const tx of early) for (const p of signersOf(tx)) {
      if (p === w) continue;
      const d = deltas(tx).get(p)?.get(mint) ?? 0;
      if (d > 0) firstBuy.set(p, Math.min(firstBuy.get(p) ?? Infinity, when(tx)));
      if (d < 0) flip.add(p);
    }
    st.early ??= {};
    for (const [p, t] of firstBuy) {
      if (flip.has(p) || !(t <= t0)) continue;
      const e = st.early[p] ?? { m: [], lead: 0 };
      if (!e.m.includes(mint)) { e.m.push(mint); e.lead += (t0 - t) / 1000; }
      st.early[p] = e;
    }
  }
  // co-buyers: bought in the same block or the one before (not bots that bought and sold around it)
  const got = new Map<string, number>(); const flipped = new Set<string>();
  for (const tx of exact) for (const p of signersOf(tx)) {
    if (p === w) continue;
    const d = deltas(tx).get(p)?.get(mint) ?? 0;
    if (d > 0 && !got.has(p)) got.set(p, tx.slot);
    if (d < 0) flipped.add(p);
  }
  for (const [p, s] of got) {
    if (flipped.has(p)) continue;
    const c = st.co[p] ?? { m: [], before: 0, same: 0 };
    if (!c.m.includes(mint)) c.m.push(mint);
    if (s < slot) c.before++; else c.same++;
    st.co[p] = c;
  }
  // handoffs before its buy, and receivers selling right after it
  const receivers = new Set<string>();
  const ringAdd = (x: string, k: "gave" | "got" | "soldAfter", withMain = false) => {
    const e = st.ring[x] ?? { m: [], gave: 0, got: 0, soldAfter: 0, withMain: false };
    if (!e.m.includes(mint)) e.m.push(mint);
    e[k]++; e.withMain ||= withMain; st.ring[x] = e;
  };
  for (const tx of [...wide].sort((a, b) => a.slot - b.slot)) {
    const signers = signersOf(tx); const d = deltas(tx);
    if (tx.slot <= slot) for (const g of signers) {
      if ((d.get(g)?.get(mint) ?? 0) >= 0 || solIn(tx, g) > 0.001) continue;
      for (const [to, m] of d) if (to !== g && (m.get(mint) ?? 0) > 0 && solIn(tx, to) <= 0.001) { ringAdd(g, "gave", to === w); ringAdd(to, "got", g === w); receivers.add(to); }
    }
    if (tx.slot >= slot) for (const x of signers) if (receivers.has(x) && (d.get(x)?.get(mint) ?? 0) < 0 && solIn(tx, x) > 0.001) ringAdd(x, "soldAfter");
  }
}

async function finish(w: string, st: any) {
  const coRows = Object.entries(st.co as Record<string, any>).filter(([, c]) => c.m.length >= 3)
    .sort((a, b) => b[1].m.length - a[1].m.length).slice(0, 8);
  // early buyers on 3+ of its coins join the list (not already there as same-block buyers)
  // Early buyers are crowded by sniper bots, so look wider: trace where the top 30 got their money (cheap), and
  // bring in any that share a private funder with another early buyer (a crew set up together), plus the top 6.
  // Sniper bots trade thousands of coins a day; side wallets mostly trade this wallet's coins. Drop the busy
  // ones first (1,000+ transactions in 3 days = a bot), from the top 100, and trace the top 60 that are left.
  const earlyPool = Object.entries((st.early ?? {}) as Record<string, any>).filter(([x, e]) => e.m.length >= 3 && !coRows.some(([y]) => y === x))
    .sort((a, b) => b[1].m.length - a[1].m.length).slice(0, 100);
  const busy = new Set<string>();
  for (let i = 0; i < earlyPool.length; i += 5) {
    const part = earlyPool.slice(i, i + 5);
    const got = await Promise.all(part.map(([x]) => isHub(x).catch(() => false)));
    part.forEach(([x], j) => { if (got[j]) busy.add(x); });
  }
  const earlyAll = earlyPool.filter(([x]) => !busy.has(x)).slice(0, 60);
  const trails = new Map<string, Hop[]>();
  const traceAll = async (list: string[]) => {
    const todo = list.filter((x) => !trails.has(x));
    for (let i = 0; i < todo.length; i += 3) {
      const part = todo.slice(i, i + 3);
      const got = await Promise.all(part.map((x) => originChain(x).catch(() => [] as Hop[])));
      part.forEach((x, j) => trails.set(x, got[j]));
    }
  };
  await traceAll(earlyAll.map(([x]) => x));
  // Side wallets often get their first SOL through an exchange, then top-ups for fees from a private wallet
  // (Anglio's five each got 0.1888 SOL from the same one). So group by EVERY wallet that sent them SOL, not
  // just the first.
  const senders = new Map<string, Map<string, number>>();
  const toRead = earlyAll.slice(0, 40).map(([x]) => x);
  for (let i = 0; i < toRead.length; i += 4) {
    const part = toRead.slice(i, i + 4);
    const got = await Promise.all(part.map((x) => receivedFrom(x).catch(() => new Map<string, number>())));
    part.forEach((x, j) => senders.set(x, got[j]));
  }
  const byFunder = new Map<string, string[]>();
  const addTo = (f: string, x: string) => byFunder.set(f, [...new Set([...(byFunder.get(f) ?? []), x])]);
  for (const [x] of earlyAll) for (const h of trails.get(x) ?? []) if (!h.hub && !h.name) addTo(h.addr, x);
  for (const [x, m] of senders) for (const f of m.keys()) if (!EXCHANGES[f]) addTo(f, x);
  // a sender shared by 2+ early buyers counts only if it's a private wallet, not an exchange or busy hub
  const crews: [string, string[]][] = [];
  for (const [f, ws] of [...byFunder].filter(([, ws]) => ws.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 15))
    if (!(await isHub(f).catch(() => true))) crews.push([f, ws]);
  const inCrew = new Set(crews.flatMap(([, ws]) => ws));
  const earlyRows = earlyAll.filter(([x], i) => i < 6 || inCrew.has(x)).slice(0, 16)
    .map(([x, e]) => [x, { m: e.m, before: e.m.length, same: 0 }] as [string, any]);
  coRows.push(...earlyRows);
  const ringRows = Object.entries(st.ring as Record<string, any>).filter(([x, e]) => x !== w && (e.m.length >= 2 || e.withMain))
    .sort((a, b) => Number(b[1].withMain) - Number(a[1].withMain) || b[1].m.length - a[1].m.length).slice(0, 8);
  const myCoins: any[] = await sql!.query(`SELECT mint, first_at, buy_first FROM ${T}_coins WHERE wallet = $1`, [w]);
  // hold times: from its first buy of a coin to its first sell of it
  const bought = (r: any) => r.buy_first != null ? Number(r.buy_first) : st.buys[r.mint]?.at ?? null;
  const holds = myCoins.filter((r) => bought(r) != null && r.first_at != null && Number(r.first_at) >= bought(r)!)
    .map((r) => (Number(r.first_at) - bought(r)!) / 60000).sort((a, b) => a - b);
  const hold = holds.length ? {
    coins: holds.length,
    medianMin: holds[Math.floor(holds.length / 2)],
    under5MinPct: (100 * holds.filter((h) => h < 5).length) / holds.length,
    neverSold: myCoins.filter((r) => bought(r) != null && r.first_at == null).length,
  } : null;
  const mySale = new Map(myCoins.map((r) => [r.mint, Number(r.first_at)]));

  // sold first? from each suspect's own sells of the shared coins
  const suspects: any[] = [];
  for (const [x, c] of coRows) {
    let soldFirst = 0, compared = 0;
    for (const mint of c.m.slice(0, 12)) {
      const b = st.buys[mint]; if (!b) continue;
      const theirs = await page(x, { sortOrder: "asc", limit: 20, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out", mint } } }).then((r) => r.list).catch(() => [] as any[]);
      const t1 = theirs.filter((tx) => signed(tx, x) && solIn(tx, x) > 0.001).map(when).filter((t) => t >= b.at).sort((a, b2) => a - b2)[0] ?? Infinity;
      const m1 = mySale.get(mint) ?? Infinity;
      if (t1 === Infinity && m1 === Infinity) continue;
      compared++; if (t1 < m1) soldFirst++;
    }
    const e = st.early?.[x];
    suspects.push({ w: x, together: c.m.length, before: c.before, sameBlock: c.same, soldFirst, compared,
      early: e ? e.m.length : 0, leadSec: e && e.m.length ? Math.round(e.lead / e.m.length) : null });
  }
  // start from the money too: wallets it sent SOL to that also trade its coins (the reverse of the above)
  const myMints = new Set(myCoins.map((r) => r.mint));
  const sentTo = [...(await sendsOf(w).catch(() => new Map<string, number>()))].filter(([x]) => !EXCHANGES[x] && !suspects.some((s) => s.w === x))
    .sort((a, b) => b[1] - a[1]).slice(0, 10);
  const moneyFirst: { w: string; sol: number; overlap: number }[] = [];
  for (const [x, solSent] of sentTo) {
    if (await isHub(x).catch(() => true)) continue;
    const theirs = await page(x, { sortOrder: "desc", limit: 1000, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } }).then((r) => r.list).catch(() => [] as any[]);
    const mints = new Set<string>();
    for (const tx of theirs) if (signed(tx, x)) for (const [m, d] of deltas(tx).get(x) ?? []) if (d < 0 && myMints.has(m)) mints.add(m);
    if (mints.size >= 3) moneyFirst.push({ w: x, sol: solSent, overlap: mints.size });
  }
  for (const m of moneyFirst) suspects.push({ w: m.w, together: m.overlap, before: 0, sameBlock: 0, soldFirst: 0, compared: 0, early: 0, leadSec: null, sentSol: m.sol });

  // money: funding trails (exchanges never count), SOL between them, shared deposit addresses
  const people = [...new Set([w, ...suspects.map((s) => s.w), ...ringRows.slice(0, 4).map(([x]) => x)])];
  await traceAll(people);
  const linkable = (h: Hop) => !h.hub && !h.name;
  const mine = trails.get(w) ?? [];
  const myTrail = new Set(mine.filter(linkable).map((h) => h.addr));
  const cash = await cashLinks(people).catch(() => null);
  const moneyWith = (x: string) => {
    const why: string[] = [];
    const t = trails.get(x) ?? [];
    // exchanges and busy hubs fund thousands of strangers, so those never count as a link
    if (t.some((h) => h.addr === w)) why.push("funded by this wallet");
    if (mine.some((h) => h.addr === x && linkable(h))) why.push("funded this wallet");
    const shared = t.find((h) => linkable(h) && myTrail.has(h.addr)); if (shared) why.push(`same money source ${shared.addr.slice(0, 4)}…`);
    for (const l of cash?.links ?? []) if ((l.a === x && l.b === w) || (l.b === x && l.a === w)) why.push(l.direct ? "sent SOL to each other" : l.deposit ? "same deposit address" : "sent SOL to the same private wallet");
    return [...new Set(why)];
  };
  // same-owner tells read from each wallet's own transactions (signed together, rent sent to the main wallet,
  // main wallet opened its token accounts), plus two softer patterns (same exchange minutes apart, same bot tip)
  const myTip = tipOf(await page(w, { sortOrder: "desc", limit: 1000, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } }).then((r) => r.list).catch(() => [] as any[]), w);
  const tells = new Map<string, Tells>();
  for (let i = 0; i < suspects.length; i += 3) {
    const part = suspects.slice(i, i + 3);
    const got = await Promise.all(part.map((x) => tellsFor(x.w, w).catch(() => null)));
    part.forEach((x, j) => { if (got[j]) tells.set(x.w, got[j]!); });
  }
  const proofOf = (x: string) => {
    const t = tells.get(x); const why: string[] = [];
    if (t?.cosign) why.push(`signed a transaction together with this wallet|${t.cosign}`);
    if (t?.rent) why.push(`sent its leftover SOL back to this wallet when closing an account|${t.rent}`);
    return why;
  };
  const patternsOf = (x: string) => {
    const why: string[] = [];
    const a = mine[0], b = (trails.get(x) ?? [])[0];
    if (a?.name && b?.name && a.name === b.name && a.at && b.at && Math.abs(a.at - b.at) <= 10 * 60_000)
      why.push(`both first funded from ${a.name}, ${Math.max(1, Math.round(Math.abs(a.at - b.at) / 60_000))} min apart`);
    const crew = crews.find(([, ws]) => ws.includes(x));
    if (crew) why.push(`funded from the same private wallet (${crew[0].slice(0, 4)}…) as ${crew[1].length - 1} other wallet${crew[1].length === 2 ? "" : "s"} that also buy before it`);
    // paying to open someone's token account also happens when you send a stranger tokens, so it's a pattern only
    if (tells.get(x)?.opened) why.push("this wallet paid to open one of its token accounts");
    const t = tells.get(x)?.tip;
    if (myTip && t && t === myTip) why.push(`uses the same unusual trading tip (${(t / 1e9).toFixed(6)} SOL)`);
    return why;
  };
  const rated = suspects.map((s: any) => {
    const money = [...moneyWith(s.w), ...proofOf(s.w), ...(s.sentSol ? [`this wallet sent it ${s.sentSol.toFixed(1)} SOL`] : [])];
    const patterns = patternsOf(s.w);
    const strength = money.length ? "strong" : s.together >= 3 && s.soldFirst >= 1 ? "medium" : s.soldFirst === 0 && s.before === 0 ? "copy" : "weak";
    return { ...s, money, patterns, strength, trail: trails.get(s.w) ?? [] };
  });
  // second pass: money from (or to) a wallet already tied to this one ties it in too, e.g. a wallet funded by
  // a launch wallet that trades with the main wallet
  const tied = new Set(rated.filter((s) => s.strength === "strong").map((s) => s.w));
  for (const s of rated) {
    if (s.strength === "strong") continue;
    const via = s.trail.find((h: Hop) => linkable(h) && tied.has(h.addr));
    const back = [...tied].find((t) => (trails.get(t) ?? []).some((h) => h.addr === s.w));
    const sib = [...tied].find((t) => (trails.get(t) ?? []).some((h) => linkable(h) && s.trail.some((g: Hop) => g.addr === h.addr)));
    if (via) s.money = [`funded by ${via.addr.slice(0, 4)}…, which is tied to this wallet`];
    else if (back) s.money = [`funded ${back.slice(0, 4)}…, which is tied to this wallet`];
    else if (sib) s.money = [`same private funder as ${sib.slice(0, 4)}…, which is tied to this wallet`];
    else {
      const crew = crews.find(([, ws]) => ws.includes(s.w) && ws.some((x) => x !== s.w && tied.has(x)));
      if (crew) s.money = [`the same private wallet (${crew[0].slice(0, 4)}…) sent SOL to it and to ${crew[1].find((x) => x !== s.w && tied.has(x))!.slice(0, 4)}…, which is tied to this wallet`];
    }
    if (s.money.length) s.strength = "strong";
  }
  return {
    v: 1, w, at: Date.now(), full: true,
    coverage: { from: st.oldest ?? null, ownTrades: st.own, coinsTraded: st.coinsTotal, coinsSold: st.coinsSold ?? st.coinsTotal, months: st.months, coinsChecked: Object.keys(st.buys).length },
    hold,
    origin: mine,
    suspects: rated.sort((a, b) => ["strong", "medium", "copy", "weak"].indexOf(a.strength) - ["strong", "medium", "copy", "weak"].indexOf(b.strength) || b.together - a.together),
    gifts: await giftRows(w, st.gifts ?? []),
    ring: ringRows.map(([x, e]) => ({ w: x, coins: e.m.length, gave: e.gave, got: e.got, soldAfter: e.soldAfter, withMain: e.withMain, money: moneyWith(x) })),
  };
}

// handouts it received: share of the coin's supply (from Helius' token info) and what it sold that coin for in
// total (from its saved history). Dust under 0.5% of supply is airdrop spam and left out.
async function giftRows(w: string, gifts: any[]) {
  if (!gifts.length) return [];
  // one row per coin: the biggest handout of it
  const best = new Map<string, any>();
  for (const g of gifts) if (!best.has(g.mint) || best.get(g.mint).amount < g.amount) best.set(g.mint, g);
  gifts = [...best.values()];
  const mints = [...gifts.map((g) => g.mint)];
  const info = new Map<string, { symbol: string | null; supply: number | null }>();
  for (let i = 0; i < mints.length; i += 500) {
    const r: any = await rpc("getAssetBatch", { ids: mints.slice(i, i + 500), options: { showFungible: true } }).catch(() => []);
    for (const a of (Array.isArray(r) ? r : []) as any[]) {
      if (!a?.id) continue;
      const t = a.token_info ?? {};
      const supply = Number.isFinite(t.supply) && Number.isFinite(t.decimals) ? t.supply / 10 ** t.decimals : null;
      info.set(a.id, { symbol: t.symbol ?? a.content?.metadata?.symbol ?? null, supply });
    }
  }
  const rows: any[] = await sql!.query(`SELECT mint, sol FROM ${T}_coins WHERE wallet = $1 AND mint = ANY($2)`, [w, mints]);
  const sold = new Map(rows.map((r) => [r.mint, Number(r.sol)]));
  return gifts.map((g) => {
    const i = info.get(g.mint);
    const pct = i?.supply ? (100 * g.amount) / i.supply : null;
    return { ...g, symbol: i?.symbol ?? null, pct, soldForSol: sold.get(g.mint) ?? 0 };
  }).filter((g) => g.pct != null && g.pct >= 0.5)
    .sort((a, b) => b.pct - a.pct).slice(0, 25);
}

// preview-only: what the wallet's latest transactions look like (who signed, whose tokens moved)
export async function peek(w: string, mint?: string) {
  const { list } = await page(w, mint ? { sortOrder: "asc", limit: 4, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { mint } } } : { sortOrder: "desc", limit: 8 });
  return list.map((tx) => ({
    sig: tx.transaction?.signatures?.[0]?.slice(0, 12), at: new Date(when(tx)).toISOString(),
    signers: signersOf(tx).map((x) => x.slice(0, 6)), signedByW: signed(tx, w), solW: +solIn(tx, w).toFixed(4),
    moved: [...deltas(tx)].map(([o, m]) => `${o.slice(0, 6)}:${[...m].map(([mint, d]) => `${mint.slice(0, 4)}${d > 0 ? "+" : ""}${+d.toFixed(2)}`).join(",")}`),
    programs: [...new Set((tx.transaction?.message?.instructions ?? []).map((i: any) => i.programId ?? ""))],
    // where this wallet sits in the transaction, and what the instructions that name it do
    asKey: (tx.transaction?.message?.accountKeys ?? []).map(keyOf).indexOf(w),
    named: (tx.transaction?.message?.instructions ?? []).filter((i: any) => (i.accounts ?? []).includes(w) || JSON.stringify(i.parsed ?? "").includes(w))
      .map((i: any) => ({ program: i.programId, at: (i.accounts ?? []).indexOf(w), parsed: i.parsed?.type ?? null })),
  }));
}

// preview-only: what this address holds, and accounts of Pump's app programs that store it (to find a linked trading account)
export async function holdings(w: string) {
  const bal: any = await rpc("getBalance", [w]).catch((e) => String(e));
  const tok: any = await rpc("getTokenAccountsByOwner", [w, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed" }]).catch((e) => String(e));
  const tok22: any = await rpc("getTokenAccountsByOwner", [w, { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }, { encoding: "jsonParsed" }]).catch((e) => String(e));
  const list = (r: any) => (r?.value ?? []).map((a: any) => ({ mint: a.account.data.parsed.info.mint, amt: a.account.data.parsed.info.tokenAmount.uiAmount })).filter((x: any) => x.amt > 0);
  const info: any = await rpc("getAccountInfo", [w, { encoding: "base64" }]).catch((e) => String(e));
  const owned: Record<string, unknown> = {};
  for (const prog of ["6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB", "Dsug6JqUcLJaTJCx7ufPREeHjnMakmVEAYSi5oaAEnzK"]) {
    const hits: any[] = [];
    for (const offset of [8, 9, 10, 40, 41, 42, 72]) {
      const r: any = await rpc("getProgramAccounts", [prog, { encoding: "base64", dataSlice: { offset: 0, length: 0 }, filters: [{ memcmp: { offset, bytes: w } }] }]).catch((e) => String(e));
      if (Array.isArray(r) && r.length) hits.push({ offset, accounts: r.slice(0, 5).map((a: any) => a.pubkey), n: r.length });
      else if (typeof r === "string") hits.push({ offset, error: r.slice(0, 120) });
    }
    owned[prog] = hits;
  }
  return { lamports: bal?.value ?? bal, owner: info?.value?.owner ?? null, dataLen: info?.value?.data?.[0]?.length ?? null,
    tokens: list(tok), tokens2022: list(tok22), linkedAccounts: owned };
}

// ---------- same-owner tells ----------
// Jito tip accounts: bots and terminals pay a tip here to land trades fast; the amount is a setting
const JITO = new Set([
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5", "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY", "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh", "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL", "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
]);
type Tells = { cosign: string | null; rent: string | null; opened: string | null; tip: number | null };
// every parsed instruction in a transaction, the top-level ones and the ones programs made
const allIx = (tx: any): any[] => [
  ...(tx?.transaction?.message?.instructions ?? []),
  ...((tx?.meta?.innerInstructions ?? []) as any[]).flatMap((g) => g.instructions ?? []),
];
// its usual Jito tip, only if it's an unusual number (round defaults like 0.001 SOL are shared by thousands)
function tipOf(list: any[], x: string): number | null {
  const n = new Map<number, number>();
  for (const tx of list) {
    if (!signed(tx, x)) continue;
    for (const i of allIx(tx)) {
      const info = i.parsed?.info;
      if (i.parsed?.type === "transfer" && info?.source === x && JITO.has(info?.destination)) n.set(info.lamports, (n.get(info.lamports) ?? 0) + 1);
    }
  }
  const top = [...n].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 5 || top[0] % 100_000 === 0) return null;
  return top[0];
}
async function tellsFor(x: string, w: string): Promise<Tells> {
  // its own sells (spam can't reach these) from both ends of its history
  const opts = { limit: 1000, filters: { tokenAccounts: "balanceChanged", tokenTransfer: { direction: "out" } } };
  const [newest, oldest] = await Promise.all([
    page(x, { sortOrder: "desc", ...opts }).then((r) => r.list).catch(() => [] as any[]),
    page(x, { sortOrder: "asc", ...opts, limit: 300 }).then((r) => r.list).catch(() => [] as any[]),
  ]);
  const out: Tells = { cosign: null, rent: null, opened: null, tip: tipOf(newest, x) };
  for (const tx of [...oldest, ...newest]) {
    const sig = tx?.transaction?.signatures?.[0] ?? null;
    const signers = signersOf(tx);
    // both keys signed one transaction: one person holds both (gasless relayers don't count, they aren't w)
    if (!out.cosign && signers.includes(x) && signers.includes(w)) out.cosign = sig;
    for (const i of allIx(tx)) {
      const info = i.parsed?.info; const type = i.parsed?.type;
      if (!info) continue;
      // closing one of its token accounts and sending the leftover SOL to the main wallet
      if (!out.rent && type === "closeAccount" && info.destination === w && (info.owner === x || info.multisigOwner === x)) out.rent = sig;
      // the main wallet paying to create its token account
      if (!out.opened && (type === "create" || type === "createIdempotent") && info.source === w && info.wallet === x) out.opened = sig;
    }
  }
  return out;
}

// preview-only: redo just the last step of a finished scan (after changing how it judges wallets)
export async function relink(w: string) {
  await setupTables();
  await sql!.query(`UPDATE ${T}_jobs SET status = 'running', phase = 'links', result = NULL, lock_until = NULL WHERE wallet = $1 AND status = 'done'`, [w]);
}

// who sent this wallet SOL (at least 0.01), from its newest and oldest transactions
async function receivedFrom(x: string): Promise<Map<string, number>> {
  const [a, b] = await Promise.all([
    page(x, { sortOrder: "desc", limit: 1000 }).then((r) => r.list).catch(() => [] as any[]),
    page(x, { sortOrder: "asc", limit: 300 }).then((r) => r.list).catch(() => [] as any[]),
  ]);
  const out = new Map<string, number>();
  for (const tx of [...a, ...b]) for (const i of allIx(tx)) {
    const info = i.parsed?.info;
    if (i.program === "system" && i.parsed?.type === "transfer" && info?.destination === x && info?.source && info.source !== x && info.lamports >= 1e7)
      out.set(info.source, (out.get(info.source) ?? 0) + info.lamports / 1e9);
  }
  return out;
}
