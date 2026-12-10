// GET /api/check?mint=<token>&pool=<top pool address>
// Deep check for one bag: CoinGecko token info (GT score, honeypot, authorities, holders)
// + liquidity add/remove events on its top pool over the last 7 days.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";
import { loadRisk } from "./_lib/riskLoad.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WEEK = 7 * 24 * 3600 * 1000;

async function liquidityWeek(pool: string) {
  // Only PumpSwap and Meteora DAMM v2 pools are supported by CoinGecko; others return 400.
  try {
    const j: any = await cg(`/pools/${pool}/liquidity_events?per_page=50`);
    const since = Date.now() - WEEK;
    let added = 0, removed = 0, adds = 0, removes = 0;
    const bigRemoves: { at: string; usd: number; by: string; tx: string }[] = [];
    for (const e of j.data ?? []) {
      const a = e.attributes ?? {};
      if (Date.parse(a.block_timestamp) < since) continue;
      const usd = num(a.volume_in_usd) ?? 0;
      if (a.kind === "add") { added += usd; adds++; }
      if (a.kind === "remove") {
        removed += usd; removes++;
        bigRemoves.push({ at: a.block_timestamp, usd, by: a.tx_from_address, tx: a.tx_hash });
      }
    }
    bigRemoves.sort((x, y) => y.usd - x.usd);
    return { supported: true, added, removed, adds, removes, net: added - removed, biggestRemoves: bigRemoves.slice(0, 3) };
  } catch {
    return { supported: false };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  const pool = String(req.query.pool ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address." });
  try {
    const [info, liq, risk] = await Promise.all([
      cg<any>(`/tokens/${mint}/info`).then((j) => j.data?.attributes ?? {}),
      B58.test(pool) ? liquidityWeek(pool) : Promise.resolve({ supported: false }),
      loadRisk(mint).catch(() => null),
    ]);

    const flags: { level: "bad" | "warn" | "ok"; text: string }[] = [];
    if (info.is_honeypot === true) flags.push({ level: "bad", text: "Flagged as a honeypot — selling may be blocked." });
    if (info.freeze_authority && info.freeze_authority !== "no") flags.push({ level: "bad", text: "Freeze authority is on — the creator can freeze your tokens." });
    if (info.mint_authority && info.mint_authority !== "no") flags.push({ level: "warn", text: "Mint authority is on — more tokens can be printed." });
    const top10 = num(info.holders?.distribution_percentage?.top_10);
    if (top10 != null && top10 > 50) flags.push({ level: "warn", text: `Top 10 wallets hold ${top10.toFixed(0)}% of supply.` });
    const dev = num(info.developer_holding_percentage);
    if (dev != null && dev > 10) flags.push({ level: "warn", text: `Dev wallet still holds ${dev.toFixed(1)}%.` });
    const l = liq as { added?: number; removed?: number };
    if (l.removed && l.removed > (l.added ?? 0) * 2)
      flags.push({ level: "bad", text: `Liquidity is leaving the main pool: $${Math.round(l.removed).toLocaleString()} pulled in 7 days.` });
    if (info.gt_verified) flags.push({ level: "ok", text: "Verified on GeckoTerminal." });

    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      mint,
      gtScore: num(info.gt_score),
      gtScoreDetails: info.gt_score_details ?? null,
      holders: info.holders?.count ?? null,
      top10Pct: top10,
      devPct: dev,
      honeypot: info.is_honeypot ?? "unknown",
      mintAuthority: info.mint_authority ?? null,
      freezeAuthority: info.freeze_authority ?? null,
      liquidity7d: liq,
      flags,
      risk,
    });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
