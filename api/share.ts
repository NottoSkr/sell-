// GET /c/<coin> and /w/<wallet> (rewritten here in vercel.json): a tiny page whose preview tags point at the
// per-coin / per-wallet picture from /api/og, so X, Telegram and Discord show a real card. People are sent
// straight on into the app.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cg } from "./_lib/cg.js";
import { KOLS } from "../src/kols.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SITE = "https://www.coinfyi.xyz";
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const c = String(req.query.c ?? ""), w = String(req.query.w ?? "");
  const isCoin = B58.test(c), isWallet = !isCoin && B58.test(w);
  if (!isCoin && !isWallet) { res.setHeader("Location", SITE); return res.status(302).end(); }

  let title = "", desc = "";
  if (isCoin) {
    const j: any = await cg(`/tokens/${c}`).catch(() => null);
    const sym = j?.data?.attributes?.symbol ?? "this coin";
    title = `$${sym} on coinfyi: who's really moving it`;
    desc = `Fake volume, linked wallets, dev moves and what a real sell gets you for $${sym}. Facts, not hype.`;
  } else {
    const name = KOLS[w]?.name ?? `${w.slice(0, 4)}…${w.slice(-4)}`;
    title = `${name}'s track record on coinfyi`;
    desc = `What ${name} cashed out, what's still open, and what they're holding right now.`;
  }
  const bucket = Math.floor(Date.now() / 600_000); // new picture every 10 minutes
  const image = `${SITE}/api/og?${isCoin ? `c=${c}` : `w=${w}`}&v=${bucket}`;
  const url = `${SITE}/${isCoin ? "c" : "w"}/${isCoin ? c : w}`;
  const app = `${SITE}/?${isCoin ? `token=${c}` : `wallet=${w}`}`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
  return res.status(200).send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="coinfyi">
<meta property="og:url" content="${url}"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${image}">
<meta http-equiv="refresh" content="0; url=${app}">
</head><body style="background:#0b0d10;color:#e4e4e7;font-family:system-ui;padding:40px">
<script>location.replace(${JSON.stringify(app)})</script>
<a href="${app}" style="color:#34d399">Open in coinfyi →</a></body></html>`);
}
