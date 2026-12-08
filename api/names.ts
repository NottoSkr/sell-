// GET /api/names?w=a,b,c (up to 40) → { names: { wallet: name }, pfps: { wallet: imageUrl }, xs: { wallet: xHandle }, followers: { wallet: pump.fun follower count } } for wallets that have them.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { namesFor } from "./_lib/names.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const ws = String(req.query.w ?? "").split(",").map((s) => s.trim()).filter((s) => B58.test(s)).slice(0, 40);
  if (!ws.length) return res.status(400).json({ error: "No wallets" });
  const { names, pfps, xs, followers } = await namesFor(ws).catch(() => ({ names: {}, pfps: {}, xs: {}, followers: {} }));
  res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=3600");
  return res.status(200).json({ names, pfps, xs, followers });
}
