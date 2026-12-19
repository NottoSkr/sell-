// /api/deep-scan?w=<wallet> — the full-history scan (api/_lib/deep.ts).
//   GET            → progress or finished result
//   POST           → start (or restart a finished) scan. Costs Helius credits, so on the live site it's
//                    locked to the owner's DEEP_KEY until DEEP_OPEN is set; previews can always start one.
// The once-a-minute cron (api/cron/deep.ts) does the actual work in the background.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "./_lib/db.js";
import { peek, holdings, relink, getJob, startJob, creditsUsed, nextJob, tick, MONTH_CAP } from "./_lib/deep.js";

export const maxDuration = 300;

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // ?check=1 with the x-deep-key header: does this phone hold the owner's key? (the 🔒 box uses it)
  if (req.query.check) {
    const k = process.env.DEEP_KEY;
    return res.status(200).json({ ok: !!k && req.headers["x-deep-key"] === k });
  }
  const w = String(req.query.w ?? "").trim();
  if (!B58.test(w)) return res.status(400).json({ error: "Paste a Solana wallet address." });
  if (req.query.holds && process.env.VERCEL_ENV !== "production") return res.status(200).json(await holdings(w));
  // preview-only: find wallets by address start in a finished scan's working data (to check against a known case)
  if (req.query.find && process.env.VERCEL_ENV !== "production") {
    const job = await getJob(w); const st: any = job?.state ?? {};
    const pre = String(req.query.find).split(",");
    const hits: any = {};
    for (const [k, bag] of [["sameBlock", st.co], ["early", st.early], ["ring", st.ring]] as const)
      for (const [x, v] of Object.entries((bag ?? {}) as Record<string, any>)) if (pre.some((p) => x.startsWith(p))) hits[x] = { ...(hits[x] ?? {}), [k]: v.m?.length ?? v };
    const { originChain } = await import("./_lib/funders.js");
    const { isHub } = await import("./_lib/funders.js");
    for (const x of Object.keys(hits)) hits[x].trail = (await originChain(x).catch(() => [])).map((h: any) => `${h.addr.slice(0, 6)}${h.hub ? "(hub)" : ""}${h.name ? `(${h.name})` : ""}`), hits[x].busy = await isHub(x).catch(() => "err");
    return res.status(200).json({ hits, earlyWallets: Object.keys(st.early ?? {}).length, coWallets: Object.keys(st.co ?? {}).length });
  }
  if (req.query.peek && process.env.VERCEL_ENV !== "production") return res.status(200).json(await peek(w, req.query.mint ? String(req.query.mint) : undefined));
  if (!sql) return res.status(503).json({ error: "Database not connected." });
  // previews can be driven from a plain link for testing: ?start=1 starts, ?step=1 runs one step
  const preview = process.env.VERCEL_ENV !== "production";
  if (req.method === "POST" || (preview && (req.query.start || req.query.step || req.query.relink))) {
    // live site: open to everyone only once DEEP_OPEN is set; until then only the owner's key (DEEP_KEY) works
    const k = process.env.DEEP_KEY;
    const owner = !!k && req.headers["x-deep-key"] === k;
    const open = process.env.VERCEL_ENV !== "production" || !!process.env.DEEP_OPEN || owner;
    if (!open) return res.status(403).json({ error: "Full-history scans aren't open yet." });
    if ((await creditsUsed()) >= MONTH_CAP) return res.status(429).json({ error: "Full-history scans are used up for this month." });
    // previews have no cron, so ?step=1 runs one step by hand for testing
    if (req.query.relink && process.env.VERCEL_ENV !== "production") await relink(w);
    if ((req.query.step || req.query.relink) && process.env.VERCEL_ENV !== "production") {
      const j = await nextJob(w);
      if (!j || j.wallet !== w) return res.status(409).json({ error: "Not this wallet's turn, or it's locked." });
      return res.status(200).json(view(await tick(j)));
    }
    const job = await startJob(w);
    return res.status(202).json(view(job));
  }
  const job = await getJob(w);
  if (!job) return res.status(404).json({ error: "No full-history scan for this wallet yet." });
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json(view(job));
}

function view(job: any) {
  if (!job) return null;
  const st = job.state ?? {};
  return {
    wallet: job.wallet, status: job.status, phase: job.phase, credits: job.credits, error: job.error,
    started: job.started, updated: job.updated,
    progress: {
      tradesRead: st.own ?? 0, backTo: st.oldest ?? null,
      coinsChecked: st.idx ?? 0, coinsToCheck: st.picked?.length ?? null, coinsSold: st.coinsTotal ?? null,
    },
    result: job.result ?? null,
  };
}
