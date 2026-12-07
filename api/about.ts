// GET /api/about?mint=<token> — what the coin says about itself, plus safety basics (CoinGecko onchain token info).
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg, num } from "./_lib/cg.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  if (!B58.test(mint)) return res.status(400).json({ error: "Bad token address" });
  try {
    const j: any = await cg(`/tokens/${mint}/info`);
    const a = j?.data?.attributes ?? {};
    const lp = a.launchpad_details ?? null;
    const dist = a.holders?.distribution_percentage ?? null;
    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=1800");
    return res.status(200).json({
      description: str(a.description),
      websites: (Array.isArray(a.websites) ? a.websites : []).filter((u: unknown) => typeof u === "string" && /^https?:\/\//.test(u)).slice(0, 3),
      twitter: str(a.twitter_handle),
      telegram: str(a.telegram_handle),
      discord: str(a.discord_url),
      categories: (Array.isArray(a.categories) ? a.categories : []).filter((c: unknown) => typeof c === "string").slice(0, 6),
      holders: num(a.holders?.count),
      top10: num(dist?.top_10),
      devPct: num(a.developer_holding_percentage),
      dev: str(a.developer_address),
      mintAuthority: str(a.mint_authority),
      freezeAuthority: str(a.freeze_authority),
      honeypot: str(a.is_honeypot),
      score: num(a.gt_score),
      verified: a.gt_verified === true,
      launchpad: lp ? { pct: num(lp.graduation_percentage), done: lp.completed === true } : null,
    });
  } catch (e) {
    const msg = (e as Error).message;
    // CoinGecko has no token at this address: most likely a wallet. The Watch box uses this to open the wallet instead.
    if (msg.startsWith("CoinGecko 404")) { res.setHeader("Cache-Control", "s-maxage=3600"); return res.status(404).json({ error: "Not a token" }); }
    return res.status(502).json({ error: msg });
  }
}
