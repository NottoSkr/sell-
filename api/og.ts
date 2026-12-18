// GET /api/og?c=<coin> or ?w=<wallet> — the 1200×630 preview picture X/Telegram/Discord show for a coinfyi share link.
// Coin: picture, price, market cap, 24h change and any warnings from the flagged feed. Wallet: name, results, holdings.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { cg, num } from "./_lib/cg.js";
import { loadFlagged } from "./_lib/db.js";
import { KOLS } from "../src/kols.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SITE = "https://www.coinfyi.xyz";
let fonts: { sg: ArrayBuffer; inter: ArrayBuffer } | null = null;
let logo = "";
async function loadFonts() {
  if (fonts) return fonts;
  const [sg, inter, lg] = await Promise.all([
    fetch(`${SITE}/fonts/space-grotesk-700.ttf`).then((r) => r.arrayBuffer()),
    fetch(`${SITE}/fonts/inter-500.ttf`).then((r) => r.arrayBuffer()),
    fetch(`${SITE}/logo-96.png`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
  ]);
  if (lg) logo = `data:image/png;base64,${Buffer.from(lg).toString("base64")}`;
  return (fonts = { sg, inter });
}

// pictures as data URLs, PNG/JPEG only (the renderer can't draw WebP/SVG); anything else is skipped
async function pic(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/image\/(png|jpe?g)/.test(type)) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length < 1_500_000 ? `data:${type.split(";")[0]};base64,${b.toString("base64")}` : null;
  } catch { return null; }
}

// tiny element helper so this file needs no JSX
type El = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (El | string | null | false)[]): El =>
  ({ type, props: { style: { display: "flex", ...style }, children: children.filter(Boolean) } });
const img = (src: string, size: number, round = true): El => ({ type: "img", props: { src, width: size, height: size, style: { borderRadius: round ? size : 16 } } });

const money = (n: number | null | undefined, sign = false) => {
  if (n == null || !Number.isFinite(n)) return "—";
  const s = sign ? (n >= 0 ? "+" : "−") : n < 0 ? "−" : "";
  const a = Math.abs(n);
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(0)}`;
};
const price = (p: number | null) => (p == null ? "—" : p >= 1 ? `$${p.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `$${p.toPrecision(4)}`);

function frame(body: El): El {
  return h("div", { width: 1200, height: 630, background: "linear-gradient(135deg, #0b0d10 0%, #0f2a22 60%, #0b0d10 100%)",
    color: "#f4f4f5", fontFamily: "Inter" },
   h("div", { width: 1072, height: 518, margin: "56px 64px", flexDirection: "column", justifyContent: "space-between" },
    body,
    h("div", { alignItems: "center", justifyContent: "space-between" },
      h("div", { alignItems: "center", gap: 14 },
        ...(logo ? [h("img", { src: logo, width: 56, height: 56 })] : []),
        h("div", { fontFamily: "SG", fontSize: 44 }, h("span", {}, "coin"), h("span", { color: "#34d399" }, "fyi"))),
      h("div", { fontSize: 26, color: "#a1a1aa" }, "See who's really moving a coin · coinfyi.xyz"))));
}

async function coinCard(mint: string): Promise<El> {
  const j: any = await cg(`/tokens/${mint}?include=top_pools`).catch(() => null);
  const a = j?.data?.attributes ?? {};
  const pool = (j?.included ?? [])[0]?.attributes ?? {};
  const change = num(pool.price_change_percentage?.h24);
  const mcap = num(a.market_cap_usd) ?? num(a.fdv_usd);
  const vol = num(a.volume_usd?.h24);
  const flagged = (await loadFlagged().catch(() => [])).find((r) => r.mint === mint);
  const flags: string[] = flagged?.facts?.flags ?? [];
  const picture = await pic(a.image_url);
  const facts = flags.length ? flags.slice(0, 2) : [
    vol != null && mcap ? `24h volume ${vol / mcap >= 10 ? Math.round(vol / mcap) : (vol / mcap).toFixed(1)}× market cap` : null,
  ].filter(Boolean) as string[];
  return frame(h("div", { flexDirection: "column" },
    h("div", { alignItems: "center", gap: 28 },
      picture ? img(picture, 120) : h("div", { width: 120, height: 120, borderRadius: 120, background: "#27272a" }),
      h("div", { flexDirection: "column" },
        h("div", { fontFamily: "SG", fontSize: 72, lineHeight: 1 }, String(a.symbol ?? "?").slice(0, 14)),
        h("div", { fontSize: 30, color: "#a1a1aa", marginTop: 8 }, String(a.name ?? "").slice(0, 40)))),
    h("div", { alignItems: "baseline", gap: 24, marginTop: 36 },
      h("div", { fontFamily: "SG", fontSize: 64 }, price(num(a.price_usd))),
      change != null && h("div", { fontSize: 40, color: change >= 0 ? "#34d399" : "#f87171" }, `${change >= 0 ? "+" : ""}${change.toFixed(1)}% 24h`),
      h("div", { fontSize: 34, color: "#a1a1aa" }, `MC ${money(mcap)}`)),
    ...facts.map((t) => h("div", { marginTop: 18, fontSize: 30, color: flags.length ? "#fecaca" : "#d4d4d8",
      background: flags.length ? "rgba(248,113,113,0.12)" : "rgba(255,255,255,0.05)", borderRadius: 16, padding: "12px 20px" },
      `${flags.length ? "WARNING · " : ""}${t.length > 90 ? t.slice(0, 88) + "…" : t}`))));
}

async function walletCard(w: string): Promise<El> {
  const d: any = await fetch(`${SITE}/api/wallet-profile?w=${w}`).then((r) => r.json()).catch(() => null);
  const kol = KOLS[w];
  const name = kol?.name ?? `${w.slice(0, 4)}…${w.slice(-4)}`;
  const face = await pic(kol?.pfp ?? (kol?.x ? `https://unavatar.io/x/${kol.x}?fallback=false` : null));
  const top = (d?.holdings ?? []).slice(0, 3) as { symbol: string | null; usd: number | null }[];
  const stat = (k: string, v: string, color = "#f4f4f5") =>
    h("div", { flexDirection: "column", background: "rgba(255,255,255,0.05)", borderRadius: 18, padding: "16px 24px", flexGrow: 1 },
      h("div", { fontSize: 24, color: "#a1a1aa" }, k), h("div", { fontFamily: "SG", fontSize: 46, color, marginTop: 4 }, v));
  return frame(h("div", { flexDirection: "column" },
    h("div", { alignItems: "center", gap: 28 },
      face ? img(face, 110) : h("div", { width: 110, height: 110, borderRadius: 110, background: "#27272a" }),
      h("div", { flexDirection: "column" },
        h("div", { fontSize: 26, color: "#a1a1aa" }, "TRACK RECORD"),
        h("div", { fontFamily: "SG", fontSize: 66, lineHeight: 1.05 }, name.slice(0, 22)))),
    h("div", { gap: 18, marginTop: 34 },
      stat("Cashed out", money(d?.realized, true), (d?.realized ?? 0) >= 0 ? "#34d399" : "#f87171"),
      stat("Still open", money(d?.unrealized, true), (d?.unrealized ?? 0) >= 0 ? "#34d399" : "#f87171"),
      stat("Holding now", money(d?.holdingUsd))),
    top.length > 0 && h("div", { marginTop: 22, fontSize: 28, color: "#d4d4d8" },
      `Top bags: ${top.map((t) => `${t.symbol ?? "?"} ${money(t.usd)}`).join(" · ")}`)));
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const c = String(req.query.c ?? ""), w = String(req.query.w ?? "");
  const isCoin = B58.test(c), isWallet = !isCoin && B58.test(w);
  if (!isCoin && !isWallet) return res.status(400).send("Bad address");
  try {
    const f = await loadFonts();
    const el = isCoin ? await coinCard(c) : await walletCard(w);
    const svg = await satori(el as any, { width: 1200, height: 630, fonts: [
      { name: "SG", data: f.sg, weight: 700, style: "normal" }, { name: "Inter", data: f.inter, weight: 500, style: "normal" }] });
    const buf = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).send(buf);
  } catch (e) {
    console.error("og", (e as Error).message);
    res.setHeader("Location", `${SITE}/share-logo.png`);
    return res.status(302).end();
  }
}
