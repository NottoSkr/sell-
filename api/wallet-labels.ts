// GET /api/wallet-labels?mint=<token>&w=a,b,c (up to 100) → { labels: { wallet: { labels: string[], platform: string|null } } }
// Mobula wallet labels in the context of this coin (bundler, sniper, insider, fresh wallet, smart/pro trader…)
// and the trading app the wallet uses. Needs MOBULA_API_KEY. Labels are Mobula's estimates from on-chain behavior.
import type { VercelRequest, VercelResponse } from "@vercel/node";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const mint = String(req.query.mint ?? "");
  const ws = String(req.query.w ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 100);
  if (!B58.test(mint) || !ws.length) return res.status(400).json({ error: "Bad request" });
  const key = process.env.MOBULA_API_KEY;
  if (!key) return res.status(200).json({ labels: {} });
  try {
    const url = `https://api.mobula.io/api/2/wallet/labels?walletAddresses=${ws.join(",")}&tokenAddress=${mint}`;
    const r = await fetch(url, { headers: { Authorization: key, "x-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`Mobula ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const j: any = await r.json();
    const labels: Record<string, { labels: string[]; platform: string | null }> = {};
    for (const x of j?.data ?? []) {
      if (!x?.walletAddress) continue;
      labels[x.walletAddress] = {
        labels: (Array.isArray(x.labels) ? x.labels : []).filter((l: unknown) => typeof l === "string").slice(0, 6),
        platform: typeof x.platform?.name === "string" ? x.platform.name : null,
      };
    }
    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=1800");
    return res.status(200).json({ labels });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
